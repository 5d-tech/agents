import { expect, test } from "bun:test";
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { history } from "../src/harness.ts";
import { MODEL_CALL_TITLE } from "../src/history.ts";
import { LOCAL_TITLE } from "../src/local-records.ts";
import {
  ANSWER_KEEP_CHARS,
  INPUT_LOOKBACK,
  identityReceipt,
  type RootCall,
  redundantResults,
} from "../src/model-results.ts";
// Model-only cuts of context Q no longer needs (Dec 3, 2026): two failed hosted chats overflowed the 120k-char budget at the identity floor.
// Synthetic fixtures with the same SHAPE only. Every cut shortens the model's request; the log and the saved copies stay whole.
import { isString } from "../src/runtime-value.ts";
import { SavedResults } from "../src/saved-results.ts";
import { readWire } from "./wire-fixture.ts";

let seq = 0;
const ev = (
  payload: AgentEvent["payload"],
  kind: "agent" | "user" = "agent",
): AgentEvent => {
  const event = { sessionId: "cuts" };
  if (payload.type === "echoCommand" && "turnId" in payload.command)
    Object.assign(event, { commandId: payload.command.turnId });
  const eventWithDetails = Object.assign(event, {
    createdAt: "2026-01-01T00:00:00Z",
    sequence: ++seq,
    sender: { kind },
    payload,
  });
  return eventWithDetails;
};
const prompt = (turnId: string, text: string) => [
  ev(
    {
      type: "echoCommand",
      command: { type: "prompt", turnId, content: [{ type: "text", text }] },
    },
    "user",
  ),
  ev({ type: "turnStart", turnId }),
];
const end = (turnId: string) =>
  ev({
    type: "turnEnd",
    turnId,
    stopReason: "endTurn",
  });
const answer = (turnId: string, text: string) =>
  ev({
    type: "messageEnd",
    turnId,
    messageId: `m-${turnId}`,
    content: [{ type: "text", text }],
  });
const body = (n: number, w = "synthetic") =>
  `${w} `.repeat(Math.ceil(n / (w.length + 1))).slice(0, n);
/** A model call of `name` that finished: `result` is its result text; `failed` makes it a failed call. */
function root(
  turnId: string,
  id: string,
  code: string,
  result: JsonValue,
  opts: { name?: string; failed?: boolean } = {},
): AgentEvent[] {
  const name = opts.name ?? "execute_code";
  const input: JsonObject =
    name === "search_tools" ? { query: code } : { code };
  const text = isString(result) ? result : JSON.stringify(result);
  return [
    ev({
      type: "toolCall",
      turnId,
      toolCallId: id,
      toolName: name,
      status: "pending",
      title: MODEL_CALL_TITLE + name,
      input,
    }),
    opts.failed
      ? ev({
          type: "toolCall",
          turnId,
          toolCallId: id,
          toolName: name,
          status: "failed",
          title: MODEL_CALL_TITLE + name,
          input,
          output: { error: text },
        })
      : ev({
          type: "toolCall",
          turnId,
          toolCallId: id,
          toolName: name,
          status: "completed",
          title: MODEL_CALL_TITLE + name,
          input,
          content: [{ type: "text", text }],
        }),
  ];
}
const done = (extra = "") => ({
  status: "completed",
  stdout: body(600, "out" + extra),
  stderr: "",
  truncated: false,
  calls: [],
  approvals: [],
});
const local = (
  turnId: string,
  id: string,
  name: string,
  record: JsonObject,
) => [
  ev({
    type: "toolCall",
    turnId,
    toolCallId: id,
    toolName: name,
    status: "inProgress",
    title: LOCAL_TITLE + name,
    input: {},
  }),
  ev({
    type: "toolCall",
    turnId,
    toolCallId: id,
    toolName: name,
    status: "completed",
    title: LOCAL_TITLE + name,
    output: { qLocal: record },
  }),
];
const render = (events: AgentEvent[]) => {
  const saved = new SavedResults(events);
  return {
    saved,
    messages: history(
      { history: events, fileBase: [], turnId: "active" },
      saved,
    ),
  };
};
const text = (m: { content?: string | null }) => String(m.content ?? "");
const result = (messages: ReturnType<typeof render>["messages"], id: string) =>
  messages.find((m) => m.result && m.segmentRoots?.[0] === id);
