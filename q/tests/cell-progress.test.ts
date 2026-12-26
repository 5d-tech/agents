// Upgrade 3: live print/stdout streaming from a running execute_code cell (q.cellProgress).

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { CellProgress } from "../src/cell-progress.ts";
import { execute } from "../src/execute.ts";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { type FakeReply, fakeModel } from "./sse-fixture.ts";
import { readWire } from "./wire-fixture.ts";

const {
  createTerminalState,
  reduceEvent,
  renderTerminal,
  liveCellOutput,
}: any = await import("../scene/terminal.js");
const { makeDoc, WNode }: any = await import("./fork-window-dom.js");

type Timed = AgentEvent & { at: number };
async function run(codes: string[], extra: { cellProgressMs?: number } = {}) {
  const fixture = runtimeFixture();
  let n = 0;
  const replies = (_body: JsonObject): FakeReply => {
    const code = codes[n++];
    return code === undefined
      ? { pieces: ["Done."], finish: "stop" }
      : {
          finish: "tool_calls",
          calls: [
            {
              id: "c" + n,
              name: "execute_code",
              args: JSON.stringify({ code, purpose: "test cell " + n }),
            },
          ],
        };
  };
  const model = fakeModel(replies, true, {});
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: model.url,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
        ...extra,
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: "http://127.0.0.1:" + server.port,
  }).createSession({ platform: "test" });
  try {
    const events: Timed[] = [];
    for await (const event of session.prompt("run"))
      events.push(Object.assign(event, { at: performance.now() }));
    return { events, requests: model.requests };
  } finally {
    await session.close();
    server.stop(true);
    model.stop();
    fixture.server.stop(true);
  }
}
const contentText = (e: AgentEvent) =>
  (
    readWire(
      e.payload,
      z.looseObject({
        content: z
          .array(z.looseObject({ type: z.string(), text: z.string() }))
          .optional(),
      }),
    ).content ?? []
  )
    .map((b) => b.text)
    .join("");
const isProgress = (e: AgentEvent) =>
  e.payload.type === "custom" && e.payload.name === "q.cellProgress";
const progress = (events: AgentEvent[]) =>
  events.filter(isProgress).map(
    (e) =>
      readWire(
        e.payload,
        z.looseObject({
          data: z.looseObject({
            toolCallId: z.string(),
            seq: z.number(),
            stream: z.string(),
            text: z.string(),
            truncated: z.boolean().optional(),
          }),
        }),
      ).data,
  );
const cells = (events: Timed[]) =>
  events.filter(
    (
      e,
    ): e is Timed & {
      payload: Extract<AgentEvent["payload"], { type: "toolCall" }>;
    } => e.payload.type === "toolCall" && e.payload.toolName === "execute_code",
  );

// 5,000 printed lines (~35 KB), under the cell's 64 KiB output limit.
const NOISY = "for (let i = 0; i < 5000; i++) print('n' + i); return 'ok';";
const STEPS =
  "for (let i = 1; i <= 8; i++) { print('step ' + i + '/8'); await Bun.sleep(250); } return 'finished';";

test("a multi-step cell streams throttled q.cellProgress while running, in order, keyed by its toolCallId", async () => {
  const { events } = await run([STEPS]);
  const cell = cells(events);
  const start = cell.find((e) => e.payload.status === "inProgress")!;
  const end = cell.find((e) =>
    ["completed", "failed"].includes(e.payload.status),
  )!;
  const chunks = events.filter(isProgress);
  expect(chunks.length).toBeGreaterThanOrEqual(3);
  for (const c of chunks) {
    expect(c.at).toBeGreaterThanOrEqual(start.at);
    expect(c.at).toBeLessThan(end.at);
    expect(c.sequence).toBeDefined();
  }
  const data = progress(events);
  expect(data.every((d) => d.toolCallId === start.payload.toolCallId)).toBe(
    true,
  );
  expect(data.map((d) => d.seq)).toEqual(data.map((_, i) => i));
  expect(data.map((d) => d.text).join("")).toBe(
    Array.from({ length: 8 }, (_, i) => "step " + (i + 1) + "/8\n").join(""),
  );
  const final = JSON.parse(contentText(end));
  expect(final.stdout).toContain("step 8/8");
  expect(final.value).toBe("finished");
});

test("a noisy 5,000-line loop is throttled and capped per cell; the final result is intact", async () => {
  const { events } = await run([NOISY]);
  const data = progress(events);
  expect(data.length).toBeLessThanOrEqual(40);
  expect(data.reduce((n, d) => n + d.text.length, 0)).toBeLessThanOrEqual(8000);
  const end = cells(events).find((e) => e.payload.status === "completed")!;
  const final = JSON.parse(contentText(end));
  expect(final.status).toBe("completed");
  expect(final.stdout.split("\n").filter(Boolean).length).toBe(5000);
  expect(data.at(-1)?.truncated).toBe(true);
});

