// Experimental request budgeting; byte counts are conservative estimates, never reported usage.
import { limits } from "./config.ts";
export interface ContextCapacity {
  contextWindow?: number;
  maxTokens?: number;
}
/** `outputCap` is the per-reply ceiling the caller asks for: the main model's `limits.modelOutputTokens`, or the memory model's own smaller one.
 * `trigger`: "early" (default) starts compaction at half the budget but never past 60,000 chars, the experimental ceiling's and in-turn segments' rule;
 * "half" starts it at half the budget, which is how a turn's completed-turn compaction scales with the model's real window (`modelCapacity`). */
export function contextBudget(
  ceiling: 120000 | 500000,
  capacity?: ContextCapacity,
  outputCap: number = limits.modelOutputTokens,
  trigger: "early" | "half" = "early",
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
  const room = known
    ? Math.max(0, capacity!.contextWindow! - reserve)
    : limits.contextChars;
  // A small reported window (65,536 tokens with a 32,768-token output reserve leaves ~12,288) would otherwise budget less than the
  // fixed 120,000-char default this path replaced, and a normal turn failed with the floor-overflow error. Only the model-window path
  // ("half") gets this floor; the experimental ceiling still shrinks to small metadata.
  const maxBytes =
    trigger === "half" && known ? Math.max(room, limits.contextChars) : room;
  const maxChars = Math.min(ceiling, known ? maxBytes : limits.contextChars);
  // "early" on a 1M-token model fires at ~15-30K tokens, so a hosted chat summarized every few turns and lost its file anchors (chat 8b100bb4).
  // An unknown capacity still gives 120,000 chars and so 60,000 either way.
  const half = Math.floor(maxChars * 0.5);
  const triggerChars = trigger === "half" ? half : Math.min(60000, half);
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
