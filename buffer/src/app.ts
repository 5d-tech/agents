// Buf, a coding agent with a Vim scene and shared review buffers.
//
//   - Each buffer is a text with spans (buffers.ts), held as the authority
//     of CodeMirror's collab protocol (doc.ts). The scene sends what the
//     person types (`buffer.push`): code, no model.
//   - A buffer can have a mode: a script the model wrote, running in its
//     own Worker in the agent (script-host.ts). Keys, clicks and timers run
//     the mode's commands, with no model call. A script's operations are
//     applied to the state at once (ops.ts); `script.changed` then has the
//     loop send the views and save the state.
//   - Cmd-Enter and the minibuffer are turns. The model edits buffers with
//     tools anchored on text, writes modes, and runs one-shot scripts.
//   - Everything is kept in the state folder: buffers, spans, stores and the
//     modes' code in buffer.json, image bytes in images/. At start, every
//     buffer's mode starts again (`start`).

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  mismatch,
  type Origin,
  sceneApp,
  type Task,
} from "@5d-tech/scene-loop";
import {
  type JsonObject,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { type Static, type TSchema, Type } from "typebox";
import { Agrt } from "./agrt.ts";
import {
  addSpan,
  BufferRecord,
  describe,
  edit,
  JsonData,
  lineAt,
  newBuffer,
  pushToBuffer,
  spanAt,
  toJson,
} from "./buffers.ts";
import {
  batchDocChanges,
  diffText,
  findOnce,
  flushDocBatch,
  lineOf,
  paragraphAt,
  Update,
} from "./doc.ts";
import {
  IMAGES_FOLDER,
  ImageInfo,
  ImageStore,
  imageSize,
  imageType,
  isImagePath,
} from "./images.ts";
import { TODO_MODE } from "./modes.ts";
import { applyOp, bufferNamed, READS, requireWritable } from "./ops.ts";
import {
  AGRT_SCRIPT,
  buffersContext,
  fullPrompt,
  minibufferText,
  requestText,
  SYSTEM,
  WELCOME,
} from "./prompt.ts";
import { route } from "./route.ts";
import scene from "./scene.html" with { type: "text" };
import { ScriptHost, type ScriptResult } from "./script-host.ts";

/** Where the scene finds CodeMirror: a bundle asset beside its HTML. */
export const CODEMIRROR_PATH = "codemirror.iife.min.js";

/** The session folders the scene reads: the agent's images and the person's
 * uploads (attached images it shows). */
export const SCENE_FILE_ACCESS = [IMAGES_FOLDER, "uploads/"];

/** The person's notebook: always there. */
export const NOTES = "notes";

/** How many recent changes each `doc:<name>` view carries. A scene further
 * behind loads the buffer again. */
const UPDATES_IN_VIEW = 50;
/** Cap the persisted audit log so buffer.json stays bounded over long runs. */
const MAX_AUDIT_CHARS = 200_000;
/** Cap serialized tool arguments per audit row, visibly marking truncation. */
const MAX_AUDIT_ARG_CHARS = 16_000;
/** Cap in-memory prompt snapshots when backed by per-session files on disk. */
const MAX_CACHED_PROMPTS = 10;

const PromptSnapshot = Type.Object({
  text: Type.String(),
  version: Type.Integer({ minimum: 0 }),
});
type PromptSnapshot = Static<typeof PromptSnapshot>;

/** Per-session prompt snapshots: persisted independently under `prompts/` so
 * any number of sessions can resume without bloating buffer.json or evicting
 * older sessions. */
class PromptStore {
  readonly #dir: string | undefined;
  readonly #cache = new Map<string, PromptSnapshot>();

  constructor(stateDir?: string) {
    this.#dir = stateDir === undefined ? undefined : join(stateDir, "prompts");
  }

  #file(sessionId: string): string | undefined {
    if (this.#dir === undefined) return undefined;
    const key = createHash("sha256")
      .update(sessionId)
      .digest("hex")
      .slice(0, 32);
    return join(this.#dir, `${key}.json`);
  }

  #remember(sessionId: string, snapshot: PromptSnapshot): void {
    this.#cache.delete(sessionId);
    this.#cache.set(sessionId, snapshot);
    if (this.#dir !== undefined) {
      while (this.#cache.size > MAX_CACHED_PROMPTS) {
        const oldest = this.#cache.keys().next().value;
        if (oldest === undefined) break;
        this.#cache.delete(oldest);
      }
    }
  }

  #write(sessionId: string, snapshot: PromptSnapshot): void {
    const file = this.#file(sessionId);
    if (file === undefined || this.#dir === undefined) return;
    mkdirSync(this.#dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(snapshot));
    renameSync(tmp, file);
  }

  get(sessionId: string): PromptSnapshot | undefined {
    const cached = this.#cache.get(sessionId);
    if (cached !== undefined) {
      this.#remember(sessionId, cached);
      return cached;
    }
    const file = this.#file(sessionId);
    if (file === undefined) return undefined;
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      return undefined;
    }
    const parsedValue = parseJsonText(raw);
    if (
      parsedValue === undefined ||
      mismatch(PromptSnapshot, parsedValue) !== undefined
    )
      return undefined;
    // SAFETY: `parsedValue` matched `PromptSnapshot` just above.
    const snapshot = parsedValue as PromptSnapshot;
    this.#remember(sessionId, snapshot);
    return snapshot;
  }

  set(sessionId: string, text: string): PromptSnapshot {
    const prev = this.get(sessionId);
    const snapshot: PromptSnapshot = {
      text,
      version: (prev?.version ?? 0) + 1,
    };
    this.#write(sessionId, snapshot);
    this.#remember(sessionId, snapshot);
    return snapshot;
  }

  /** Migrates legacy prompt snapshots stored inside buffer.json. */
  seed(saved: Record<string, PromptSnapshot>): void {
    for (const [sessionId, snapshot] of Object.entries(saved)) {
      if (this.get(sessionId) === undefined) {
        this.#write(sessionId, snapshot);
        this.#remember(sessionId, snapshot);
      }
    }
  }
}

const BufferName = Type.String({
  minLength: 1,
  maxLength: 40,
  pattern: "^[A-Za-z0-9][A-Za-z0-9 ._-]*$",
});

const AppState = Type.Object({
  buffers: Type.Record(Type.String(), BufferRecord),
  /** The buffers in the order of their tabs. */
  order: Type.Array(Type.String()),
  /** The modes' code, by name. */
  modes: Type.Record(Type.String(), Type.String()),
  /** Each buffer as the model last saw it: at the end of its last turn. */
  seen: Type.Record(Type.String(), Type.String()),
  /** The images the agent keeps, by session path. */
  images: Type.Record(Type.String(), ImageInfo),
  /** Older workspaces may already have a user buffer named output. */
  outputBuffer: Type.Optional(Type.String()),
  auditBuffer: Type.Optional(Type.String()),
  promptBuffer: Type.Optional(Type.String()),
  prompts: Type.Optional(
    Type.Record(
      Type.String(),
      Type.Object({ text: Type.String(), version: Type.Integer() }),
    ),
  ),
});
type AppState = Static<typeof AppState> & {
  outputBuffer: string;
  auditBuffer: string;
  promptBuffer: string;
  prompts: Record<string, { text: string; version: number }>;
};
type ReplyLocation = { buffer: string; version: number; from?: number };
type Session = {
  presented?: ReplyLocation;
  reply?: ReplyLocation & { turnId: string };
};

/** A new coding workspace. The example mode can still be opened on request. */
function fresh(system: string): AppState {
  return {
    buffers: {
      [NOTES]: newBuffer({ title: "Notes", syntax: "markdown", text: WELCOME }),
      output: newBuffer({ title: "Output", syntax: "plain" }),
      audit: newBuffer({ title: "Audit", readOnly: true }),
      prompt: newBuffer({ title: "Prompt", readOnly: true, text: system }),
    },
    order: [NOTES, "output", "audit", "prompt"],
    modes: { todo: TODO_MODE },
    seen: { [NOTES]: WELCOME },
    images: {},
    outputBuffer: "output",
    auditBuffer: "audit",
    promptBuffer: "prompt",
    prompts: {},
  };
}

/** The state file, or a fresh state when there is none or it is broken. */
function load(path: string | undefined, system: string): AppState {
  if (path === undefined) return fresh(system);
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return fresh(system);
  }
  const value = parseJsonText(raw);
  if (value === undefined || mismatch(AppState, value) !== undefined) {
    const backup = `${path}.corrupt.${Date.now()}`;
    try {
      renameSync(path, backup);
      console.error(
        `buffer: ${path} was invalid JSON or schema; backed up to ${backup}`,
      );
    } catch {
      console.error(
        `buffer: ${path} was invalid JSON or schema; starting fresh`,
      );
    }
    return fresh(system);
  }
  // SAFETY: `value` matched the state's schema just above.
  const state = value as Static<typeof AppState>;
  // A user may already own one of the built-in names in an older workspace.
  const permanent = (
    saved: string | undefined,
    base: string,
    buffer: BufferRecord,
  ) => {
    if (saved && Object.hasOwn(state.buffers, saved)) return saved;
    let name = base;
    for (let n = 2; Object.hasOwn(state.buffers, name); n++)
      name = `${base}-${n}`;
    state.buffers[name] = buffer;
    state.order.push(name);
    return name;
  };
  const outputBuffer = permanent(
    state.outputBuffer,
    "output",
    newBuffer({ title: "Output" }),
  );
  const auditBuffer = permanent(
    state.auditBuffer,
    "audit",
    newBuffer({ title: "Audit", readOnly: true }),
  );
  const prompt = newBuffer({
    title: "Prompt",
    readOnly: true,
    text: system,
  });
  const promptBuffer = permanent(state.promptBuffer, "prompt", prompt);
  state.buffers[promptBuffer] = prompt;
  return {
    ...state,
    outputBuffer,
    auditBuffer,
    promptBuffer,
    prompts: state.prompts ?? {},
  };
}

