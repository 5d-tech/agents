// Request budgeting. The fit check counts UTF-8 bytes as a conservative token estimate; the model-window compaction trigger counts
// tokens, from the provider's reported usage when there is any (see `requestNeedsCompaction` in turn-memory.ts).
import { limits } from "./config.ts";
export interface ContextCapacity {
  contextWindow?: number;
  maxTokens?: number;
}
/** Where completed-turn compaction starts on a known main-model window, in tokens: 20% of the window, but never below 64,000 tokens or half the
 * window, whichever is smaller (1M: 200K; 200K and 128K: 64K; 100K: 50K). A low share keeps each tool round's resent history cheap, and the
 * floor keeps a small window from compacting nearly every turn once the system prompt and tools take their fixed share. */
export function windowTriggerTokens(contextWindow: number) {
  return Math.max(
    Math.floor(contextWindow * 0.2),
    Math.min(64000, Math.floor(contextWindow * 0.5)),
  );
}
/** `ceiling`: 120000 or 500000 for the memory model and the experimental `contextCeiling`, which start compaction at half the budget but
 * never past 60,000 chars (also the in-turn segments' rule); "window" for the main model's real window (`modelCapacity`), which has no fixed
 * ceiling and starts completed-turn compaction at `triggerTokens`. `outputCap` is the per-reply ceiling the caller asks for: the main model's
 * `limits.modelOutputTokens`, or the memory model's own smaller one. */
export function contextBudget(
  ceiling: 120000 | 500000 | "window",
  capacity?: ContextCapacity,
  outputCap: number = limits.modelOutputTokens,
) {
  const window = ceiling === "window";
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
  // ("window") gets this floor; the experimental ceiling still shrinks to small metadata.
  const maxBytes = window && known ? Math.max(room, limits.contextChars) : room;
  // Per-request cap on the model window: 1.25x the compaction trigger in tokens (250K on a 1M window), the role the 500,000-char ceiling had in
  // 0.2.64. The projector measures chars, so the cap converts at the same chars / 4 the trigger falls back to: 1.25 x 20% x 4 is the whole
  // window in chars, never below `room`, which counts one byte per token. The fit limit is therefore always the tighter bound (1M window:
  // ~947K chars, ~237K tokens at chars / 4), and every request, mid-turn ones included, already stays under the cap without a separate check.
  // A request over it takes the projector's over-budget path (cut older results, then the pointer brief and turn fold).
  const maxChars = !known
    ? limits.contextChars
    : window
      ? maxBytes
      : Math.min(ceiling, maxBytes);
  // The 60,000-char rule on a 1M-token model fires at ~15-30K tokens, so a hosted chat summarized every few turns and lost its file anchors
  // (chat 8b100bb4). A known window starts at its token share instead; triggerChars is then that share at ~4 chars per token, held to what fits
  // with one work batch, for the char-measured paths (overlap, segments). An unknown capacity still gives 120,000 chars and so 60,000.
  const triggerTokens =
    window && known
      ? windowTriggerTokens(capacity?.contextWindow ?? 0)
      : undefined;
  const triggerChars =
    triggerTokens === undefined
      ? Math.min(60000, Math.floor(maxChars * 0.5))
      : Math.min(triggerTokens * 4, maxChars - workReserve);
  // Concurrent compaction is safe while the whole first request still fits with one work batch of growth to spare.
  // triggerChars is where compaction becomes worthwhile, not where it starts blocking; never below it.
  const overlapChars = Math.max(triggerChars, maxChars - workReserve);
  return {
    maxChars,
    maxBytes,
    output,
    triggerChars,
    triggerTokens,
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