test("a cell that exceeds the 64 KiB output limit still fails exactly as before, with live output capped", async () => {
  const { events } = await run([
    "for (let i = 0; i < 5000; i++) print('noisy line ' + i + ' ' + 'x'.repeat(30)); return 'ok';",
  ]);
  const data = progress(events);
  expect(data.length).toBeLessThanOrEqual(40);
  expect(data.reduce((n, d) => n + d.text.length, 0)).toBeLessThanOrEqual(8000);
  const end = cells(events).find((e) =>
    ["completed", "failed"].includes(e.payload.status),
  )!;
  expect(end.payload.status).toBe("failed");
  expect(contentText(end) + JSON.stringify(end.payload.output)).toContain(
    "Output limit exceeded",
  );
});

test("many noisy cells in one turn stay within the per-turn cap", async () => {
  const noisy = NOISY;
  const { events } = await run([noisy, noisy, noisy, noisy, noisy, noisy]);
  const data = progress(events);
  expect(data.length).toBeLessThanOrEqual(160);
  expect(data.reduce((n, d) => n + d.text.length, 0)).toBeLessThanOrEqual(
    32000,
  );
  expect(
    cells(events).filter((e) => e.payload.status === "completed").length,
  ).toBe(6);
});

test("q.cellProgress never reaches the model request", async () => {
  const { requests } = await run([STEPS]);
  expect(requests.length).toBeGreaterThanOrEqual(2);
  const text = JSON.stringify(requests);
  expect(text).not.toContain("q.cellProgress");
  expect(text).toContain("step 8/8"); // the authoritative result does reach the model, once, as before
});

test("CellProgress bounds: gaps coalesce, caps stop emission, surrogate pairs stay whole", async () => {
  const out: { seq: number; text: string; truncated?: boolean }[] = [];
  const turn = { chunks: 160, chars: 32000 };
  const p = new CellProgress({
    toolCallId: "c",
    turn,
    gapMs: 50,
    emit: (c) => out.push(c),
  });
  p.push("stdout", "a");
  for (let i = 0; i < 100; i++) p.push("stdout", "b");
  await Bun.sleep(80);
  expect(out.length).toBe(2);
  expect(out[1]!.text).toBe("b".repeat(100));
  for (let i = 0; i < 5000; i++) {
    p.push("stdout", "😀".repeat(10) + "\n");
    if (i % 500 === 0) await Bun.sleep(55);
  }
  p.close();
  expect(out.length).toBeLessThanOrEqual(40);
  expect(out.reduce((n, c) => n + c.text.length, 0)).toBeLessThanOrEqual(8000);
  for (const c of out) expect(/[\ud800-\udbff]$/.test(c.text)).toBe(false);
  expect(out.map((c) => c.seq)).toEqual(out.map((_, i) => i));
  const before = out.length;
  p.push("stdout", "late");
  expect(out.length).toBe(before);
});

test("execute reports kept stdout/stderr chunks through onOutput", async () => {
  const seen: string[] = [];
  const r = await execute("print('out'); console.error('err'); return 1;", {
    workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
    signal: new AbortController().signal,
    invoke: async () => {
      throw Error("no");
    },
    onOutput: (s, c) => seen.push(s + ":" + new TextDecoder().decode(c)),
  });
  expect(r.status).toBe("completed");
  expect(seen.join("")).toContain("stdout:out\n");
  expect(seen.join("")).toContain("stderr:err\n");
  expect(r.stdout).toBe("out\n");
});

// ---------- scene ----------
let seq = 0;
const ev = (payload: AgentEvent["payload"]) => ({
  sequence: ++seq,
  sender: { kind: "agent" },
  createdAt: new Date().toISOString(),
  payload,
});
const prompt = () =>
  ev({
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "t",
      content: [{ type: "text", text: "go" }],
    },
  });
const call = (
  id: string,
  status: Extract<AgentEvent["payload"], { type: "toolCall" }>["status"],
  output?: JsonObject,
) =>
  ev(
    (() => {
      const message = {
        type: "toolCall" as const,
        turnId: "t",
        toolCallId: id,
        toolName: "execute_code",
        title: "Code mode: execute_code",
        status,
        input: { code: "print(1)", purpose: "Count steps" },
      };
      if (output) Object.assign(message, { output });
      return message;
    })(),
  );
const chunk = (
  id: string,
  s: number,
  text: string,
  stream = "stdout",
  extra: JsonObject = {},
) =>
  ev({
    type: "custom",
    turnId: "t",
    sceneId: "s",
    name: "q.cellProgress",
    data: { version: 1, toolCallId: id, seq: s, stream, text, ...extra },
  });
const resultText = (stdout: string) => ({
  text: JSON.stringify({
    status: "completed",
    stdout,
    stderr: "",
    truncated: false,
    calls: [],
    value: "finished",
  }),
});

