// Pure deterministic retrieval: pagination, case folding, path selection, bounds and explicit incomplete pages.

import { expect, test } from "bun:test";
import type { JsonObject } from "@portal-protocol/core/v1";
import { SavedResults } from "../src/saved-results.ts";
import { readJsonRecords } from "./wire-fixture.ts";

test("cross-result search pages all matches and selection preserves JSON types", () => {
  const s = new SavedResults([]);
  s.add("a", "meeting", "Friday Friday");
  s.add(
    "b",
    "issues",
    JSON.stringify({ rows: [{ n: 1 }, { n: 2 }], nil: null }),
  );
  expect(s.call("find", { query: "friday", limit: 1 })).toMatchObject({
    matches: [{ id: "a", match: 0 }],
    nextOffset: 1,
    complete: false,
  });
  expect(
    s.call("find", { query: "friday", limit: 1, offset: 1 }),
  ).toMatchObject({
    matches: [{ id: "a", match: 7 }],
    nextOffset: null,
    complete: true,
  });
  expect(
    s.call("find", { query: "friday", caseSensitive: true }).matches,
  ).toEqual([]);
  expect(s.call("find", { query: "Friday", source: "issues" }).matches).toEqual(
    [],
  );
  expect(s.call("select", { id: "b", path: ["rows"], limit: 1 })).toMatchObject(
    { value: [{ n: 1 }], nextOffset: 1, complete: false },
  );
  expect(s.call("select", { id: "b", path: ["rows", 1, "n"] }).value).toBe(2);
  expect(s.call("select", { id: "b", path: ["nil"] }).value).toBe(null);
  expect(s.call("select", { id: "b", path: ["missing"] }).found).toBe(false);
  for (const args of readJsonRecords([
    { query: "" },
    { query: "x", limit: 11 },
    { query: "x", offset: -1 },
  ]))
    expect(() => s.call("find", args)).toThrow();
  expect(() => s.call("select", { id: "b", path: ["__proto__"] })).toThrow(
    "Unsafe",
  );
  expect(() => s.call("select", { id: "a" })).toThrow("not JSON");
  s.add("large", "large", JSON.stringify({ value: "x".repeat(17000) }));
  expect(() => s.call("select", { id: "large" })).toThrow("narrower");
});

test("source-filtered search does not deserialize unrelated retained values", () => {
  const saved = new SavedResults([]);
  let unrelatedReads = 0;
  const unrelated = {
    get text() {
      unrelatedReads++;
      return "other source";
    },
  };
  saved.addValue("unrelated", "calendar", unrelated);
  saved.add("wanted", "meetings", "Mira committed Friday");
  unrelatedReads = 0;
  const found = saved.call("find", { query: "Friday", source: "meetings" });
  expect(found.matches).toMatchObject([{ id: "wanted" }]);
  expect(found.indexedResults).toBe(2);
  expect(found.eligibleResults).toBe(1);
  expect(unrelatedReads).toBe(0);
});

test("JSON selection refuses invalid numeric indices rather than treating them as property names", () => {
  const saved = new SavedResults([]);
  saved.add(
    "data",
    "source",
    JSON.stringify({
      "-1": "not an array index",
      "0.5": "fraction",
      rows: [1, 2],
    }),
  );
  expect(saved.call("select", { id: "data", path: ["-1"] }).value).toBe(
    "not an array index",
  );
  for (const index of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    expect(() => saved.call("select", { id: "data", path: [index] })).toThrow(
      "indices",
    );
});
