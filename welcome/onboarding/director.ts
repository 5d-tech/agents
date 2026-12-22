// The director: runs the onboarding's parts in order, passing the handoff
// from each to the next. Code decides what happens when; parts fill in the
// beats.
//
// Where it is lives in the conversation log: after every step it records
// `{ part, beat, handoff, done }`, and every turn starts by reading the last
// record back (`progressFrom`). A reopened chat, or a restarted process,
// carries on where it was.
//
// A record is a `custom` event to the scene, named `onboarding.progress`
// (the scene ignores it). A chat shows no row for scene output, so the
// person never sees the bookkeeping. While the scene is still installing (it
// loads hidden in the opening turn), records wait, and go out as soon as
// its `setScene` does. With no scene to send to (the install failed, or the
// scene is not installed yet in an agent that doesn't preload it), a record
// is a completed `onboarding` tool call (the only kind in older logs);
// `progressFrom` reads both.
//
// Everything after the scene starts is one installation: a second
// `setScene` would ask the person for approval again.

import { isRecord, readString } from "@5d-tech/agent-core";
import type {
  AgentEvent,
  JsonObject,
  SceneBundleFile,
  SceneDefinition,
  SceneView,
  TurnOutputContext,
} from "@portal-protocol/core/v1";
import type { Outcome, Stage } from "../engine/harness/src/stage.ts";
import {
  ASIDE,
  ASIDE_UNUSED,
  firstAside,
  unusedAside,
  withAside,
  withTyped,
} from "./aside.ts";
import { type Handoff, handoffJson, readHandoff } from "./handoff.ts";
import type { Part, PartInput, PartIO, PartStep } from "./part.ts";

/** The name of the director's records in the log: a `custom` event to the
 * scene. */
export const PROGRESS_EVENT = "onboarding.progress";

/** The tool name of a record when there is no scene to send it to (and of
 * every record in an older log). */
export const RECORD_TOOL = "onboarding";

/** A record's data, if the event is one: a progress event, or a completed
 * record tool call. */
export function recordFrom(event: AgentEvent): JsonObject | undefined {
  const p = event.payload;
  if (p.type === "custom" && p.name === PROGRESS_EVENT && isRecord(p.data))
    return p.data;
  if (
    p.type === "toolCall" &&
    p.toolName === RECORD_TOOL &&
    p.status === "completed" &&
    isRecord(p.input)
  )
    return p.input;
  return undefined;
}

/** Where the onboarding is. `part` is the index of the current part in the
 * director's list; past the end, the onboarding is over. */
export type Progress = { part: number; beat?: string; handoff: Handoff };

/** The scene the director installs: its title, the folders it reads, and
 * its source (a bundle, published per session). */
export type SceneSource = {
  title: string;
  fileAccess?: string[];
  source(
    ctx: TurnOutputContext,
  ): Promise<{ entry: string; files: Record<string, SceneBundleFile> }>;
};

/** Scene inputs the onboarding answers in code. Everything else goes to the
 * model. */
export const isOnboardingInput = (name: string): boolean =>
  name.startsWith("part.");

/** The last recorded progress in a log, or the start. */
export function progressFrom(
  history: readonly AgentEvent[],
  parts: readonly Part[],
  start: Handoff,
): Progress {
  for (let i = history.length - 1; i >= 0; i--) {
    const event = history[i];
    const r = event && recordFrom(event);
    if (!r) continue;
    const id = readString(r.part);
    const at = parts.findIndex((x) => x.id === id);
    const handoff = readHandoff(r.handoff);
    if (at < 0) return { part: parts.length, handoff };
    if (r.done === true) return { part: at + 1, handoff };
    return { part: at, beat: readString(r.beat), handoff };
  }
  return { part: 0, handoff: start };
}

/** The scene installed in this session, if any: the last `setScene` in the log. */
export function sceneFrom(history: readonly AgentEvent[]): string | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    const p = history[i]?.payload;
    if (p?.type === "removeScene") return undefined;
    if (p?.type === "setScene") return p.sceneId;
  }
  return undefined;
}

