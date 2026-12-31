// Bun execution supervisor: bounded buffers and requests, cancellation, and routine process-group cleanup.

import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { type Limits, limits } from "./config.ts";
import { type IsolationPlan, wrapCommand } from "./fork-isolation.ts";
import { VerifiedCheckFailure } from "./repeat-checks.ts";
import { modelResult } from "./result-offload.ts";
import { isNumber, isString } from "./runtime-value.ts";
import { isSavedResult } from "./saved-results.ts";
import {
  type Lease,
  NoSpaceError,
  type Scratch,
  sharedScratch,
} from "./scratch.ts";
import {
  encode,
  Frames,
  NotDispatchedError,
  object,
  type ToolCallOutput,
  type ToolInvoker,
} from "./wire.ts";

interface OutputBuffers {
  stdout: Buffer[];
  stderr: Buffer[];
}

export interface ExecutionResult {
  status: "completed" | "error" | "cancelled" | "timeout";
  stdout: string;
  stderr: string;
  truncated: boolean;
  calls: {
    name: string;
    status: "completed" | "failed" | "unknown" | "not_dispatched";
  }[];
  value?: unknown;
  error?: string;
  /** Present (as `none`) only when the code ran without a PID namespace, so it could have read Q's /proc entries. Absent when isolated, or when no isolation was asked for. */
  isolation?: "none";
}
export interface ExecuteOptions {
  /** How to isolate the worker: a namespace plan puts it in its own PID namespace with a fresh /proc (Q's environment, with its broker token, is then unreadable); `none` runs it as before and says so in the result. Unset: no isolation asked for. */
  isolation?: IsolationPlan;
  invoke: ToolInvoker;
  /** Observe accepted external requests before FIFO dispatch; carries no authority. */
  queued?: (name: string, args: Parameters<ToolInvoker>[1]) => void;
  /** Saved-result and helper operations. The fourth argument is the epoch ms at which this execution is stopped. */
  retrieve?: (
    name: string,
    args: Parameters<ToolInvoker>[1],
    signal: AbortSignal,
    deadlineAt: number,
  ) => Promise<JsonValue | undefined>;
  /** Successful read/search response bytes admitted to the worker bridge (UTF-8 JSON). */
  retrieved?: (operation: string, bytes: number) => void;
  /** Values actually admitted to the local helper bridge, before they are handled by cell code. */
  localResult?: (name: string, args: JsonObject, value: ToolCallOutput) => void;
  /** A typed host validator fired before its result could reach the worker. Never called for worker-provided error text. */
  verifiedFailure?: (failure: VerifiedCheckFailure) => void;
  /** Live output: each stdout/stderr chunk kept from the running worker, as it arrives. Display only; errors here never affect the run. */
  onOutput?: (stream: "stdout" | "stderr", chunk: Uint8Array) => void;
  signal: AbortSignal;
  workerPath?: string;
  /** Where the run's scratch folder is leased (default: the process-wide scratch). */
  scratch?: Scratch;
  limits?: Limits;
  /** After the worker is told to stop, how long to wait for it to exit before giving up on it (default 5,000 ms). */
  reapMs?: number;
  /** Tests only: starts the worker. */
  spawn?: typeof spawn;
}
/** The most the execution waits, after stopping the worker, for it to exit; and for its scratch folder to be removed. Neither may hold the call past its deadline: four calls ran 14-68 minutes past 180 s (a hosted chat, Dec 7, 2026). */
export const REAP_MS = 5000;
export const CLEANUP_MS = 5000;

/** Say what was read, what remains, and the next step; the model cannot see the counters otherwise. */
export function budgetMessage(
  operation: string,
  args: Parameters<ToolInvoker>[1],
  bytes: number,
  used: number,
  reads: number,
  limit: number,
): string {
  const id = isString(args.id) ? ` of ${args.id}` : "";
  return (
    `Saved-result retrieval byte budget exceeded: this execution already read ${used} of ${limit} bytes in ${reads} replies ` +
    `(${Math.max(0, limit - used)} left), and this ${operation}${id} reply is ${bytes} bytes. Every reply that reaches your code counts in full, ` +
    `including each 4,000-character page that results.data/json/read fetches, so a 36 KB result costs about 41 KB. ` +
    `Next: select only what you need on the host with results.select({id,data:true,path:["rows"],where:{field:value},pick:["a","b"],countBy:["owner"]}), ` +
    `which counts only the bytes it returns; or handle fewer results per execution and save each one's compact findings with results.save, then build from those. ` +
    `Do not re-read results you already summarized.`
  );
}

