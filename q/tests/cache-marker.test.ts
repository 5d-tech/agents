import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import {
  MAX_CACHE_MARKERS,
  TURN_START,
  withCacheMarkers,
} from "../src/cache-marker.ts";
import { runTurn } from "../src/harness.ts";
// Broker work requests carry two cache markers: the system message and the last message with text (probe arm B2). A system marker alone
// switches the provider's automatic tail caching off, so both are needed. Direct providers get plain strings. Only the wire body changes.
import { isString } from "../src/runtime-value.ts";
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

const broker = { via: "broker" } as const,
  direct = { via: "direct" } as const;
const cc = { type: "ephemeral" };
const markers = (body: JsonValue) =>
  (JSON.stringify(body).match(/"cache_control"/g) ?? []).length;
const msgs = (body: JsonObject) => readJsonRecords(body.messages);

test("system and last text message are marked; the input body is not mutated", () => {
  const body: JsonObject = {
    messages: [
      { role: "system", content: "SYS" },
      { role: "user", content: "one" },
      { role: "assistant", content: "two" },
      { role: "user", content: "three" },
    ],
    tools: [{ a: 1 }],
  };
  const before = JSON.stringify(body);
  const out = withCacheMarkers(body, broker);
  expect(JSON.stringify(body)).toBe(before); // stored messages untouched
  expect(msgs(out)[0]).toEqual({
    role: "system",
    content: [{ type: "text", text: "SYS", cache_control: cc }],
  });
  expect(msgs(out)[3]).toEqual({
    role: "user",
    content: [{ type: "text", text: "three", cache_control: cc }],
  });
  expect(msgs(out)[2]).toBe(readJsonRecords(body.messages)[2]); // a middle assistant message is the same object
  expect(msgs(out)[1]).toEqual({
    role: "user",
    content: [{ type: "text", text: "one" }],
  }); // user messages are stable arrays, unmarked
  expect(markers(out)).toBe(2);
  expect(out.tools).toBe(body.tools);
});
test("direct providers keep plain strings", () => {
  const body: JsonObject = {
    messages: [
      { role: "system", content: "SYS" },
      { role: "user", content: "x" },
    ],
  };
  expect(withCacheMarkers(body, direct)).toBe(body);
});
test("a tool message (the usual last message of a round) takes the marker as a one-part array", () => {
  const out = withCacheMarkers(
    {
      messages: [
        { role: "system", content: "S" },
        { role: "user", content: "u" },
        { role: "assistant", content: null, tool_calls: [] },
        { role: "tool", tool_call_id: "c", content: '{"ok":true}' },
      ],
    },
    broker,
  );
  expect(msgs(out)[3]).toEqual({
    role: "tool",
    tool_call_id: "c",
    content: [{ type: "text", text: '{"ok":true}', cache_control: cc }],
  });
  expect(markers(out)).toBe(2);
});
test("a last message with no text part falls back to the nearest earlier message that has text", () => {
  const image = {
    type: "image_url",
    image_url: { url: "data:image/png;base64,AA" },
  };
  const onlyCalls = withCacheMarkers(
    {
      messages: [
        { role: "system", content: "S" },
        { role: "user", content: "u" },
        { role: "assistant", content: null, tool_calls: [{ id: "1" }] },
      ],
    },
    broker,
  );
  expect(msgs(onlyCalls)[1]).toEqual({
    role: "user",
    content: [{ type: "text", text: "u", cache_control: cc }],
  });
  expect(markers(onlyCalls)).toBe(2);
  // images.apply appends an array that ends in an image: the marker goes on its last text part, the image is left alone
  const withImage = withCacheMarkers(
    {
      messages: [
        { role: "system", content: "S" },
        {
          role: "user",
          content: [
            { type: "text", text: "caption" },
            { type: "text", text: "path.png" },
            image,
          ],
        },
      ],
    },
    broker,
  );
  expect(readJsonRecords(msgs(withImage)[1]!.content)).toEqual([
    { type: "text", text: "caption" },
    { type: "text", text: "path.png", cache_control: cc },
    image,
  ]);
  // nothing markable at all after the system message: only the system marker
  const none = withCacheMarkers(
    {
      messages: [
        { role: "system", content: "S" },
        { role: "user", content: [image] },
      ],
    },
    broker,
  );
  expect(markers(none)).toBe(1);
});
test("messages[0] that is not a system message is not marked as one; the tail still is", () => {
  const out = withCacheMarkers(
    {
      messages: [
        { role: "user", content: "a" },
        { role: "assistant", content: "b" },
      ],
    },
    broker,
  );
  expect(msgs(out)[0]).toEqual({
    role: "user",
    content: [{ type: "text", text: "a" }],
  }); // not marked as a system message (stable array only)
  expect(markers(out)).toBe(1);
  expect(withCacheMarkers({ messages: [] }, broker)).toEqual({ messages: [] });
});
test("never more than four markers, counting ones already on the body", () => {
  const part = (t: string) => ({
    role: "user",
    content: [{ type: "text", text: t, cache_control: cc }],
  });
  const three = withCacheMarkers(
    {
      messages: [
        { role: "system", content: "S" },
        part("a"),
        part("b"),
        part("c"),
        { role: "user", content: "d" },
      ],
    },
    broker,
  );
  expect(markers(three)).toBe(MAX_CACHE_MARKERS); // 3 existing + system; no room left for the tail
  const full = withCacheMarkers(
    {
      messages: [
        { role: "system", content: "S" },
        part("a"),
        part("b"),
        part("c"),
        part("d"),
        { role: "user", content: "e" },
      ],
    },
    broker,
  );
  expect(markers(full)).toBe(4);
  expect(msgs(full)[0]).toEqual({ role: "system", content: "S" });
});
test("the wrappers add a small constant, plus a small amount per user message, however large the messages are", () => {
  const grownFor = (users: number, size: number) => {
    const body: JsonObject = {
      messages: [
        { role: "system", content: "s".repeat(size) },
        ...Array.from({ length: users }, () => ({
          role: "user",
          content: "u".repeat(size),
        })),
      ],
    };
    return (
      JSON.stringify(withCacheMarkers(body, broker)).length -
      JSON.stringify(body).length
    );
  };
  for (const size of [10, 10000, 400000]) {
    expect(grownFor(1, size)).toBeGreaterThan(0);
    expect(grownFor(1, size)).toBeLessThanOrEqual(140);
  } // two markers and one user wrapper, independent of size
  const per = (grownFor(21, 10) - grownFor(1, 10)) / 20;
  expect(per).toBeGreaterThan(0);
  expect(per).toBeLessThanOrEqual(30); // about 25 chars per further user message; the size checks count it because they measure the wire body
});

