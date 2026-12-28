// The model call that the custom-harness agents share. They speak the OpenAI
// chat-completions shape, which is what the platform Tokens broker serves to a
// sandboxed agent, and what OpenRouter serves to a process on a developer's
// machine. Only the base URL and the bearer differ (see `modelAccessFrom`).
//
// Each agent keeps its own tools, request body, and reply type; this module
// has the parts that are the same: where access comes from, one POST with a
// deadline of its own, what an HTTP fault means, and how tool calls are read.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import {
  type JsonObject,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";

/** Where and how to reach a model. */
export interface ModelAccess {
  completionsUrl: string;
  bearer: string;
  model: string;
  /** `broker` in a sandbox (the platform Tokens broker resolves model
   * aliases), `direct` on a developer's machine (OpenRouter, no aliases). */
  via: "broker" | "direct";
  /** Direct mode only: the model each alias name stands for, since
   * OpenRouter has never heard of the agent's aliases. Empty via the broker. */
  aliases: ModelAliasTable;
}

/** Model alias name → the model id it stands for, for direct mode. */
export interface ModelAliasTable {
  [alias: string]: string;
}

/** One chat message. The last two shapes carry a tool round: the model's own
 * message with its calls, given back as it was, and one result per call. */
export type ChatMessage =
  | { role: "system" | "user" | "assistant"; content: string }
  | { role: "assistant"; content: string | null; tool_calls: JsonValue[] }
  | { role: "tool"; tool_call_id: string; content: string };

/** One tool call the agent must answer before it asks the model again. */
export interface PendingToolCall {
  callId: string;
  name: string;
  /** The call's arguments, when they are a JSON object. */
  args: JsonObject | undefined;
}

/**
 * Resolves model access from the environment.
 *
 * In a sandbox the platform sets TOKENS_URL and AGRT_AUTH_TOKEN. The token is
 * passed through as it is and never inspected: on some substrates it is a
 * placeholder that the network layer replaces on the way out. On a developer's
 * machine neither is set, and OPENROUTER_API_KEY reaches OpenRouter directly.
 * `TOKENS_MODEL` overrides the agent's `defaultModel`.
 *
 * `directAliases` maps the agent's model alias names to real model ids for
 * direct mode only (see {@link aliasModelsFromManifest}); via the broker the
 * alias name itself is sent and the platform serves the model it pinned.
 */
export function modelAccessFrom(
  env: Record<string, string | undefined>,
  defaultModel: string,
  directAliases: ModelAliasTable = {},
): ModelAccess | undefined {
  const model = env.TOKENS_MODEL?.trim() || defaultModel;
  const tokensUrl = env.TOKENS_URL?.trim();
  const brokerToken = env.AGRT_AUTH_TOKEN?.trim();
  if (tokensUrl && brokerToken)
    return {
      completionsUrl: `${tokensUrl.replace(/\/$/u, "")}/chat/completions`,
      bearer: brokerToken,
      model,
      via: "broker",
      aliases: {},
    };
  const openRouterKey = env.OPENROUTER_API_KEY?.trim();
  if (!openRouterKey) return undefined;
  return {
    completionsUrl: "https://openrouter.ai/api/v1/chat/completions",
    bearer: openRouterKey,
    model,
    via: "direct",
    aliases: { ...directAliases },
  };
}

/**
 * The same access, aimed at one of the agent's model aliases (`fast`, say).
 * Via the broker the alias name is the request's `model`, and the platform
 * serves the model it pinned for that alias at launch. In direct mode the
 * alias is looked up in the access's alias table; an alias with no entry
 * throws, because OpenRouter would answer "no such model" anyway.
 */
export function withModelAlias(
  access: ModelAccess,
  alias: string,
): ModelAccess {
  if (access.via === "broker") return { ...access, model: alias };
  const model = access.aliases[alias];
  if (model === undefined)
    throw new Error(
      `the model alias "${alias}" has no model outside the platform broker`,
    );
  return { ...access, model };
}

