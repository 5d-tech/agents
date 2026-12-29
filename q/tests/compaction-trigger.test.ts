// The token-based completed-turn compaction trigger on a known main-model window, and the byte-counted fit check that still bounds it.
// Real: contextBudget, requestNeedsCompaction, requestTokens, lastReportedInput, ModelUsage and checkRequest. Fake: q.usage history events
// built in the shape ModelUsage publishes them. The harness wiring over real HTTP is pinned in compaction-window.test.ts.
// Accepts: a share of 20% of the window with a floor of min(64,000, half the window); the reported prompt tokens scaled by how much the
// request grew or shrank since that report, chars / 4 when there is no report or the reported request's size is unknown; the latest settled
// main-model request's count with the size of the request that produced it; requestChars recorded on a request's usage records. Rejects:
// compaction one token under the share; a scaled count above the request's chars; memory-model and pending records; a request that leaves
// less than the fit headroom (120,000 chars on a known window, never starting below 60,000), whatever its reported tokens, which on 128K, 200K
// and 100K windows comes before the token share.
import { expect, test } from "bun:test";
import {
  type AgentEvent,
  isJsonObject,
  type JsonObject,
} from "@portal-protocol/core/v1";
import {
  checkRequest,
  contextBudget,
  windowTriggerTokens,
} from "../src/context-budget.ts";
import { requestNeedsCompaction, requestTokens } from "../src/turn-memory.ts";
import { lastReportedInput, ModelUsage } from "../src/usage.ts";

const MILLION = { contextWindow: 1_000_000, maxTokens: 65_536 };

/** A request measure on `budget` with `chars`, an optional reported prompt token count, and the size of the
 * request that produced that count. */
const measure = (
  budget: ReturnType<typeof contextBudget>,
  chars: number,
  reportedTokens?: number,
  reportedChars?: number,
) => ({
  chars,
  triggerChars: budget.triggerChars,
  maxChars: budget.maxChars,
  headroomChars: budget.compactHeadroom,
  triggerTokens: budget.triggerTokens,
  reportedTokens,
  reportedChars,
});

test("the share is 20% of the window, never below 64,000 tokens or half the window", () => {
  expect(windowTriggerTokens(1_000_000)).toBe(200_000);
  expect(windowTriggerTokens(1_048_576)).toBe(209_715);
  expect(windowTriggerTokens(200_000)).toBe(64_000);
  expect(windowTriggerTokens(128_000)).toBe(64_000);
  expect(windowTriggerTokens(100_000)).toBe(50_000);
  for (const contextWindow of [1_000_000, 200_000, 128_000, 100_000])
    expect(contextBudget("window", { contextWindow }).triggerTokens).toBe(
      windowTriggerTokens(contextWindow),
    );
});

test("an unknown window keeps the 60,000-char share, and the experimental ceiling has no token share", () => {
  const unknown = contextBudget("window");
  expect(unknown.triggerTokens).toBeUndefined();
  expect(unknown.maxChars).toBe(120_000);
  expect(unknown.triggerChars).toBe(60_000);
  expect(contextBudget(500000, MILLION).triggerTokens).toBeUndefined();
  expect(contextBudget(500000, MILLION).triggerChars).toBe(60_000);
});

test("the reported prompt tokens decide: one under the share does not compact, the share does", () => {
  const b = contextBudget("window", MILLION);
  expect(requestNeedsCompaction(measure(b, 300_000, 199_999, 300_000))).toBe(
    false,
  );
  expect(requestNeedsCompaction(measure(b, 300_000, 200_000, 300_000))).toBe(
    true,
  );
  // A dense request whose chars / 4 is far over the share still waits for its reported count.
  expect(requestNeedsCompaction(measure(b, 820_000, 150_000, 820_000))).toBe(
    false,
  );
});

test("without a reported count the share is measured at chars / 4", () => {
  const b = contextBudget("window", MILLION);
  expect(requestNeedsCompaction(measure(b, 799_996))).toBe(false);
  expect(requestNeedsCompaction(measure(b, 799_997))).toBe(true);
});

test("a reported count above the request's chars counts as the chars", () => {
  // Regression guard: a count reported before a summary or a context reset outlives the history it measured.
  const b = contextBudget("window", MILLION);
  expect(requestNeedsCompaction(measure(b, 150_000, 500_000, 150_000))).toBe(
    false,
  );
});