/** Resolve the prompt against this chat's last request. Other buffers are shared. */
function sessionBuffer(
  state: AppState,
  prompts: PromptStore,
  name: string,
  sessionId?: string,
): BufferRecord {
  const buffer = bufferNamed(state, name, false);
  const snapshot =
    name === state.promptBuffer && sessionId
      ? prompts.get(sessionId)
      : undefined;
  return snapshot ? { ...buffer, doc: { ...snapshot, updates: [] } } : buffer;
}

function save(path: string | undefined, state: AppState): void {
  if (path === undefined) return;
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state));
  renameSync(tmp, path);
}

/** Checks a script's arguments for an operation that reaches a chat. */
function parsed<T extends TSchema>(schema: T, args: JsonObject): Static<T> {
  const wrong = mismatch(schema, args);
  if (wrong !== undefined) throw new Error(wrong);
  // SAFETY: `args` matched the schema just above.
  return args as Static<T>;
}

const LATER_ARGS = {
  agrtTool: Type.Object({
    name: Type.String({ minLength: 1, pattern: "^(?!--)" }),
    args: Type.Record(Type.String(), JsonData),
    state: Type.Optional(Type.String({ minLength: 1 })),
  }),
  tool: Type.Object({
    name: Type.String({ minLength: 1 }),
    args: Type.Record(Type.String(), JsonData),
  }),
  ask: Type.Object({ text: Type.String({ minLength: 1 }) }),
  image: Type.Object({ url: Type.String({ pattern: "^https?://" }) }),
  say: Type.Object({ text: Type.String() }),
  prompt: Type.Object({ label: Type.String(), initial: Type.String() }),
};

/** `text` as a paragraph of its own at `at`, the end of a paragraph. */
function insertParagraph(
  buffer: BufferRecord,
  at: number,
  text: string,
): number {
  const from = Math.min(at, buffer.doc.text.length);
  edit(buffer, from, from, `\n\n${text.trim()}`);
  return from + 2;
}

/** `text` as a paragraph of its own at the end of a buffer. */
function appendParagraph(buffer: BufferRecord, text: string): number {
  const now = buffer.doc.text;
  const end = now.length;
  const gap =
    now.trim() === "" || now.endsWith("\n\n")
      ? ""
      : now.endsWith("\n")
        ? "\n"
        : "\n\n";
  edit(buffer, end, end, `${gap}${text.trim()}\n`);
  return end + gap.length;
}

/** Resolve named tab references against one snapshot before a turn starts. */
function references(
  state: AppState,
  prompts: PromptStore,
  request: string,
  sessionId?: string,
): string {
  const names = new Set(
    Array.from(request.matchAll(/\[\[([^\]\n]+)\]\]/gu), (match) => match[1]),
  );
  const parts: string[] = [];
  for (const name of names) {
    if (!name || !Object.hasOwn(state.buffers, name))
      throw new Error(
        `Unknown buffer [[${name}]]. Open tabs: ${state.order.join(", ")}`,
      );
    parts.push(
      `Referenced buffer [[${name}]]:\n${describe(sessionBuffer(state, prompts, name, sessionId))}`,
    );
  }
  return parts.length ? `\n\n${parts.join("\n\n")}` : "";
}