// --- the real request path, through a broker fake ---
type Via = "broker" | "direct";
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
async function drive(
  via: Via,
  prompt: string,
  script: (n: number, body: JsonObject) => Response,
) {
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      requests.push(body);
      return script(requests.length, body);
    },
  });
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via,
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
    await session.promptAndWait(prompt);
    return requests;
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
const text = (m: JsonObject) =>
  isString(m.content)
    ? m.content
    : readJsonRecords(m.content)
        .map((p) => String(p.text))
        .join("");
function expectBothMarkers(body: JsonObject) {
  const m = msgs(body);
  expect(m[0]!.role).toBe("system");
  expect(m[0]!.content).toEqual([
    { type: "text", text: expect.any(String), cache_control: cc },
  ]);
  const last = m[m.length - 1]!;
  expect(Array.isArray(last.content)).toBe(true);
  expect(
    readJsonRecords(last.content).some((p) => p.cache_control !== undefined),
  ).toBe(true);
  // the system message, the tail, and (from the second message on) the turn's own prompt, which the next turn reads (turn-start anchor, see below)
  expect(
    m.slice(2, -1).some((x) => JSON.stringify(x).includes("cache_control")),
  ).toBe(false);
  if (m.length > 2) expect(JSON.stringify(m[1])).toContain("cache_control");
  expect(markers(body)).toBe(m.length > 2 ? 3 : 2);
}