/** Preview and reference for a completed, saved result too big for the code channel; undefined when it was not saved or the preview would not fit. */
function savedPreview(
  value: ToolCallOutput,
  cfg: Limits,
): JsonObject | undefined {
  if (
    !object(value) ||
    !isSavedResult(value.savedResult) ||
    !value.savedResult.available
  )
    return undefined;
  const ref = value.savedResult;
  // The saved copy is the outcome without the reference the code adds, so offsets and totalChars match results.read.
  const { savedResult: _ref, ...saved } = value;
  const text = JSON.stringify(saved);
  const inline = Math.min(
    cfg.resultInlineChars,
    Math.floor(cfg.resultBytes / 4),
  );
  let preview: JsonValue | undefined;
  try {
    preview = JSON.parse(modelResult(text, ref, inline));
  } catch {
    return undefined;
  }
  if (
    !object(preview) ||
    preview.resultOffloaded !== true ||
    Buffer.byteLength(JSON.stringify(preview)) > cfg.resultBytes
  )
    return undefined;
  return preview;
}

/** Run once; never replay code after a timeout or an ambiguous tool failure. */
export async function execute(
  code: string,
  options: ExecuteOptions,
): Promise<ExecutionResult> {
  const cfg = options.limits ?? limits;
  const result: ExecutionResult = {
    status: "error",
    stdout: "",
    stderr: "",
    truncated: false,
    calls: [],
  };
  if (Buffer.byteLength(code) > cfg.codeBytes)
    return { ...result, error: "Code exceeds the byte limit" };
  if (options.signal.aborted)
    return {
      ...result,
      status: "cancelled",
      error: "Execution cancelled before starting",
    };
  // The execution limit starts counting just below; taking the time first can only make the deadline earlier.
  const deadlineAt = Date.now() + cfg.executionMs;
  let scratchLease: Lease;
  try {
    scratchLease = await (options.scratch ?? sharedScratch()).leaseOrRecover(
      "code-mode",
      "job",
      { deadline: deadlineAt },
    );
  } catch (error) {
    // A full disk is told in words the model can relay (usage by kind, free bytes), not as a bare mkdtemp error.
    if (error instanceof NoSpaceError)
      return { ...result, status: "error", error: error.message };
    throw error;
  }
  const dir = scratchLease.dir;
  const controller = new AbortController();
  const calls = new Set<number>();
  let externalCalls = 0,
    retrievalCalls = 0,
    retrievalBytes = 0,
    admittedReads = 0,
    queuedBytes = 0;
  const queue: {
    id: number;
    name: string;
    args: Parameters<ToolInvoker>[1];
    local: boolean;
    bytes: number;
  }[] = [];
  let inflight = 0,
    retained = 0,
    finished = false;
  const chunks: OutputBuffers = {
    stdout: [],
    stderr: [],
  };
  const workerArgv = [
    process.execPath,
    options.workerPath ?? fileURLToPath(new URL("./child.js", import.meta.url)),
  ];
  // In its own PID namespace the worker cannot see Q's process, so /proc/<Q pid>/environ (the broker token) is out of reach. Where no namespace is available it runs as before, and the result says so.
  let child: ReturnType<typeof spawn>;
  try {
    const argv = options.isolation
      ? wrapCommand(options.isolation, dir, workerArgv)
      : workerArgv;
    if (options.isolation?.isolation === "none") result.isolation = "none";
    child = (options.spawn ?? spawn)(argv[0], argv.slice(1), {
      cwd: dir,
      detached: true,
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        TMPDIR: dir, // what the code writes to the temp folder goes away with the run
        CODE_MODE_FRAME_BYTES: String(cfg.frameBytes),
      },
      stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
    });
  } catch (error) {
    await scratchLease.release().catch(() => {}); // nothing runs in it yet
    throw error;
  }
  // SAFETY: spawn configures fd 3 as the parent pipe used to write worker control frames.
  const control = child.stdio[3] as Writable;
  // SAFETY: spawn configures fd 4 as the parent pipe used to read worker replies.
  const replies = child.stdio[4] as Readable;
  /** Also kill ordinary descendants when their parent exits normally. Detached escapes need Agency cleanup. */
  function killGroup() {
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
  }
  let release: (() => void) | undefined;
  let reapTimer: ReturnType<typeof setTimeout> | undefined;
  function stop(status: ExecutionResult["status"], error?: string) {
    if (finished) return;
    finished = true;
    queue.length = 0;
    queuedBytes = 0;
    result.status = status;
    if (error) result.error = error;
    controller.abort(new Error(error ?? "Execution finished"));
    killGroup();
    // The wait below ends on the worker's exit. A worker the kernel cannot kill yet (stuck in the memory-starved guest) must not hold the call: give up after reapMs.
    reapTimer = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      control.destroy();
      replies.destroy();
      if (status !== "completed")
        result.error = `${result.error ?? status}; the worker did not exit after it was killed, so it may still be running.`;
      release?.();
    }, options.reapMs ?? REAP_MS);
  }
  function fail(cause: unknown) {
    stop("error", cause instanceof Error ? cause.message : "Execution failed");
  }
  function send(
    value:
      | { type: "result"; id?: number; value?: ToolCallOutput; error?: string }
      | { type: "start"; code: string },
  ) {
    if (finished) return false;
    try {
      control.write(encode(value, cfg.frameBytes));
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  }
  /** FIFO admission is bounded by both request count and retained argument bytes. */
  function drain() {
    while (
      !finished &&
      !controller.signal.aborted &&
      queue.length &&
      inflight < cfg.concurrentCalls
    ) {
      const request = queue.shift()!;
      queuedBytes -= request.bytes;
      void dispatch(request.id, request.name, request.args, request.local);
    }
  }
  /** One request, bounded before dispatch. Runtime authorization always happens server-side. */
  async function dispatch(
    id: number,
    name: string,
    args: Parameters<ToolInvoker>[1],
    local: boolean,
  ) {
    inflight++;
    const receipt: ExecutionResult["calls"][number] = {
      name,
      status: "unknown",
    };
    if (!local) result.calls.push(receipt);
    try {
      const invoke = local ? options.retrieve : options.invoke;
      if (!invoke) throw new Error("Saved-result retrieval is unavailable");
      const value = await (local
        ? options.retrieve!(name, args, controller.signal, deadlineAt)
        : options.invoke(name, args, controller.signal));
      if (!controller.signal.aborted)
        receipt.status =
          object(value) && value.isError === true ? "failed" : "completed";
      const encoded = JSON.stringify(value ?? null);
      if (local) {
        const bytes = Buffer.byteLength(encoded);
        if (retrievalBytes + bytes > cfg.retrievalBytes) {
          const message = budgetMessage(
            name,
            args,
            bytes,
            retrievalBytes,
            admittedReads,
            cfg.retrievalBytes,
          );
          if (name === "read")
            throw new VerifiedCheckFailure("result_read_budget", message);
          throw new Error(message);
        }
        retrievalBytes += bytes;
        admittedReads++;
      }
      if (Buffer.byteLength(encoded) > cfg.resultBytes) {
        const total = Buffer.byteLength(encoded);
        const preview = local ? undefined : savedPreview(value, cfg);
        if (preview !== undefined) {
          // The call completed and its full result is saved: the code gets a bounded preview and the saved-result reference, not an error.
          send({ type: "result", id, value: preview });
        } else {
          const ref =
            !local && object(value) && object(value.savedResult)
              ? value.savedResult
              : undefined;
          const why =
            ref?.available === true
              ? "its saved-result preview did not fit"
              : `it was not saved${isString(ref?.reason) ? ` (${ref.reason})` : ""}`;
          send({
            type: "result",
            id,
            error: `Tool completed but its result was ${total} bytes, over the ${cfg.resultBytes}-byte limit, and ${why}. Do not retry a write; reconcile its outcome.`,
          });
        }
      } else {
        const admitted = send({ type: "result", id, value: value ?? null });
        if (admitted && local) {
          options.localResult?.(name, args, value);
          if (["read", "search", "find", "select"].includes(name))
            options.retrieved?.(name, Buffer.byteLength(encoded));
        }
      }
    } catch (error) {
      if (
        local &&
        error instanceof VerifiedCheckFailure &&
        !controller.signal.aborted
      )
        options.verifiedFailure?.(error);
      if (error instanceof NotDispatchedError)
        receipt.status = "not_dispatched";
      send({
        type: "result",
        id,
        error:
          error instanceof Error
            ? error.message.slice(0, 2000)
            : "Tool failed; outcome may be unknown. Do not automatically retry writes.",
      });
    } finally {
      inflight--;
      drain();
    }
  }
  const frames = new Frames(cfg.frameBytes, (message) => {
    if (finished) return;
    if (!object(message)) throw new Error("Invalid bridge message");
    if (message.type === "call" || message.type === "saved_result") {
      const { id, name, args } = message;
      if (
        !isNumber(id) ||
        !Number.isSafeInteger(id) ||
        id < 1 ||
        calls.has(id) ||
        !isString(name) ||
        !name ||
        name.length > 256 ||
        !object(args)
      )
        throw new Error("Invalid tool request");
      const local = message.type === "saved_result";
      if (
        local
          ? retrievalCalls >= cfg.maxRetrievals
          : externalCalls >= cfg.maxCalls
      )
        throw new Error(
          "Tool call limit exceeded; pending writes may have run. Do not replay the snippet.",
        );
      const bytes = Buffer.byteLength(JSON.stringify(args));
      if (queuedBytes + bytes > cfg.queueBytes)
        throw new Error(
          "Tool queue byte limit exceeded; pending writes may have run. Do not replay the snippet.",
        );
      calls.add(id);
      if (local) retrievalCalls++;
      else externalCalls++;
      if (!local) options.queued?.(name, args);
      queue.push({ id, name, args, local, bytes });
      queuedBytes += bytes;
      drain();
    } else if (message.type === "done") {
      if (inflight || queue.length)
        throw new Error("Execution ended with unfinished tool calls");
      if (
        Buffer.byteLength(JSON.stringify(message.value ?? null)) >
        cfg.resultBytes
      )
        throw new Error("Return value exceeds the byte limit");
      result.value = message.value;
      stop("completed");
    } else if (message.type === "error" && isString(message.message))
      stop("error", String(message.message).slice(0, 2000));
    else throw new Error("Invalid bridge message");
  });
  replies.on("data", (chunk) => {
    try {
      frames.push(Buffer.from(chunk));
    } catch (error) {
      fail(error);
    }
  });
  replies.on("error", fail);
  control.on("error", fail);
  for (const key of ["stdout", "stderr"] as const)
    child[key]!.on("data", (chunk: Buffer) => {
      const keep = Math.max(
        0,
        Math.min(chunk.length, cfg.outputBytes - retained),
      );
      if (keep) {
        const kept = Buffer.from(chunk.subarray(0, keep));
        chunks[key].push(kept);
        retained += keep;
        if (options.onOutput) {
          try {
            options.onOutput(key, kept);
          } catch {
            // Live display is best effort.
          }
        }
      }
      if (keep < chunk.length) {
        result.truncated = true;
        stop(
          "error",
          "Output limit exceeded; pending writes may have run. Do not replay the snippet.",
        );
      }
    });
  const abort = () =>
    stop(
      "cancelled",
      "Execution cancelled; in-flight writes may have run. Reconcile before retrying.",
    );
  options.signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(
    () =>
      stop(
        "timeout",
        "Execution deadline exceeded; in-flight writes may have run. Reconcile before retrying.",
      ),
    cfg.executionMs,
  );
  try {
    await new Promise<void>((resolve) => {
      release = resolve;
      child.on("error", (error) => {
        fail(error);
        resolve();
      });
      child.on("exit", () => {
        killGroup();
        // A deliberately detached descendant can keep inherited pipes open.
        // Bound our drain wait; Agency, not this process group, contains that descendant.
        const drain = setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          control.destroy();
          replies.destroy();
          if (!finished)
            stop(
              "error",
              "Worker exited without a result; do not replay possible writes.",
            );
          resolve();
        }, 100);
        child.once("close", () => clearTimeout(drain));
      });
      child.on("close", () => {
        if (!finished)
          stop(
            "error",
            "Worker exited without a result; do not replay possible writes.",
          );
        resolve();
      });
      if (options.signal.aborted) abort();
      else send({ type: "start", code });
    });
  } finally {
    clearTimeout(timer);
    clearTimeout(reapTimer);
    options.signal.removeEventListener("abort", abort);
    controller.abort();
    killGroup();
    control.destroy();
    replies.destroy();
    // Bounded, and a failure to clean up scratch space never fails the call.
    let cleanup: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      scratchLease.release().catch(() => {}),
      new Promise<void>(
        (resolve) => (cleanup = setTimeout(resolve, CLEANUP_MS)),
      ),
    ]);
    clearTimeout(cleanup);
  }
  result.stdout = Buffer.concat(chunks.stdout).toString("utf8");
  result.stderr = Buffer.concat(chunks.stderr).toString("utf8");
  return result;
}
