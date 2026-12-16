// The model call: OpenAI chat-completions with `stream: true`, read as
// server-sent events so op lines reach the board while the model is still
// writing. Access works like silver's @5d-tech/agent-core (`modelAccessFrom`): in a
// sandbox the platform sets TOKENS_URL + AGRT_AUTH_TOKEN (the Tokens broker);
// on a developer's machine OPENROUTER_API_KEY reaches OpenRouter directly.
// The bearer is never logged or put in an error message.
//
// Two models, by role (agent.json `runtime.model` aliases):
//   draw  the `default` alias: writes the drawing (fast, text only)
//   look  the `vision` alias: looks at the board and fixes what's wrong
// Through the broker a request names the alias and the launch decides the
// model. Directly, TOKENS_MODEL and LOOK_MODEL pick them.

import { picAccessFrom } from "@5d-tech/agent-core";
import type { JsonValue } from "@portal-protocol/core/v1";
import { fields, isRecord, readNumber, readString } from "../board/decode.ts";

/** The drawing model the manifest recommends. `TOKENS_MODEL` overrides it locally. */
export const DEFAULT_MODEL = "deepseek/deepseek-v4-flash";
/** The looking model (needs vision). `LOOK_MODEL` overrides it locally. */
export const DEFAULT_LOOK_MODEL = "anthropic/claude-haiku-5.5";

export type ModelRole = "draw" | "look";

/** A drawing reply is short; a stalled stream must not hold the turn. */
const STREAM_TIMEOUT_MS = 60_000;

export interface ModelAccess {
  completionsUrl: string;
  bearer: string;
  /** What each role sends as `model`: an alias (broker) or a model id (direct). */
  models: Record<ModelRole, string>;
  via: "broker" | "direct";
}

export function modelAccessFrom(
  env: Record<string, string | undefined>,
): ModelAccess | undefined {
  const { tokensUrl, bearer: brokerToken } = picAccessFrom(env);
  if (tokensUrl && brokerToken)
    return {
      completionsUrl: `${tokensUrl.replace(/\/$/u, "")}/chat/completions`,
      bearer: brokerToken,
      models: { draw: "default", look: "vision" },
      via: "broker",
    };
  const key = env.OPENROUTER_API_KEY?.trim();
  if (!key) return undefined;
  return {
    completionsUrl: "https://openrouter.ai/api/v1/chat/completions",
    bearer: key,
    models: {
      draw: env.TOKENS_MODEL?.trim() || DEFAULT_MODEL,
      look: env.LOOK_MODEL?.trim() || DEFAULT_LOOK_MODEL,
    },
    via: "direct",
  };
}

/** A message part: text, or an image (a data: URL), for models with vision. */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

/** One piece of a streamed reply. */
export type StreamPart =
  | { kind: "text"; text: string }
  /** Hidden thinking the model streamed (logged for timing, never shown). */
  | { kind: "reasoning"; text: string }
  | { kind: "usage"; inputTokens?: number; outputTokens?: number };

/** The function the agent calls; tests pass a fake. `role` picks the model (default draw). */
export type StreamChat = (
  messages: ChatMessage[],
  signal: AbortSignal,
  role?: ModelRole,
) => AsyncIterable<StreamPart>;

function faultMessage(status: number): string {
  if (status === 402)
    return "the model account does not have enough credit for this request";
  if (status === 401 || status === 403)
    return "the model service refused my credentials";
  if (status === 429) return "the model service is rate limited right now";
  return `the model service answered HTTP ${status}`;
}

/** Reads one SSE `data:` payload; anything unexpected yields nothing. */
export function partsFromChunk(data: string): StreamPart[] {
  let chunk: JsonValue;
  try {
    chunk = JSON.parse(data);
  } catch {
    return [];
  }
  const out: StreamPart[] = [];
  const { choices, usage, error } = fields(chunk);
  // Any object or array under `error` is a failure report.
  if (isRecord(error) || Array.isArray(error)) {
    const message = readString(fields(error).message);
    throw new Error(`the model stream failed: ${message ?? "unknown error"}`);
  }
  if (Array.isArray(choices)) {
    const delta = fields(fields(choices[0]).delta);
    const reasoning = readString(delta.reasoning);
    const content = readString(delta.content);
    if (reasoning) out.push({ kind: "reasoning", text: reasoning });
    if (content) out.push({ kind: "text", text: content });
  }
  if (isRecord(usage) || Array.isArray(usage)) {
    const u = fields(usage);
    out.push({
      kind: "usage",
      inputTokens: readNumber(u.prompt_tokens),
      outputTokens: readNumber(u.completion_tokens),
    });
  }
  return out;
}

export interface StreamOptions {
  maxTokens: number;
  /** Ask the model to think before answering. Off by default: thinking is
   * hidden time before the first stroke. */
  reasoning?: boolean;
  temperature?: number;
  fetcher?: (url: string, init: RequestInit) => Promise<Response>;
}

export function createStreamChat(
  access: ModelAccess,
  options: StreamOptions,
): StreamChat {
  // Models that refused to answer without reasoning: they get the lightest kind.
  const mustReason = new Set<string>();
  return async function* (messages, signal, role = "draw") {
    const deadline = AbortSignal.timeout(STREAM_TIMEOUT_MS);
    const model = access.models[role];
    const request = () =>
      (options.fetcher ?? fetch)(access.completionsUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${access.bearer}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          stream: true,
          max_tokens: options.maxTokens,
          temperature: options.temperature ?? 0.4,
          usage: { include: true },
          reasoning: options.reasoning
            ? { enabled: true }
            : mustReason.has(model)
              ? { effort: "low" }
              : { enabled: false },
        }),
        signal: AbortSignal.any([signal, deadline]),
      });
    let response: Response;
    try {
      response = await request();
      if (
        response.status === 400 &&
        !options.reasoning &&
        !mustReason.has(model)
      ) {
        const detail = await response
          .clone()
          .text()
          .catch(() => "");
        if (/reasoning is mandatory/i.test(detail)) {
          mustReason.add(model);
          response = await request();
        }
      }
    } catch (error) {
      if (deadline.aborted && !signal.aborted)
        throw new Error(
          `the model did not answer within ${STREAM_TIMEOUT_MS / 1000} seconds`,
        );
      throw error;
    }
    if (!response.ok || !response.body) {
      // The reason stays in the log; the person gets the short message.
      const detail = await response.text().catch(() => "");
      if (detail)
        console.error(
          `[model] ${model} HTTP ${response.status}: ${detail.slice(0, 400)}`,
        );
      throw new Error(faultMessage(response.status));
    }

    const decoder = new TextDecoder();
    let buffer = "";
    for await (const bytes of response.body) {
      buffer += decoder.decode(bytes, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        // Comments (": OPENROUTER PROCESSING") and other fields are keep-alives.
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        yield* partsFromChunk(data);
      }
    }
  };
}
