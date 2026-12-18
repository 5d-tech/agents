// The thinking model: one chat-completions call with the agent's two tools.
// In a sandbox it goes through the model broker; on a developer's machine,
// to OpenRouter (@5d-tech/agent-core's modelAccessFrom).

import {
  type ChatMessage,
  echoOf,
  firstChoice,
  isRecord,
  type ModelAccess,
  type ModelFetcher,
  pendingToolCalls,
  postChatCompletion,
  readNumber,
  readString,
  type ToolRoundReply,
} from "@5d-tech/agent-core";
import { type JsonObject, parseJsonText } from "@portal-protocol/core/v1";

/** The model's two tools. It has no others. */
export const CLEAR_TOOL = "clear";
export const PEN_TOOL = "pengpt";

/** One answer of the model. */
export interface Reply extends ToolRoundReply {
  /** What it wrote as text. No one reads it. */
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/** Asks the model once. */
export type Complete = (
  messages: ChatMessage[],
  signal: AbortSignal,
) => Promise<Reply>;

/** The tool definitions, for a model that may pick among `hands` hands. */
export function toolDefinitions(hands: number): JsonObject[] {
  return [
    {
      type: "function",
      function: {
        name: PEN_TOOL,
        description:
          "Asks PenGPT to put one thing on the page: handwriting (mode write) or a small drawing (mode draw). It appears below what is already there. This is the only way to say anything to the person.",
        parameters: {
          type: "object",
          properties: {
            mode: { type: "string", enum: ["write", "draw"] },
            text: {
              type: "string",
              description:
                "write: the exact words to put down, ASCII, 40 words at most. draw: a short caption of one thing, such as 'a cat' or 'a teapot with a face'.",
            },
            hand: {
              type: "integer",
              minimum: 0,
              maximum: hands - 1,
              description:
                "write only: whose handwriting. 0 is a neat cursive (the default).",
            },
            loose: {
              type: "number",
              minimum: 0,
              maximum: 0.7,
              description: "write only: 0 is neatest (the default).",
            },
            guidance: {
              type: "number",
              minimum: 1,
              maximum: 4,
              description:
                "draw only: how literally the drawing follows the caption. Default 2.",
            },
            ink: {
              type: "integer",
              minimum: 1,
              maximum: 14,
              description:
                "draw only: sparse (1) to dense (14). Leave out to let PenGPT choose.",
            },
          },
          required: ["mode", "text"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: CLEAR_TOOL,
        description: "Wipes the page clean.",
        parameters: { type: "object", properties: {} },
      },
    },
  ];
}

/** A `Complete` over a model service. */
export function createComplete(
  access: ModelAccess,
  options: { hands: number; fetcher?: ModelFetcher },
): Complete {
  const tools = toolDefinitions(options.hands);
  return async (messages, signal) => {
    const body = parseJsonText(
      await postChatCompletion(
        access,
        { messages, tools, tool_choice: "auto", max_tokens: 1200 },
        { signal, timeoutMs: 120_000, fetcher: options.fetcher },
      ),
    );
    const message = firstChoice(body)?.message;
    const usage = isRecord(body) && isRecord(body.usage) ? body.usage : {};
    return {
      calls: message ? pendingToolCalls(message) : [],
      echo: message ? echoOf(message) : undefined,
      text: (message && readString(message.content)) ?? "",
      inputTokens: readNumber(usage.prompt_tokens) ?? 0,
      outputTokens: readNumber(usage.completion_tokens) ?? 0,
    };
  };
}