export type DirectorOptions = {
  parts: readonly Part[];
  /** The handoff the first part starts from. */
  start: Handoff;
  /** The beat the first part starts at (a test agent's slice). */
  startBeat?: string;
  scene: SceneSource;
  stage: Stage;
  /** How fast paced lines go: 1 as written, 2 twice as fast. */
  pace?: number;
  line(
    task: string,
    said: string,
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<string | undefined>;
  ask(
    task: string,
    input: string,
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<string | undefined>;
};

export class Director {
  constructor(private readonly options: DirectorOptions) {}

  get parts(): readonly Part[] {
    return this.options.parts;
  }

  /** Whether Agency starts the scene without asking: it declares no site
   * and reads no folders. Then it's installed at the start, hidden, and
   * loads while the chat plays; otherwise only when the scene part starts,
   * after Agency's card. */
  get preloads(): boolean {
    return (
      !this.options.scene.fileAccess?.length &&
      this.parts.some((p) => p.where === "scene")
    );
  }

  /** The opening turn: enters the first part, and, when Agency won't ask,
   * installs the scene hidden: its files upload at once, while `page` (the
   * person's page being there) is waited for, and its `setScene` goes when
   * the chat says so (PartIO.letSceneIn). */
  async open(ctx: TurnOutputContext, page?: Promise<void>): Promise<void> {
    const scene = sceneFrom(ctx.history);
    const installing =
      !scene &&
      this.preloads &&
      this.parts[0]?.where !== "scene" &&
      !this.options.startBeat
        ? this.installScene(ctx, "chat", true)
        : undefined;
    // (a failure is thrown below, or by the scene part that waits for it)
    installing?.catch(() => {});
    await page;
    await this.advance(ctx, scene, {
      part: 0,
      beat: this.options.startBeat,
      handoff: structuredClone(this.options.start),
    });
    // (said all it will this turn: the scene can go in, whatever the chat did)
    this.gates.get(ctx)?.let();
    if (installing) await installing;
  }

  /** A `part.*` input: routed to the current part. */
  async input(
    ctx: TurnOutputContext,
    sceneId: string | undefined,
    input: PartInput,
  ): Promise<void> {
    const at = progressFrom(ctx.history, this.parts, this.options.start);
    const part = this.parts[at.part];
    if (!part) return;
    const io = this.io(ctx, sceneId);
    if (input.name === ASIDE_UNUSED) {
      const typed = readString(input.data.typed) ?? "";
      this.record(ctx, io.sceneId, part, {
        handoff: unusedAside(at.handoff, typed),
        done: false,
        beat: at.beat,
      });
      return;
    }
    if (!part.input) return;
    const step = await part.input(io, input, at.handoff, at.beat);
    this.record(ctx, io.sceneId, part, step);
    if (step.done)
      await this.advance(ctx, io.sceneId, {
        part: at.part + 1,
        handoff: step.handoff,
      });
  }

  /** Whether the onboarding takes what the person types: always, until
   * it's over. At a beat that waits for words, the part answers; at any
   * other, an aside (aside.ts). After the welcome, the model does. */
  takesPrompt(history: readonly AgentEvent[]): boolean {
    const at = progressFrom(history, this.parts, this.options.start);
    return at.part < this.parts.length;
  }

  /** What the person typed, to the current part, or an aside. True if the
   * onboarding took it. */
  async prompt(
    ctx: TurnOutputContext,
    sceneId: string | undefined,
    text: string,
  ): Promise<boolean> {
    const at = progressFrom(ctx.history, this.parts, this.options.start);
    const part = this.parts[at.part];
    if (!part) return false;
    const io = this.io(ctx, sceneId);
    // The scene never went up (its upload failed): what they type is kept,
    // and it's tried again.
    if (part.where === "scene" && !sceneId) {
      await this.advance(ctx, sceneId, {
        ...at,
        handoff: withTyped(at.handoff, text),
      });
      return true;
    }
    if (!part.prompt || !(part.takesPrompt?.(at.beat) ?? false)) {
      await this.aside(io, part, at, text);
      return true;
    }
    const step = await part.prompt(io, text, at.handoff, at.beat);
    this.record(ctx, io.sceneId, part, step);
    if (step.done)
      await this.advance(ctx, io.sceneId, {
        part: at.part + 1,
        handoff: step.handoff,
      });
    return true;
  }

  /** Typing while the welcome plays, at a beat that doesn't wait for it:
   * nothing moves on. The first time, an answer (aside.ts `firstAside`: in
   * chat, or the blob steps out, the moment paused while it's written, and
   * says it); after that, the small note in the scene, or nothing in
   * Agency's own chat, and no model. What wasn't answered is kept for
   * later. */
  private async aside(
    io: PartIO,
    part: Part,
    at: Progress,
    text: string,
  ): Promise<void> {
    const kind =
      part.asideAt?.(at.beat) ?? (part.where === "chat" ? "chat" : "stage");
    const first = !at.handoff.asides && kind !== "note";
    const inScene =
      part.where === "scene" && !!io.sceneId && at.beat !== "loading";
    let keep = true;
    if (first) {
      // The blob stops and comes out at once, while the answer is written.
      if (kind === "stage") io.send([{ ops: [{ op: "aside.hold" }] }]);
      const answer = await firstAside(io, text);
      keep = answer.keep;
      io.send([
        kind === "stage"
          ? {
              ops: [
                // `note` and `typed`: for a moment that never pauses (the
                // reel), the note shows, and ASIDE_UNUSED comes back.
                {
                  op: "aside",
                  text: answer.line,
                  note: ASIDE.note,
                  typed: text,
                },
              ],
            }
          : { say: answer.line },
      ]);
    } else if (inScene)
      io.send([{ ops: [{ op: "aside.note", text: ASIDE.note }] }]);
    this.record(io.ctx, io.sceneId, part, {
      handoff: withAside(at.handoff, text, keep),
      done: false,
      beat: at.beat,
    });
  }

  /** Enters parts from `at` on, while each one is done as soon as it's
   * entered; installs the scene first when the next part needs it. */
  private async advance(
    ctx: TurnOutputContext,
    sceneId: string | undefined,
    at: Progress,
  ): Promise<void> {
    let { part: i, handoff } = at;
    let beat = at.beat;
    let scene = sceneId;
    for (;;) {
      const part = this.parts[i];
      if (!part) return;
      const io = this.io(ctx, scene);
      // A scene part shows the scene itself (showScene): installed hidden,
      // if it isn't yet (Agency asks first, if it asks). In the opening
      // turn, this waits for the installation already under way.
      if (part.where === "scene") {
        io.letSceneIn();
        await io.installScene("chat");
      }
      const step: PartStep = await part.enter(io, handoff, beat);
      scene = io.sceneId;
      this.record(ctx, scene, part, step);
      if (!step.done) return;
      i += 1;
      handoff = step.handoff;
      beat = undefined;
    }
  }

  /** Installations under way, by turn: one turn installs the scene once,
   * however many ask for it. */
  private installing = new WeakMap<TurnOutputContext, Promise<string>>();

  /** The scene a turn installed, once its `setScene` is out. */
  private installed = new WeakMap<TurnOutputContext, string>();

  /** Turns whose installation failed. */
  private failed = new WeakSet<TurnOutputContext>();

  /** Records that wait for the turn's installation, in order. */
  private held = new WeakMap<TurnOutputContext, JsonObject[]>();

  /** Opening turns whose `setScene` waits for the chat, and how to let it
   * go. */
  private gates = new WeakMap<
    TurnOutputContext,
    { open: Promise<void>; let: () => void }
  >();

  /** The scene's `setScene`, after publishing its files. `held`: not before
   * `letSceneIn`. */
  private installScene(
    ctx: TurnOutputContext,
    view: SceneView,
    held = false,
  ): Promise<string> {
    let p = this.installing.get(ctx);
    if (!p) {
      if (held) {
        const { promise, resolve } = Promise.withResolvers<void>();
        this.gates.set(ctx, { open: promise, let: resolve });
      }
      p = this.install(ctx, view);
      this.installing.set(ctx, p);
    }
    return p;
  }

  private async install(
    ctx: TurnOutputContext,
    view: SceneView,
  ): Promise<string> {
    const sceneId = ctx.newSceneId();
    const { title, fileAccess, source } = this.options.scene;
    try {
      const scene: SceneDefinition = {
        sceneId,
        title,
        ...(await source(ctx)),
        view,
      };
      if (fileAccess?.length) scene.fileAccess = fileAccess;
      await this.gates.get(ctx)?.open;
      ctx.setScene(scene);
    } catch (e) {
      // Nothing to wait for any more: records go out as tool calls.
      this.failed.add(ctx);
      this.flush(ctx, undefined);
      throw e;
    }
    this.installed.set(ctx, sceneId);
    this.flush(ctx, sceneId);
    return sceneId;
  }

  /** Writes the records that waited for the installation: to the scene, or,
   * with none, as tool calls. */
  private flush(ctx: TurnOutputContext, sceneId: string | undefined): void {
    const held = this.held.get(ctx) ?? [];
    this.held.delete(ctx);
    for (const r of held) this.write(ctx, sceneId, r);
  }

  /** A part's io for a turn: to send outcomes and use the model. */
  io(ctx: TurnOutputContext, sceneId: string | undefined): PartIO {
    const pace = this.options.pace ?? 1;
    const { stage, line, ask } = this.options;
    let scene = sceneId;
    return {
      ctx,
      get sceneId() {
        return scene;
      },
      installScene: async (view: SceneView = "scene") => {
        scene ??= await this.installScene(ctx, view);
        return scene;
      },
      letSceneIn: () => this.gates.get(ctx)?.let(),
      showScene: () => {
        if (scene) ctx.setSceneView(scene, "scene");
      },
      send: (outcome: Outcome) => stage.send(ctx, scene, outcome),
      // Not cut short by a cancel: the lines keep their pace (PartIO.sleep).
      sleep: (ms: number) =>
        new Promise<void>((done) => setTimeout(done, ms / pace)),
      line: (task, said, opts) =>
        line(task, said, ctx.signal, opts?.timeoutMs ?? 8000).catch(
          () => undefined,
        ),
      ask: (task, input, opts) =>
        ask(task, input, ctx.signal, opts?.timeoutMs ?? 20_000).catch(
          () => undefined,
        ),
    };
  }

  /** Records where the onboarding is, in the log: to the scene, or held
   * until the turn's installation is out, or (with no scene) as a tool
   * call. */
  private record(
    ctx: TurnOutputContext,
    sceneId: string | undefined,
    part: Part,
    step: PartStep,
  ): void {
    const r: JsonObject = { part: part.id };
    if (step.beat && !step.done) r.beat = step.beat;
    r.handoff = handoffJson(step.handoff);
    r.done = step.done;
    const scene = sceneId ?? this.installed.get(ctx) ?? sceneFrom(ctx.history);
    const held = this.held.get(ctx);
    if (held) held.push(r);
    else if (!scene && this.installing.has(ctx) && !this.failed.has(ctx))
      this.held.set(ctx, [r]);
    else this.write(ctx, scene, r);
  }

  /** Writes one record: a progress event to the scene, or, when there is
   * no scene or it refuses (it isn't the current one), a tool call. */
  private write(
    ctx: TurnOutputContext,
    sceneId: string | undefined,
    r: JsonObject,
  ): void {
    if (sceneId)
      try {
        ctx.custom(sceneId, PROGRESS_EVENT, r);
        return;
      } catch {
        // falls through to the tool call
      }
    const part = this.parts.find((p) => p.id === r.part);
    const what = r.done ? " (done)" : r.beat ? `: ${String(r.beat)}` : "";
    ctx
      .toolCall(RECORD_TOOL, r, `${part?.title ?? "Onboarding"}${what}`)
      .complete();
  }
}