test("the fit check stays at one byte per token, so no request overflows the window", () => {
  for (const contextWindow of [1_000_000, 200_000, 128_000]) {
    const b = contextBudget("window", { contextWindow, maxTokens: 65_536 });
    if (b.maxBytes > 120_000)
      expect(b.maxBytes + b.output + b.workReserve + 4096).toBe(contextWindow);
    // A tiny reported count never lets a request that leaves less than the fit headroom through.
    expect(
      requestNeedsCompaction(
        measure(b, b.maxChars - b.compactHeadroom + 1, 1, b.maxChars),
      ),
    ).toBe(true);
    expect(
      requestNeedsCompaction(
        measure(b, b.maxChars - b.compactHeadroom, 1, b.maxChars),
      ),
    ).toBe(false);
  }
  const b = contextBudget("window", MILLION);
  // Multi-byte text is held to its UTF-8 size, not its token count.
  const chars = Math.floor(b.maxBytes / 3) + 1;
  expect(checkRequest({ m: "界".repeat(chars) }, b).fits).toBe(false);
  expect(checkRequest({ m: "a".repeat(chars) }, b).fits).toBe(true);
});

// Regression (0.2.65 end-to-end run): with one work batch (16,384 chars) of room, a 128K model reached the fit limit at ~26K tokens, long
// before its 64K share, and one ~60,000-char turn then pushed the request over it; the over-budget path covered the turn that held a
// planted fact with a pointer, so the fact left the request.
test("on 128K, 200K and 100K windows compaction starts at 60,000 chars, well under the fit limit and before the token share", () => {
  for (const [contextWindow, headroom] of [
    [128_000, 60_000],
    [131_072, 60_000],
    [200_000, 86_752],
    [100_000, 60_000],
  ] as const) {
    const b = contextBudget("window", { contextWindow, maxTokens: 65_536 });
    expect(b.compactHeadroom).toBe(headroom);
    const start = b.maxChars - b.compactHeadroom;
    expect(start).toBe(60_000);
    // At chars / 4 the start is far under the token share, so only the headroom can start compaction here.
    expect(requestTokens(measure(b, start + 1))).toBeLessThan(b.triggerTokens!);
    expect(requestNeedsCompaction(measure(b, start))).toBe(false);
    expect(requestNeedsCompaction(measure(b, start + 1))).toBe(true);
    // A request that did not compact still has room for a 60,000-char turn before the fit check would cut anything.
    expect(start + 60_000).toBeLessThanOrEqual(b.maxChars);
  }
});

test("on a 1M window the token share still comes first: the headroom point lies past the share at chars / 4", () => {
  for (const contextWindow of [1_000_000, 1_048_576]) {
    const b = contextBudget("window", { contextWindow, maxTokens: 65_536 });
    expect(b.maxChars - b.compactHeadroom).toBeGreaterThan(
      b.triggerTokens! * 4,
    );
    expect(requestNeedsCompaction(measure(b, b.triggerTokens! * 4 - 4))).toBe(
      false,
    );
    expect(requestNeedsCompaction(measure(b, b.triggerTokens! * 4))).toBe(true);
  }
});

test("the 120,000-char floor still holds on a small window, where the fit check comes before the token share", () => {
  const b = contextBudget("window", {
    contextWindow: 65_536,
    maxTokens: 32_768,
  });
  expect(b.maxChars).toBe(120_000);
  expect(b.triggerTokens).toBe(32_768);
  expect(b.triggerChars).toBe(120_000 - b.workReserve);
  expect(b.overlapChars).toBe(120_000 - b.workReserve);
});

/** A q.usage event as ModelUsage publishes it (version 2: one changed record). */
const usage = (record: JsonObject): AgentEvent => ({
  sessionId: "trigger",
  payload: {
    type: "custom",
    sceneId: "s",
    name: "q.usage",
    data: { version: 2, record },
  },
});