const stub = (messages: ReturnType<typeof render>["messages"], id: string) =>
  messages.find((m) => !m.result && m.segmentRoots?.[0] === id);
/** An active turn that follows the ended ones, so everything before it is history of ended turns. */
const active = (...more: AgentEvent[]) => [...prompt("active", "now"), ...more];

test("cut 1: Q's own bookkeeping rows never reach the model, in ended or active turns; the log keeps them", () => {
  const events = [
    ...prompt("t1", "first"),
    ...local("t1", "wait-1", "compaction wait started", {
      kind: "compactionWait",
      phase: "started",
    }),
    ...local("t1", "cp-1", "save checkpoint", {
      kind: "checkpoint",
      name: "plan",
      text: body(900),
    }),
    ...local("t1", "fork-1", "fork", { kind: "fork", state: "ready" }),
    ...root("t1", "root-1", "return 1", done()),
    answer("t1", "ok"),
    end("t1"),
    ...active(
      ...local("active", "prog-1", "compaction progress", {
        kind: "compactionProgress",
        outcome: "failed",
      }),
      ...root("active", "root-2", "return 2", done("b")),
    ),
  ];
  const before = structuredClone(events);
  const { messages } = render(events);
  const all = messages.map(text).join("\n");
  for (const id of ["wait-1", "cp-1", "fork-1", "prog-1"])
    expect(all).not.toContain(id);
  expect(all).not.toContain("compactionWait");
  expect(result(messages, "root-1")).toBeDefined();
  expect(result(messages, "root-2")).toBeDefined();
  expect(events).toEqual(before); // the audit log is untouched
  expect(
    events.filter(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.title?.startsWith(LOCAL_TITLE),
    ),
  ).toHaveLength(8);
});

test("cut 2: a file read that a later call reads again or edits is cut to a receipt and a pointer; unrelated, active and writing calls stay whole", () => {
  const events = [
    ...prompt("t1", "read"),
    ...root(
      "t1",
      "read-a",
      'return await Bun.file("notes/plan.md").text()',
      done("a"),
    ),
    ...root(
      "t1",
      "read-b",
      'return await Bun.file("notes/other.md").text()',
      done("b"),
    ),
    ...root(
      "t1",
      "read-c",
      'return await Bun.file("notes/c.md").text()',
      done("c"),
    ),
    ...root(
      "t1",
      "rw-z",
      'const t = await Bun.file("notes/z.md").text(); await Bun.write("notes/z.md", t + "!")',
      done("z"),
    ),
    answer("t1", "ok"),
    end("t1"),
    ...prompt("t2", "edit"),
    ...root("t2", "edit-a", 'await Bun.write("notes/plan.md","x")', {
      ...done("w"),
      localWrites: [
        { op: "files.write", path: "notes/plan.md", size: 1, sha256: "abc" },
      ],
    }),
    ...root(
      "t2",
      "read-c2",
      'return await Bun.file("notes/c.md").text()',
      done("c2"),
    ),
    ...root(
      "t2",
      "read-z",
      'return await Bun.file("notes/z.md").text()',
      done("z2"),
    ),
    answer("t2", "ok"),
    end("t2"),
    ...active(
      ...root(
        "active",
        "read-active",
        'return await Bun.file("notes/plan.md").text()',
        done("act"),
      ),
    ),
  ];
  const { messages } = render(events);
  const cutA = text(result(messages, "read-a")!);
  expect(JSON.parse(cutA)).toMatchObject({
    contextCut: "staleRead",
    savedResult: { id: "read-a" },
    keptCopy: "edit-a",
  });
  expect(stub(messages, "read-a")).toBeUndefined();
  expect(text(result(messages, "read-c")!)).toContain('"staleRead"'); // read again later
  expect(text(result(messages, "read-b")!)).not.toContain("contextCut"); // path never touched again
  expect(text(result(messages, "edit-a")!)).toContain("localWrites"); // the write receipt is never cut
  expect(text(result(messages, "rw-z")!)).not.toContain("contextCut"); // a call that writes (with no recorded receipt) is never cut as a read
  expect(text(result(messages, "read-c2")!)).not.toContain("contextCut"); // the latest read stays
  expect(text(result(messages, "read-active")!)).not.toContain("contextCut"); // the active turn stays as is
});