/**
 * The first recommended model of each llm alias in an `agent.json`, for a
 * direct-mode alias table. Reads both forms of `runtime.model` (the single
 * form is the `default` alias). SystemOne aliases are left out: they are
 * served only through the broker. The manifest is read as untrusted JSON.
 */
export function aliasModelsFromManifest(
  manifest: JsonValue | undefined,
): ModelAliasTable {
  if (!isRecord(manifest) || !isRecord(manifest.runtime)) return {};
  const block = manifest.runtime.model;
  if (!isRecord(block)) return {};
  const single = "recommended" in block || "capabilities" in block;
  const slots: [string, JsonValue][] = single
    ? [["default", block]]
    : Object.entries(block);
  const table: ModelAliasTable = {};
  for (const [alias, slot] of slots) {
    if (!isRecord(slot)) continue;
    const type = readString(slot.type) ?? "llm";
    const first = Array.isArray(slot.recommended)
      ? readString(slot.recommended[0])
      : undefined;
    if (type === "llm" && first) table[alias] = first;
  }
  return table;
}

/** Says what an HTTP fault from the model service means for the user. */
export function modelFaultMessage(status: number): string {
  if (status === 402)
    return "the model account does not have enough credit for this request";
  if (status === 401 || status === 403)
    return "the model service refused my credentials";
  if (status === 429) return "the model service is rate limited right now";
  return `the model service answered HTTP ${status}`;
}

/** The part of `fetch` the model client uses; tests pass a function. */
export type ModelFetcher = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

/** How one completion request is sent. */
export interface CompletionOptions {
  signal: AbortSignal;
  /** Our own deadline. Without it the call inherits Bun's 300 s fetch
   * default, and a stalled broker stalls the turn for that long. */
  timeoutMs: number;
  fetcher?: ModelFetcher;
}

/**
 * Posts one chat-completions request and returns the response body as text.
 * The request body is the agent's: `model` is filled in from `access`. A
 * fault throws an Error whose message the user can be told; the bearer is
 * never part of it.
 */
export async function postChatCompletion(
  access: ModelAccess,
  body: JsonObject,
  options: CompletionOptions,
): Promise<string> {
  const deadline = AbortSignal.timeout(options.timeoutMs);
  let response: Response;
  try {
    response = await (options.fetcher ?? fetch)(access.completionsUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${access.bearer}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: access.model, ...body }),
      signal: AbortSignal.any([options.signal, deadline]),
    });
  } catch (error) {
    // Name our own deadline: a bare "The operation timed out." in the
    // transcript says nothing about which call failed.
    if (deadline.aborted && !options.signal.aborted)
      throw new Error(
        `the model did not answer within ${options.timeoutMs / 1000} seconds`,
      );
    throw error;
  }
  if (!response.ok) throw new Error(modelFaultMessage(response.status));
  return await response.text();
}

/** What a streamed completion reports while it arrives. */
export interface StreamProgress {
  /** Characters of answer text received so far. */
  chars: number;
  /** Characters of reasoning text received so far (providers that stream it). */
  reasoningChars: number;
}

/** How one streamed completion request is sent. */
export interface StreamOptions extends CompletionOptions {
  /** Each piece of answer text, in order, as it arrives. Tool-call deltas are
   * never passed here; they are assembled into the returned body. */
  onText?: (delta: string) => void;
  /** Called after every chunk with the running counts. */
  onProgress?: (progress: StreamProgress) => void;
  /** Max silence between chunks once the response headers or first chunk arrived.
   * Default: `Math.min(60_000, timeoutMs)`. */
  idleTimeoutMs?: number;
  /** Hard wall-clock ceiling for the whole stream.
   * Default: `Math.max(600_000, timeoutMs)`. */
  totalTimeoutMs?: number;
}

/** A streamed model call that ran out of time. */
export class StreamTimeoutError extends Error {
  override readonly name = "StreamTimeoutError";
  constructor(
    readonly kind: "first-byte" | "idle" | "total",
    message: string,
  ) {
    super(message);
  }
}

