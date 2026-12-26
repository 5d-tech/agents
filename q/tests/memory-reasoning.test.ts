import { expect, test } from "bun:test";
import { memoryReasoningFrom } from "../src/memory-reasoning.ts";

// Pilot-6 showed reasoning-off Haiku fails summary validation; the offline bench (Nov 30, 2026) showed low commits at least as
// reliably as the model's default reasoning and is faster, so low is the default. `default` opts back into the model's own setting.
test("memory reasoning defaults to low and honours Q_MEMORY_REASONING", () => {
  expect(memoryReasoningFrom({})).toBe("low");
  expect(memoryReasoningFrom({ Q_MEMORY_REASONING: "" })).toBe("low");
  expect(memoryReasoningFrom({ Q_MEMORY_REASONING: "off" })).toBe("off");
  expect(memoryReasoningFrom({ Q_MEMORY_REASONING: "low" })).toBe("low");
  expect(
    memoryReasoningFrom({ Q_MEMORY_REASONING: "default" }),
  ).toBeUndefined();
});

test("Q_MEMORY_REASONING is case-insensitive and an unknown value warns once on stderr and means low", () => {
  expect(memoryReasoningFrom({ Q_MEMORY_REASONING: "OFF" })).toBe("off");
  expect(
    memoryReasoningFrom({ Q_MEMORY_REASONING: " Default " }),
  ).toBeUndefined();
  expect(memoryReasoningFrom({ Q_MEMORY_REASONING: "LOW" })).toBe("low");
  const seen: string[] = [],
    original = console.error;
  console.error = (...args: unknown[]) => {
    seen.push(args.join(" "));
  };
  try {
    expect(memoryReasoningFrom({ Q_MEMORY_REASONING: "none" })).toBe("low");
    expect(memoryReasoningFrom({ Q_MEMORY_REASONING: "None" })).toBe("low");
  } finally {
    console.error = original;
  }
  expect(seen.length).toBe(1);
  expect(seen[0]).toContain("is not one of low, default or off");
});
