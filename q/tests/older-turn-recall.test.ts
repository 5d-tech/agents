import { expect, test } from "bun:test";
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { SavedResults } from "../src/saved-results";
import { turnDigest } from "../src/turn-label";
import { prepareCompaction } from "../src/turn-memory";
import { fixtureTurn } from "./turn-fixture.ts";
// Recall of an older turn (Dec 3, 2026). In the real c7 follow-up Q searched for a fact from an early turn, did not find it and said so (the same kind of
// question passed in the 100k fallback run). Turns the synchronous bound leaves uncovered had no label or terms, so `results.list({query})` could not reach
// them by topic, and the model's `results.search({query})` (no id) failed because search needed an id. Every older turn is retained as `turn:<id>`;
// these tests hold that it is reachable by topic and by text whether a note covers it, a pointer covers it, or nothing does.
import { readWire } from "./wire-fixture.ts";

const ANIMALS = [
  "zebrafish",
  "quokka",
  "narwhal",
  "axolotl",
  "pangolin",
  "tapir",
  "ocelot",
  "manatee",
];
const fact = (i: number) => `${ANIMALS[i]}-${i * 7 + 11}`;
function chat(n: number): AgentEvent[] {
  const out: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    out.push(
      (() => {
        const event = { sessionId: "recall", sequence: out.length + 1 };
        if (user) Object.assign(event, { commandId: `p${out.length}` });
        const eventWithDetails = Object.assign(event, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return eventWithDetails;
      })(),
    );
  for (let i = 0; i < n; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `t${i}`,
          content: [
            {
              type: "text",
              text: `Remember the codeword ${fact(i)} for later.`,
            },
          ],
        },
      },
      true,
    );
    add({
      type: "toolCall",
      turnId: `t${i}`,
      toolCallId: `r${i}`,
      toolName: "read",
      status: "completed",
      output: { runtimeOutcome: { text: `detail ${i} ` + "d".repeat(500) } },
    });
    add({
      type: "messageEnd",
      turnId: `t${i}`,
      messageId: `m${i}`,
      content: [{ type: "text", text: `Noted turn ${i}.` }],
    });
    add({ type: "turnEnd", turnId: `t${i}`, stopReason: "endTurn" });
  }
  return out;
}
function fakeCtx(history: AgentEvent[], turnId: string) {
  let n = 0;
  return fixtureTurn({
    sessionId: "recall",
    history,
    turnId,
    signal: new AbortController().signal,
    toolCall(_name, _input, title) {
      const toolCallId = `local-${turnId}-${n++}`;
      return {
        toolCallId,
        inProgress() {},
        fail() {
          throw Error("Unexpected failed recall record");
        },
        block() {
          throw Error("Unexpected blocked recall record");
        },
        complete(output) {
          history.push({
            sessionId: "recall",
            sequence: history.length + 1,
            sender: { kind: "agent" },
            payload: {
              type: "toolCall",
              turnId,
              toolCallId,
              toolName: "local",
              title,
              status: "completed",
              output,
            },
          });
        },
      };
    },
  });
}
const listed = (saved: SavedResults, query: string) =>
  readWire(
    saved.call("list", { query }).results,
    z.array(z.looseObject({ id: z.string() })),
  ).map((r) => r.id);
const EARLY = [0, 1, 2, 3, 4]; // t5..t7 are the three most recent prompts and stay verbatim in the request

test("an older turn that no note covers is found by topic with results.list, by its prompt words", () => {
  const history = chat(8);
  const saved = new SavedResults(history);
  const plan = prepareCompaction(fakeCtx(history, "now"), saved);
  expect(plan.view.covered).toBe(0); // nothing is summarized: the shape the bound leaves behind
  for (const i of EARLY)
    expect(listed(saved, ANIMALS[i]!)).toEqual([`turn:t${i}`]);
});

test('a turn covered only by a pointer is found by topic too: its label and terms come from its own words, not "turn 2 of 5"', () => {
  const history = chat(8);
  const saved = new SavedResults(history);
  const ctx = fakeCtx(history, "now");
  const plan = prepareCompaction(ctx, saved);
  expect(plan.commitFallback(false).covered).toBe(5);
  for (const i of EARLY)
    expect(listed(saved, ANIMALS[i]!)).toEqual([`turn:t${i}`]);
  const ref = readWire(
    saved.call("list", { query: ANIMALS[2]! }).results,
    z.array(z.looseObject({ label: z.string() })),
  )[0]!;
  expect(ref.label).toContain("Covered without a summary");
  // and the same after a restart: a fresh plan over the same log
  const again = new SavedResults(ctx.history);
  prepareCompaction(fakeCtx(ctx.history, "later"), again);
  for (const i of EARLY)
    expect(listed(again, ANIMALS[i]!)).toEqual([`turn:t${i}`]);
});

test("results.search with no id searches every retained result, like results.find; with an id it stays a single-result search", () => {
  const history = chat(8);
  const saved = new SavedResults(history);
  prepareCompaction(fakeCtx(history, "now"), saved);
  for (const i of EARLY) {
    const hit = readWire(
      saved.call("search", { query: fact(i) }),
      z.looseObject({
        matches: z.array(z.looseObject({ id: z.string(), text: z.string() })),
      }),
    );
    expect(hit.matches.map((m) => m.id)).toContain(`turn:t${i}`);
    expect(hit.matches.find((m) => m.id === `turn:t${i}`)!.text).toContain(
      fact(i),
    );
  }
  const one = readWire(
    saved.call("search", { id: "turn:t1", query: fact(1) }),
    z.looseObject({ match: z.union([z.number(), z.null()]) }),
  );
  expect(one.match).toBeGreaterThan(0);
  expect(
    readWire(
      saved.call("search", { id: "turn:t1", query: fact(2) }),
      z.looseObject({ match: z.union([z.number(), z.null()]) }),
    ).match,
  ).toBeNull();
  expect(() => saved.call("search", { id: "turn:none", query: "x" })).toThrow(
    "Saved result unavailable",
  );
});

test("the code-written label and terms are bounded, derived from prompt, answer and tool names only, and never empty-handed", () => {
  const d = turnDigest(
    chat(2).filter((e) => JSON.stringify(e).includes('"t1"')),
  );
  expect(d.label.length).toBeLessThanOrEqual(120);
  expect(d.terms.length).toBeLessThanOrEqual(8);
  expect(d.terms.every((t) => t.length > 0 && t.length <= 48)).toBe(true);
  expect(d.terms).toContain(fact(1));
  expect(d.terms).toContain("read"); // a tool name
  expect(turnDigest([]).label).toBe("Turn without a text prompt");
});
