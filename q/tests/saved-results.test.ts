// Pure session-index tests: durable agent outcomes, bounded retrieval, quotas, missing data and session isolation. No mocks.
import { expect, test } from "bun:test";
import type { AgentEvent, JsonObject } from "@portal-protocol/core/v1";
import { limits } from "../src/config.ts";
import { SavedResults } from "../src/saved-results.ts";

/** Build a typed durable runtime outcome; source data stays outside model history. */
function resultEvent(text: string): AgentEvent {
  return {
    sequence: 1,
    sessionId: "a",
    createdAt: "2026-01-01T00:00:00Z",
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId: "turn",
      toolCallId: "result-a",
      toolName: "any_provider",
      status: "completed",
      input: {},
      output: { runtimeOutcome: { text, isError: false } },
    },
  };
}

test("saved results recover exact text in bounded pages and literal search without reading other sessions", () => {
  const original = resultEvent(
    "z".repeat(20000) +
      "Owner=Mira; due=Friday; source=https://example.test/42",
  );
  const before = JSON.stringify(original);
  const saved = new SavedResults([original]);
  const listed = saved.call("list", {});
  expect(listed.results).toMatchObject([
    { id: "result-a", source: "any_provider", available: true },
  ]);
  const hit = saved.call("search", { id: "result-a", query: "Owner=" });
  expect(hit.text).toContain(
    "Owner=Mira; due=Friday; source=https://example.test/42",
  );
  expect(
    saved.call("read", { id: "result-a", offset: hit.match!, length: 50 }).text,
  ).toBe("Owner=Mira; due=Friday; source=https://example.test/42".slice(0, 50));
  expect(String(saved.call("read", { id: "result-a" }).text).length).toBe(4000);
  expect(
    saved.call("search", { id: "result-a", query: "no match" }).match,
  ).toBe(null);
  expect(() => new SavedResults([]).call("read", { id: "result-a" })).toThrow(
    "unavailable in this session",
  );
  expect(() => saved.call("read", { id: "../../other-session" })).toThrow(
    "unavailable in this session",
  );
  expect(JSON.stringify(original)).toBe(before);
  const foreign = { ...original, sender: { kind: "user" as const } };
  expect(new SavedResults([foreign]).call("list", {}).results).toEqual([]);
});

test("quotas refuse new data explicitly and preserve retained evidence", () => {
  const saved = new SavedResults([], {
    ...limits,
    savedResultCount: 2,
    savedResultBytes: 10,
    auditBytes: 8,
  });
  expect(saved.add("a", "tool", "123456").available).toBe(true);
  expect(saved.add("b", "tool", "123456").reason).toBe(
    "Saved-result byte limit reached",
  );
  expect(saved.add("c", "tool", "123456789").reason).toBe(
    "Result exceeded the durable per-result limit",
  );
  expect(saved.add("b", "tool", "1234").available).toBe(true);
  expect(saved.add("d", "tool", "1").reason).toBe(
    "Saved-result count limit reached",
  );
  expect(saved.call("read", { id: "a" }).text).toBe("123456");
  expect(saved.add("a", "tool", "replacement").chars).toBe(6);
  const invalid: JsonObject[] = [
    { offset: -1 },
    { offset: 1.5 },
    { length: 4001 },
    { length: 0 },
  ];
  for (const args of invalid)
    expect(() => saved.call("read", { id: "a", ...args })).toThrow();
  expect(() => saved.call("search", { id: "a", query: "" })).toThrow(
    "query must contain",
  );
  expect(() =>
    saved.call("search", { id: "a", query: "x".repeat(257) }),
  ).toThrow("query must contain");
  expect(() => saved.call("list", { query: 1 })).toThrow("query must be text");
  expect(() => saved.call("delete", { id: "a" })).toThrow(
    "Unknown saved-result operation",
  );
});

// Hosted regression: title is present only on the initial event; completion is a delta.
test("replayed code results retain their identity when completion omits the title", () => {
  const base = resultEvent("unused");
  const start: AgentEvent = {
    ...base,
    payload: {
      type: "toolCall",
      turnId: "turn",
      toolCallId: "code-a",
      toolName: "execute_code",
      status: "pending",
      title: "Code mode: execute_code",
      input: { code: "return 42" },
    },
  };
  const complete: AgentEvent = {
    ...base,
    sequence: 2,
    payload: {
      type: "toolCall",
      turnId: "turn",
      toolCallId: "code-a",
      toolName: "execute_code",
      status: "completed",
      content: [{ type: "text", text: '{"value":42}' }],
    },
  };
  const saved = new SavedResults([start, complete]);
  expect(saved.call("read", { id: "code-a" }).text).toBe('{"value":42}');
  expect(new SavedResults([complete]).call("list", {}).results).toEqual([]);
  expect(
    new SavedResults([{ ...start, sender: { kind: "user" } }, complete]).call(
      "list",
      {},
    ).results,
  ).toEqual([]);
});

