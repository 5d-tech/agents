// Decoders for the OpenRouter response fields used by the prototype agent.
//
// OpenRouter is an untrusted HTTP and SSE boundary. These decoders build new
// values so malformed or unknown response fields cannot enter agent state.

import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { parseJsonObjectText } from "@portal-protocol/core/v1";

export interface ToolCallDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

export interface CompletionChunk {
  choices?: {
    delta?: {
      content?: string;
      reasoning?: string;
      tool_calls?: ToolCallDelta[];
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** Result of decoding a nullable optional OpenRouter string field. */
interface OptionalStringField {
  valid: boolean;
  value?: string;
}

/** Reads one JSON value as a string when its wire type is correct. */
function jsonString(value: JsonValue | undefined): string | undefined {
  return String(value) === value ? value : undefined;
}

/** Reads one JSON value as a finite number when its wire type is correct. */
function jsonNumber(value: JsonValue | undefined): number | undefined {
  return Number(value) === value && Number.isFinite(Number(value))
    ? Number(value)
    : undefined;
}

/** Returns true when a nested JSON value is an object. */
function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== null &&
    value !== undefined &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

/** Parses one streamed tool-call delta. */
function parseToolCallDelta(value: JsonValue): ToolCallDelta | undefined {
  if (!isJsonObject(value)) return undefined;
  const index = jsonNumber(value.index);
  const id = jsonString(value.id);
  if (
    (value.index !== undefined && index === undefined) ||
    (value.id !== undefined && id === undefined)
  ) {
    return undefined;
  }
  const delta: ToolCallDelta = {};
  if (index !== undefined) delta.index = index;
  if (id !== undefined) delta.id = id;
  if (value.function !== undefined) {
    if (!isJsonObject(value.function)) return undefined;
    const name = jsonString(value.function.name);
    const argumentsJson = jsonString(value.function.arguments);
    if (
      (value.function.name !== undefined && name === undefined) ||
      (value.function.arguments !== undefined && argumentsJson === undefined)
    ) {
      return undefined;
    }
    delta.function = {};
    if (name !== undefined) delta.function.name = name;
    if (argumentsJson !== undefined) delta.function.arguments = argumentsJson;
  }
  return delta;
}

/** Parses one nullable optional string from an OpenRouter delta. */
function nullableStringField(
  object: JsonObject,
  key: string,
): OptionalStringField {
  const value = object[key];
  if (value === undefined || value === null) return { valid: true };
  const parsed = jsonString(value);
  return parsed === undefined
    ? { valid: false }
    : { valid: true, value: parsed };
}

/** Parses one OpenRouter SSE completion chunk. */
export function parseCompletionChunk(
  text: string,
): CompletionChunk | undefined {
  const value = parseJsonObjectText(text);
  if (value === undefined) return undefined;
  const chunk: CompletionChunk = {};
  if (value.choices !== undefined) {
    if (!Array.isArray(value.choices)) return undefined;
    const choices: NonNullable<CompletionChunk["choices"]> = [];
    for (const choiceValue of value.choices) {
      if (!isJsonObject(choiceValue)) return undefined;
      const choice: NonNullable<CompletionChunk["choices"]>[number] = {};
      if (choiceValue.delta !== undefined) {
        if (!isJsonObject(choiceValue.delta)) return undefined;
        const content = nullableStringField(choiceValue.delta, "content");
        const reasoning = nullableStringField(choiceValue.delta, "reasoning");
        if (!content.valid || !reasoning.valid) return undefined;
        const delta: NonNullable<typeof choice.delta> = {};
        if (content.value !== undefined) delta.content = content.value;
        if (reasoning.value !== undefined) delta.reasoning = reasoning.value;
        if (choiceValue.delta.tool_calls !== undefined) {
          if (!Array.isArray(choiceValue.delta.tool_calls)) return undefined;
          const toolCalls: ToolCallDelta[] = [];
          for (const toolValue of choiceValue.delta.tool_calls) {
            const tool = parseToolCallDelta(toolValue);
            if (tool === undefined) return undefined;
            toolCalls.push(tool);
          }
          delta.tool_calls = toolCalls;
        }
        choice.delta = delta;
      }
      const finishReason = choiceValue.finish_reason;
      if (
        finishReason !== undefined &&
        finishReason !== null &&
        jsonString(finishReason) === undefined
      ) {
        return undefined;
      }
      if (finishReason === null) choice.finish_reason = null;
      else if (finishReason !== undefined) {
        choice.finish_reason = jsonString(finishReason);
      }
      choices.push(choice);
    }
    chunk.choices = choices;
  }
  if (value.usage !== undefined) {
    if (!isJsonObject(value.usage)) return undefined;
    const promptTokens = jsonNumber(value.usage.prompt_tokens);
    const completionTokens = jsonNumber(value.usage.completion_tokens);
    if (
      (value.usage.prompt_tokens !== undefined && promptTokens === undefined) ||
      (value.usage.completion_tokens !== undefined &&
        completionTokens === undefined)
    ) {
      return undefined;
    }
    chunk.usage = {};
    if (promptTokens !== undefined) chunk.usage.prompt_tokens = promptTokens;
    if (completionTokens !== undefined) {
      chunk.usage.completion_tokens = completionTokens;
    }
  }
  return chunk;
}