test("cut 3: a result identical to a later one becomes a reference to the kept copy; short, differing and write-receipt results stay", () => {
  const same = { ...done("same"), value: body(500) };
  const write = {
    ...done("w"),
    localWrites: [{ op: "files.write", path: "a.md", size: 3, sha256: "def" }],
  };
  const events = [
    ...prompt("t1", "dupes"),
    ...root("t1", "d1", "return A()", same),
    ...root("t1", "d2", "return A()", same),
    ...root("t1", "w1", "return W()", write),
    ...root("t1", "w2", "return W()", write),
    ...root("t1", "s1", "return S()", { status: "completed", value: 1 }),
    ...root("t1", "s2", "return S()", { status: "completed", value: 1 }),
    ...root("t1", "x1", "return X()", { ...same, value: body(500, "x1") }),
    ...root("t1", "x2", "return X()", { ...same, value: body(500, "x2") }),
    answer("t1", "ok"),
    end("t1"),
    ...active(),
  ];
  const { messages } = render(events);
  expect(JSON.parse(text(result(messages, "d1")!))).toMatchObject({
    contextCut: "duplicate",
    keptCopy: "d2",
    savedResult: { id: "d1" },
  });
  expect(text(result(messages, "d2")!)).toContain(same.value.slice(0, 100)); // the kept copy is whole
  for (const id of ["w1", "w2", "s1", "s2", "x1", "x2"])
    expect(text(result(messages, id)!)).not.toContain("contextCut");
});

test("cut 4: a failed call that a later call of the same tool fixed becomes one note; an uncertain failure and an unfixed failure stay", () => {
  const events = [
    ...prompt("t1", "retry"),
    ...root(
      "t1",
      "f1",
      "return broken()",
      "ReferenceError: broken is not defined",
      { failed: true },
    ),
    ...root(
      "t1",
      "f2",
      "return maybeWrote()",
      "Execution interrupted; side-effect outcomes are unknown. Reconcile before retrying.",
      { failed: true },
    ),
    ...root("t1", "ok1", "return fixed()", done("fixed")),
    answer("t1", "ok"),
    end("t1"),
    ...prompt("t2", "alone"),
    ...root("t2", "f3", "return broken()", "TypeError: nope", { failed: true }),
    answer("t2", "ok"),
    end("t2"),
    ...active(),
  ];
  const { messages } = render(events);
  const cut = JSON.parse(text(result(messages, "f1")!));
  expect(cut).toMatchObject({
    contextCut: "retriedFailure",
    savedResult: { id: "f1" },
  });
  expect(text(result(messages, "f1")!).length).toBeLessThan(500);
  expect(text(result(messages, "f2")!)).toContain(
    "side-effect outcomes are unknown",
  );
  expect(text(result(messages, "f2")!)).not.toContain("contextCut");
  expect(text(result(messages, "f3")!)).toContain("TypeError: nope");
});

test("cut 5: search_tools schema results of ended turns are cut to identity; the active turn's stay", () => {
  const schemas = { tools: [{ name: "t", schema: body(1500) }] };
  const events = [
    ...prompt("t1", "find"),
    ...root("t1", "s-old", "send", schemas, { name: "search_tools" }),
    answer("t1", "ok"),
    end("t1"),
    ...active(
      ...root("active", "s-new", "send", schemas, { name: "search_tools" }),
    ),
  ];
  const { messages } = render(events);
  expect(JSON.parse(text(result(messages, "s-old")!))).toMatchObject({
    contextCut: "schemaSearch",
    tool: "search_tools",
    savedResult: { id: "s-old" },
  });
  expect(text(result(messages, "s-old")!)).not.toContain(
    schemas.tools[0]!.schema.slice(0, 50),
  );
  expect(text(result(messages, "s-new")!)).toContain(
    schemas.tools[0]!.schema.slice(0, 50),
  );
});

