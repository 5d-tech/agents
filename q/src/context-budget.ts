// The projector counts characters for ordinary requests and UTF-8 bytes for requests with exact fork reads.
// The model-window compaction trigger estimates tokens from reported usage when available (see `requestNeedsCompaction` in turn-memory.ts).
import { limits } from "./config.ts";
export interface ContextCapacity {
  contextWindow?: number;
  maxTokens?: number;
}
/** The token share of a known main-model window at which completed-turn compaction starts: 20% of the window, but never below 64,000 tokens or
 * half the window, whichever is smaller (1M: 200K; 200K and 128K: 64K; 100K: 50K). A low share keeps each tool round's resent history cheap, and
 * the floor keeps a small window from compacting nearly every turn once the system prompt and tools take their fixed share.
 * With a 32,768-token output reserve on 100K, 128K and 200K windows, the fit headroom triggers compaction above 60,000 chars.
 * At chars / 4 this is about 15K tokens, below the token share. */
export function windowTriggerTokens(contextWindow: number) {
  return Math.max(
    Math.floor(contextWindow * 0.2),
    Math.min(64000, Math.floor(contextWindow * 0.5)),
  );
}
/** `ceiling`: 120000 or 500000 for the memory model and the experimental `contextCeiling`, which start compaction at half the budget but
 * never past 60,000 chars (also the in-turn segments' rule); "window" for the main model's real window (`modelCapacity`), which has no fixed
 * ceiling and uses `triggerTokens` as its completed-turn compaction share. `outputCap` is the per-reply ceiling the caller asks for: the main model's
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
  // At the fallback estimate of four chars per token, the fit limit is tighter than a nominal cap of 1.25 times the token trigger.
  // The projector uses the fit limit. Actual token counts vary with the contents of the request.
  const maxChars = !known
    ? limits.contextChars
    : window
      ? maxBytes
      : Math.min(ceiling, maxBytes);
  // A known window uses its token share. The char-measured paths (overlap, segments) use that share at four chars per token with room for a
  // work batch. An unknown window keeps the 120,000-char budget and the 60,000-char trigger.
  const triggerTokens =
    window && known
      ? windowTriggerTokens(capacity?.contextWindow ?? 0)
      : undefined;
  const triggerChars =
    triggerTokens === undefined
      ? Math.min(60000, Math.floor(maxChars * 0.5))
      : Math.min(triggerTokens * 4, maxChars - workReserve);
  // Completed-turn compaction starts when the request leaves less than this much room under the fit limit, in chars.
  // On a known window the headroom is up to 120,000 chars, with the boundary at 60,000 chars or higher. At exactly the boundary,
  // only the budget share can trigger compaction. On a 200K window with a 32,768-token output reserve, 0.2.64 used half of 146,752 chars, or 73,376.
  // With only one work batch (16,384) of room, those models reached the fit limit at ~26-33K tokens, long before their token share, and one
  // large pasted turn pushed the request over it, so the over-budget path covered earlier turns with a pointer instead of summarizing them.
  // On a 1M window the token share comes first (at chars / 4 it is 800K chars, the headroom start ~827K), so the headroom changes nothing there.
  // Other budgets already start at half their chars (`triggerChars`) and keep one work batch.
  const compactHeadroom =
    window && known
      ? Math.min(limits.contextChars, maxChars - limits.contextChars / 2)
      : workReserve;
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
    compactHeadroom,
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