test("broker: every round of a turn carries both markers, and the tail marker moves to the new last message", async () => {
  const requests = await drive("broker", "Answer fully.", (n) =>
    n <= 4 ? reply(null, "tool_calls", search(n)) : reply("Done.", "stop"),
  );
  expect(requests.length).toBe(5);
  const lastTexts = new Set<string>();
  for (const body of requests) {
    expectBothMarkers(body);
    const m = msgs(body);
    lastTexts.add(text(m[m.length - 1]!));
  }
  expect(lastTexts.size).toBe(5); // a different last message each round, marked each time
  expect(msgs(requests[3]!)[msgs(requests[3]!).length - 1]!.role).toBe("tool"); // rounds end on tool results, which take the marker
  // the earlier tool results of a later round are plain strings again (the marker is not carried along)
  const second = msgs(requests[4]!).filter((m) => m.role === "tool");
  expect(second.slice(0, -1).every((m) => isString(m.content))).toBe(true);
});
test("direct provider: no marker anywhere on any round", async () => {
  const requests = await drive("direct", "Answer fully.", (n) =>
    n <= 3 ? reply(null, "tool_calls", search(n)) : reply("Done.", "stop"),
  );
  expect(requests.length).toBe(4);
  for (const body of requests) {
    expect(markers(body)).toBe(0);
    expect(msgs(body)[0]!.content).toBeString();
  }
});
test("broker: the answer-only round, its tools:[] retry, the revision and the continuation all carry both markers", async () => {
  // answer-only round + refused call + retry without tools
  const unsafe = {
    id: "unsafe",
    type: "function",
    function: {
      name: "execute_code",
      arguments: JSON.stringify({ code: "return 1" }),
    },
  };
  const a = await drive("broker", "Answer fully.", (n, body) => {
    if (n <= 16) return reply(null, "tool_calls", search(n));
    return Array.isArray(body.tools) && body.tools.length
      ? reply(null, "tool_calls", [unsafe])
      : reply("The final answer.", "stop");
  });
  expect(a.length).toBe(18);
  expect(a[16]!.tool_choice).toBe("none");
  expect(a[17]!.tools).toEqual([]);
  for (const body of a) expectBothMarkers(body);
  // continuation after a length stop
  const c = await drive("broker", "Answer fully.", (n) =>
    n === 1
      ? reply("The important detail is ", "length")
      : reply("retained.", "stop"),
  );
  expect(c.length).toBe(2);
  for (const body of c) expectBothMarkers(body);
  // word-budget revision
  const r = await drive("broker", "Answer in at most 5 words.", (n) =>
    n === 1
      ? reply("One two three four five six seven eight nine ten.", "stop")
      : reply("Short answer.", "stop"),
  );
  expect(r.length).toBe(2);
  for (const body of r) expectBothMarkers(body);
  expect(text(msgs(r[1]!)[msgs(r[1]!).length - 1]!)).toContain("Revise"); // the revision instruction is the marked tail
});