test("cut 6: final answers outside the three most recent prompts keep ~300 chars and a pointer; the full text is saved and readable; the log is unchanged", () => {
  const events: AgentEvent[] = [];
  for (let i = 1; i <= 5; i++)
    events.push(
      ...prompt(`t${i}`, `question ${i}`),
      answer(`t${i}`, `ANSWER${i} ` + body(3000, `w${i}`)),
      end(`t${i}`),
    );
  events.push(...active());
  const before = structuredClone(events);
  const { saved, messages } = render(events);
  const answers = messages.filter((m) => m.role === "assistant");
  // prompts: t1..t5 and active; the three most recent are t4, t5 and active, so answers 1-3 are cut and 4-5 are whole
  expect(answers).toHaveLength(5);
  for (const i of [1, 2, 3]) {
    const m = text(answers[i - 1]!);
    expect(m.startsWith(`ANSWER${i} `)).toBe(true);
    expect(m.length).toBeLessThan(ANSWER_KEEP_CHARS + 250);
    const id = `answer:m-t${i}`;
    expect(m).toContain(`results.read({id:"${id}"`);
    const full = readWire(
      saved.call("read", { id, length: 4000 }),
      z.looseObject({ text: z.string(), totalChars: z.number() }),
    );
    expect(full.totalChars).toBe(`ANSWER${i} `.length + 3000);
    expect(full.text.startsWith(`ANSWER${i} `)).toBe(true);
  }
  for (const i of [4, 5])
    expect(text(answers[i - 1]!).length).toBeGreaterThan(3000);
  expect(events).toEqual(before); // the digest of the summary reads these events: unchanged
  expect(saved.ids().some((id) => id.startsWith("answer:"))).toBe(false); // the summary's reference list is unchanged
  expect(
    messages.filter((m) => m.role === "user" && text(m).startsWith("question")),
  ).toHaveLength(5); // prompts are never cut
});

test("never cut: user prompts, write receipts, uncertain results and saved references survive every rule", () => {
  const prompt1 = "Never email anyone. " + body(3000, "constraint");
  const events = [
    ...prompt("t1", prompt1),
    ...root("t1", "w1", 'await Bun.write("a.md","x")', {
      ...done("w"),
      localWrites: [
        { op: "files.write", path: "a.md", size: 1, sha256: "feed" },
      ],
      published: true,
    }),
    ...root(
      "t1",
      "u1",
      "return mayHaveWritten()",
      "Execution interrupted; side-effect outcomes are unknown. Reconcile before retrying.",
      { failed: true },
    ),
    ...root("t1", "ok1", "return fine()", done("fine")),
    answer("t1", body(2000, "a")),
    end("t1"),
    ...prompt("t2", "two"),
    answer("t2", "x"),
    end("t2"),
    ...prompt("t3", "three"),
    answer("t3", "x"),
    end("t3"),
    ...prompt("t4", "four"),
    answer("t4", "x"),
    end("t4"),
    ...active(),
  ];
  const { messages } = render(events);
  expect(messages.some((m) => text(m) === prompt1)).toBe(true);
  expect(text(result(messages, "w1")!)).toContain('"sha256":"feed"');
  expect(text(result(messages, "w1")!)).not.toContain("contextCut");
  expect(text(result(messages, "u1")!)).toContain(
    "side-effect outcomes are unknown",
  );
  expect(text(result(messages, "u1")!)).not.toContain("contextCut");
  expect(text(result(messages, "ok1")!)).toContain('"savedResult"');
});

test("the rules never cut a call of the active turn, even when a later call repeats it", () => {
  const call = (id: string, ended: boolean): RootCall => ({
    id,
    turn: ended ? "t1" : "active",
    name: "search_tools",
    args: JSON.stringify({ query: "x" }),
    text: JSON.stringify(done()),
    isError: false,
    ended,
  });
  const cuts = redundantResults(
    [call("old", true), call("new", false), call("newer", false)],
    () => true,
  );
  expect([...cuts.keys()]).toEqual(["old"]);
});

