// A Freehand-style shell loop; the SDK owns Portal events and the model owns working context.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, open, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  type ChatMessage,
  createRuntimeTools,
  echoOf,
  firstChoice,
  modelAccessFrom,
  pendingToolCalls,
  postChatCompletion,
  readNumber,
  readPicInfo,
  readString,
  runtimeAccessFrom,
  withModelAlias,
} from "@5d-tech/agent-core";
import {
  contentText,
  createAgentServer,
  eventsBeforeTurn,
  type JsonObject,
  parseJsonText,
  type TurnOutputContext,
  transcriptFromEvents,
} from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { readTranscript } from "./context.ts";
import { reportedUsage, trace } from "./meter.ts";
import { presentationBridge } from "./presentation.ts";
import { runShell } from "./shell.ts";
import {
  atomicWrite,
  digest,
  loadState,
  readOptional,
  type SavedState,
} from "./state.ts";

const exec = promisify(execFile);
const TOOL = {
  type: "function",
  function: {
    name: "bash",
    description: "Execute a shell command in the workspace.",
    parameters: {
      type: "object",
      required: ["command"],
      additionalProperties: false,
      properties: {
        command: { type: "string" },
        timeout_s: { type: "integer", minimum: 1, maximum: 86400 },
      },
    },
  },
};

export interface Options {
  env?: Record<string, string | undefined>;
  directory?: string;
  outputClient?: string;
  turnTimeoutMs?: number;
  turnTokens?: number;
  syncFiles?: boolean;
}

/** Quotes one literal argument for a generated shell launcher. */
function quote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Describes runtime mechanics without prescribing a task-solving workflow. */
function systemPrompt(workspace: string, transcript: string): string {
  return `You run in a workspace at ${workspace}. Your tool is bash(command, timeout_s). The default timeout is 120 seconds; you may choose 1–86400 seconds, within the remaining turn deadline. Commands have no interactive stdin. Each command starts a fresh shell; background descendants end with the command.
Your working conversation is ${transcript}, also named by FREEHAND_TRANSCRIPT. It is a JSON array of text-only Chat Completions user, assistant and tool messages. You can edit it through bash. Keep tool calls and results paired. After a command, valid edits replace prior working context; the current tool exchange is appended separately. Invalid edits are rejected with feedback. The runtime description is outside that file.
Uploads are materialized under uploads/. Scripts and working files persist with this session. portal-output --help describes publishing files and showing HTML or scenes. portal-runtime --help describes runtime services, including search and page fetching when available, and saved evidence records. Published files use files:<path> references in replies. Portal records execution independently of your working context.
Resource feedback reports the last request's input and cached tokens, context-size changes, cumulative usage, elapsed time and remaining turn budget. Context size is reported in bytes, not guessed tokens. Replies without tool calls end the turn. How you approach the task and manage working context is yours to decide.`;
}

/** Reads bounded shell output while preserving the complete output on disk. */
async function shellOutput(path: string): Promise<string> {
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(1024 * 1024);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const size = (await file.stat()).size;
    return (
      bytes.subarray(0, bytesRead).toString("utf8") +
      (size > bytesRead
        ? `\n[Output exceeded 1 MiB; full output: ${path}]`
        : "")
    );
  } finally {
    await file.close();
  }
}

/** Copies current uploaded files into the command workspace. */
async function materializeUploads(
  ctx: TurnOutputContext,
  workspace: string,
): Promise<void> {
  const paths = new Set<string>();
  for (const event of ctx.history) {
    if (
      event.payload.type === "fileAdded" &&
      event.payload.path.startsWith("uploads/")
    )
      paths.add(event.payload.path);
    if (event.payload.type === "fileRemoved") paths.delete(event.payload.path);
  }
  for (const path of paths) {
    const file = await ctx.readFile(path);
    if (!file) throw new Error(`Upload unavailable: ${path}`);
    const destination = resolve(workspace, path);
    if (!destination.startsWith(`${workspace}/uploads/`))
      throw new Error("Invalid upload path");
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, file.bytes);
  }
}

