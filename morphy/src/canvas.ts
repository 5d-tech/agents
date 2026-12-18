// morphy's canvas: one scene per session that morphy keeps changing.
//
// The canvas is installed in the opening turn, before the person says
// anything, so they approve it once. After that, morphy draws on it with
// typed tools (`screen`, `patch`, `toast`) that send `ui` operations
// (ui-ops.ts) as custom events. The server keeps a copy of the screen
// (screen.ts): a patch to an element that does not exist is refused before
// it is sent, and every model request carries a short outline of the
// screen, so the model can patch by id instead of redrawing. Each screen is
// also saved (saved.ts), to be opened again later, in this chat or, when
// the host shares state across chats, in another.
// A chat begun on an older morphy keeps its older canvas until the next
// change, which installs this build's canvas and draws the screen on it.
// With a designer (designer.ts), the model has `draw` in place of `screen`:
// it sends a brief, the designer writes the screen while the model replies,
// and the turn ends once the screen is on the canvas.

import { createHash } from "node:crypto";
import { isRecord, readString } from "@5d-tech/agent-core";
import { Type } from "@earendil-works/pi-ai";
import {
  type AgentToolResult,
  defineTool,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { PiSessionRequest, SceneSlot } from "@portal-protocol/core/pi";
import {
  type AgentEvent,
  type ContentBlock,
  type CustomCommand,
  type CustomTurnContext,
  type JsonObject,
  type JsonValue,
  parseJsonText,
  sceneInputText,
  type TurnOutputContext,
  textBlock,
} from "@portal-protocol/core/v1";
import { isPlaceholder, withoutScreenMarkup } from "./context.ts";
import type { Designer, DesignFrame, DesignPart } from "./designer.ts";
import { parseFieldState } from "./fields.ts";
import {
  findImagesTool,
  IMAGE_FOLDER,
  type ImageFetcher,
  imageIdOf,
  pageImagesTool,
  prepareImages,
  publishedImages,
  withImageUrls,
} from "./images.ts";
import {
  LIBRARY_EVENT,
  type Libraries,
  type LibraryChunk,
  librariesUsed,
  libraryChunks,
  sentLibraries,
} from "./libraries.ts";
import type { ScreenStore } from "./saved.ts";
import { Screen, screenFromHistory, withRegionIds } from "./screen.ts";
import {
  attributeRefusal,
  LAYOUTS,
  MOODS,
  PATTERNS,
  parseUiOp,
  TARGET_ID,
  UI_EVENT,
  type UiOp,
} from "./ui-ops.ts";

/** What the canvas is built from. */
export type CanvasSource = {
  /** The built canvas document (dist/canvas.html). */
  html: string;
  /** Prompts the canvas offers before the first message. */
  suggestions: string[];
  /** Libraries canvas scripts can load with `morphy.use(name)`. */
  libraries: Libraries;
  /** Where screens are saved for the person; none when there is no state
   * folder. */
  screens?: ScreenStore;
  /** Writes screens from the model's briefs; without it, the model writes
   * them itself with `screen`. */
  designer?: Designer;
};

/** How many saved screens the canvas offers before the first message. */
const WELCOME_SAVED = 6;

/** The largest `ui` event the tools send; the protocol allows 64 KiB of
 * serialized JSON per custom event. */
const MAX_EVENT_BYTES = 60_000;
/** After this many operations, the tools also send the whole screen, so a
 * client that reopens the session replays less. */
const SNAPSHOT_EVERY = 25;

/** The input names the canvas sends. */
const SAY = "say";
const ACTION = "action";

/** Installs the canvas in this turn, offering the person's most recent
 * saved screens. Returns its scene id. */
export async function installCanvas(
  ctx: TurnOutputContext,
  source: CanvasSource,
): Promise<string> {
  const saved = (await source.screens?.recent(WELCOME_SAVED)) ?? [];
  const sceneId = ctx.newSceneId();
  ctx.setScene({
    sceneId,
    title: "morphy",
    html: source.html,
    // The images morphy publishes (images.ts), read as files/images/….
    fileAccess: [IMAGE_FOLDER],
    initialState: {
      suggestions: source.suggestions,
      saved: saved.slice(0, WELCOME_SAVED).map((screen) => screen.title),
    },
  });
  return sceneId;
}

/**
 * What the canvas's input reads as to the model. Text typed in the canvas is
 * the person's own words; a button press is described as an action.
 */
export function canvasInput(input: CustomCommand): ContentBlock[] {
  const data = isRecord(input.data) ? input.data : {};
  if (input.name === SAY) {
    const text = readString(data.text)?.trim();
    if (text) return [textBlock(text)];
  }
  if (input.name === ACTION) {
    const action = readString(data.action) ?? "unnamed";
    const details = { ...data };
    delete details.action;
    return [
      textBlock(
        `The person used \`${action}\` on the canvas${
          Object.keys(details).length > 0
            ? `, with ${JSON.stringify(details)}`
            : ""
        }. Answer on the canvas.`,
      ),
    ];
  }
  return [textBlock(sceneInputText(input.sceneId, input.name, input.data))];
}

/** A tool result with one line of text for the model. */
function said(text: string): AgentToolResult<undefined> {
  return { content: [{ type: "text", text }], details: undefined };
}

const CANVAS_CLOSED =
  "The canvas is not open: the person declined it or it was removed. Answer in the chat, with show_html for visuals, or call open_canvas if the person asks for the canvas.";

/** The canvas's state in a checkpoint: the scene it belongs to, the
 * version of the canvas installed there, its screen, the images the session
 * has published (their paths), and the libraries that canvas had been
 * sent. */
type CanvasState = {
  sceneId: string | undefined;
  version: string | undefined;
  screen: Screen;
  images: string[];
  libraries: string[];
};

function canvasStateFrom(
  harness: JsonValue | undefined,
): CanvasState | undefined {
  if (!isRecord(harness) || !isRecord(harness.screen)) return undefined;
  const screen = parseUiOp({ ...harness.screen, op: "snapshot" });
  if (!screen || screen.op !== "snapshot") return undefined;
  const names = (value: JsonValue | undefined) =>
    Array.isArray(value)
      ? value.flatMap((item) => {
          const name = readString(item);
          return name ? [name] : [];
        })
      : [];
  return {
    sceneId: readString(harness.sceneId),
    version: readString(harness.canvas),
    screen: Screen.restore(screen.html, screen),
    images: names(harness.images),
    libraries: names(harness.libraries),
  };
}

/** A canvas document's version: a hash of its bytes. */
function versionOf(html: string): string {
  return createHash("sha256").update(html).digest("hex").slice(0, 16);
}

/** The version of the canvas installed as `sceneId`, from its `setScene`
 * in the log, or undefined when the log no longer has it. A canvas that
 * cannot read the image folder (from before images were session files)
 * has no version, so it counts as outdated. */
function installedVersion(
  history: readonly AgentEvent[],
  sceneId: string | undefined,
): string | undefined {
  for (const event of history) {
    const payload = event.payload;
    if (
      payload.type === "setScene" &&
      payload.sceneId === sceneId &&
      payload.html !== undefined
    )
      return payload.fileAccess?.includes(IMAGE_FOLDER)
        ? versionOf(payload.html)
        : undefined;
  }
  return undefined;
}

/** The canvas of each session, by its scene slot, for the input morphy
 * handles itself (morphy.ts). */
const canvases = new WeakMap<SceneSlot, Canvas>();

/** The canvas of the session that owns `slot`. */
export function canvasOf(slot: SceneSlot): Canvas | undefined {
  return canvases.get(slot);
}

/** The canvas of one session: its screen, its tools, and its outline. */
export class Canvas {
  readonly #slot: SceneSlot;
  readonly #source: CanvasSource;
  readonly #fetcher: ImageFetcher;
  #screen: Screen;
  #screenOf: string | undefined;
  /** Images this session has published, by id: their file paths. Any
   * canvas of the session can read them. */
  #images: Map<string, string>;
  /** Libraries sent to the installed canvas. */
  #libraries: Set<string>;
  /** True while the installed canvas is an older build than this agent's:
   * a chat begun on an earlier version keeps the canvas it was installed
   * with. The next change replaces it (`#upgrade`). */
  #outdated: boolean;
  /** The screen the designer is drawing, until the turn waits for it. */
  #drawing: Promise<void> | undefined;
  /** Why the last drawing failed, for the model. */
  #drawFailure: string | undefined;
  /** Whether this turn has a drawing, so a second one is refused. */
  #drewThisTurn = false;

  /** `checkpoint` is the newest checkpoint the session was rebuilt from:
   * the canvas starts from its state, then applies the events after it. */
  constructor(
    slot: SceneSlot,
    history: readonly AgentEvent[],
    source: CanvasSource,
    fetcher: ImageFetcher = fetch,
    checkpoint?: PiSessionRequest["checkpoint"],
  ) {
    this.#slot = slot;
    this.#source = source;
    this.#fetcher = fetcher;
    this.#screenOf = slot.sceneId;
    // A checkpoint's state counts only for the scene it was saved with;
    // without it, the whole log the session has is used.
    const restored = canvasStateFrom(checkpoint?.harness);
    const saved =
      restored && restored.sceneId === slot.sceneId ? restored : undefined;
    const events = saved && checkpoint ? checkpoint.after : history;
    this.#screen = screenFromHistory(events, slot.sceneId, saved?.screen);
    this.#images = new Map(
      (saved?.images ?? []).flatMap((path) => {
        const id = imageIdOf(path);
        return id ? [[id, path] as const] : [];
      }),
    );
    for (const [id, path] of publishedImages(events))
      this.#images.set(id, path);
    this.#libraries = new Set([
      ...(saved?.libraries ?? []),
      ...sentLibraries(events, slot.sceneId),
    ]);
    // A canvas whose version is not known (its installation is before a
    // checkpoint that did not record it) counts as outdated.
    const installed = installedVersion(history, slot.sceneId) ?? saved?.version;
    this.#outdated =
      slot.sceneId !== undefined && installed !== versionOf(source.html);
    canvases.set(slot, this);
  }

  /** What a checkpoint keeps of the canvas: the screen, the images the
   * session has published, and the libraries the installed canvas has. */
  checkpointState(): JsonObject {
    const screen = this.#current();
    const state: JsonObject = {
      canvas: this.#outdated ? "" : versionOf(this.#source.html),
      screen: { html: screen.html, ...screen.frame },
      images: [...this.#images.values()],
      libraries: [...this.#libraries],
    };
    if (this.#slot.sceneId) state.sceneId = this.#slot.sceneId;
    return state;
  }

  /**
   * Runs a `state` input's turn, without the model: puts the field values
   * the canvas sent into the screen and its saved copy, and records that as
   * a `save_state` tool call. Values read from another screen are refused.
   */
  async saveState(ctx: CustomTurnContext): Promise<void> {
    const state = parseFieldState(ctx.input.data);
    const screen = this.#current();
    const call = ctx.toolCall(
      "save_state",
      { screen: state?.screen ?? "", fields: state?.fields.length ?? 0 },
      "Saving your entries",
    );
    if (
      !state ||
      ctx.input.sceneId !== this.#slot.sceneId ||
      state.screen !== screen.frame.title
    ) {
      call.fail({ reason: "The values are not for the current screen." });
      return;
    }
    const applied = screen.applyFields(state.fields);
    try {
      await this.#source.screens?.save(screen.frame, screen.html);
    } catch (error) {
      call.fail({
        reason: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    call.complete({ applied });
  }

  /** The screen of the installed canvas; a new canvas starts empty. */
  #current(): Screen {
    if (this.#slot.sceneId !== this.#screenOf) {
      this.#screen = screenFromHistory([], undefined);
      this.#libraries = new Set();
      this.#screenOf = this.#slot.sceneId;
    }
    return this.#screen;
  }

  /**
   * Sends operations, after trying them on a copy of the screen, with the
   * images they use. Returns the image URLs that could not be loaded.
   * `failures` keeps the images that could not be loaded across the parts
   * of one drawing; `save: false` leaves a screen that is still being drawn
   * unsaved.
   */
  async #send(
    ops: UiOp[],
    options: { failures?: Map<string, string>; save?: boolean } = {},
  ): Promise<string[]> {
    const turn = this.#slot.activeTurn();
    if (!this.#slot.sceneId) throw new Error(CANVAS_CLOSED);
    if (this.#outdated) await this.#upgrade(turn, ops[0]?.op !== "screen");
    const sceneId = this.#slot.sceneId;
    if (ops.some((op) => "html" in op && isPlaceholder(op.html)))
      throw new Error(
        "That markup is the placeholder your earlier calls show in place of their markup, not HTML. Nothing was changed. Write the HTML itself.",
      );
    const missing = this.#current().copy().apply(ops);
    if (missing)
      throw new Error(
        `There is no element with id "${missing}" on the screen. Nothing was changed. Use an id from the outline, or draw a new screen.`,
      );
    const libraryChunksToSend = this.#librariesFor(ops);
    const prepared = await prepareImages(
      ops,
      this.#images,
      this.#fetcher,
      options.failures,
    );
    const next = this.#current().copy();
    next.apply(prepared.ops);
    const bytes = Buffer.byteLength(
      JSON.stringify({ ops: prepared.ops }),
      "utf8",
    );
    if (bytes > MAX_EVENT_BYTES)
      throw new Error(
        `This change is ${bytes} bytes; one change can be at most ${MAX_EVENT_BYTES}. Split it into several patches.`,
      );
    for (const chunk of libraryChunksToSend)
      turn.custom(sceneId, LIBRARY_EVENT, chunk);
    for (const name of new Set(libraryChunksToSend.map((c) => c.name)))
      this.#libraries.add(name);
    // Each image's fileAdded goes before the change that shows it, so the
    // canvas can read the file as soon as the <img> appears.
    await Promise.all(
      prepared.files.map((file) =>
        turn.publishFile(file.path, file.bytes, file.mimeType),
      ),
    );
    for (const file of prepared.files) this.#images.set(file.id, file.path);
    turn.custom(sceneId, UI_EVENT, { ops: prepared.ops });
    this.#screen = next;
    // A toast changes nothing on the screen; there is nothing to save.
    if (
      next.frame.title &&
      options.save !== false &&
      ops.some((op) => op.op !== "toast")
    )
      await this.#save(next);
    const snapshot: UiOp = { op: "snapshot", html: next.html, ...next.frame };
    if (
      next.opsSinceSnapshot >= SNAPSHOT_EVERY &&
      Buffer.byteLength(JSON.stringify({ ops: [snapshot] }), "utf8") <=
        MAX_EVENT_BYTES
    ) {
      turn.custom(sceneId, UI_EVENT, { ops: [snapshot] });
      next.apply([snapshot]);
    }
    return prepared.failed;
  }

  /** Waits for the screen the designer is drawing, so a change made after
   * `draw` applies to the new screen. */
  async #idle(): Promise<void> {
    await this.#drawing;
  }

  /** Has the designer write a screen from a brief and sends it as it
   * streams in: the screen so far every so often, or each element of a
   * change as soon as it is complete. Never throws: a failure is kept for
   * the model (see `extension`). */
  async #drawScreen(
    designer: Designer,
    brief: { title: string; brief: string },
    signal: AbortSignal,
  ): Promise<void> {
    const screen = this.#current();
    const current = screen.frame.title
      ? {
          title: screen.frame.title,
          pattern: screen.frame.pattern,
          html: withImageUrls(screen.html),
        }
      : undefined;
    const failures = new Map<string, string>();
    /** Elements of a change that could not be placed. */
    const unplaced: string[] = [];
    let started = false;
    let changed = 0;
    // Parts go out one at a time; a screen part waiting to go is replaced
    // by a newer one.
    let sending = Promise.resolve();
    let waiting: { frame: DesignFrame; html: string } | undefined;
    const sendScreen = async (
      part: { frame: DesignFrame; html: string },
      last: boolean,
    ) => {
      const html = withRegionIds(part.html);
      const op: UiOp = started
        ? { op: "part", html }
        : { op: "screen", title: brief.title, ...part.frame, html };
      started = true;
      return await this.#send([op], { failures, save: last });
    };
    let placed = 0;
    const sendChange = async (html: string) => {
      changed += 1;
      // A script or a style has no place to go; a change keeps the
      // screen's own.
      if (/^<(script|style)\b/iu.test(html)) return;
      const target =
        /^<[A-Za-z][\w:-]*\b[^>]*?\sid\s*=\s*["']([^"']+)["']/u.exec(html)?.[1];
      if (!target || !TARGET_ID.test(target)) {
        unplaced.push(`an element without an id (${html.slice(0, 40)}…)`);
        return;
      }
      try {
        await this.#send([{ op: "replace", target, html }], { failures });
        placed += 1;
      } catch (error) {
        console.error(
          `morphy: the designer's #${target} could not be placed: ${error instanceof Error ? error.message : String(error)}`,
        );
        unplaced.push(`#${target}`);
      }
    };
    const onPart = (part: DesignPart) => {
      if (part.kind === "change") {
        sending = sending.then(() => sendChange(part.html));
        return;
      }
      const idle = waiting === undefined;
      waiting = part;
      if (!idle) return;
      sending = sending.then(async () => {
        const next = waiting;
        waiting = undefined;
        if (!next || signal.aborted) return;
        // A part that fails is left out; the whole screen follows.
        await sendScreen(next, false).catch(() => []);
      });
    };
    try {
      const design = await designer.design(brief, current, signal, onPart);
      waiting = undefined;
      await sending;
      if (design.kind === "screen") {
        const { html, kind: _, ...frame } = design;
        const failed = await sendScreen({ frame, html }, true);
        if (failed.length > 0)
          console.error(
            `morphy: images on "${brief.title}" could not be loaded: ${failed.join(", ")}`,
          );
      } else {
        for (const html of design.elements.slice(changed))
          await sendChange(html);
        // Part of a change is still a change; none of it is a failure.
        if (unplaced.length > 0 && placed === 0)
          throw new Error(
            `the designer's change had no place for ${unplaced.join(", ")}`,
          );
        if (unplaced.length > 0)
          console.error(
            `morphy: part of the change to "${brief.title}" had no place: ${unplaced.join(", ")}`,
          );
      }
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`morphy: "${brief.title}" could not be drawn: ${reason}`);
      this.#drawFailure = `The screen "${brief.title}" could not be drawn: ${reason}. The canvas still shows the screen before it. Call draw again, or tell the person.`;
    }
  }

  /**
   * Installs this agent's canvas in place of an older one, and draws the
   * current screen on it again when `redraw` is set (a change that draws a
   * new screen does not need it). The person approves the new canvas; until
   * then, its events wait in the log.
   */
  async #upgrade(turn: TurnOutputContext, redraw: boolean): Promise<void> {
    const screen = this.#current();
    const sceneId = await installCanvas(turn, this.#source);
    this.#slot.sceneId = sceneId;
    this.#screenOf = sceneId;
    // The new canvas has no libraries yet; the screen keeps them by name,
    // and they are sent again with it. Images are session files: the new
    // canvas reads the same ones.
    this.#libraries = new Set();
    this.#outdated = false;
    if (redraw && screen.frame.title)
      await this.#send([
        { op: "screen", ...screen.frame, html: withImageUrls(screen.html) },
      ]);
  }

  /** Saves the screen for the person. The change is already on the canvas,
   * so a failed save is logged, not reported to the model as a failed
   * change: it would try the change again. */
  async #save(screen: Screen): Promise<void> {
    try {
      await this.#source.screens?.save(screen.frame, screen.html);
    } catch (error) {
      console.error(
        `morphy: saving "${screen.frame.title}" failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** The chunks of the libraries these operations use and the canvas does
   * not have yet. An unknown library is refused. */
  #librariesFor(ops: readonly UiOp[]): LibraryChunk[] {
    const chunks: LibraryChunk[] = [];
    for (const name of librariesUsed(ops)) {
      const source = this.#source.libraries.get(name);
      if (source === undefined)
        throw new Error(
          `There is no library "${name}". Nothing was changed. Available: ${[...this.#source.libraries.keys()].join(", ") || "none"}.`,
        );
      if (!this.#libraries.has(name))
        chunks.push(...libraryChunks(name, source));
    }
    return chunks;
  }

  /** The outline added to every model request while the canvas is open. */
  outline(): string | undefined {
    if (!this.#slot.sceneId) return undefined;
    return `<canvas_screen>\n${this.#current().outline()}\n</canvas_screen>`;
  }

  /** A Pi extension that shapes each model request: the markup of drawn
   * screens left out (context.ts), and the outline added at the end. Neither
   * is stored in the conversation, so the outline never goes stale there. */
  extension(): (pi: ExtensionAPI) => void {
    const screens = this.#source.screens;
    const path = (title: string) => screens?.pathOf(title);
    return (pi) => {
      // The turn ends once the designer's screen is on the canvas. If it
      // could not be drawn, the model hears why and answers once more.
      pi.on("agent_start", () => {
        this.#drewThisTurn = false;
      });
      pi.on("agent_before_settle", async () => {
        if (!this.#drawing) return undefined;
        await this.#drawing;
        this.#drawing = undefined;
        const failure = this.#drawFailure;
        this.#drawFailure = undefined;
        if (!failure) return undefined;
        // The model may draw again after it hears why.
        this.#drewThisTurn = false;
        return {
          entries: [
            {
              type: "custom_message",
              customType: "draw_failed",
              content: failure,
              display: false,
            },
          ],
          continue: true,
        };
      });
      pi.on("context", (event) => {
        const messages = withoutScreenMarkup(event.messages, path);
        const outline = this.outline();
        if (!outline) return { messages };
        return {
          messages: [
            ...messages,
            {
              role: "custom",
              customType: "canvas_screen",
              content: outline,
              display: false,
              timestamp: Date.now(),
            },
          ],
        };
      });
    };
  }

  /** The canvas tools. */
  tools(): ToolDefinition[] {
    const screen = defineTool({
      name: "screen",
      label: "Screen",
      description:
        "Show a new screen on the canvas: replaces everything on the stage. Choose the pattern that fits the content, and give regions ids so you can patch them later.",
      parameters: Type.Object({
        title: Type.String({ description: "A short name for the screen." }),
        pattern: Type.Union(
          PATTERNS.map((pattern) => Type.Literal(pattern)),
          { description: "The composition (see Patterns)." },
        ),
        mood: Type.Optional(
          Type.Union(
            MOODS.map((mood) => Type.Literal(mood)),
            { description: "Palette and typefaces. Default: default." },
          ),
        ),
        layout: Type.Optional(
          Type.Union(
            LAYOUTS.map((layout) => Type.Literal(layout)),
            {
              description:
                "column (default), wide, narrow, full (edge to edge), or bare (your own HTML, CSS and JS, without the design system).",
            },
          ),
        ),
        html: Type.String({ description: "The screen's markup." }),
      }),
      execute: async (_id, params) => {
        await this.#idle();
        const previous = this.#current().frame.pattern;
        const hadScreen = this.#current().frame.title !== "";
        const failed = await this.#send([
          {
            op: "screen",
            title: params.title,
            pattern: params.pattern,
            mood: params.mood ?? "default",
            layout: params.layout ?? "column",
            html: params.html,
          },
        ]);
        const repeated =
          hadScreen &&
          previous === params.pattern &&
          params.pattern !== "custom"
            ? ` The screen before this one was also "${params.pattern}"; choose a different pattern next time.`
            : "";
        return said(
          `The canvas shows "${params.title}".${repeated}${imageNote(failed)}`,
        );
      },
    });

    const draw = defineTool({
      name: "draw",
      label: "Draw",
      description:
        "Have the designer draw a screen on the canvas from your brief, or change the screen it shows. Returns at once; the screen appears a few seconds later, before the turn ends. Write your chat reply while it draws.",
      parameters: Type.Object({
        title: Type.String({
          description:
            "A short name for the screen. The same title as the current screen changes it.",
        }),
        brief: Type.String({
          description:
            "Everything the screen shows: the facts, numbers and names; each image's URL and credit; each link; what the buttons and fields do; the look. For a change, what changes. No HTML.",
        }),
      }),
      execute: async (_id, params) => {
        const designer = this.#source.designer;
        if (!designer) throw new Error("There is no designer; use screen.");
        if (!this.#slot.sceneId) throw new Error(CANVAS_CLOSED);
        if (this.#drewThisTurn)
          throw new Error(
            "The designer is already drawing this turn's screen; it appears before the turn ends. Reply to the person instead.",
          );
        this.#drewThisTurn = true;
        await this.#idle();
        this.#drawFailure = undefined;
        this.#drawing = this.#drawScreen(
          designer,
          params,
          this.#slot.activeTurn().signal,
        );
        return said(
          `The designer is drawing "${params.title}". Reply to the person now in a sentence or two; do not draw or patch it again in this turn.`,
        );
      },
    });

    const patch = defineTool({
      name: "patch",
      label: "Patch",
      description:
        "Change part of the current screen by element id: text (set its text, for a number or a label), attr (set one attribute such as class, style, value or checked; null removes it), fill (set its inside), replace (the element itself), append, prepend, or remove. Applied in order. Use the smallest change that does it.",
      parameters: Type.Object({
        ops: Type.Array(
          Type.Object({
            op: Type.Union([
              Type.Literal("text"),
              Type.Literal("attr"),
              Type.Literal("fill"),
              Type.Literal("replace"),
              Type.Literal("append"),
              Type.Literal("prepend"),
              Type.Literal("remove"),
            ]),
            target: Type.String({
              description: "An element id on the screen.",
            }),
            html: Type.Optional(Type.String()),
            text: Type.Optional(
              Type.String({ description: "For text: the new text." }),
            ),
            name: Type.Optional(
              Type.String({ description: "For attr: the attribute." }),
            ),
            value: Type.Optional(
              Type.Union([Type.String(), Type.Null()], {
                description: "For attr: its new value, or null to remove it.",
              }),
            ),
          }),
          { minItems: 1 },
        ),
      }),
      execute: async (_id, params) => {
        const ops = params.ops.map((op) => {
          if (!TARGET_ID.test(op.target))
            throw new Error(`"${op.target}" is not an element id.`);
          const parsed = parseUiOp(jsonOf(op));
          if (parsed) return parsed;
          if (op.op === "text")
            throw new Error(`The text of #${op.target} needs text.`);
          if (op.op === "attr")
            throw new Error(
              (op.name === undefined ? undefined : attributeRefusal(op.name)) ??
                `The attr of #${op.target} needs a name and a value (null removes it).`,
            );
          throw new Error(`The ${op.op} of #${op.target} needs html.`);
        });
        await this.#idle();
        const failed = await this.#send(ops);
        return said(
          `Patched ${ops.map((op) => ("target" in op ? `#${op.target}` : op.op)).join(", ")}.${imageNote(failed)}`,
        );
      },
    });

    const toast = defineTool({
      name: "toast",
      label: "Toast",
      description:
        "Show a short notice on the canvas that fades away, for example after an action.",
      parameters: Type.Object({
        text: Type.String(),
        tone: Type.Optional(
          Type.Union([
            Type.Literal("info"),
            Type.Literal("success"),
            Type.Literal("warning"),
          ]),
        ),
      }),
      execute: async (_id, params) => {
        await this.#idle();
        await this.#send([
          { op: "toast", text: params.text, tone: params.tone },
        ]);
        return said("Shown.");
      },
    });

    const openCanvas = defineTool({
      name: "open_canvas",
      label: "Open canvas",
      description:
        "Install the canvas again, after the person declined it or it was removed. The person must approve it. Only when they ask for it.",
      parameters: Type.Object({}),
      execute: async () => {
        if (this.#slot.sceneId) return said("The canvas is already open.");
        this.#slot.sceneId = await installCanvas(
          this.#slot.activeTurn(),
          this.#source,
        );
        return said(
          "The canvas is installed. It shows once the person approves it; draw the first screen now.",
        );
      },
    });

    const savedScreens = defineTool({
      name: "saved_screens",
      label: "Saved screens",
      description:
        "List the screens saved for this person, from this chat and earlier ones, the most recent first. Every screen you draw is saved under its title.",
      parameters: Type.Object({}),
      execute: async () => {
        const saved = (await this.#source.screens?.list()) ?? [];
        if (saved.length === 0) return said("No screens are saved yet.");
        return said(
          saved
            .map(
              (screen) =>
                `- "${screen.title}" (${screen.pattern}, saved ${screen.savedAt.slice(0, 10)})`,
            )
            .join("\n"),
        );
      },
    });

    const openScreen = defineTool({
      name: "open_screen",
      label: "Open screen",
      description:
        "Show a saved screen again, as it was last saved, by its title. Use it when the person asks for something they made before, then keep changing it with patch.",
      parameters: Type.Object({
        title: Type.String({ description: "The saved screen's title." }),
      }),
      execute: async (_id, params) => {
        const saved = await this.#source.screens?.load(params.title);
        if (!saved)
          throw new Error(
            `No screen is saved as "${params.title}". Call saved_screens for the titles.`,
          );
        await this.#idle();
        const failed = await this.#send([
          {
            op: "screen",
            title: saved.title,
            pattern: saved.pattern,
            mood: saved.mood,
            layout: saved.layout,
            html: withImageUrls(saved.html),
          },
        ]);
        return said(
          `The canvas shows "${saved.title}", saved ${saved.savedAt.slice(0, 10)}.${imageNote(failed)}`,
        );
      },
    });

    return [
      this.#source.designer ? draw : screen,
      patch,
      toast,
      openCanvas,
      savedScreens,
      openScreen,
      findImagesTool(this.#fetcher),
      pageImagesTool(this.#fetcher),
    ];
  }
}

/** What a tool says about images it could not load. */
function imageNote(failed: readonly string[]): string {
  if (failed.length === 0) return "";
  return ` ${failed.length} image${failed.length === 1 ? "" : "s"} could not be loaded and ${failed.length === 1 ? "is" : "are"} hidden: ${failed.join(", ")}. Leave ${failed.length === 1 ? "it" : "them"} hidden, or \`replace\` just ${failed.length === 1 ? "that image" : "those images"} by id with a photo from find_images; never draw the screen again for an image.`;
}

/** A tool's arguments as JSON. */
function jsonOf(value: {
  op: string;
  target: string;
  html?: string;
  text?: string;
  name?: string;
  value?: string | null;
}): JsonValue {
  return parseJsonText(JSON.stringify(value)) ?? null;
}