/** What the model gets back from an edit: where it is, and the lines
 * around it now. */
function edited(text: string, from: number, length: number) {
  const lines = text.split("\n");
  const first = Math.max(1, lineOf(text, from) - 1);
  const last = Math.min(lines.length, lineOf(text, from + length) + 1);
  return {
    line: lineOf(text, from),
    around: lines.slice(first - 1, last).join("\n"),
  };
}

/** An image's line in a Markdown buffer. */
export function imageLine(path: string, alt: string, width: number): string {
  const label = alt.replace(/[[\]\n]/gu, " ").trim();
  return `![${label}](files:${path}){width=${Math.round(width)}%}`;
}

/** A script result as the model reads it. */
function resultForModel(result: ScriptResult): JsonValue {
  const logs = result.logs.length > 0 ? { logs: result.logs.slice(-40) } : {};
  return result.ok
    ? toJson({ ok: true, value: result.value, ...logs })
    : toJson({ ok: false, error: result.error, ...logs });
}

/** What the loop gives the app once it runs: a way to raise events. */
export type Dispatcher = {
  renderAll(): void;
  dispatch(
    name: string,
    args: JsonValue,
    origin: Origin,
    sessionId: string | undefined,
  ): Promise<JsonValue>;
};

export type BufferOptions = {
  /** Path to the guest's agrt executable when its runtime is configured. */
  agrt?: string;
  /** Where the buffers, scripts and images are kept; default: memory. */
  stateDir?: string;
  /** CodeMirror's bytes (vendor/codemirror.iife.min.js). */
  codemirror: Uint8Array;
};

/** The buffer agent: the app, and `start`, which connects the scripts to
 * the running loop and starts every buffer's mode. */