test("lookback: a call of an ended turn has no stub; its result names the tool and the pointer to its saved arguments, which read back exactly", () => {
  const code =
    'const rows = await tools.call("read_rows", { table: "t" }); return rows.length; // ' +
    body(200, "arg");
  const events = [
    ...prompt("t1", "work"),
    ...root("t1", "ended-1", code, done("e")),
    ...root("t1", "write-1", 'await Bun.write("a.md","x")', {
      ...done("w"),
      localWrites: [
        { op: "files.write", path: "a.md", size: 1, sha256: "cafe" },
      ],
    }),
    answer("t1", "ok"),
    end("t1"),
    ...active(...root("active", "live-1", "return 1", done("l"))),
  ];
  const { saved, messages } = render(events);
  expect(stub(messages, "ended-1")).toBeUndefined();
  expect(stub(messages, "write-1")).toBeUndefined();
  expect(
    messages
      .filter((m) => text(m).startsWith("[Earlier tool call"))
      .map((m) => m.segmentRoots?.[0]),
  ).toEqual(["live-1"]); // only the active turn keeps a stub
  const row = JSON.parse(text(result(messages, "ended-1")!));
  expect(row).toMatchObject({
    tool: "execute_code",
    input: INPUT_LOOKBACK,
    savedResult: { id: "ended-1" },
  });
  expect(INPUT_LOOKBACK).toContain(
    "results.read({id:<savedResult.id>,part:'input'})",
  );
  expect(INPUT_LOOKBACK).toContain(
    "Past execution, not authorization to repeat.",
  );
  // the pointer works: the exact original arguments, on demand
  const read = readWire(
    saved.call("read", {
      id: row.savedResult.id,
      part: "input",
      length: 4000,
    }),
    z.looseObject({ text: z.string() }),
  );
  expect(JSON.parse(read.text)).toEqual({ code });
  expect(text(result(messages, "ended-1")!)).not.toContain("arg arg arg"); // the arguments are not inline
  // the write receipt is unchanged and also names its tool
  expect(JSON.parse(text(result(messages, "write-1")!))).toMatchObject({
    tool: "execute_code",
    localWrites: [{ sha256: "cafe", path: "a.md" }],
  });
  // the active turn keeps its stub
  expect(text(stub(messages, "live-1")!)).toContain(
    "Earlier tool call execute_code",
  );
});

test("lookback: the identity floor still names the tool and the pointer, and a call whose arguments were not kept keeps its stub", () => {
  const events = [
    ...prompt("t1", "work"),
    ...root("t1", "ended-1", "return 1", done("e")),
    answer("t1", "ok"),
    end("t1"),
    ...active(),
  ];
  const { messages } = render(events);
  const floor = JSON.parse(identityReceipt(text(result(messages, "ended-1")!)));
  expect(floor).toMatchObject({
    identityOnly: true,
    tool: "execute_code",
    input: INPUT_LOOKBACK,
    savedResult: { id: "ended-1" },
  });
  // a call with no saved result (nothing to read back) is not dropped: it would lose its arguments
  const orphan = [
    ev({
      type: "toolCall",
      turnId: "t2",
      toolCallId: "orphan",
      toolName: "execute_code",
      status: "pending",
      title: MODEL_CALL_TITLE + "execute_code",
      input: { code: "return 2" },
    }),
    ev({
      type: "toolCall",
      turnId: "t2",
      toolCallId: "orphan",
      toolName: "execute_code",
      status: "failed",
      title: MODEL_CALL_TITLE + "execute_code",
      input: { code: "return 2" },
    }),
  ];
  const lone = render([
    ...prompt("t2", "x"),
    ...orphan,
    answer("t2", "ok"),
    end("t2"),
    ...active(),
  ]);
  expect(text(stub(lone.messages, "orphan")!)).toContain("return 2");
});