// Regression: eager string copies silently mask mutated backing history; lazy snapshots must reject it.
test("lazy audit snapshots reject mutation and preserve quotas and exact Unicode slices", () => {
  const value = { text: "会议🙂".repeat(2000), isError: false };
  const encoded = JSON.stringify(value);
  const saved = new SavedResults([], {
    ...limits,
    savedResultBytes: Buffer.byteLength(encoded),
    savedResultCount: 1,
  });
  expect(saved.addValue("a", "provider", value).available).toBe(true);
  expect(saved.addValue("b", "provider", { text: "extra" }).available).toBe(
    false,
  );
  expect(saved.call("read", { id: "a", offset: 7, length: 4000 }).text).toBe(
    encoded.slice(7, 4007),
  );
  expect(saved.call("search", { id: "a", query: "会议" }).match).toBe(
    encoded.indexOf("会议"),
  );
  expect(saved.addValue("a", "provider", { text: "replacement" }).chars).toBe(
    encoded.length,
  );
  value.text = "changed";
  expect(() => saved.call("read", { id: "a" })).toThrow(
    "Saved evidence changed",
  );
  expect(() => saved.call("search", { id: "a", query: "changed" })).toThrow(
    "Saved evidence changed",
  );
});

// Regression: original inputs remain bounded, session-local and selectable after JSON audit hydration.
test("archived inputs paginate exactly without creating another saved result", () => {
  const ev = resultEvent("result body");
  if (ev.payload.type !== "toolCall") throw Error("fixture");
  ev.payload.input = {
    code: "x".repeat(4500) + "LAST_DETAIL",
    options: { page: 2 },
  };
  const saved = new SavedResults(JSON.parse(JSON.stringify([ev])));
  const before = saved.call("list", {});
  const one = saved.call("read", { id: "result-a", part: "input" });
  const two = saved.call("read", {
    id: "result-a",
    part: "input",
    offset: one.nextOffset!,
  });
  expect(String(one.text) + String(two.text)).toBe(
    JSON.stringify(ev.payload.input),
  );
  expect(two.nextOffset).toBeNull();
  expect(
    saved.call("select", { id: "result-a", part: "input", path: ["options"] })
      .value,
  ).toEqual({ page: 2 });
  expect(saved.call("read", { id: "result-a" }).text).toContain("result body");
  expect(saved.call("list", {})).toEqual(before);
  expect(() =>
    saved.call("read", { id: "result-a", part: "input", length: 4001 }),
  ).toThrow("1 to 4000");
  expect(() => saved.call("select", { id: "result-a", part: "bad" })).toThrow(
    "part must",
  );
  expect(() =>
    new SavedResults([]).call("read", { id: "result-a", part: "input" }),
  ).toThrow("unavailable");
  const noInput = resultEvent("body");
  if (noInput.payload.type === "toolCall") delete noInput.payload.input;
  expect(() =>
    new SavedResults([noInput]).call("read", { id: "result-a", part: "input" }),
  ).toThrow("Original call input unavailable");
});

test("derived result provenance survives replay without rewriting source evidence", () => {
  const original = resultEvent("unchanged evidence");
  const note: AgentEvent = {
    sequence: 2,
    sessionId: "a",
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId: "turn",
      toolCallId: "save-note",
      toolName: "save result",
      title: "Q local: save result",
      status: "completed",
      output: {
        qLocal: {
          kind: "saved",
          id: "note",
          name: "Compact note",
          text: '{"fact":"derived"}',
          sources: ["result-a"],
        },
      },
    },
  };
  const before = JSON.stringify([original, note]);
  const saved = new SavedResults([original, note]);
  expect(saved.call("list", { query: "Compact note" }).results).toMatchObject([
    { id: "note", provenance: "derived result", sources: ["result-a"] },
  ]);
  expect(JSON.stringify([original, note])).toBe(before);
  expect(saved.call("read", { id: "result-a" }).text).toContain(
    "unchanged evidence",
  );
});

test("a live replay replacement no longer counts as a dedicated retained working result", () => {
  const s = new SavedResults([], { ...limits, savedResultCount: 1 });
  expect(s.add("moving", "source", "x").available).toBe(true);
  expect(s.add("second", "source", "y").reason).toBe(
    "Saved-result count limit reached",
  );
  s.indexLive("moving", "source", () => "current");
  expect(s.add("second", "source", "y").available).toBe(true);
  s.indexLive("moving", "source", () => "latest");
  expect(s.add("third", "source", "z").reason).toBe(
    "Saved-result count limit reached",
  );
  expect(s.call("read", { id: "moving" }).text).toBe("latest");
});

test("restart ignores duplicate and user-authored fork completion records", () => {
  const e = (
    toolCallId: string,
    record: JsonObject,
    kind: "agent" | "user" = "agent",
  ): AgentEvent => ({
    ...resultEvent("unused"),
    sender: { kind },
    payload: {
      type: "toolCall",
      turnId: "turn",
      toolCallId,
      toolName: "fork",
      status: "completed",
      title: "Q local: fork",
      output: { qLocal: record },
    },
  });
  const end = (testId: string, value: number) => ({
    kind: "forkTest",
    phase: "finished",
    testId,
    result: { value },
  });
  const s = new SavedResults([
    e("one", end("done", 1)),
    e("one", end("done", 99)),
    e("two", end("forged", 5), "user"),
  ]);
  expect(s.call("read", { id: "fork-test:done" }).text).toBe('{"value":1}');
  expect(s.has("fork-test:forged")).toBe(false);
});
