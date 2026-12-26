// The model's per-reply output cap and the execute_code size cap must agree, and the prompt must tell the model the real size.
import { expect, test } from "bun:test";
import system from "../prompts/system.md" with { type: "text" };
import { limits } from "../src/config.ts";
import { contextBudget } from "../src/context-budget.ts";
import { MEMORY_OUTPUT_TOKENS } from "../src/turn-memory.ts";

// Worst case for code carried as JSON tool arguments: every output token holds about 2 bytes (quotes and newlines are escaped, so tokens run short).
const WORST_BYTES_PER_TOKEN = 2;
// Anthropic model table (claude-api skill, cached 2026-11-03): Sonnet 5.5 and Haiku 5.5, the recommended default and memory models, allow 128K output tokens.
const MODEL_MAX_OUTPUT_TOKENS = 128_000;
// The census floors (identity floors of the 6e and c7 chats) against `contextChars`; raising the output cap must not take input room from them.
const CENSUS_FLOORS = [88_047, 118_531];

test("one reply can hold a codeBytes-sized call, so the code-size check refuses before the output limit cuts the reply", () => {
  expect(
    limits.modelOutputTokens * WORST_BYTES_PER_TOKEN,
  ).toBeGreaterThanOrEqual(limits.codeBytes);
  expect(limits.modelOutputTokens).toBeLessThanOrEqual(MODEL_MAX_OUTPUT_TOKENS);
});

test("raising the output cap leaves the input room the census needs", () => {
  // Default path: no host capacity is known, so input room is contextChars whatever the output cap is.
  const b = contextBudget(120000);
  expect(b.maxChars).toBe(limits.contextChars);
  for (const floor of CENSUS_FLOORS)
    expect(b.maxChars).toBeGreaterThanOrEqual(floor);
  // With a known 1M window the reserve (output + work batch + framing) leaves far more than the ceiling, so the ceiling still binds.
  const known = contextBudget(120000, {
    contextWindow: 1_000_000,
    maxTokens: MODEL_MAX_OUTPUT_TOKENS,
  });
  expect(known.output).toBe(limits.modelOutputTokens);
  expect(known.maxChars).toBe(120000);
  // A host that reports the old 8,192 limit still lowers the output reserve, not the input room.
  expect(
    contextBudget(120000, { contextWindow: 1_000_000, maxTokens: 8192 }).output,
  ).toBe(8192);
});

test("the memory model keeps its own ceiling, never above the main cap, and its budget does not take the main cap", () => {
  expect(MEMORY_OUTPUT_TOKENS).toBeLessThanOrEqual(limits.modelOutputTokens);
  // Without a reported maxTokens the memory budget reserves MEMORY_OUTPUT_TOKENS, not the main model's larger cap (piece sizes depend on it).
  expect(
    contextBudget(120000, { contextWindow: 80000 }, MEMORY_OUTPUT_TOKENS)
      .output,
  ).toBe(MEMORY_OUTPUT_TOKENS);
});

test("the system prompt tells the model how long one execute_code call may be, within the real limit", () => {
  const m =
    /Keep each `execute_code` call under about ([\d,]+) characters of code/.exec(
      system,
    );
  expect(m).not.toBeNull();
  const told = Number(m![1]!.replaceAll(",", ""));
  expect(told).toBeLessThanOrEqual(limits.codeBytes);
  expect(told * 1).toBeLessThanOrEqual(
    limits.modelOutputTokens * WORST_BYTES_PER_TOKEN,
  );
  expect(system).toContain("write large content to a file in parts");
});
