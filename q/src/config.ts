// Editable operational limits. These are not a security boundary from native guest code.
export const limits = {
  codeBytes: 64 * 1024,
  outputBytes: 64 * 1024,
  frameBytes: 256 * 1024,
  resultBytes: 64 * 1024,
  auditBytes: 256 * 1024,
  executionMs: 180_000,
  maxCalls: 32,
  concurrentCalls: 8,
  maxRetrievals: 1024,
  retrievalBytes: 4 * 1024 * 1024,
  queueBytes: 256 * 1024,
  /** Per-reply output ceiling sent as `max_tokens`. One reply must be able to hold a `codeBytes`-sized execute_code call (tests/output-cap.test.ts
   * holds the two together): 64 KiB of code is about 16-22k tokens, and a reply that hits this cap mid-call is cut off before `codeBytes` can refuse
   * it. Sonnet 5.5, the recommended default model (agent.json), allows 128K output tokens (Anthropic model table); the memory model has its own
   * ceiling (`MEMORY_OUTPUT_TOKENS`). */
  modelOutputTokens: 32_768,
  approvalMs: 120_000,
  approvalPollMs: 1_000,
  modelMs: 90_000,
  /** Max silence between stream chunks once the model has started answering. */
  modelStreamIdleMs: 60_000,
  /** Hard wall-clock ceiling for one streamed model response. */
  modelStreamTotalMs: 600_000,
  modelRounds: 16,
  /** Pause between an Auto turn ending and the next chained turn, so a queued scene toggle can land first. */
  autoHandoffMs: (() => {
    const raw =
      globalThis.process !== undefined
        ? process.env.Q_AUTO_HANDOFF_MS
        : undefined;
    if (raw === undefined || raw === "") return 750;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : 750;
  })(),
  contextChars: 120_000,
  /** When completed-turn compaction runs: "budget" (default) only once the request has reached its share of the budget (or would not fit): 20% of a
   * known main-model window in tokens (`windowTriggerTokens`), else half the char budget up to 60,000 chars; "count" is the older
   * rule (3 pending turns or 16,000 chars), kept for tests of the summarizer's mechanics. */
  compactionTrigger:
    globalThis.process !== undefined &&
    process.env.Q_COMPACTION_TRIGGER === "count"
      ? "count"
      : "budget",
  modelResultChars: 12_000,
  /** A tool result longer than this (characters) is saved in full as it arrives; the history keeps a head/tail preview, its size, its JSON shape and the saved-result reference (`src/result-offload.ts`). Results at or under it are unchanged. */
  resultInlineChars: Number(
    (globalThis.process !== undefined && process.env.Q_RESULT_INLINE_CHARS) ||
      8_000,
  ), // the env override is for tests of the projector's own cuts
  savedResultCount: 128,
  savedResultBytes: 8 * 1024 * 1024,
};
export type Limits = typeof limits;
