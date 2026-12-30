// Request budget contract: real budget calculation and serialized requests, no model calls.
// Metadata permits expansion; missing/small metadata, UTF-8 and schemas restrict it.
// The known-window headroom retains the boundary described in ARCHITECTURE.md.
import { expect, test } from "bun:test";
import { checkRequest, contextBudget } from "../src/context-budget.ts";

test("an experimental ceiling expands only with known capacity and triggers well before it", () => {
  const large = contextBudget(500000, {
    contextWindow: 1000000,
    maxTokens: 16000,
  });
  expect(large.maxChars).toBe(500000);
  expect(large.triggerChars).toBe(60000);
  expect(contextBudget(500000).maxChars).toBe(120000);
  const small = contextBudget(500000, {
    contextWindow: 32000,
    maxTokens: 4096,
  });
  expect(small.maxChars).toBe(7424);
  expect(small.output).toBe(4096);
  expect(
    checkRequest({ messages: [{ content: "a".repeat(7500) }] }, small).fits,
  ).toBe(false);
  expect(contextBudget(500000, { contextWindow: NaN }).known).toBe(false);
});
test("100K, 128K and 200K windows leave a 60,000-character compaction boundary", () => {
  for (const contextWindow of [100_000, 128_000, 200_000]) {
    const { maxChars, compactHeadroom } = contextBudget(
      "window",
      { contextWindow },
      32_768,
    );
    expect(maxChars - compactHeadroom).toBe(60_000);
  }
});

test("the complete serialized request includes schemas and multi-byte text", () => {
  const b = contextBudget(120000, { contextWindow: 40000, maxTokens: 4096 });
  expect(
    checkRequest({ messages: [{ content: "a".repeat(14000) }] }, b).fits,
  ).toBe(true);
  expect(
    checkRequest(
      {
        messages: [{ content: "a".repeat(14000) }],
        tools: [{ description: "s".repeat(2000) }],
      },
      b,
    ).fits,
  ).toBe(false);
  expect(
    checkRequest({ messages: [{ content: "界".repeat(6000) }] }, b).fits,
  ).toBe(false);
  expect(contextBudget(500000, { contextWindow: 8000 }).maxChars).toBe(0);
});
