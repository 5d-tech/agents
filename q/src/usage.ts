// Provider-reported usage only. Unknown requests poison totals, never become zero.
// Event format: each q.usage event carries only the record that changed (`record`) plus the turn's running totals; the scene folds them into the
// full list (scene/request-usage.js foldUsage). Version 1 events (a full `records` list) from older chats still fold. `requests` lets the scene
// notice a replay that started mid-turn and hide the total instead of understating it. A turn with some unknown requests reports the known
// sums with `incomplete:true`; `inputTokens`/`outputTokens` stay absent then, so nothing reads the partial sum as a total.

import {
  type AgentEvent,
  isJsonObject,
  type JsonObject,
  type Usage,
} from "@portal-protocol/core/v1";
import { isNumber, isObjectValue, isString } from "./runtime-value.ts";
/** The provider's prompt tokens for this chat's latest settled main-model request, read from its q.usage events, with `requestChars`, the
 * measured size of the request that produced them (absent on records written before 0.2.65); undefined when that request reported no count,
 * or there is none (no scene, or a version 1 chat). Memory-model requests are skipped: their prompt is the summarizer's, not the chat's. */
export function lastReportedInput(history: readonly AgentEvent[]) {
  for (let i = history.length - 1; i >= 0; i--) {
    const p = history[i]?.payload;
    if (p?.type !== "custom" || p.name !== "q.usage") continue;
    const record = isJsonObject(p.data) ? p.data.record : undefined;
    if (
      !isJsonObject(record) ||
      record.phase === "memory" ||
      record.status === "pending"
    )
      continue;
    const tokens = record.inputTokens ?? record.retryInputTokens;
    if (!(isNumber(tokens) && Number.isSafeInteger(tokens) && tokens >= 0))
      return undefined;
    const chars = record.requestChars;
    return isNumber(chars) && Number.isSafeInteger(chars) && chars > 0
      ? { tokens, requestChars: chars }
      : { tokens };
  }
  return undefined;
}
export class ModelUsage {
  private entries: (Usage | null)[] = [];
  constructor(private publish: (snapshot: JsonObject) => void) {}
  get count() {
    return this.entries.length;
  }
  at(request: number) {
    return this.entries[request - 1] ?? {};
  }
  latest() {
    return this.entries.at(-1) ?? {};
  }
  total(): Usage | undefined {
    if (!this.entries.length || this.entries.some((e) => !e)) return undefined;
    const inputTokens = this.entries.reduce((n, e) => n + e!.inputTokens!, 0);
    const outputTokens = this.entries.reduce((n, e) => n + e!.outputTokens!, 0);
    return Number.isSafeInteger(inputTokens) &&
      Number.isSafeInteger(outputTokens)
      ? { inputTokens, outputTokens }
      : undefined;
  }
  private known() {
    const known = this.entries.filter((e): e is Usage => !!e);
    return {
      inputTokens: known.reduce((n, e) => n + e.inputTokens!, 0),
      outputTokens: known.reduce((n, e) => n + e.outputTokens!, 0),
      unknownRequests: this.entries.length - known.length,
    };
  }
  private emit(record: JsonObject) {
    const total = this.total();
    const partial =
      !total && this.entries.some(Boolean) ? this.known() : undefined;
    this.publish(
      (() => {
        const record1 = {
          version: 2,
          requests: this.count,
          complete: !!total,
          record: { ...record },
          ...total,
        };
        if (
          partial &&
          Number.isSafeInteger(partial.inputTokens) &&
          Number.isSafeInteger(partial.outputTokens)
        )
          return {
            ...record1,
            incomplete: true,
            knownInputTokens: partial.inputTokens,
            knownOutputTokens: partial.outputTokens,
            unknownRequests: partial.unknownRequests,
          };
        return record1;
      })(),
    );
  }
  /** `requestChars`: the request's measured size (as the compaction trigger measures it), recorded on the request's usage records so the next
   * turn can scale the reported count by how much the request has grown since. */
  async request(
    send: () => Promise<string>,
    attribution: {
      phase?: string;
      model?: string;
      signal?: AbortSignal;
      requestChars?: number;
    } = {},
  ) {
    const started = performance.now();
    const index = this.entries.length;
    this.entries.push(null);
    const record: JsonObject = (() => {
      const record: JsonObject = {
        request: index + 1,
        kind: "response",
        status: "pending",
        phase: attribution.phase ?? "default",
      };
      if (attribution.model) record.model = attribution.model;
      if (
        attribution.requestChars !== undefined &&
        Number.isSafeInteger(attribution.requestChars) &&
        attribution.requestChars >= 0
      )
        record.requestChars = attribution.requestChars;
      return record;
    })();
    this.emit(record);
    try {
      // Race only the transport, not accounting: a late transport result cannot mutate
      // usage or publish events after cancellation has settled this request.
      const signal = attribution.signal;
      signal?.throwIfAborted();
      let abort: (() => void) | undefined;
      let raw: string;
      try {
        const request = send();
        raw = signal
          ? await Promise.race([
              request,
              new Promise<never>((_, reject) => {
                abort = () => reject(signal.reason);
                signal.addEventListener("abort", abort, { once: true });
                if (signal.aborted) abort();
              }),
            ])
          : await request;
      } finally {
        if (signal && abort) signal.removeEventListener("abort", abort);
      }
      const response = JSON.parse(raw);
      const message = response?.choices?.[0]?.message;
      record.kind = message?.tool_calls?.length
        ? "tools"
        : isString(message?.content)
          ? "answer"
          : "response";
      record.finishReason = isString(response?.choices?.[0]?.finish_reason)
        ? response.choices[0].finish_reason
        : null;
      record.status = "received";
      record.durationMs = Math.round(performance.now() - started);
      if (isString(response.model)) record.model = response.model;
      if (isString(response.provider)) record.provider = response.provider;
      // Two kinds of no-streaming retry. A refusal (HTTP 400 naming stream) spent no tokens, so the retry's usage is the request's usage.
      // An unparseable streamed body may have spent tokens that no usage chunk reported: keep the entry unknown and record the retry's
      // numbers separately, so the total reads incomplete rather than understated.
      const fb = response.qStreamFallback;
      const fallback = isString(fb?.reason) ? fb.reason : undefined;
      const unmetered = !!fallback && fb.kind !== "refused";
      if (fallback) record.streamFallback = fallback;
      const input = response?.usage?.prompt_tokens,
        output = response?.usage?.completion_tokens;
      if (
        Number.isSafeInteger(input) &&
        input >= 0 &&
        Number.isSafeInteger(output) &&
        output >= 0
      ) {
        if (unmetered) {
          record.retryInputTokens = input;
          record.retryOutputTokens = output;
        } else {
          this.entries[index] = { inputTokens: input, outputTokens: output };
          record.inputTokens = input;
          record.outputTokens = output;
        }
      }
      this.emit(record);
      return response;
    } catch (error) {
      record.failure =
        error instanceof Error && error.name === "AbortError"
          ? "cancelled"
          : error instanceof SyntaxError
            ? "malformed_response"
            : "transport_error";
      const code =
        error && isObjectValue(error) && "code" in error
          ? error.code
          : undefined;
      if (
        isString(code) &&
        [
          "ECONNRESET",
          "ECONNREFUSED",
          "ETIMEDOUT",
          "ENOTFOUND",
          "ABORT_ERR",
        ].includes(code)
      )
        record.errorCode = code;
      record.status = "failed";
      record.durationMs = Math.round(performance.now() - started);
      this.emit(record);
      throw error;
    }
  }
}