test("the reported count is the latest settled main-model request's", () => {
  const main = (inputTokens: number) =>
    usage({ request: 1, phase: "default", status: "received", inputTokens });
  expect(lastReportedInput([])).toBeUndefined();
  expect(lastReportedInput([main(10), main(20)])).toEqual({
    tokens: 20,
  });
  // A memory request's prompt is the summarizer's, and a pending record has no count yet: both are skipped.
  expect(
    lastReportedInput([
      main(20),
      usage({ phase: "memory", status: "received", inputTokens: 900 }),
      usage({ phase: "default", status: "pending" }),
    ]),
  ).toEqual({ tokens: 20 });
  // The latest settled request reported nothing: an older count does not stand in for it.
  expect(
    lastReportedInput([
      main(20),
      usage({ phase: "default", status: "failed" }),
    ]),
  ).toBeUndefined();
  // A streamed body that fell back to a plain request records its count as the retry's.
  expect(
    lastReportedInput([
      usage({ phase: "default", status: "received", retryInputTokens: 30 }),
    ]),
  ).toEqual({ tokens: 30 });
  // The size recorded with the count comes back with it; a zero or missing size is left out.
  expect(
    lastReportedInput([
      usage({
        phase: "default",
        status: "received",
        inputTokens: 40,
        requestChars: 150_000,
      }),
    ]),
  ).toEqual({ tokens: 40, requestChars: 150_000 });
  expect(
    lastReportedInput([
      usage({
        phase: "default",
        status: "received",
        inputTokens: 40,
        requestChars: 0,
      }),
    ]),
  ).toEqual({ tokens: 40 });
});

test("growth since the report scales the count up, so a large new prompt counts at once", () => {
  const b = contextBudget("window", MILLION);
  // 150,000 tokens reported for a 600,000-char request; the next request is twice the size.
  expect(requestTokens(measure(b, 1_200_000, 150_000, 600_000))).toBe(300_000);
  expect(requestNeedsCompaction(measure(b, 600_000, 150_000, 600_000))).toBe(
    false,
  );
  expect(requestNeedsCompaction(measure(b, 1_200_000, 150_000, 600_000))).toBe(
    true,
  );
  // A huge pasted prompt on a chat whose last request was small and far under the share.
  expect(requestNeedsCompaction(measure(b, 900_000, 20_000, 80_000))).toBe(
    true,
  );
});

test("a shrink after compaction scales the count down", () => {
  const b = contextBudget("window", MILLION);
  // 300,000 tokens reported for 900,000 chars; compaction left a third of it.
  expect(requestTokens(measure(b, 300_000, 300_000, 900_000))).toBe(100_000);
  expect(requestNeedsCompaction(measure(b, 300_000, 300_000, 900_000))).toBe(
    false,
  );
});

test("with no report, or no size for the reported request, the share is measured at chars / 4", () => {
  const b = contextBudget("window", MILLION);
  expect(requestTokens(measure(b, 400_001))).toBe(100_001);
  // A record written before the size was recorded: the count is not used unscaled.
  expect(requestTokens(measure(b, 400_000, 150_000))).toBe(100_000);
  expect(requestTokens(measure(b, 400_000, 150_000, 0))).toBe(100_000);
  expect(requestNeedsCompaction(measure(b, 799_997, 1))).toBe(true);
});

test("the scaled count never exceeds the request's chars", () => {
  const b = contextBudget("window", MILLION);
  // Scaling up from a tiny reported request would give 800,000 tokens for 100,000 chars.
  expect(requestTokens(measure(b, 100_000, 80_000, 10_000))).toBe(100_000);
});

test("a main-model request records its measured size on its usage records", async () => {
  const published: JsonObject[] = [];
  const usageLog = new ModelUsage((snapshot) => {
    published.push(snapshot);
  });
  const reply = JSON.stringify({
    choices: [{ finish_reason: "stop", message: { content: "ok" } }],
    usage: { prompt_tokens: 50, completion_tokens: 5 },
  });
  await usageLog.request(async () => reply, { requestChars: 12_345 });
  await usageLog.request(async () => reply, { phase: "memory" });
  const records = published.flatMap((e) =>
    isJsonObject(e.record) ? [e.record] : [],
  );
  expect(records).toHaveLength(4);
  expect(records.map((r) => r.requestChars ?? null)).toEqual([
    12_345,
    12_345,
    null,
    null,
  ]);
});