/** Builds an agent with disk-backed working memory and a single shell tool. */
export function createFreehandAgent(options: Options = {}) {
  const env = options.env ?? process.env;
  const root = resolve(
    options.directory ?? join(env.STATE_ROOT ?? ".", "freehand"),
  );
  const outputClient = resolve(
    options.outputClient ?? join(import.meta.dir, "output.js"),
  );
  const turnTimeoutMs = options.turnTimeoutMs ?? 30 * 60_000;
  const turnTokens = options.turnTokens ?? 1_000_000;
  if (
    !Number.isSafeInteger(turnTimeoutMs) ||
    turnTimeoutMs < 1 ||
    !Number.isSafeInteger(turnTokens) ||
    turnTokens < 1
  )
    throw new Error("Turn limits must be positive integers");
  const syncFiles =
    options.syncFiles ?? Boolean(env.STATE_ROOT && runtimeAccessFrom(env));
  const active = new Map<string, Promise<unknown>>();

  /** Waits for a cancelled turn's disk writes and process cleanup before starting its successor. */
  async function serialized(ctx: TurnOutputContext, prompt: string) {
    const prior = active.get(ctx.sessionId) ?? Promise.resolve();
    /** Starts only if this queued turn still has an interested caller. */
    const start = () => {
      ctx.signal.throwIfAborted();
      return run(ctx, prompt);
    };
    const current = prior.then(start, start);
    active.set(ctx.sessionId, current);
    try {
      return await current;
    } finally {
      if (active.get(ctx.sessionId) === current) active.delete(ctx.sessionId);
    }
  }

  /** Executes one person or scene input, preserving edited context across turns. */
  async function run(ctx: TurnOutputContext, prompt: string) {
    if (syncFiles) await exec("agrt", ["files", "pull"], { timeout: 30_000 });
    const key = createHash("sha256").update(ctx.sessionId).digest("hex");
    const directory = join(root, key);
    const workspace = join(directory, "workspace");
    const transcript = join(directory, "transcript.json");
    const statePath = join(directory, "state.json");
    const tracePath = join(directory, "trace.jsonl");
    const bin = join(directory, "bin");
    await mkdir(workspace, { recursive: true });
    await mkdir(bin, { recursive: true });
    await writeFile(
      join(bin, "portal-output"),
      `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(outputClient)} "$@"\n`,
      { mode: 0o755 },
    );
    await writeFile(
      join(bin, "portal-runtime"),
      `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(outputClient)} runtime "$@"\n`,
      { mode: 0o755 },
    );
    const saved = await loadState(statePath, ctx.history);
    if (
      saved?.turnId === ctx.turnId ||
      ctx.history.some(
        (event) =>
          event.payload.type === "toolCall" &&
          event.payload.turnId === ctx.turnId,
      )
    )
      throw new Error(
        "Interrupted turn was not rerun: shell side effects may already have happened. Send a new message to continue.",
      );
    let messages: ChatMessage[] =
      saved?.messages ??
      transcriptFromEvents(
        eventsBeforeTurn(ctx.history, ctx.turnId),
        ctx.fileBase,
      ).flatMap((turn): ChatMessage[] =>
        turn.role === "tool"
          ? []
          : [
              {
                role: turn.role,
                content: turn.blocks
                  .map((block) =>
                    block.type === "text"
                      ? block.text
                      : block.type === "file"
                        ? `files:${block.path}`
                        : "",
                  )
                  .join("\n"),
              },
            ],
      );
    messages.push({ role: "user", content: prompt });
    const state: SavedState = {
      turnId: ctx.turnId,
      sourceLength: ctx.history.length,
      sourceDigest: digest(ctx.history),
      messages,
      inputTokens: saved?.inputTokens ?? 0,
      outputTokens: saved?.outputTokens ?? 0,
    };
    /** Commits only validated memory; a crash never causes shell calls to replay. */
    async function save(): Promise<void> {
      state.messages = messages;
      await atomicWrite(statePath, JSON.stringify(state));
      await atomicWrite(transcript, JSON.stringify(messages, null, 2));
    }
    await save();
    await materializeUploads(ctx, workspace);
    const access = modelAccessFrom(env, "default");
    if (!access)
      throw new Error(
        "Set TOKENS_URL and AGRT_AUTH_TOKEN, or OPENROUTER_API_KEY and TOKENS_MODEL",
      );
    const model =
      access.via === "broker" ? withModelAlias(access, "default") : access;
    const runtime = runtimeAccessFrom(env);
    const facts = runtime
      ? (await readPicInfo(runtime, ctx.signal)).models.default
      : undefined;
    const started = Date.now();
    const deadline = AbortSignal.timeout(turnTimeoutMs);
    const signal = AbortSignal.any([ctx.signal, deadline]);
    const bridge = presentationBridge(ctx, {
      tools: runtime ? createRuntimeTools(runtime) : undefined,
      workspace,
      signal,
    });
    const childEnv = {
      ...env,
      ...bridge.env,
      PATH: `${bin}:${env.PATH ?? "/usr/bin:/bin"}`,
      FREEHAND_TRANSCRIPT: transcript,
      AGRT_AUTH_TOKEN: undefined,
      PIC_AUTH_TOKEN: undefined,
      PORTAL_BEARER_TOKEN: undefined,
      OPENROUTER_API_KEY: undefined,
    };
    let inputTokens = 0;
    let outputTokens = 0;
    let step = 0;
    let lastUsage = reportedUsage(undefined);
    let previousContextBytes = Buffer.byteLength(JSON.stringify(messages));
    await trace(tracePath, {
      kind: "turn-start",
      turnId: ctx.turnId,
      model: facts?.id ?? model.model,
      contextWindow: facts?.contextWindow ?? null,
    });
    try {
      for (;;) {
        signal.throwIfAborted();
        if (inputTokens + outputTokens >= turnTokens)
          throw new Error("Turn token budget reached");
        for (const steering of ctx.takeSteering())
          messages.push({ role: "user", content: contentText(steering) });
        const contextBytes = Buffer.byteLength(JSON.stringify(messages));
        const contextDelta = contextBytes - previousContextBytes;
        await atomicWrite(transcript, JSON.stringify(messages, null, 2));
        const meter = `[runtime] last request input ${lastUsage.inputTokens ?? "unknown"} tokens; cached ${lastUsage.cachedInputTokens ?? "unknown"} tokens | context change ${contextDelta} bytes | step ${step} | working context ${Buffer.byteLength(JSON.stringify(messages))} bytes | session tokens in ${state.inputTokens} out ${state.outputTokens} | turn tokens remaining ${turnTokens - inputTokens - outputTokens} | elapsed ${Date.now() - started} ms | time remaining ${turnTimeoutMs - (Date.now() - started)} ms | model ${facts?.id ?? model.model} | context window ${facts?.contextWindow ?? "unknown"}`;
        const requestMessages: ChatMessage[] = [
          { role: "system", content: systemPrompt(workspace, transcript) },
          ...messages,
          { role: "system", content: meter },
        ];
        const request: JsonObject = {};
        request.messages = requestMessages;
        request.tools = [TOOL];
        if (facts?.maxTokens !== undefined)
          request.max_tokens = facts.maxTokens;
        if (facts?.temperature !== undefined)
          request.temperature = facts.temperature;
        if (facts?.reasoning !== undefined) request.reasoning = facts.reasoning;
        const body = parseJsonText(
          await postChatCompletion(model, request, {
            signal,
            timeoutMs: Math.max(1, turnTimeoutMs - (Date.now() - started)),
          }),
        );
        const response = firstChoice(body)?.message;
        if (!response) throw new Error("Model returned no message");
        lastUsage = reportedUsage(body);
        previousContextBytes = contextBytes;
        await trace(tracePath, {
          kind: "model-response",
          turnId: ctx.turnId,
          step,
          model: facts?.id ?? model.model,
          contextBytes,
          contextDelta,
          elapsedMs: Date.now() - started,
          ...lastUsage,
        });
        if (lastUsage.inputTokens !== null || lastUsage.outputTokens !== null) {
          const input = lastUsage.inputTokens ?? 0;
          const output = lastUsage.outputTokens ?? 0;
          inputTokens += input;
          outputTokens += output;
          state.inputTokens += input;
          state.outputTokens += output;
        }
        const text = readString(response.content);
        if (text) {
          const message = ctx.message();
          message.text(text);
          message.end();
        }
        const echo = echoOf(response);
        if (!echo) {
          messages.push({ role: "assistant", content: text ?? "" });
          await save();
          return { usage: { inputTokens, outputTokens } };
        }
        const calls = pendingToolCalls(response);
        if (
          !calls.length ||
          !Array.isArray(response.tool_calls) ||
          calls.length !== response.tool_calls.length
        )
          throw new Error("Model returned malformed tool calls");
        const exchange: ChatMessage[] = [echo];
        for (const call of calls) {
          const command = readString(call.args?.command);
          const seconds =
            call.args?.timeout_s === undefined
              ? 120
              : readNumber(call.args.timeout_s);
          const activity = ctx.signal.aborted
            ? undefined
            : ctx.toolCall(call.name, call.args ?? {}, "Run shell process");
          activity?.inProgress();
          let result: string;
          let failed = false;
          const processFacts: JsonObject = {};
          try {
            signal.throwIfAborted();
            if (
              call.name !== "bash" ||
              command === undefined ||
              seconds === undefined ||
              !Number.isInteger(seconds) ||
              seconds < 1 ||
              seconds > 86400
            )
              throw new Error(
                "Expected bash(command: string, timeout_s?: integer 1–86400)",
              );
            const outputPath = join(
              workspace,
              `command-${ctx.turnId}-${step++}.log`,
            );
            const commandStarted = Date.now();
            const outcome = await runShell({
              command,
              cwd: workspace,
              env: childEnv,
              signal,
              timeoutMs: Math.min(
                seconds * 1000,
                Math.max(1, turnTimeoutMs - (Date.now() - started)),
              ),
              outputPath,
            });
            processFacts.exitCode = outcome.exitCode;
            processFacts.timedOut = outcome.timedOut;
            processFacts.durationMs = Date.now() - commandStarted;
            processFacts.outputPath = outputPath;
            result = `${await shellOutput(outputPath)}\n[process exited ${outcome.exitCode}; timed out ${outcome.timedOut}; duration ${processFacts.durationMs} ms; full output ${outputPath}]`;
            await trace(tracePath, {
              kind: "process-end",
              turnId: ctx.turnId,
              step,
              ...processFacts,
            });
            failed = outcome.exitCode !== 0;
            try {
              const edited = readTranscript(
                (await readOptional(transcript)) ?? "",
              );
              const before = JSON.stringify(messages);
              const after = JSON.stringify(edited);
              if (before !== after)
                await trace(tracePath, {
                  kind: "context-edit",
                  accepted: true,
                  turnId: ctx.turnId,
                  beforeBytes: Buffer.byteLength(before),
                  afterBytes: Buffer.byteLength(after),
                });
              messages = edited;
            } catch (error) {
              await trace(tracePath, {
                kind: "context-edit",
                accepted: false,
                turnId: ctx.turnId,
                reason:
                  error instanceof Error ? error.message : "invalid transcript",
              });
              result += `\n[Context edit rejected: ${error instanceof Error ? error.message : "invalid transcript"}]`;
            }
            // Keep the editable file limited to prior, complete exchanges until this batch is settled.
            await atomicWrite(transcript, JSON.stringify(messages, null, 2));
          } catch (error) {
            result = error instanceof Error ? error.message : "Command failed";
            failed = true;
          }
          exchange.push({
            role: "tool",
            tool_call_id: call.callId,
            content: result,
          });
          if (!ctx.signal.aborted) {
            if (failed)
              activity?.fail({ output: result, process: processFacts });
            else activity?.complete({ output: result, process: processFacts });
          }
        }
        messages.push(...exchange);
        // Validates generated tool pairing too, before committing a model-editable revision.
        messages = readTranscript(JSON.stringify(messages));
        await save();
      }
    } finally {
      bridge.close();
      if (syncFiles) await exec("agrt", ["files", "sync"], { timeout: 30_000 });
    }
  }

  return createAgentServer({
    name: "freehand",
    description: "A shell, editable working memory, and resource feedback.",
    hydration: "events",
    cutSeeds: false,
    capabilities: ["scene.v1", "blocks"],
    files: { store: new DiskFileStore(join(root, "session-files")) },
    runTurn: (ctx) => serialized(ctx, contentText(ctx.prompt)),
    runCustomTurn: (ctx) =>
      serialized(
        ctx,
        `Scene interaction ${JSON.stringify(ctx.input.name)}: ${JSON.stringify(ctx.input.data)}`,
      ),
  });
}

if (import.meta.main) {
  const agent = createFreehandAgent();
  Bun.serve({
    hostname: process.env.HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? 8080),
    fetch: agent.fetch,
    idleTimeout: 255,
  });
}