function render(state: ReturnType<typeof createTerminalState>) {
  const doc = makeDoc();
  const P = WNode.prototype;
  P.replaceChildren = function (this: any, ...n: any[]) {
    this.children = [];
    this._text = "";
    this.append(...n);
  };
  P.prepend = function (this: any, ...n: any[]) {
    for (const x of n) x.parentNode = this;
    this.children.unshift(...n);
  };
  P.closest = () => null;
  P.replaceWith = function (this: any, n: any) {
    const p = this.parentNode;
    if (!p) return;
    const i = p.children.indexOf(this);
    p.children[i] = n;
    n.parentNode = p;
  };
  Object.defineProperty(P, "childElementCount", {
    get(this: any) {
      return this.children.filter((c: any) => c instanceof WNode).length;
    },
    configurable: true,
  });
  Object.defineProperty(P, "childNodes", {
    get(this: any) {
      return this.children;
    },
    configurable: true,
  });
  doc.defaultView = {
    matchMedia: () => ({ matches: true }),
    addEventListener() {},
    requestAnimationFrame() {},
  };
  globalThis.document = doc;
  const computedStyle = Object.getOwnPropertyDescriptor(
    globalThis,
    "getComputedStyle",
  );
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: () => ({ lineHeight: "20px" }),
  });
  const root = doc.createElement("main");
  root.ownerDocument = doc;
  try {
    renderTerminal(root, state);
  } finally {
    if (document) Object.defineProperty(globalThis, "document", document);
    else Reflect.deleteProperty(globalThis, "document");
    if (computedStyle)
      Object.defineProperty(globalThis, "getComputedStyle", computedStyle);
    else Reflect.deleteProperty(globalThis, "getComputedStyle");
  }
  return root;
}
const liveBoxes = (root: {
  querySelectorAll(s: string): { textContent: string }[];
}) => root.querySelectorAll(".cell-live");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

test("scene shows live output while the cell runs and replaces it with the final result (no duplicates), including replay", () => {
  const s = createTerminalState();
  reduceEvent(s, prompt());
  reduceEvent(s, call("c1", "inProgress"));
  expect(reduceEvent(s, chunk("c1", 0, "step 1/8\n"))).toBe(true);
  expect(reduceEvent(s, chunk("c1", 1, "step 2/8\n"))).toBe(true);
  expect(reduceEvent(s, chunk("c1", 3, "gap"))).toBe(false);
  expect(reduceEvent(s, chunk("c1", 2, "oops", "other"))).toBe(false);
  const row = s.turns[0].rows.find((r: { id: string }) => r.id === "c1");
  expect(liveCellOutput(s.turns[0], row)).toMatchObject({
    text: "step 1/8\nstep 2/8",
  });
  let root = render(s);
  expect(liveBoxes(root).length).toBe(1);
  expect(liveBoxes(root)[0]!.textContent).toContain("step 2/8");
  reduceEvent(s, call("c1", "completed", resultText("step 1/8\nstep 2/8\n")));
  expect(reduceEvent(s, chunk("c1", 2, "late\n"))).toBe(false);
  root = render(s);
  expect(liveBoxes(root).length).toBe(0);
  // Replay of the whole log from scratch gives the same final view.
  const log = [
    prompt(),
    call("c1", "inProgress"),
    chunk("c1", 0, "step 1/8\n"),
    chunk("c1", 1, "step 2/8\n"),
    call("c1", "completed", resultText("step 1/8\nstep 2/8\n")),
    ev({ type: "turnEnd", turnId: "t", stopReason: "endTurn" }),
  ];
  const again = createTerminalState();
  for (const e of log) reduceEvent(again, e);
  for (const e of log) reduceEvent(again, e); // duplicate delivery is ignored by sequence
  const r2 = render(again);
  expect(liveBoxes(r2).length).toBe(0);
  expect(count(r2.textContent, "step 2/8")).toBe(
    count(root.textContent, "step 2/8"),
  );
});

test("real run: scene replay shows live output before completion and no duplicate lines after", async () => {
  const { events } = await run([STEPS]);
  const s = createTerminalState();
  let sawLive = false,
    liveBeforeEnd = false;
  const endSeq = cells(events).find((e) => e.payload.status === "completed")!
    .sequence!;
  for (const e of events) {
    reduceEvent(s, e);
    if (isProgress(e) && e.sequence! < endSeq) {
      const root = render(s);
      if (liveBoxes(root).length) {
        sawLive = true;
        liveBeforeEnd = true;
      }
    }
  }
  expect(sawLive && liveBeforeEnd).toBe(true);
  const root = render(s);
  expect(liveBoxes(root).length).toBe(0);
  // The final result sits in the folded drawer; each step line appears exactly once there.
  for (let i = 1; i <= 8; i++)
    expect(count(root.textContent, "step " + i + "/8")).toBe(1);
});