// With a session image selected, images.apply puts an images message right after the user's latest message (so the model does not take it for new
// input after every tool round). It is never marked: the tail marker stays on the last history message, and the images message keeps its place
// in every round of the turn, so round N's request is still a prefix of round N+1 and the image is read from the provider's cache.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64",
);
test("broker with a session image: the images message follows the prompt and is never marked, the tail marker is on the last history message, and round N is a prefix of round N+1", async () => {
  const dir = await mkdtemp(join(tmpdir(), "q-cache-images-"));
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      const n = requests.length;
      return n <= 2
        ? reply(null, "tool_calls", search(n))
        : reply("Done.", "stop");
    },
  });
  const agent = createAgentServer({
    name: "Images",
    files: { store: new FilesRootStore(dir) },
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
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  try {
    await chat.connect();
    await chat.uploadFile(png, { name: "pixel.png", mimeType: "image/png" });
    await chat.promptAndWait("Describe the image.");
    expect(requests.length).toBe(3);
    // only the marker fragment is removed: a string sent in one round and an array in the next must still compare unequal
    const strip = (m: JsonObject[]) =>
      JSON.parse(
        JSON.stringify(m).replaceAll(
          ',"cache_control":{"type":"ephemeral"}',
          "",
        ),
      );
    const imageAt = (body: JsonObject) =>
      msgs(body).findIndex((x) => JSON.stringify(x).includes("data:image"));
    const first = imageAt(requests[0]!);
    for (const body of requests) {
      const m = msgs(body);
      const at = imageAt(body);
      const images = m[at]!;
      expect(at).toBe(first); // the same place in every round of the turn: right after the prompt, before the tool rounds
      expect(m.slice(at + 1).every((x) => x.role !== "user")).toBe(true);
      expect(m[at - 1]!.role).toBe("user");
      expect(JSON.stringify(images)).not.toContain("cache_control"); // and is never marked
      expect(Array.isArray(m[0]!.content)).toBe(true); // system marker
      const history = m.filter((_, i) => i !== at);
      const last = history[history.length - 1]!;
      expect(JSON.stringify(last.content)).toContain("cache_control"); // the tail marker is the last history message
      expect(markers(body)).toBe(history.length > 2 ? 3 : 2); // system, the turn's prompt (turn-start anchor), tail
    }
    // round N's marked prefix (markers stripped) is a prefix of round N+1: the previous entry is readable
    for (let i = 0; i < 2; i++) {
      // every message before the previous tail is byte-identical on the wire once only cache_control is removed (no string/array flip); the previous tail
      // itself is a tool message, which the provider keys per block and which reads fine in either form
      const noImages = (m: JsonObject[]) =>
        m.filter((x) => !JSON.stringify(x).includes("data:image"));
      const prev = strip(noImages(msgs(requests[i]!))),
        next = strip(noImages(msgs(requests[i + 1]!)));
      expect(JSON.stringify(msgs(requests[i + 1]!)[first])).toBe(
        JSON.stringify(msgs(requests[i]!)[first]),
      ); // the images message is byte-identical in both rounds
      expect(JSON.stringify(next.slice(0, prev.length - 1))).toBe(
        JSON.stringify(prev.slice(0, -1)),
      );
      const tail = (m: JsonObject) =>
        isString(m.content)
          ? m.content
          : readJsonRecords(m.content)
              .map((p) => p.text)
              .join("");
      expect(tail(next[prev.length - 1]!)).toBe(tail(prev[prev.length - 1]!));
      // a user tail is the pilot-16 case: its form must not change either
      if (prev[prev.length - 1]!.role === "user")
        expect(JSON.stringify(next[prev.length - 1])).toBe(
          JSON.stringify(prev[prev.length - 1]),
        );
    }
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);

// Pilot-16: the broker merges consecutive user messages into one turn and renders a string differently from a one-part array, so a tail
// marker that flipped a user message to an array (and back to a string next round) made the next request miss everything after the system prompt.
test("system notes after the first message are stable arrays too, so a note that is the tail after a user message cannot flip form", () => {
  const unmarked = (m: JsonValue) =>
    JSON.parse(
      JSON.stringify(m).replaceAll(',"cache_control":{"type":"ephemeral"}', ""),
    );
  const base = [
    { role: "system", content: "S" },
    { role: "user", content: "u" },
    { role: "user", content: "steer" },
    { role: "system", content: "Two tool rounds remain." },
  ]; // user>system: the round-14 note after steering
  const first = withCacheMarkers({ messages: base }, broker);
  const next = withCacheMarkers(
    {
      messages: [
        ...base,
        { role: "assistant", content: null, tool_calls: [] },
        { role: "tool", tool_call_id: "x", content: "r" },
      ],
    },
    broker,
  );
  expect(msgs(first)[3]).toEqual({
    role: "system",
    content: [
      { type: "text", text: "Two tool rounds remain.", cache_control: cc },
    ],
  });
  expect(msgs(first).map(unmarked)).toEqual(
    msgs(next).slice(0, 4).map(unmarked),
  );
  expect(msgs(first)[0]!.content).toEqual([
    { type: "text", text: "S", cache_control: cc },
  ]); // messages[0] is still the marked system prompt
  const same: JsonObject = { messages: base };
  expect(withCacheMarkers(same, direct)).toBe(same);
});
test("user messages are always one-part arrays on the broker path, so moving the tail marker only adds or removes cache_control", () => {
  const history = [
    { role: "system", content: "S" },
    { role: "user", content: "a" },
    { role: "assistant", content: "b" },
    { role: "user", content: "c" },
    { role: "user", content: "d" },
  ];
  const first = withCacheMarkers({ messages: history }, broker); // tail on the user message 'd'
  const next = withCacheMarkers(
    {
      messages: [
        ...history,
        { role: "assistant", content: null, tool_calls: [] },
        { role: "tool", tool_call_id: "x", content: "r" },
      ],
    },
    broker,
  ); // tail moved to the tool result
  const unmarked = (m: JsonObject) =>
    JSON.parse(
      JSON.stringify(m).replaceAll(',"cache_control":{"type":"ephemeral"}', ""),
    );
  // every message of the first request, with markers removed, is exactly the same on the wire in the next request
  expect(msgs(first).slice(1).map(unmarked)).toEqual(
    msgs(next).slice(1, msgs(first).length).map(unmarked),
  );
  for (const body of [first, next])
    for (const m of msgs(body).filter((m) => m.role === "user"))
      expect(Array.isArray(m.content)).toBe(true);
  // a user message with empty text and one with array content (images) are left as they are
  const odd = withCacheMarkers(
    {
      messages: [
        { role: "system", content: "S" },
        { role: "user", content: "" },
        { role: "user", content: [{ type: "text", text: "t" }] },
      ],
    },
    broker,
  );
  expect(msgs(odd)[1]).toEqual({ role: "user", content: "" });
  expect(direct).toBeDefined();
  const same: JsonObject = { messages: history };
  expect(withCacheMarkers(same, direct)).toBe(same); // direct providers keep strings
});

test("an already-marked tail costs no breakpoint: the turn starts still get theirs (system, previous start, current start, tail = four)", () => {
  const start = (text: string) =>
    Object.assign({ role: "user", content: text }, { [TURN_START]: true });
  const tail = {
    role: "user",
    content: [
      { type: "text", text: "tail", cache_control: { type: "ephemeral" } },
    ],
  };
  const body: JsonObject = {
    messages: [
      { role: "system", content: "S" },
      start("t0"),
      { role: "assistant", content: "a" },
      start("t1"),
      { role: "assistant", content: "b" },
      tail,
    ],
  };
  const out = withCacheMarkers(body, broker);
  expect(markers(out)).toBe(MAX_CACHE_MARKERS);
  if (!Array.isArray(out.messages)) throw Error("Expected marked messages");
  expect(JSON.stringify(out.messages[1])).toContain("cache_control");
  expect(JSON.stringify(out.messages[3])).toContain("cache_control");
});
test("the cache marker comments state measurements, not experiment names or paths", async () => {
  const src = await Bun.file(
    new URL("../src/cache-marker.ts", import.meta.url),
  ).text();
  expect(src).not.toMatch(/pilot-\d+|experiments\//);
});
