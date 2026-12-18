// Library chunks fit in one custom event by their encoded size, and put
// together give back the source.

import { describe, expect, test } from "bun:test";
import { libraryChunks } from "../src/libraries.ts";

/** The bytes a chunk's source takes in an event. */
function encoded(data: string): number {
  return new TextEncoder().encode(JSON.stringify(data)).length;
}

describe("library chunks", () => {
  test("plain source is cut every 45,000 characters", () => {
    const chunks = libraryChunks("plain", "a".repeat(100_000));
    expect(chunks.map((chunk) => chunk.data.length)).toEqual([
      45_000, 45_000, 10_000,
    ]);
    expect(chunks.every((chunk) => chunk.count === 3)).toBe(true);
  });

  test("source that grows when escaped still fits, and comes back whole", () => {
    for (const source of [
      '"\\'.repeat(40_000),
      "日本語のテキスト".repeat(10_000),
      "😀".repeat(30_000),
    ]) {
      const chunks = libraryChunks("dense", source);
      expect(chunks.every((chunk) => encoded(chunk.data) <= 56_000)).toBe(true);
      expect(chunks.map((chunk) => chunk.data).join("")).toBe(source);
      expect(chunks.map((chunk) => chunk.index)).toEqual(
        chunks.map((_, index) => index),
      );
    }
  });

  test("an empty library is one empty chunk", () => {
    expect(libraryChunks("empty", "")).toEqual([
      { name: "empty", index: 0, count: 1, data: "" },
    ]);
  });
});
