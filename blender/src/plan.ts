// Stream complete Blender scripts and review decisions through the model gateway.
import {
  type ChatMessage,
  firstChoice,
  isRecord,
  type ModelAccess,
  modelFaultMessage,
  readNumber,
  readString,
} from "@5d-tech/agent-core";
import {
  type JsonValue,
  parseJsonText,
  parseSseStream,
} from "@portal-protocol/core/v1";
import type { Progress } from "./blender.ts";

/** Count the final usage chunk even when its choices array is empty. */
function countTokens(
  body: JsonValue | undefined,
  usage: { inputTokens: number; outputTokens: number },
) {
  if (isRecord(body) && isRecord(body.usage)) {
    usage.inputTokens += readNumber(body.usage.prompt_tokens) ?? 0;
    usage.outputTokens += readNumber(body.usage.completion_tokens) ?? 0;
  }
}

/** One part of a multimodal user message, as the broker's vision models take it. */
export type PlanContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

/** A plan message: the kit's text messages, or one multimodal user message. */
export type PlanMessage =
  | ChatMessage
  | { role: "user"; content: PlanContentPart[] };

/** Retry a gateway timeout once. Never execute an interrupted stream. */
export async function plan(
  model: ModelAccess,
  messages: PlanMessage[],
  signal: AbortSignal,
  progress: Progress,
  usage: { inputTokens: number; outputTokens: number },
) {
  const deadline = AbortSignal.timeout(300_000);
  const cleanup = new AbortController();
  const request = (compact: boolean) =>
    fetch(model.completionsUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${model.bearer}`,
        "content-type": "application/json",
      },
      signal: AbortSignal.any([signal, deadline, cleanup.signal]),
      body: JSON.stringify({
        model: model.model,
        messages: compact
          ? [
              ...messages,
              {
                role: "user",
                content:
                  "Keep the answer concise without changing the required first line or task.",
              },
            ]
          : messages,
        stream: true,
        stream_options: { include_usage: true },
      }),
    });
  try {
    let response = await request(false);
    if (response.status === 524) {
      await response.body?.cancel();
      signal.throwIfAborted();
      progress("Planning timed out · Retrying with a simpler shot");
      response = await request(true);
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 524)
        throw new Error(
          "The model timed out twice while planning (HTTP 524). Try a shorter description or fewer moving parts.",
        );
      throw new Error(modelFaultMessage(response.status));
    }
    if (!response.headers.get("content-type")?.includes("text/event-stream")) {
      const body = parseJsonText(await response.text());
      countTokens(body, usage);
      const choice =
        isRecord(body) && Array.isArray(body.choices)
          ? body.choices[0]
          : undefined;
      if (
        isRecord(choice) &&
        choice.finish_reason &&
        choice.finish_reason !== "stop"
      )
        throw new Error("Incomplete model response.");
      return readString(firstChoice(body)?.message.content)?.trim() ?? "";
    }
    if (!response.body)
      throw new Error("The model returned an empty response.");
    let text = "";
    for await (const frame of parseSseStream(response.body)) {
      if (frame.data === "[DONE]") return text.trim();
      const chunk = parseJsonText(frame.data);
      if (!isRecord(chunk) || chunk.error)
        throw new Error("The model interrupted the response.");
      countTokens(chunk, usage);
      const choice = Array.isArray(chunk.choices)
        ? chunk.choices[0]
        : undefined;
      if (
        isRecord(choice) &&
        choice.finish_reason &&
        choice.finish_reason !== "stop"
      )
        throw new Error("The model did not complete the response.");
      if (isRecord(choice) && isRecord(choice.delta)) {
        const part = readString(choice.delta.content);
        if (!part) continue;
        if (!text) progress("Receiving model response");
        text += part;
        if (text.length > 128_000)
          throw new Error("The response is too large. Try a smaller edit.");
      }
    }
    throw new Error("The model disconnected before finishing the response.");
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted)
      throw new Error(
        "The model took over five minutes to plan the shot. Try a simpler scene.",
      );
    throw error;
  } finally {
    cleanup.abort();
  }
}
