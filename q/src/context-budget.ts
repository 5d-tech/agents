// Experimental request budgeting; byte counts are conservative estimates, never reported usage.
import { limits } from "./config.ts";
export interface ContextCapacity {
  contextWindow?: number;
  maxTokens?: number;
}
/** `outputCap` is the per-reply ceiling the caller asks for: the main model's `limits.modelOutputTokens`, or the memory model's own smaller one. */
export function contextBudget(
  ceiling: 120000 | 500000,
  capacity?: ContextCapacity,
  outputCap: number = limits.modelOutputTokens,
) {
  const known =
    Number.isSafeInteger(capacity?.contextWindow) &&
    capacity!.contextWindow! > 0;
  const output =
    Number.isSafeInteger(capacity?.maxTokens) && capacity!.maxTokens! > 0
      ? Math.min(outputCap, capacity!.maxTokens!)
      : outputCap;
  // Reserve output, one tool-work batch and framing. One UTF-8 byte per token is
  // deliberately conservative for text; it is not a tokenizer or an image estimate.
  const workReserve = 16384; // one tool-work batch: this turn's own growth before its next request
  const reserve = output + workReserve + 4096;
  const maxBytes = known
    ? Math.max(0, capacity!.contextWindow! - reserve)
    : limits.contextChars;
  const maxChars = Math.min(ceiling, known ? maxBytes : limits.contextChars);
  const triggerChars = Math.min(60000, Math.floor(maxChars * 0.5));
  // Concurrent compaction is safe while the whole first request still fits with one work batch of growth to spare.
  // triggerChars is where compaction becomes worthwhile, not where it starts blocking; never below it.
  const overlapChars = Math.max(triggerChars, maxChars - workReserve);
  return {
    maxChars,
    maxBytes,
    output,
    triggerChars,
    overlapChars,
    workReserve,
    known,
  };
}
export function checkRequest<Body>(
  body: Body,
  budget: ReturnType<typeof contextBudget>,
) {
  const text = JSON.stringify(body);
  const chars = text.length,
    bytes = Buffer.byteLength(text);
  return {
    chars,
    bytes,
    fits: chars <= budget.maxChars && bytes <= budget.maxBytes,
    estimate: "utf8_bytes_upper_estimate" as const,
  };
}