/** A tool call being assembled from streamed fragments. */
interface StreamedCall {
  id: string;
  name: string;
  arguments: string;
}

/**
 * Posts one chat-completions request with `stream: true` and returns a body
 * of the same shape `postChatCompletion` returns, so every reader of that
 * body (usage, first choice, tool calls) is unchanged. Text goes to `onText`
 * as it arrives; tool-call fragments are assembled by index and returned
 * whole. Usage comes only from the provider's final usage chunk
 * (`stream_options.include_usage`): a stream without one returns a body with
 * no `usage`, which the caller records as unknown, never zero.
 *
 * A provider that ignores `stream` and answers with plain JSON is accepted:
 * its message text is passed to `onText` once and the body is returned as
 * is. A stream that ends with no finish reason was cut off and throws.
 * Abort and the deadline behave exactly as in `postChatCompletion`.
 */
async function streamOnce(
  access: ModelAccess,
  body: JsonObject,
  options: StreamOptions,
  startedAt: number,
): Promise<string> {
  const idleTimeoutMs =
    options.idleTimeoutMs ?? Math.min(60_000, options.timeoutMs);
  const totalTimeoutMs =
    options.totalTimeoutMs ?? Math.max(600_000, options.timeoutMs);
  const controller = new AbortController();
  const signal = AbortSignal.any([options.signal, controller.signal]);
  let timeoutKind: StreamTimeoutError["kind"] | undefined;
  const seconds = (ms: number) => ms / 1000;
  const timeoutError = () => {
    const kind = timeoutKind ?? "first-byte";
    if (kind === "idle")
      return new StreamTimeoutError(
        "idle",
        `the model stopped streaming for ${seconds(idleTimeoutMs)} seconds`,
      );
    if (kind === "total")
      return new StreamTimeoutError(
        "total",
        `the model stream exceeded the ${totalTimeoutMs / 60_000}-minute limit`,
      );
    return new StreamTimeoutError(
      "first-byte",
      `the model did not start answering within ${seconds(options.timeoutMs)} seconds`,
    );
  };
  const expire = (kind: StreamTimeoutError["kind"]) => {
    if (timeoutKind || controller.signal.aborted) return;
    timeoutKind = kind;
    controller.abort();
  };
  let firstTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(
    () => expire("first-byte"),
    options.timeoutMs,
  );
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const totalTimer = setTimeout(() => expire("total"), totalTimeoutMs);
  let sawChunk = false;
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => expire("idle"), idleTimeoutMs);
  };
  const noteActivity = () => {
    if (!sawChunk) {
      sawChunk = true;
      if (firstTimer) clearTimeout(firstTimer);
      firstTimer = undefined;
    }
    armIdle();
  };
  const clearTimers = () => {
    if (firstTimer) clearTimeout(firstTimer);
    if (idleTimer) clearTimeout(idleTimer);
    clearTimeout(totalTimer);
  };
  const onCallerAbort = () => controller.abort();
  if (options.signal.aborted) controller.abort();
  else options.signal.addEventListener("abort", onCallerAbort, { once: true });
  let response: Response;
  try {
    response = await (options.fetcher ?? fetch)(access.completionsUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${access.bearer}`,
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify({
        model: access.model,
        ...body,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal,
    });
  } catch (error) {
    clearTimers();
    options.signal.removeEventListener("abort", onCallerAbort);
    if (timeoutKind && !options.signal.aborted) throw timeoutError();
    throw error;
  }
  try {
    // Headers arrived: the connection is open, so silence from here is an idle stall.
    armIdle();
    if (!response.ok) {
      // An endpoint that refuses `stream` or `stream_options` says so in a 400: ask once more without streaming.
      // Any other fault (including a 400 about something else) is reported as before.
      if (response.status === 400) {
        const detail = await response.text().catch(() => "");
        // Name the parameter, not any word containing it ("Upstream error: prompt is too long" is not a refusal of streaming).
        if (/\bstream(_options|ing)?\b/iu.test(detail))
          return await plainFallback(
            access,
            body,
            options,
            startedAt,
            "the endpoint refused stream",
            "refused",
          );
      }
      throw new Error(modelFaultMessage(response.status));
    }
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("text/event-stream") || !response.body) {
      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        clearTimers();
        options.signal.removeEventListener("abort", onCallerAbort);
        if (timeoutKind && !options.signal.aborted) throw timeoutError();
        throw error;
      }
      noteActivity();
      if (parseJsonText(text) !== undefined) {
        const whole = firstChoice(parseJsonText(text));
        const content = readString(whole?.message.content);
        if (content) options.onText?.(content);
        return text;
      }
      // The content type cannot be trusted: a proxy that buffers the body and labels it JSON still delivers an event stream
      // (pilot-10). Judge by the bytes: event-stream lines are read as one; anything else is not an answer we can parse.
      if (!/(^|\n)[ \t]*(data:|:)/u.test(text))
        throw new StreamParseError(
          "the model service answered with a body that is neither JSON nor an event stream",
        );
      response = new Response(text);
    }

    let id: string | undefined;
    let model: string | undefined;
    let provider: string | undefined;
    let content = "";
    let sawContent = false;
    let reasoningChars = 0;
    let finish: string | undefined;
    let usage: JsonValue | undefined;
    const calls = new Map<number, StreamedCall>();
    let ended = false;

    const take = (chunk: JsonValue | undefined): void => {
      if (!isRecord(chunk)) return;
      if (chunk.error !== undefined) {
        // Fixed text only: a provider's message is free text that would reach the answer, the audit and the scene. A short code or type token
        // is kept, but only when it is a plain identifier or number.
        const raw = isRecord(chunk.error)
          ? (chunk.error.code ?? chunk.error.type)
          : undefined;
        const token = Number.isSafeInteger(raw)
          ? String(raw)
          : (readString(raw) ?? "");
        throw new Error(
          `the model service reported an error while streaming${/^[a-z0-9_.-]{1,40}$/u.test(token) ? ` (${token})` : ""}`,
        );
      }
      id ??= readString(chunk.id);
      model = readString(chunk.model) ?? model;
      // The upstream provider a routing service reports (OpenRouter-style `provider`): kept so a cache miss can be attributed to a route.
      provider = readString(chunk.provider) ?? provider;
      if (isRecord(chunk.usage)) usage = chunk.usage;
      const choice = Array.isArray(chunk.choices)
        ? chunk.choices[0]
        : undefined;
      if (!isRecord(choice)) return;
      const reason = readString(choice.finish_reason);
      if (reason) finish = reason;
      const delta = choice.delta;
      if (!isRecord(delta)) return;
      const text = readString(delta.content);
      if (text) {
        sawContent = true;
        content += text;
        options.onText?.(text);
      }
      for (const key of ["reasoning", "reasoning_content"] as const) {
        const thought = readString(delta[key]);
        if (thought) reasoningChars += thought.length;
      }
      if (Array.isArray(delta.tool_calls))
        for (const fragment of delta.tool_calls) {
          if (!isRecord(fragment)) continue;
          const id = readString(fragment.id);
          const last = calls.size ? Math.max(...calls.keys()) : -1;
          // No `index` (some compatible servers): a fragment with a new id opens the next call, anything else continues the last.
          const lastId = calls.get(last)?.id;
          const fallbackIndex =
            last < 0 ? 0 : id && lastId && id !== lastId ? last + 1 : last;
          const index = readNumber(fragment.index) ?? fallbackIndex;
          const call = calls.get(index) ?? { id: "", name: "", arguments: "" };
          calls.set(index, call);
          call.id ||= readString(fragment.id) ?? "";
          if (isRecord(fragment.function)) {
            call.name ||= readString(fragment.function.name) ?? "";
            call.arguments += readString(fragment.function.arguments) ?? "";
          }
        }
      options.onProgress?.({ chars: content.length, reasoningChars });
    };

    /** One server-sent event: its data lines joined, comments ignored. */
    const event = (raw: string, last = false): void => {
      const data = raw
        .split(/\r\n|\r|\n/u)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /u, ""))
        .join("\n");
      if (!data) return;
      if (data.trim() === "[DONE]") {
        ended = true;
        return;
      }
      const parsed = parseJsonText(data);
      // A payload that does not parse is a broken stream, not a chunk to skip: skipped text would give a silently short answer.
      // (The unterminated text left when the body ends is a cut stream, which the missing finish reason reports.)
      if (parsed === undefined) {
        if (last) return;
        throw new StreamParseError(
          "the model stream carried an event that is not JSON",
        );
      }
      take(parsed);
    };

    const reader = response.body!.getReader();
    try {
      const decoder = new TextDecoder();
      let pending = "";
      while (!ended) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) noteActivity();
        pending += decoder.decode(value, { stream: true });
        for (;;) {
          const boundary = /\r\n\r\n|\n\n|\r\r/u.exec(pending);
          if (!boundary || ended) break;
          event(pending.slice(0, boundary.index));
          pending = pending.slice(boundary.index + boundary[0].length);
        }
        // One event that never ends must not grow without bound.
        if (pending.length > MAX_PENDING_CHARS)
          throw new StreamParseError(
            "the model stream sent an event larger than the allowed size",
          );
      }
      pending += decoder.decode();
      if (!ended && pending.trim()) event(pending, true);
    } catch (error) {
      if (timeoutKind && !options.signal.aborted) throw timeoutError();
      throw error;
    } finally {
      clearTimers();
      options.signal.removeEventListener("abort", onCallerAbort);
      // [DONE] ends the answer even if the server keeps the body open; an error leaves no read pending.
      void reader.cancel().catch(() => {});
    }
    if (!finish)
      throw new StreamParseError(
        "the model stream ended before the answer was complete",
      );

    const toolCalls = [...calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, call]) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments },
      }));
    const message: JsonObject = {
      role: "assistant",
      content: sawContent || toolCalls.length === 0 ? content : null,
    };
    if (toolCalls.length) message.tool_calls = toolCalls;
    const completion: JsonObject = {
      choices: [{ index: 0, finish_reason: finish, message }],
    };
    if (id) completion.id = id;
    if (model) completion.model = model;
    if (provider) completion.provider = provider;
    if (usage !== undefined) completion.usage = usage;
    return JSON.stringify(completion);
  } finally {
    clearTimers();
    options.signal.removeEventListener("abort", onCallerAbort);
  }
}

/** Least time worth spending on a no-streaming retry, milliseconds. */
const MIN_FALLBACK_MS = 1000;

/** The most unframed text a stream may hold while waiting for an event boundary. */
const MAX_PENDING_CHARS = 1_000_000;

/** A streamed body that cannot be read as an answer (as opposed to a provider fault, an abort or the deadline). */
export class StreamParseError extends Error {
  override readonly name = "StreamParseError";
}

/**
 * Asks once more without streaming and returns that body, marked with why: `qStreamFallback.reason`. Text is reported to
 * `onText` once. The marker lets a caller count fallbacks; the failed streamed attempt's own usage is unknown.
 */
async function plainFallback(
  access: ModelAccess,
  body: JsonObject,
  options: StreamOptions,
  startedAt: number,
  reason: string,
  kind: "refused" | "unparseable",
): Promise<string> {
  // One request never outlives its own deadline: the retry gets only what the first attempt left.
  const remaining = options.timeoutMs - (Date.now() - startedAt);
  if (remaining < MIN_FALLBACK_MS)
    throw new Error(
      `the model did not answer within ${options.timeoutMs / 1000} seconds`,
    );
  const text = await postChatCompletion(access, body, {
    ...options,
    timeoutMs: remaining,
  });
  const parsed = parseJsonText(text);
  const plain = firstChoice(parsed);
  const content = readString(plain?.message.content);
  if (content) options.onText?.(content);
  return isRecord(parsed)
    ? JSON.stringify({ ...parsed, qStreamFallback: { reason, kind } })
    : text;
}

/**
 * Streaming `postChatCompletion` (see `streamOnce` above for the wire rules). If the streamed body cannot be parsed
 * and no text has been shown yet, the request is repeated once without streaming; the returned body then carries
 * `qStreamFallback`. Once text has been shown a broken stream is an error, as before.
 */
export async function postChatCompletionStream(
  access: ModelAccess,
  body: JsonObject,
  options: StreamOptions,
): Promise<string> {
  const startedAt = Date.now();
  let shown = false;
  const guarded: StreamOptions = { ...options };
  // Text counts as shown only when someone receives it. A memory stream may retry.
  const onText = options.onText;
  if (onText) {
    guarded.onText = (delta) => {
      shown = true;
      onText(delta);
    };
  }
  try {
    return await streamOnce(access, body, guarded, startedAt);
  } catch (error) {
    if (
      error instanceof StreamTimeoutError &&
      (error.kind === "first-byte" || error.kind === "idle") &&
      !shown &&
      !options.signal.aborted
    ) {
      const totalTimeoutMs =
        options.totalTimeoutMs ?? Math.max(600_000, options.timeoutMs);
      const remaining = totalTimeoutMs - (Date.now() - startedAt);
      if (remaining <= 0)
        throw new StreamTimeoutError(
          "total",
          `the model stream exceeded the ${totalTimeoutMs / 60_000}-minute limit`,
        );
      return await streamOnce(
        access,
        body,
        { ...guarded, totalTimeoutMs: remaining },
        startedAt,
      );
    }
    if (!(error instanceof StreamParseError) || shown || options.signal.aborted)
      throw error;
    return await plainFallback(
      access,
      body,
      options,
      startedAt,
      error.message,
      "unparseable",
    );
  }
}

/** Reads the first choice of a response body, when it has a message. */
export function firstChoice(
  body: JsonValue | undefined,
): { choice: JsonObject; message: JsonObject } | undefined {
  if (!isRecord(body) || !Array.isArray(body.choices)) return undefined;
  const choice = body.choices[0];
  return isRecord(choice) && isRecord(choice.message)
    ? { choice, message: choice.message }
    : undefined;
}

/**
 * Reads the arguments of the first call of one tool. `undefined` says the
 * model did not call it; `null` says it called it with arguments that are
 * not JSON (a cut-off answer, most often).
 */
export function toolArguments(
  message: JsonObject,
  toolName: string,
): JsonValue | undefined {
  if (!Array.isArray(message.tool_calls)) return undefined;
  for (const call of message.tool_calls) {
    if (!isRecord(call) || !isRecord(call.function)) continue;
    if (call.function.name !== toolName) continue;
    const raw = readString(call.function.arguments);
    return raw === undefined ? undefined : (parseJsonText(raw) ?? null);
  }
  return undefined;
}

/** Reads every tool call of a message in the form an agent answers. A call
 * with no id or no name cannot be answered and is left out. */
export function pendingToolCalls(message: JsonObject): PendingToolCall[] {
  if (!Array.isArray(message.tool_calls)) return [];
  return message.tool_calls.flatMap((call) => {
    if (!isRecord(call) || !isRecord(call.function)) return [];
    const callId = readString(call.id);
    const name = readString(call.function.name);
    if (!callId || !name) return [];
    const raw = readString(call.function.arguments);
    const parsed = raw === undefined ? undefined : parseJsonText(raw);
    return [{ callId, name, args: isRecord(parsed) ? parsed : undefined }];
  });
}

/** The model's message in the form the service wants it back, when it
 * called tools. */
export function echoOf(message: JsonObject): ChatMessage | undefined {
  if (!Array.isArray(message.tool_calls) || message.tool_calls.length === 0)
    return undefined;
  return {
    role: "assistant",
    content: readString(message.content) ?? null,
    tool_calls: message.tool_calls,
  };
}