export function createBuffer(options: BufferOptions) {
  const system = options.agrt ? `${SYSTEM}\n\n${AGRT_SCRIPT}` : SYSTEM;
  const stateFile =
    options.stateDir === undefined
      ? undefined
      : join(options.stateDir, "buffer.json");
  const store = new ImageStore(options.stateDir);
  const promptStore = new PromptStore(options.stateDir);

  /** The state the loop holds: the object `load` made, changed in place. */
  let live: AppState | undefined;
  let loop: Dispatcher | undefined;
  /** Whether persisted AppState changed since the last save. */
  let dirty = true;
  const markDirty = () => {
    dirty = true;
  };
  /** The buffer each chat shows. */
  const shown = new Map<string, string>();
  const asks = new Map<string | undefined, { buffer: string; end: number }>();
  /** The chat that last did something: where a script's approvals and
   * questions go. */
  let lastSession: string | undefined;
  /** Scripts waiting for a tool, an image or an answer, by id. */
  const waiting = new Map<
    string,
    { resolve: (value: JsonValue) => void; reject: (error: Error) => void }
  >();
  let changedQueued = false;
  /** The failure last noted to the model for each buffer's mode, so a
   * timer that fails the same way every tick is noted once. A start of the
   * mode forgets it. */
  const noted = new Map<string, string>();

  const raise = (name: string, args: JsonValue, session?: string) => {
    if (loop === undefined)
      return Promise.reject(new Error("the agent has not started"));
    return loop.dispatch(name, args, "emit", session);
  };

  /** A promise a later event settles. */
  const awaitReply = (id: string) =>
    new Promise<JsonValue>((resolve, reject) =>
      waiting.set(id, { resolve, reject }),
    );
  const settle = (id: string, value: JsonValue, error?: string) => {
    const entry = waiting.get(id);
    waiting.delete(id);
    if (error === undefined) entry?.resolve(value);
    else entry?.reject(new Error(error));
  };
  const chat = () => {
    if (lastSession === undefined)
      throw new Error("no chat is open: the person must open the agent first");
    return lastSession;
  };

  const shownOf = (state: AppState, sessionId: string | undefined) => {
    const name = sessionId === undefined ? undefined : shown.get(sessionId);
    if (name !== undefined && state.buffers[name] !== undefined) return name;
    return state.buffers[NOTES] !== undefined
      ? NOTES
      : (state.order[0] ?? NOTES);
  };

  /** The scene says, with what it sends, which buffer is on screen. It
   * changes tabs by itself, without telling the agent. */
  const seenOnScreen = (sessionId: string | undefined, name: string) => {
    if (sessionId === undefined) return;
    shown.set(sessionId, name);
    lastSession = sessionId;
  };

  // One `script.changed` waiting is enough: it sends every view.
  const changedSoon = () => {
    if (changedQueued) return;
    changedQueued = true;
    void raise("script.changed", null);
  };

  /** Append at invocation, including calls which fail or pause for approval. */
  const recordCall = (
    source: "model" | "shell" | "mcp",
    name: string,
    args: JsonValue,
  ) => {
    if (!live) return;
    const audit = bufferNamed(live, live.auditBuffer, false);
    const label = name.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ");
    const serialized = JSON.stringify(args);
    const shownArgs =
      serialized.length > MAX_AUDIT_ARG_CHARS
        ? `${serialized.slice(0, MAX_AUDIT_ARG_CHARS)}… [truncated ${serialized.length - MAX_AUDIT_ARG_CHARS} chars]`
        : serialized;
    const line = `${new Date().toISOString()}  ${source}  ${label}  ${shownArgs}\n`;
    batchDocChanges(() => {
      const lineStart = audit.doc.text.length;
      edit(audit, lineStart, lineStart, line, undefined, "audit");
      const overflow = audit.doc.text.length - MAX_AUDIT_CHARS;
      if (overflow > 0 && lineStart > 0) {
        const nextLine = audit.doc.text.indexOf("\n", overflow);
        const cut =
          nextLine === -1 || nextLine + 1 > lineStart
            ? lineStart
            : nextLine + 1;
        if (cut > 0) edit(audit, 0, cut, "", undefined, "audit");
      }
    });
    markDirty();
    if (loop) {
      // Close any active script batch before publishing views so a published
      // version is never mutated in place by later ops.
      flushDocBatch();
      // A script may still be waiting for this call and holding the event queue.
      loop.renderAll();
      changedSoon();
    }
  };
  const agrt = options.agrt
    ? new Agrt(options.agrt, (name, args) => recordCall("mcp", name, args))
    : undefined;

  const host = new ScriptHost({
    apply: (op, buffer, args, sessionId) => {
      if (live === undefined) throw new Error("the agent has not started");
      const prompt =
        buffer === live.promptBuffer
          ? sessionBuffer(live, promptStore, buffer, sessionId)
          : undefined;
      const value = applyOp(live, op, buffer, args, prompt);
      if (!READS.has(op)) markDirty();
      return value;
    },
    later: async (op, args, buffer, signal) => {
      const id = crypto.randomUUID();
      switch (op) {
        case "agrt.tools":
        case "agrt.tool": {
          if (!agrt) throw new Error("agrt is unavailable in this run");
          if (op === "agrt.tools") return agrt.tools(signal);
          const call = parsed(LATER_ARGS.agrtTool, args);
          return agrt.tool(call.name, call.args, call.state, signal);
        }
        case "show":
          await raise("script.show", { buffer }, chat());
          return null;
        case "agent.say":
          await raise("script.say", parsed(LATER_ARGS.say, args));
          return null;
        case "agent.ask": {
          const { text } = parsed(LATER_ARGS.ask, args);
          await raise("script.ask", { text, buffer }, chat());
          return null;
        }
        case "agent.tool": {
          const { name, args: toolArgs } = parsed(LATER_ARGS.tool, args);
          const reply = awaitReply(id);
          await raise("script.tool", { id, name, args: toolArgs }, chat());
          return reply;
        }
        case "agent.image": {
          const { url } = parsed(LATER_ARGS.image, args);
          const reply = awaitReply(id);
          await raise("script.image", { id, url }, chat());
          return reply;
        }
        case "agent.prompt": {
          const { label, initial } = parsed(LATER_ARGS.prompt, args);
          const reply = awaitReply(id);
          await raise("script.prompt", { id, label, initial }, chat());
          return reply;
        }
        default:
          throw new Error(`there is no operation ${op}`);
      }
    },
    changed: changedSoon,
    failed: (buffer, where, error) => {
      void raise("script.failed", { buffer, where, error });
    },
  });

  /** Closes a buffer: stops its mode, forgets it, and shows notes where it
   * was shown. Notes stays open. */
  const closeBuffer = (state: AppState, name: string) => {
    if (
      name === NOTES ||
      name === state.outputBuffer ||
      name === state.auditBuffer ||
      name === state.promptBuffer
    )
      throw new Error(`${name} stays open`);
    bufferNamed(state, name, false);
    host.stopMode(name);
    noted.delete(name);
    delete state.buffers[name];
    delete state.seen[name];
    state.order = state.order.filter((other) => other !== name);
    for (const [session, other] of shown)
      if (other === name) shown.delete(session);
    markDirty();
  };

  /** Starts a buffer's mode from its code, and says how it went. */
  const startMode = (state: AppState, name: string): Promise<ScriptResult> => {
    noted.delete(name);
    const buffer = state.buffers[name];
    const code = buffer?.mode ? state.modes[buffer.mode] : undefined;
    if (buffer?.mode && code === undefined)
      return Promise.resolve({
        ok: false,
        error: `there is no mode ${buffer.mode}`,
        logs: [],
      });
    if (buffer !== undefined && Object.keys(buffer.keys).length > 0) {
      buffer.keys = {};
      markDirty();
    }
    if (code === undefined) {
      host.stopMode(name);
      return Promise.resolve({ ok: true, value: null, logs: [] });
    }
    return host.startMode(name, code);
  };

  /** The buffer a tool works on: the one named, the request's, or the one
   * the person sees. */
  const target = (
    state: AppState,
    name: string | undefined,
    sessionId: string | undefined,
    access: "read" | "write",
  ): [string, BufferRecord] => {
    const key =
      name ?? asks.get(sessionId)?.buffer ?? shownOf(state, sessionId);
    const buffer = sessionBuffer(state, promptStore, key, sessionId);
    if (access === "write") requireWritable(state, key);
    return [key, buffer];
  };

  /** Fetches an image in a task, keeps it and publishes it to the task's
   * chat; then raises `image.stored`. */
  const fetchImage = async (
    task: Pick<
      Task<AppState, undefined>,
      "runtime" | "progress" | "file" | "emit"
    >,
    url: string,
  ) => {
    const runtime = task.runtime;
    if (runtime === undefined)
      throw new Error("there is no runtime to fetch images with");
    task.progress(url);
    const result = await runtime.use("web_fetch", { url });
    if (result.isError) throw new Error(result.text);
    const image = result.images?.[0];
    if (image === undefined) throw new Error(`${url} is not an image`);
    const bytes = new Uint8Array(Buffer.from(image.data, "base64"));
    const size = imageSize(bytes);
    if (size === undefined)
      throw new Error(`${url} is not an image the buffer can show`);
    const path = store.put(bytes, image.mimeType);
    await task.file(path, bytes, image.mimeType);
    const info = { mimeType: image.mimeType, ...size, source: url };
    await task.emit("image.stored", { path, info });
    return { path, ...size };
  };

  const app = sceneApp({
    title: "Buf",
    onToolCall: recordCall,
    description:
      "A coding agent with a Vim editor, shared review buffers and a project shell.",
    html: String(scene),
    assets: { [CODEMIRROR_PATH]: options.codemirror },

    state: {
      session: (): Session => ({}),
      app: {
        load: () => {
          live = load(stateFile, system);
          if (Object.keys(live.prompts).length > 0) {
            promptStore.seed(live.prompts);
            live.prompts = {};
          }
          dirty = true;
          return live;
        },
        save: (state) => {
          if (!dirty) return;
          save(stateFile, state);
          dirty = false;
        },
      },
    },

    views: {
      prompt: {
        of: ({ app: state, sessionId }) => {
          const { text, version } = sessionBuffer(
            state,
            promptStore,
            state.promptBuffer,
            sessionId,
          ).doc;
          return { name: state.promptBuffer, text, version };
        },
      },
      reply: {
        of: ({ app, session }) =>
          session?.reply && Object.hasOwn(app.buffers, session.reply.buffer)
            ? session.reply
            : null,
      },
      buffers: {
        of: ({ app: state }) =>
          state.order.map((name) => ({
            name,
            title: state.buffers[name]?.title || name,
            permanent:
              name === NOTES ||
              name === state.outputBuffer ||
              name === state.auditBuffer ||
              name === state.promptBuffer,
            audit: name === state.auditBuffer,
            output: name === state.outputBuffer,
            prompt: name === state.promptBuffer,
            mode: state.buffers[name]?.mode ?? null,
          })),
      },
      // One slot per buffer (`doc:<name>`), so an edit or audit line only
      // sends that buffer's recent changes, spans and keys. The scene picks
      // the tab it shows by itself, so a tab changes at once, even during a
      // turn (Portal takes no scene input then).
      doc: {
        family: true,
        of: ({ app: state }) =>
          Object.fromEntries(
            state.order.flatMap((name) => {
              const buffer = state.buffers[name];
              if (buffer === undefined) return [];
              flushDocBatch(buffer.doc);
              return [
                [
                  name,
                  {
                    syntax: buffer.syntax,
                    readOnly: buffer.readOnly,
                    mode: buffer.mode,
                    keys: buffer.keys,
                    version: buffer.doc.version,
                    // The text's length: a scene that builds a buffer
                    // from its changes checks it (a buffer can start
                    // with text, at version 0).
                    length: buffer.doc.text.length,
                    updates: buffer.doc.updates.slice(-UPDATES_IN_VIEW),
                    spans: buffer.spans,
                  },
                ],
              ];
            }),
          ),
      },
      images: {
        of: ({ app: state }) =>
          Object.fromEntries(
            Object.entries(state.images).map(([path, info]) => [
              path,
              { width: info.width, height: info.height },
            ]),
          ),
      },
    },

    events: (on) => ({
      // ── The scene ───────────────────────────────────────────────────
      ready: on({
        description: "The scene opened: remembers this chat as the latest.",
        run: ({ sessionId }) => {
          lastSession = sessionId ?? lastSession;
          return null;
        },
      }),
      "buffer.load": on({
        description: "A buffer's whole text and version.",
        args: Type.Object({ buffer: Type.String() }),
        run: ({ args, app: state, sessionId }) => {
          const buffer = sessionBuffer(
            state,
            promptStore,
            args.buffer,
            sessionId,
          );
          return { text: buffer.doc.text, version: buffer.doc.version };
        },
      }),
      "buffer.push": on({
        description:
          "Changes a scene made at `version`. Refused (ok: false) when the buffer has moved on.",
        args: Type.Object({
          buffer: Type.String(),
          version: Type.Integer({ minimum: 0 }),
          updates: Type.Array(Update, { minItems: 1 }),
        }),
        run: ({ args, app: state, sessionId }) => {
          const buffer = bufferNamed(state, args.buffer, false);
          requireWritable(state, args.buffer);
          seenOnScreen(sessionId, args.buffer);
          const ok = pushToBuffer(buffer, args.version, args.updates);
          if (ok) markDirty();
          return {
            ok,
            version: buffer.doc.version,
          };
        },
      }),
      "buffer.new": on({
        description: "Create a named scratch buffer or the next numbered page.",
        args: Type.Union([
          Type.Null(),
          Type.Object({ name: Type.Optional(BufferName) }),
        ]),
        run: ({ args, app: state, sessionId }) => {
          let n = 1;
          while (Object.hasOwn(state.buffers, `page-${n}`)) n += 1;
          const name = args?.name ?? `page-${n}`;
          if (name in state.buffers)
            throw new Error(`Buffer name unavailable: ${name}`);
          state.buffers[name] = newBuffer({ title: name });
          state.order.push(name);
          markDirty();
          seenOnScreen(sessionId, name);
          return name;
        },
      }),
      "buffer.close.tab": on({
        description: "Close a scratch tab and remove its buffer and mode.",
        args: Type.Object({ buffer: Type.String() }),
        run: ({ args, app: state }) => {
          closeBuffer(state, args.buffer);
          return null;
        },
      }),
      "buffer.comment": on({
        description:
          "Attach a review comment to the selected text at this version.",
        args: Type.Object({
          buffer: Type.String(),
          version: Type.Integer({ minimum: 0 }),
          from: Type.Integer({ minimum: 0 }),
          to: Type.Integer({ minimum: 1 }),
          text: Type.String({ minLength: 1, maxLength: 4000 }),
        }),
        run: ({ args, app: state, sessionId }) => {
          const buffer = bufferNamed(state, args.buffer, false);
          requireWritable(state, args.buffer);
          if (args.version !== buffer.doc.version)
            throw new Error("The selection changed. Select the text again.");
          const comment = args.text.trim();
          if (!comment) throw new Error("Enter a comment.");
          const id = addSpan(buffer, args.from, args.to, { comment });
          markDirty();
          seenOnScreen(sessionId, args.buffer);
          return id;
        },
      }),
      "buffer.ask": on({
        description:
          "Cmd-Enter: a turn on the selection [from, to) of a buffer, or the paragraph at `from` when it is empty.",
        args: Type.Object({
          buffer: Type.String(),
          version: Type.Integer({ minimum: 0 }),
          from: Type.Integer({ minimum: 0 }),
          to: Type.Integer({ minimum: 0 }),
        }),
        run: async ({ args, app: state, sessionId }, loop) => {
          const buffer = sessionBuffer(
            state,
            promptStore,
            args.buffer,
            sessionId,
          );
          seenOnScreen(sessionId, args.buffer);
          if (args.version !== buffer.doc.version)
            throw new Error("the scene is behind the buffer");
          const text = buffer.doc.text;
          if (args.to > text.length || args.from > args.to)
            throw new Error("the request is outside the buffer");
          const selected = args.from < args.to;
          const range = selected
            ? { from: args.from, to: args.to }
            : paragraphAt(text, args.from);
          const refs = references(
            state,
            promptStore,
            text.slice(range.from, range.to),
            sessionId,
          );
          asks.set(sessionId, { buffer: args.buffer, end: range.to });
          const routed = await route(
            loop,
            text.slice(range.from, range.to),
            `Buffer: ${buffer.title || args.buffer}`,
          );
          loop.cue("routed", { model: routed.model, why: routed.why });
          loop.turn(
            requestText({
              buffer: args.buffer,
              request: routed.text,
              firstLine: lineOf(text, range.from),
              lastLine: lineOf(text, range.to),
              selected,
              changes:
                args.buffer === state.promptBuffer
                  ? ""
                  : diffText(state.seen[args.buffer] ?? "", text),
            }) + refs,
            { model: routed.model },
          );
          return null;
        },
      }),
      "buffer.command": on({
        description:
          "A key or a click in a buffer: runs a command of its mode at `pos`. No model call.",
        args: Type.Object({
          buffer: Type.String(),
          command: Type.String({ minLength: 1 }),
          pos: Type.Integer({ minimum: 0 }),
        }),
        run: ({ args, app: state, sessionId }) => {
          const buffer = bufferNamed(state, args.buffer, false);
          seenOnScreen(sessionId, args.buffer);
          const text = buffer.doc.text;
          const pos = Math.min(args.pos, text.length);
          const span = spanAt(buffer, pos);
          const context: JsonObject = {
            pos,
            line: toJson(lineAt(text, pos)),
            span:
              span === undefined
                ? null
                : {
                    from: span.from,
                    to: span.to,
                    text: text.slice(span.from, span.to),
                    data: span.props.data ?? null,
                  },
          };
          // The command runs in the mode's worker; this event does not wait.
          void host
            .command(args.buffer, args.command, context)
            .then((error) => {
              if (error !== undefined)
                void raise("script.failed", {
                  buffer: args.buffer,
                  where: `command ${args.command}`,
                  error,
                });
            });
          return null;
        },
      }),
      minibuffer: on({
        description:
          "A line in the minibuffer: a turn. `buffer` is the one on screen.",
        args: Type.Object({
          text: Type.String({ minLength: 1 }),
          buffer: Type.Optional(Type.String()),
        }),
        run: async ({ args, app: state, sessionId }, loop) => {
          lastSession = sessionId ?? lastSession;
          if (args.buffer !== undefined && state.buffers[args.buffer])
            seenOnScreen(sessionId, args.buffer);
          asks.delete(sessionId);
          const refs = references(state, promptStore, args.text, sessionId);
          const name = shownOf(state, sessionId);
          const routed = await route(
            loop,
            args.text,
            `Buffer on screen: ${state.buffers[name]?.title || name}`,
          );
          loop.cue("routed", { model: routed.model, why: routed.why });
          loop.turn(minibufferText(routed.text, name) + refs, {
            model: routed.model,
          });
          return null;
        },
      }),
      "minibuffer.answer": on({
        description:
          "The person's answer to a mode's question (agent.prompt); null when they cancelled.",
        args: Type.Object({
          id: Type.String(),
          text: Type.Union([Type.String(), Type.Null()]),
        }),
        run: ({ args }) => {
          settle(args.id, args.text);
          return null;
        },
      }),
      "image.show": on({
        description:
          "A scene draws an image: publishes it to this chat when the agent keeps it.",
        args: Type.Object({ path: Type.String() }),
        run: async ({ args }, loop) => {
          if (args.path.startsWith("uploads/")) return true;
          const bytes = store.get(args.path);
          const type = imageType(args.path);
          if (bytes === undefined || type === undefined) return false;
          await loop.file(args.path, bytes, type);
          return true;
        },
      }),

      // ── The model's tools ───────────────────────────────────────────
      "buffer.read": on({
        description:
          "A buffer as it is now: its text, then its spans with more than a style. Default: the request's buffer, or the one the person sees.",
        args: Type.Object({ buffer: Type.Optional(Type.String()) }),
        run: ({ args, app: state, sessionId }) => {
          const [name, buffer] = target(state, args.buffer, sessionId, "read");
          return `${name}${buffer.mode ? ` (mode ${buffer.mode})` : ""}\n\n${describe(buffer)}`;
        },
      }),
      "buffer.answer": on({
        description:
          "Writes and shows your answer in the requested tab, beneath its Ctrl-Enter request or at the end of the tab.",
        args: Type.Object({
          text: Type.String({ minLength: 1 }),
          buffer: Type.Optional(BufferName),
        }),
        run: ({ args, app: state, sessionId, session }) => {
          const [name, buffer] = target(state, args.buffer, sessionId, "write");
          const ask = asks.get(sessionId);
          const at =
            ask?.buffer === name
              ? insertParagraph(buffer, ask.end, args.text)
              : appendParagraph(buffer, args.text);
          markDirty();
          if (ask?.buffer === name) ask.end = at + args.text.trim().length;
          if (session)
            session.presented = {
              buffer: name,
              version: buffer.doc.version,
              from: at,
            };
          return edited(buffer.doc.text, at, args.text.trim().length);
        },
      }),
      "buffer.replace": on({
        description:
          "Replaces `find`, which must be in the buffer exactly once, with `replace`.",
        args: Type.Object({
          find: Type.String({ minLength: 1 }),
          replace: Type.String(),
          buffer: Type.Optional(Type.String()),
        }),
        run: ({ args, app: state, sessionId }) => {
          const [name, buffer] = target(state, args.buffer, sessionId, "write");
          const { from, to } = findOnce(buffer.doc.text, args.find);
          edit(buffer, from, to, args.replace);
          markDirty();
          const ask = asks.get(sessionId);
          if (ask !== undefined && ask.buffer === name && ask.end >= to)
            ask.end += args.replace.length - (to - from);
          return edited(buffer.doc.text, from, args.replace.length);
        },
      }),
      "buffer.insert": on({
        description:
          "Inserts `text` right after `after`, which must be in the buffer exactly once. Start `text` with \\n\\n for a new paragraph.",
        args: Type.Object({
          after: Type.String({ minLength: 1 }),
          text: Type.String({ minLength: 1 }),
          buffer: Type.Optional(Type.String()),
        }),
        run: ({ args, app: state, sessionId }) => {
          const [name, buffer] = target(state, args.buffer, sessionId, "write");
          const { to } = findOnce(buffer.doc.text, args.after);
          edit(buffer, to, to, args.text);
          markDirty();
          const ask = asks.get(sessionId);
          if (ask !== undefined && ask.buffer === name && ask.end >= to)
            ask.end += args.text.length;
          return edited(buffer.doc.text, to, args.text.length);
        },
      }),
      "buffer.append": on({
        description: "Adds `text` as a new paragraph at the end of a buffer.",
        args: Type.Object({
          text: Type.String({ minLength: 1 }),
          buffer: Type.Optional(Type.String()),
        }),
        run: ({ args, app: state, sessionId }) => {
          const [, buffer] = target(state, args.buffer, sessionId, "write");
          const at = appendParagraph(buffer, args.text);
          markDirty();
          return edited(buffer.doc.text, at, args.text.trim().length);
        },
      }),
      "buffer.open": on({
        description:
          "Opens a buffer (made when it is not there) and shows it to the person. With `mode`, a mode written with mode_write runs it; the result says how its start went. `text` is a new buffer's first text.",
        args: Type.Object({
          name: BufferName,
          title: Type.Optional(Type.String({ maxLength: 80 })),
          syntax: Type.Optional(
            Type.Union([Type.Literal("markdown"), Type.Literal("plain")]),
          ),
          text: Type.Optional(Type.String()),
          mode: Type.Optional(Type.String({ minLength: 1 })),
        }),
        run: async ({ args, app: state, sessionId, session, origin }, loop) => {
          if (args.mode !== undefined && state.modes[args.mode] === undefined)
            throw new Error(
              `there is no mode ${args.mode}: write it with mode_write first`,
            );
          const made = state.buffers[args.name] === undefined;
          if (Object.keys(args).some((key) => key !== "name"))
            requireWritable(state, args.name);
          const buffer = bufferNamed(state, args.name, true);
          if (made && args.text) edit(buffer, 0, 0, args.text);
          if (args.title !== undefined) buffer.title = args.title;
          if (args.syntax !== undefined) buffer.syntax = args.syntax;
          if (
            made ||
            args.title !== undefined ||
            args.syntax !== undefined ||
            args.mode !== undefined
          )
            markDirty();
          if (sessionId !== undefined) {
            shown.set(sessionId, args.name);
            if (session && (origin === "tool" || origin === "shell"))
              session.presented = {
                buffer: args.name,
                version: buffer.doc.version,
              };
            loop.cue("show", { buffer: args.name });
          }
          if (args.mode === undefined)
            return { name: args.name, made, mode: buffer.mode };
          buffer.mode = args.mode;
          const started = await startMode(state, args.name);
          return toJson({
            name: args.name,
            made,
            mode: args.mode,
            start: resultForModel(started),
          });
        },
      }),
      "buffer.close": on({
        description:
          "Closes a scratch buffer and stops its mode. Notes and the output tab stay open.",
        args: Type.Object({ name: Type.String() }),
        run: ({ args, app: state }) => {
          closeBuffer(state, args.name);
          return null;
        },
      }),
      "mode.write": on({
        description:
          "Saves a mode's code (the body of an async function of buf and agent), and starts it again in every buffer that has the mode. The result says how each start went.",
        args: Type.Object({
          name: Type.String({ minLength: 1, maxLength: 40 }),
          code: Type.String({ minLength: 1 }),
        }),
        run: async ({ args, app: state }) => {
          state.modes[args.name] = args.code;
          markDirty();
          const users = state.order.filter(
            (name) => state.buffers[name]?.mode === args.name,
          );
          if (users.length === 0)
            return `Saved. Open a buffer with mode "${args.name}" to run it.`;
          const starts: JsonObject = {};
          for (const name of users)
            starts[name] = resultForModel(await startMode(state, name));
          return starts;
        },
      }),
      "mode.read": on({
        description: "A mode's code.",
        args: Type.Object({ name: Type.String() }),
        run: ({ args, app: state }) => {
          const code = state.modes[args.name];
          if (code === undefined)
            throw new Error(
              `there is no mode ${args.name}; there are: ${Object.keys(state.modes).join(", ")}`,
            );
          return code;
        },
      }),
      "script.run": on({
        description:
          "Runs a one-shot async script over a buffer and returns its value and logs. It cannot wait for agent.tool, agent.image or agent.prompt." +
          (options.agrt
            ? " Use agrt.tools() and agrt.tool(name, args, state?) for runtime calls in this script."
            : ""),
        args: Type.Object({
          code: Type.String({ minLength: 1 }),
          buffer: Type.Optional(Type.String()),
        }),
        run: async ({ args, app: state, sessionId }) => {
          const [name] = target(state, args.buffer, sessionId, "read");
          return resultForModel(await host.run(name, args.code, sessionId));
        },
      }),
      "image.fetch": on({
        description:
          "For a Markdown buffer: fetches an image (PNG, JPEG, GIF or WebP) in the background and places it on a line of its own, under `after` when given (text that is in the buffer once), else under the request. `width` is a percentage of the buffer's width.",
        args: Type.Object({
          url: Type.String({ pattern: "^https?://" }),
          alt: Type.String({ description: "What the image shows." }),
          width: Type.Optional(Type.Integer({ minimum: 5, maximum: 100 })),
          after: Type.Optional(Type.String({ minLength: 1 })),
          buffer: Type.Optional(Type.String()),
        }),
        run: ({ args, app: state, sessionId }, loop) => {
          const [name, buffer] = target(state, args.buffer, sessionId, "write");
          const ask = asks.get(sessionId);
          const after =
            args.after ??
            (ask === undefined || ask.buffer !== name
              ? undefined
              : buffer.doc.text.slice(
                  paragraphAt(buffer.doc.text, ask.end).from,
                  ask.end,
                ));
          loop.task(`Fetching ${args.alt || "an image"}`, async (task) => {
            const { path } = await fetchImage(task, args.url);
            await task.emit("image.add", {
              buffer: name,
              path,
              alt: args.alt,
              width: args.width ?? 60,
              after: after ?? null,
            });
          });
          return "Fetching the image; it appears in the buffer when it arrives.";
        },
      }),

      // ── Internal ────────────────────────────────────────────────────
      "image.stored": on({
        internal: true,
        args: Type.Object({ path: Type.String(), info: ImageInfo }),
        run: ({ args, app: state }) => {
          if (!isImagePath(args.path)) throw new Error("not an image path");
          state.images[args.path] = args.info;
          markDirty();
          return null;
        },
      }),
      "image.add": on({
        internal: true,
        args: Type.Object({
          buffer: Type.String(),
          path: Type.String(),
          alt: Type.String(),
          width: Type.Integer({ minimum: 5, maximum: 100 }),
          after: Type.Union([Type.String(), Type.Null()]),
        }),
        run: ({ args, app: state }) => {
          const buffer = state.buffers[args.buffer];
          if (buffer === undefined) return null;
          requireWritable(state, args.buffer);
          const line = imageLine(args.path, args.alt, args.width);
          // The text it goes under may have changed since: then at the end.
          let under: number | undefined;
          if (args.after !== null) {
            try {
              under = paragraphAt(
                buffer.doc.text,
                findOnce(buffer.doc.text, args.after).to,
              ).to;
            } catch {
              under = undefined;
            }
          }
          if (under === undefined) appendParagraph(buffer, line);
          else insertParagraph(buffer, under, line);
          markDirty();
          return null;
        },
      }),
      // A script changed the state directly: this event has the loop send
      // the views and save.
      "script.changed": on({
        internal: true,
        run: () => {
          changedQueued = false;
          return null;
        },
      }),
      "script.show": on({
        internal: true,
        args: Type.Object({ buffer: Type.String() }),
        run: ({ args, app: state, sessionId }, loop) => {
          if (
            sessionId === undefined ||
            state.buffers[args.buffer] === undefined
          )
            return null;
          shown.set(sessionId, args.buffer);
          loop.cue("show", { buffer: args.buffer });
          return null;
        },
      }),
      "script.failed": on({
        internal: true,
        args: Type.Object({
          buffer: Type.String(),
          where: Type.String(),
          error: Type.String(),
        }),
        run: ({ args }, loop) => {
          const first = args.error.split("\n")[0] ?? args.error;
          loop.cue(
            "error",
            { text: `${args.buffer}: ${first}` },
            { to: "all" },
          );
          // The scene counts repeats; the model hears of a failure once.
          const failure = `${args.where}\n${args.error}`;
          if (noted.get(args.buffer) === failure) return null;
          noted.set(args.buffer, failure);
          loop.note(
            `The mode of ${args.buffer} failed in ${args.where}: ${args.error.slice(0, 1500)} (The same failure again is not noted.)`,
            { to: "all" },
          );
          return null;
        },
      }),
      "script.say": on({
        internal: true,
        args: LATER_ARGS.say,
        run: ({ args }, loop) => {
          loop.cue("say", { text: args.text }, { to: "all" });
          return null;
        },
      }),
      "script.ask": on({
        internal: true,
        args: Type.Object({ text: Type.String(), buffer: Type.String() }),
        run: async ({ args, sessionId }, loop) => {
          asks.delete(sessionId);
          const routed = await route(
            loop,
            args.text,
            `A mode's request, from the buffer ${args.buffer}`,
          );
          loop.cue("routed", { model: routed.model, why: routed.why });
          loop.turn(`The mode of ${args.buffer} asks you:\n\n${routed.text}`, {
            model: routed.model,
          });
          return null;
        },
      }),
      "script.prompt": on({
        internal: true,
        args: Type.Object({
          id: Type.String(),
          label: Type.String(),
          initial: Type.String(),
        }),
        run: ({ args }, loop) => {
          loop.cue("prompt", args);
          return null;
        },
      }),
      "script.tool": on({
        internal: true,
        args: Type.Object({
          id: Type.String(),
          name: Type.String(),
          args: Type.Record(Type.String(), JsonData),
        }),
        run: ({ args }, loop) => {
          loop.task(`A mode uses ${args.name}`, async (task) => {
            try {
              const runtime = task.runtime;
              if (runtime === undefined)
                throw new Error("there is no runtime here");
              const result = await runtime.use(args.name, args.args);
              settle(args.id, toJson(result));
            } catch (error) {
              settle(
                args.id,
                null,
                error instanceof Error ? error.message : String(error),
              );
            }
          });
          return null;
        },
      }),
      "script.image": on({
        internal: true,
        args: Type.Object({ id: Type.String(), url: Type.String() }),
        run: ({ args }, loop) => {
          loop.task("A mode fetches an image", async (task) => {
            try {
              settle(args.id, toJson(await fetchImage(task, args.url)));
            } catch (error) {
              settle(
                args.id,
                null,
                error instanceof Error ? error.message : String(error),
              );
            }
          });
          return null;
        },
      }),

      // ── The end of a turn ───────────────────────────────────────────
      "turn.end": on({
        internal: true,
        args: Type.Object({
          turnId: Type.String(),
          text: Type.String(),
          stopReason: Type.String(),
        }),
        run: ({ args, app: state, sessionId, session }) => {
          const text =
            args.text.trim() ||
            (args.stopReason === "failed"
              ? "The coding turn failed. See chat for the error."
              : "");
          if (text) {
            const output = bufferNamed(state, state.outputBuffer, false);
            const from = appendParagraph(output, text);
            markDirty();
            const presented = session?.presented;
            const location =
              presented && Object.hasOwn(state.buffers, presented.buffer)
                ? presented
                : {
                    buffer: state.outputBuffer,
                    version: output.doc.version,
                    from,
                  };
            if (session) session.reply = { ...location, turnId: args.turnId };
            seenOnScreen(sessionId, location.buffer);
          }
          if (session) delete session.presented;
          asks.delete(sessionId);
          for (const name of state.order) {
            if (name === state.auditBuffer || name === state.promptBuffer)
              continue;
            const buffer = state.buffers[name];
            if (buffer !== undefined && state.seen[name] !== buffer.doc.text) {
              state.seen[name] = buffer.doc.text;
              markDirty();
            }
          }
          return null;
        },
      }),
    }),

    prompt: async ({ text, app: state, sessionId }, loop) => {
      lastSession = sessionId ?? lastSession;
      asks.delete(sessionId);
      const refs = references(state, promptStore, text, sessionId);
      const name = shownOf(state, sessionId);
      const routed = await route(
        loop,
        text,
        `Buffer on screen: ${state.buffers[name]?.title || name}`,
      );
      loop.cue("routed", { model: routed.model, why: routed.why });
      loop.turn(routed.text + refs, { model: routed.model });
      return undefined;
    },

    turns: {
      model: "default",
      system,
      onRequest(request) {
        if (!live) return;
        promptStore.set(request.sessionId, fullPrompt(request));
        changedSoon();
      },
      context: ({ app: state, sessionId }) => {
        const name = shownOf(state, sessionId);
        return buffersContext({
          list: state.order.map((key) => ({
            name: key,
            title: state.buffers[key]?.title ?? key,
            mode: state.buffers[key]?.mode ?? null,
          })),
          modes: Object.keys(state.modes),
          shown: name,
          shownText:
            name === state.promptBuffer
              ? "Showing the latest model request."
              : describe(bufferNamed(state, name, false)),
        });
      },
      tools: [
        "buffer.read",
        "buffer.answer",
        "buffer.replace",
        "buffer.insert",
        "buffer.append",
        "buffer.open",
        "buffer.close",
        "mode.write",
        "mode.read",
        "script.run",
        "image.fetch",
      ],
      runtime: true,
      // bash and bash_background, where the host allows a shell (a sandbox).
      shell: true,
      maxRounds: 40,
    },
  });

  return {
    app,
    host,
    /** Connects the scripts to the running loop, and starts every
     * buffer's mode. Call it once the loop has loaded the state. */
    async start(running: Dispatcher): Promise<void> {
      loop = running;
      const state = live;
      if (state === undefined) throw new Error("the loop has not started");
      await Promise.all(
        state.order
          .filter((name) => state.buffers[name]?.mode)
          .map(async (name) => {
            const started = await startMode(state, name);
            if (!started.ok)
              console.error(
                `buffer: the mode of ${name} failed: ${started.error}`,
              );
          }),
      );
      changedSoon();
    },
    stop(): void {
      host.stopAll();
    },
  };
}
