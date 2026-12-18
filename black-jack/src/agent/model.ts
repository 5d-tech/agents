// The model call: one OpenAI-compatible chat completion. Where the model is
// comes from the environment, following the protocols repo's PIC contract
// (axe/specs/agent-process.md, ModelBroker.md):
//
//   sandbox  TOKENS_URL + AGRT_AUTH_TOKEN; `model` is an alias ("default")
//            that the broker resolves to what the launch pinned
//   dev      OPENROUTER_API_KEY (+ TOKENS_MODEL), or any OpenAI-compatible
//            endpoint with MODEL_BASE_URL + MODEL_API_KEY
//
// Keep the bearer out of logs.

import { picAccessFrom } from "@5d-tech/agent-core";
import {
  type JsonRecord,
  parseJson,
  readArray,
  readRecord,
  readString,
} from "../shared/json.ts";

export interface ModelAccess {
  completionsUrl: string;
  bearer: string;
  model: string;
  via: "broker" | "direct";
}

export const DEFAULT_DIRECT_MODEL = "anthropic/claude-haiku-4.5";

export function modelAccessFrom(
  env: Record<string, string | undefined>,
): ModelAccess | undefined {
  const { tokensUrl, bearer: brokerToken } = picAccessFrom(env);
  if (tokensUrl && brokerToken)
    return {
      completionsUrl: `${tokensUrl.replace(/\/$/, "")}/chat/completions`,
      bearer: brokerToken,
      model: env.TOKENS_MODEL?.trim() || "default",
      via: "broker",
    };
  const base = env.MODEL_BASE_URL?.trim();
  const key = env.MODEL_API_KEY?.trim();
  if (base && key)
    return {
      completionsUrl: `${base.replace(/\/$/, "")}/chat/completions`,
      bearer: key,
      model: env.TOKENS_MODEL?.trim() || DEFAULT_DIRECT_MODEL,
      via: "direct",
    };
  const openRouter = env.OPENROUTER_API_KEY?.trim();
  if (openRouter)
    return {
      completionsUrl: "https://openrouter.ai/api/v1/chat/completions",
      bearer: openRouter,
      model: env.TOKENS_MODEL?.trim() || DEFAULT_DIRECT_MODEL,
      via: "direct",
    };
  return undefined;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompleteOptions {
  signal?: AbortSignal;
  timeoutMs: number;
  maxTokens: number;
  temperature?: number;
}

export type Complete = (
  messages: ChatMessage[],
  options: CompleteOptions,
) => Promise<string>;

/** The one fetch call the model client makes; tests pass a fake. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

function faultMessage(status: number): string {
  if (status === 402) return "the model account is out of credit";
  if (status === 401 || status === 403)
    return "the model service refused my credentials";
  if (status === 429) return "the model service is rate limited";
  return `the model service answered HTTP ${status}`;
}

/** The first choice's message in a chat-completions body, or an empty
 * object. A body that is not JSON is a model fault; callers fall back. */
function firstMessage(body: string): JsonRecord {
  const choices = readArray(readRecord(parseJson(body)).choices);
  return readRecord(readRecord(choices?.[0]).message);
}

/** Reads the assistant text out of a chat-completions body, or "". */
export function completionText(body: string): string {
  const content = firstMessage(body).content;
  const text = readString(content);
  if (text !== undefined) return text.trim();
  const parts = readArray(content);
  if (parts)
    return parts
      .map((part) => readString(readRecord(part).text) ?? "")
      .join("")
      .trim();
  return "";
}

export function createComplete(
  access: ModelAccess,
  fetcher: Fetch = fetch,
): Complete {
  return async (messages, options) => {
    const deadline = AbortSignal.timeout(options.timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, deadline])
      : deadline;
    let response: Response;
    try {
      response = await fetcher(access.completionsUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${access.bearer}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: access.model,
          messages,
          max_tokens: options.maxTokens,
          temperature: options.temperature ?? 0.9,
        }),
        signal,
      });
    } catch (error) {
      if (deadline.aborted && !options.signal?.aborted)
        throw new Error(
          `the model did not answer within ${options.timeoutMs / 1000}s`,
        );
      throw error;
    }
    if (!response.ok) throw new Error(faultMessage(response.status));
    return completionText(await response.text());
  };
}

// ---------------------------------------------------------------------------
// Tool calling (the teacher). Same endpoint, OpenAI-style `tools`; the
// broker passes `tools` through (protocols/axe/specs/ModelBroker.md).
// ---------------------------------------------------------------------------

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON text from the model: untrusted, parse defensively. */
  arguments: string;
}

export type ToolChatMessage =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: {
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: JsonRecord;
  };
}

export interface ToolTurn {
  content: string;
  toolCalls: ToolCall[];
}

export type CompleteTools = (
  messages: ToolChatMessage[],
  tools: ToolDefinition[],
  options: CompleteOptions,
) => Promise<ToolTurn>;

/** Reads text and tool calls out of a chat-completions body. */
export function toolTurnFrom(body: string): ToolTurn {
  const calls = readArray(firstMessage(body).tool_calls) ?? [];
  return {
    content: completionText(body),
    toolCalls: calls.flatMap((raw, i) => {
      const call = readRecord(raw);
      const fn = readRecord(call.function);
      const name = readString(fn.name);
      if (name === undefined) return [];
      const args = fn.arguments;
      return [
        {
          id: readString(call.id) || `call_${i}`,
          name,
          arguments: readString(args) ?? JSON.stringify(args ?? {}),
        },
      ];
    }),
  };
}

export function createCompleteTools(
  access: ModelAccess,
  fetcher: Fetch = fetch,
): CompleteTools {
  return async (messages, tools, options) => {
    const deadline = AbortSignal.timeout(options.timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, deadline])
      : deadline;
    let response: Response;
    try {
      response = await fetcher(access.completionsUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${access.bearer}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: access.model,
          messages,
          tools,
          tool_choice: "auto",
          max_tokens: options.maxTokens,
          temperature: options.temperature ?? 0.4,
        }),
        signal,
      });
    } catch (error) {
      if (deadline.aborted && !options.signal?.aborted)
        throw new Error(
          `the model did not answer within ${options.timeoutMs / 1000}s`,
        );
      throw error;
    }
    if (!response.ok) throw new Error(faultMessage(response.status));
    return toolTurnFrom(await response.text());
  };
}

export const DEFAULT_TEACHER_MODEL = "anthropic/claude-sonnet-4.5";

/** The teacher's model: the `teacher` alias on the broker; on a laptop,
 * TEACHER_MODEL (or a capable default) on the same endpoint as the dealer. */
export function teacherAccessFrom(
  env: Record<string, string | undefined>,
): ModelAccess | undefined {
  const base = modelAccessFrom(env);
  if (!base) return undefined;
  if (base.via === "broker")
    return { ...base, model: env.TEACHER_MODEL?.trim() || "teacher" };
  return { ...base, model: env.TEACHER_MODEL?.trim() || DEFAULT_TEACHER_MODEL };
}
