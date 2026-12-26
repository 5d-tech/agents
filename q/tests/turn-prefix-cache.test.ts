import { expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { TURN_START, withCacheMarkers } from "../src/cache-marker.ts";
import { runTurn } from "../src/harness.ts";
// An ended turn is shown to the model as text history, not as the native tool calls and results its own rounds used, so the tail entry the
// provider cached during that turn is never reusable. The history up to the turn's own prompt is identical in both requests, so the prompt
// carries a cache marker (TURN_START, cache-marker.ts): the first request of the next turn reads everything before the finished turn
// instead of only tools + system (pilot-18: 9 breaks, $0.367, all read 9,053 tokens).
import { isString } from "../src/runtime-value.ts";
import { useCountTrigger } from "./count-trigger";
import { memoryReply } from "./memory-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

useCountTrigger();

const broker = { via: "broker" } as const;
const msgs = (body: JsonObject) => readJsonRecords(body.messages);
const strip = (value: JsonValue) =>
  JSON.parse(
    JSON.stringify(value).replaceAll(
      ',"cache_control":{"type":"ephemeral"}',
      "",
    ),
  );
const text = (m: JsonObject) =>
  isString(m.content)
    ? m.content
    : readJsonRecords(m.content)
        .map((p) => String(p.text))
        .join("");
const marked = (m: JsonObject) => JSON.stringify(m).includes("cache_control");
const markedIndexes = (body: JsonObject) =>
  msgs(body).flatMap((m, i) => (marked(m) ? [i] : []));
const reply = (content: string | null, finish: string, calls?: JsonObject[]) =>
  Response.json({
    choices: [
      {
        finish_reason: finish,
        message: (() => {
          const payload = { role: "assistant", content };
          if (calls) Object.assign(payload, { tool_calls: calls });
          return payload;
        })(),
      },
    ],
  });
const search = (n: number) => [
  {
    id: `search-${n}`,
    type: "function",
    function: { name: "search_tools", arguments: '{"query":"write"}' },
  },
];
const notes = {
  objective: "Handoff",
  constraints: ["No external writes"],
  decisions: ["Searched"],
  openIssues: ["None"],
  nextActions: ["Continue"],
};

/** Runs `turns` prompts in one chat; each turn makes three tool rounds, then answers. Returns the work requests by turn. */
async function chat(turns: number) {
  const fixture = runtimeFixture();
  const byTurn: JsonObject[][] = [];
  let turn = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (text(msgs(body)[0]!).startsWith("Summarize completed"))
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify(memoryReply(body, notes)),
              },
            },
          ],
        });
      byTurn[turn] ??= [];
      byTurn[turn].push(body);
      return byTurn[turn]!.length <= 3
        ? reply(null, "tool_calls", search(byTurn[turn]!.length))
        : reply(`Answer ${turn}.`, "stop");
    },
  });
  const agent = createAgentServer({
    name: "Turn prefix",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via: "broker",
          aliases: {},
        },
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  try {
    for (turn = 0; turn < turns; turn++)
      await session.promptAndWait(
        `Prompt number ${turn}: search for write tools.`,
      );
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
  return byTurn;
}

test("the first request of turn N+1 marks the previous turn's prompt, and everything up to it is byte-identical to a request turn N cached", async () => {
  const turns = await chat(3);
  const [one, two, three] = turns;
  expect(two.length).toBe(4);
  // turn 2 marks its own prompt on every request, so the entry exists before turn 3 asks for it
  const promptIndex = (body: JsonObject, n: number) =>
    msgs(body).findIndex(
      (m) => m.role === "user" && text(m).startsWith(`Prompt number ${n}:`),
    );
  for (const body of two) {
    expect(marked(msgs(body)[promptIndex(body, 1)!]!)).toBe(true);
  }
  // turn 3's first request: system, previous turn's prompt, its own prompt (also the tail), nothing else
  const first = three[0]!;
  const prev = promptIndex(first, 1),
    cur = promptIndex(first, 2);
  expect(markedIndexes(first)).toEqual(
    [0, prev, cur].filter((v, i, a) => a.indexOf(v) === i),
  );
  expect(msgs(first).length - 1).toBe(cur); // no summary message in this chat: the tail is the prompt
  // the cached entry (turn 2's request, marker at its prompt) and the new request share the same serialized prefix through that prompt
  const cached = strip(msgs(two[0]!).slice(0, prev + 1)),
    now = strip(msgs(first).slice(0, prev + 1));
  expect(JSON.stringify(now)).toBe(JSON.stringify(cached));
  // and the ended turn really is a different representation after it: the live rounds sent native calls, the next turn text
  expect(
    JSON.stringify(strip(msgs(two[3]!).slice(prev + 1, prev + 3))),
  ).not.toBe(JSON.stringify(strip(msgs(first).slice(prev + 1, prev + 3))));
  expect(one.length).toBe(4);
  // the rounds of a later turn keep all four markers in place while the tail moves
  for (const body of three)
    expect(markedIndexes(body).slice(0, 3)).toEqual([0, prev, cur]);
});

test("a committed compaction rewrites the history before the previous prompt, so that prefix legitimately changes", async () => {
  const turns = await chat(8);
  const plain = turns.findIndex(
    (t, i) =>
      i > 0 &&
      JSON.stringify(strip(msgs(t[0]!).slice(0, 2))) !==
        JSON.stringify(strip(msgs(turns[i - 1]![0]!).slice(0, 2))),
  );
  expect(plain).toBeGreaterThan(0); // the brief appears at index 1 once enough old turns exist
  const before = turns[plain - 1]!,
    after = turns[plain]!;
  const at = (body: JsonObject) =>
    msgs(body).findIndex(
      (m) =>
        m.role === "user" && text(m).startsWith(`Prompt number ${plain - 1}:`),
    );
  const prev = at(after[0]!);
  expect(prev).toBeGreaterThan(1);
  expect(marked(msgs(after[0]!)[prev]!)).toBe(true); // still anchored, but now behind the brief
  // that prompt is no longer preceded by the same messages as in the request that cached it (turn plain-1 wrote its entry before the brief existed)
  expect(JSON.stringify(strip(msgs(after[0]!).slice(0, prev)))).not.toBe(
    JSON.stringify(strip(msgs(before[0]!).slice(0, prev))),
  );
});

test("TURN_START marks only while breakpoints remain, never reaches the wire as a field, and direct providers are untouched", () => {
  const start = (content: string) => ({
    role: "user",
    content,
    [TURN_START]: true,
  });
  const body = {
    messages: [
      { role: "system", content: "S" },
      start("a"),
      { role: "assistant", content: "x" },
      start("b"),
      { role: "assistant", content: "y" },
      start("c"),
      { role: "user", content: "tail" },
    ],
  };
  const wire = (value: JsonObject) =>
    readJsonRecord(JSON.parse(JSON.stringify(value)));
  const out = withCacheMarkers(body, broker);
  expect(markedIndexes(wire(out))).toEqual([0, 1, 3, 6]);
  expect(JSON.stringify(out)).not.toContain("turnStart");
  const spread = withCacheMarkers(
    {
      messages: [
        { role: "system", content: "S" },
        { ...start("a") },
        { role: "user", content: "t" },
      ],
    },
    broker,
  );
  expect(markedIndexes(wire(spread))).toEqual([0, 1, 2]);
  expect(withCacheMarkers(body, { via: "direct" })).toBe(body);
  // A start that is also the tail is marked once.
  const only = withCacheMarkers(
    { messages: [{ role: "system", content: "S" }, start("only")] },
    broker,
  );
  expect(markedIndexes(wire(only))).toEqual([0, 1]);
});
