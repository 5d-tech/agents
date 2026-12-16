// Runs scripts, each in its own Worker: a mode keeps its Worker while its
// buffer has it (for its commands and timers); a one-shot script's Worker
// ends with the script. A Worker's messages are checked against their
// schema before anything is applied; a script's operations are applied by
// the app (`ScriptOps`), on the agent's thread, one batch at a time.

import { mismatch } from "@5d-tech/scene-loop";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { type Static, Type } from "typebox";
import { JsonData } from "./buffers.ts";
import { batchDocChanges } from "./doc.ts";
import { READS } from "./ops.ts";
import { WORKER_PRELUDE } from "./worker.ts";

/** One Blob URL shared by every Worker, avoiding a URL leak per script_run. */
let preludeUrl: string | undefined;
function workerUrl(): string {
  preludeUrl ??= URL.createObjectURL(
    new Blob([WORKER_PRELUDE], { type: "application/javascript" }),
  );
  return preludeUrl;
}

const Op = Type.Object({
  id: Type.Integer(),
  op: Type.String(),
  buffer: Type.Union([Type.String(), Type.Null()]),
  args: Type.Record(Type.String(), JsonData),
});
type Op = Static<typeof Op>;

const WorkerMessage = Type.Union([
  Type.Object({ type: Type.Literal("ops"), ops: Type.Array(Op) }),
  Type.Object({ type: Type.Literal("log"), line: Type.String() }),
  Type.Object({
    type: Type.Literal("error"),
    where: Type.String(),
    error: Type.String(),
  }),
  Type.Object({
    type: Type.Literal("done"),
    value: JsonData,
    logs: Type.Array(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("failed"),
    error: Type.String(),
    logs: Type.Array(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("commandDone"),
    id: Type.String(),
    error: Type.Optional(Type.String()),
  }),
]);
type WorkerMessage = Static<typeof WorkerMessage>;

/** What a script's operations do, provided by the app. */
export type ScriptOps = {
  /** Applies one operation on a buffer now and returns its result; throws
   * when it cannot. One-shot scripts can read their session's prompt. */
  apply(
    op: Op["op"],
    buffer: string,
    args: JsonObject,
    sessionId?: string,
  ): JsonValue;
  /** An operation that waits or reaches a chat: a runtime tool, an image,
   * a turn, a question in the minibuffer, showing a buffer. `buffer` is the
   * one it is about: the script's own, unless it named another. */
  later(
    op: Op["op"],
    args: JsonObject,
    buffer: string,
    signal: AbortSignal,
  ): Promise<JsonValue>;
  /** Some operations of a batch changed the buffers. */
  changed(): void;
  /** A mode's command or timer failed. */
  failed(buffer: string, where: string, error: string): void;
};

/** What a one-shot script or a mode's start gave: its value or its error,
 * and what it logged. */
export type ScriptResult =
  | { ok: true; value: JsonValue; logs: string[] }
  | { ok: false; error: string; logs: string[] };

/** Operations that wait for something outside the buffers. */
const LATER = new Set([
  "agrt.tools",
  "agrt.tool",
  "agent.tool",
  "agent.ask",
  "agent.image",
  "agent.say",
  "agent.prompt",
  "show",
]);
/** How long a one-shot script may run. */
const SCRIPT_TIMEOUT_MS = 15_000;
/** How long a mode's start is waited for before its result is "starting". */
const MODE_START_WAIT_MS = 2_000;
/** How long a command may run before it is reported as stuck. */
const COMMAND_TIMEOUT_MS = 60_000;

/** One Worker running one script. */
class Run {
  readonly worker: Worker;
  readonly #buffer: string;
  readonly #sessionId?: string;
  readonly #ops: ScriptOps;
  readonly #abort = new AbortController();
  readonly #commands = new Map<string, (error: string | undefined) => void>();
  #finish: ((result: ScriptResult) => void) | undefined;
  readonly finished: Promise<ScriptResult>;

  constructor(
    buffer: string,
    code: string,
    ops: ScriptOps,
    sessionId?: string,
  ) {
    this.#buffer = buffer;
    this.#sessionId = sessionId;
    this.#ops = ops;
    this.finished = new Promise((resolve) => {
      this.#finish = resolve;
    });
    this.worker = new Worker(workerUrl());
    this.worker.onmessage = (event: MessageEvent) => this.#receive(event.data);
    this.worker.onerror = (event: ErrorEvent) =>
      this.#end({ ok: false, error: event.message, logs: [] });
    this.worker.postMessage({ type: "start", buffer, code });
  }

  /** Runs a command of the script, and resolves with its error, if any. */
  command(name: string, context: JsonObject): Promise<string | undefined> {
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#commands.delete(id);
        resolve(`the command ${name} is still running after a minute`);
      }, COMMAND_TIMEOUT_MS);
      this.#commands.set(id, (error) => {
        clearTimeout(timer);
        resolve(error);
      });
      this.worker.postMessage({ type: "command", id, name, context });
    });
  }

  stop(): void {
    this.#abort.abort();
    this.worker.terminate();
    this.#end({ ok: false, error: "stopped", logs: [] });
  }

  #end(result: ScriptResult): void {
    this.#finish?.(result);
    this.#finish = undefined;
  }

  #receive(data: JsonValue): void {
    const wrong = mismatch(WorkerMessage, data);
    if (wrong !== undefined) {
      this.#ops.failed(this.#buffer, "message", `a bad message: ${wrong}`);
      return;
    }
    // SAFETY: `data` matched the WorkerMessage schema just above.
    const message = data as WorkerMessage;
    switch (message.type) {
      case "ops":
        this.#apply(message.ops);
        return;
      case "log":
        console.log(`buffer ${this.#buffer}: ${message.line}`);
        return;
      case "error":
        this.#ops.failed(this.#buffer, message.where, message.error);
        return;
      case "done":
        this.#end({ ok: true, value: message.value, logs: message.logs });
        return;
      case "failed":
        this.#end({ ok: false, error: message.error, logs: message.logs });
        return;
      case "commandDone": {
        const done = this.#commands.get(message.id);
        this.#commands.delete(message.id);
        done?.(message.error);
        return;
      }
    }
  }

  /** Applies a batch: what changes the buffers at once and in order, then
   * one `changed`; what waits, each when it is done. */
  #apply(ops: Op[]): void {
    const results: JsonObject[] = [];
    const deferred: Op[] = [];
    let wrote = false;
    batchDocChanges(() => {
      for (const op of ops) {
        if (LATER.has(op.op)) {
          deferred.push(op);
          continue;
        }
        try {
          const value = this.#ops.apply(
            op.op,
            op.buffer ?? this.#buffer,
            op.args,
            this.#sessionId,
          );
          results.push({ id: op.id, ok: true, value });
          if (!READS.has(op.op)) wrote = true;
        } catch (error) {
          results.push({
            id: op.id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    });
    for (const op of deferred) {
      this.#ops
        .later(op.op, op.args, op.buffer ?? this.#buffer, this.#abort.signal)
        .then(
          (value) => this.#reply([{ id: op.id, ok: true, value }]),
          (error: Error) =>
            this.#reply([{ id: op.id, ok: false, error: error.message }]),
        );
    }
    if (wrote) this.#ops.changed();
    if (results.length > 0) this.#reply(results);
  }

  #reply(results: JsonObject[]): void {
    if (!this.#abort.signal.aborted)
      this.worker.postMessage({ type: "results", results });
  }
}

/** The scripts that run: each buffer's mode, and one-shot scripts. */
export class ScriptHost {
  readonly #ops: ScriptOps;
  readonly #modes = new Map<string, Run>();

  constructor(ops: ScriptOps) {
    this.#ops = ops;
  }

  /** Starts `code` as the mode of `buffer`, stopping the one it had.
   * Resolves when its code has run, or with "starting" after a moment
   * while it still runs (waiting for a tool, say); later errors are
   * reported through `failed`. */
  async startMode(buffer: string, code: string): Promise<ScriptResult> {
    this.stopMode(buffer);
    const run = new Run(buffer, code, this.#ops);
    this.#modes.set(buffer, run);
    const started = await Promise.race([
      run.finished,
      new Promise<undefined>((resolve) =>
        setTimeout(() => resolve(undefined), MODE_START_WAIT_MS),
      ),
    ]);
    if (started === undefined) return { ok: true, value: "starting", logs: [] };
    if (!started.ok) this.stopMode(buffer);
    return started;
  }

  stopMode(buffer: string): void {
    this.#modes.get(buffer)?.stop();
    this.#modes.delete(buffer);
  }

  /** Whether `buffer` has a running mode. */
  hasMode(buffer: string): boolean {
    return this.#modes.has(buffer);
  }

  /** Runs a one-shot script over `buffer`, and returns its value. */
  async run(
    buffer: string,
    code: string,
    sessionId?: string,
  ): Promise<ScriptResult> {
    const run = new Run(buffer, code, this.#ops, sessionId);
    const result = await Promise.race([
      run.finished,
      new Promise<ScriptResult>((resolve) =>
        setTimeout(
          () =>
            resolve({
              ok: false,
              error: `the script ran for more than ${SCRIPT_TIMEOUT_MS / 1000} seconds`,
              logs: [],
            }),
          SCRIPT_TIMEOUT_MS,
        ),
      ),
    ]);
    run.stop();
    return result;
  }

  /** Runs a command of `buffer`'s mode; resolves with its error, if any. */
  async command(
    buffer: string,
    name: string,
    context: JsonObject,
  ): Promise<string | undefined> {
    const run = this.#modes.get(buffer);
    if (run === undefined) return `${buffer} has no mode running`;
    return run.command(name, context);
  }

  stopAll(): void {
    for (const buffer of [...this.#modes.keys()]) this.stopMode(buffer);
  }
}
