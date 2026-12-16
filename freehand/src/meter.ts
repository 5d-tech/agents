// Records observed resource use without choosing when the model should prune context.
import { appendFile } from "node:fs/promises";
import { isRecord, readNumber } from "@5d-tech/agent-core";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";

/** Reads only reported, finite usage values; missing counts remain unknown. */
export function reportedUsage(body: JsonValue | undefined) {
  const usage = isRecord(body) && isRecord(body.usage) ? body.usage : undefined;
  const details =
    usage && isRecord(usage.prompt_tokens_details)
      ? usage.prompt_tokens_details
      : undefined;
  return {
    inputTokens: readNumber(usage?.prompt_tokens) ?? null,
    outputTokens: readNumber(usage?.completion_tokens) ?? null,
    cachedInputTokens: readNumber(details?.cached_tokens) ?? null,
  };
}

/** Appends one diagnostic fact to a session-local JSONL trace, outside model memory. */
export async function trace(path: string, event: JsonObject): Promise<void> {
  await appendFile(
    path,
    `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`,
  );
}
