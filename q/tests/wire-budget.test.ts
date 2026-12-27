// The request budget covers the WHOLE wire body (Dec 3, 2026). Real c7 chat at the 120k budget: every main request was 124,988-125,181 chars, 4.3% over,
// because the projector counted bare messages while the wire adds the tools, framing, cache markers and (broker path) a one-part text array around every user
// message. And a request that sat at its ceiling cut one more OLD result every round, rewriting the cached prefix: 8.4k of 44k prompt tokens read from cache.

import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
  MemoryFileStore,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { withCacheMarkers } from "../src/cache-marker.ts";
import { limits } from "../src/config.ts";
import { history, modelTools, runTurn } from "../src/harness.ts";
import {
  ContextProjector,
  type ProjectionMessage,
} from "../src/model-results.ts";
import { SavedResults } from "../src/saved-results.ts";
import { wireOverhead } from "../src/wire-overhead.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonRecords, readWire } from "./wire-fixture.ts";

const words = (n: number, w = "word") =>
  `${w} `.repeat(Math.ceil(n / (w.length + 1))).slice(0, n);
const broker = { via: "broker" } as const;
const wireOf =
  (access: Parameters<typeof withCacheMarkers>[1]) => (body: JsonObject) =>
    withCacheMarkers(body, access);
const wireChars = (
  messages: unknown[],
  access: Parameters<typeof withCacheMarkers>[1],
) =>
  JSON.stringify(
    wireOf(access)(
      readJsonRecord({
        messages,
        tools: modelTools,
        max_tokens: limits.modelOutputTokens,
      }),
    ),
  ).length;

/** system prompt, then `turns` of [user prompt, assistant step, cuttable result]: only the results can be shortened. */
function chat(
  turns: number,
  prompt: number,
  result: number,
): ProjectionMessage[] {
  const out: ProjectionMessage[] = [
    { role: "system", content: "rules " + words(3000) },
  ];
  for (let i = 0; i < turns; i++) {
    out.push(
      { role: "user", content: `prompt ${i} ` + words(prompt, "p") },
      { role: "assistant", content: `step ${i}` },
    );
    out.push({
      role: "user",
      content: JSON.stringify({
        text: "Runtime call w: completed.",
        savedResult: { id: `c${i}`, available: true },
        runtimeCallId: `c${i}`,
        pad: words(result, "r" + i),
      }),
      result: true,
    });
  }
  return out;
}

test("wire overhead is measured from the real wire builder: per user message and fixed, zero on a direct provider", () => {
  const b = wireOverhead(wireOf(broker), modelTools, limits.modelOutputTokens),
    d = wireOverhead(
      wireOf({ via: "direct" }),
      modelTools,
      limits.modelOutputTokens,
    );
  expect(b.perUser).toBeGreaterThan(20);
  expect(b.perUser).toBeLessThan(40); // `[{"type":"text","text":...}]` around a string
  expect(b.fixed).toBeGreaterThan(JSON.stringify(modelTools).length); // tools, framing and the four cache markers
  expect(d.perUser).toBe(0);
  expect(d.fixed).toBeGreaterThan(JSON.stringify(modelTools).length);
  expect(d.fixed).toBeLessThan(b.fixed);
});

test("a projection that fits the budget as bare messages but not as a wire body is shortened until the WHOLE body fits", () => {
  const budget = 60000,
    extra = wireOverhead(wireOf(broker), modelTools, limits.modelOutputTokens);
  // Prompts are never cut, so a chat of enough turns sits at its floor: the old projector stops at the bare budget and the wire's own additions (tools,
  // markers, one wrapper per user message) push the body over. Find the chat lengths where that happens; there must be some.
  const over: number[] = [];
  for (let turns = 20; turns <= 80; turns++) {
    const messages = chat(turns, 700, 600);
    let old: unknown[];
    try {
      old = new ContextProjector(budget, true).project(messages);
    } catch {
      break;
    }
    if (wireChars(old, broker) > budget) over.push(turns);
  }
  expect(over.length).toBeGreaterThan(0);
  let checked = 0;
  for (const turns of over) {
    let projected: unknown[] | undefined;
    try {
      projected = new ContextProjector(budget, true, extra).project(
        chat(turns, 700, 600),
      );
    } catch {
      continue;
    } // a floor that cannot fit is refused as ever, never sent over
    checked++;
    expect(wireChars(projected, broker), `${turns} turns`).toBeLessThanOrEqual(
      budget,
    );
    expect(JSON.stringify(projected)).toContain("prompt 0 "); // user prompts are never cut
    expect(JSON.stringify(projected)).toContain(`prompt ${turns - 1} `);
  }
  expect(checked).toBeGreaterThan(0);
});

/** Rounds of one turn at a request ceiling: the older history is already at its floor, each round adds a batch. Returns where each request first differs from the one before. */
function rounds(extra?: { fixed: number; perUser: number }) {
  const messages = chat(70, 1150, 1800);
  messages.push({ role: "user", content: "current prompt" });
  const projector = new ContextProjector(120000, true, extra);
  let before: unknown[] = [];
  const out: { append: boolean; firstChanged: number; length: number }[] = [];
  for (let r = 0; r < 9; r++) {
    const id = `t${r}`;
    messages.push({
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id,
          type: "function",
          function: {
            name: "execute_code",
            arguments: JSON.stringify({ code: words(600) }),
          },
        },
      ],
    });
    messages.push({
      role: "tool",
      tool_call_id: id,
      content: JSON.stringify({
        status: "completed",
        savedResult: { id: `s${r}`, available: true },
        value: words(6000, "v" + r),
      }),
    });
    const now = projector.project(messages);
    let first = 0;
    while (
      first < before.length &&
      first < now.length &&
      JSON.stringify(before[first]) === JSON.stringify(now[first])
    )
      first++;
    if (r > 0)
      out.push({
        append: first === before.length,
        firstChanged: first,
        length: before.length,
      });
    before = now;
  }
  return out;
}

test("a request at its ceiling does not rewrite older history every round: only the previous round's own messages may change, so the cached prefix survives", () => {
  const all = rounds();
  // The compaction notice at index 1 appears (or turns into the emergency notice) once, with the first cut; after that every round only changes its own tail.
  const rewrites = all.filter((r) => r.firstChanged < r.length - 2);
  expect(
    rewrites.length,
    `rounds that rewrote older history: ${rewrites.map((r) => r.firstChanged)}`,
  ).toBeLessThanOrEqual(1);
  expect(all.length - rewrites.length).toBeGreaterThanOrEqual(7);
});

test("the same ceiling with the wire counted keeps the whole body within the budget in every round", () => {
  const extra = wireOverhead(
    wireOf(broker),
    modelTools,
    limits.modelOutputTokens,
  );
  const messages = chat(70, 1150, 1800);
  messages.push({ role: "user", content: "current prompt" });
  const projector = new ContextProjector(120000, true, extra);
  for (let r = 0; r < 9; r++) {
    const id = `t${r}`;
    messages.push({
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id,
          type: "function",
          function: {
            name: "execute_code",
            arguments: JSON.stringify({ code: words(600) }),
          },
        },
      ],
    });
    messages.push({
      role: "tool",
      tool_call_id: id,
      content: JSON.stringify({
        status: "completed",
        savedResult: { id: `s${r}`, available: true },
        value: words(6000, "v" + r),
      }),
    });
    expect(wireChars(projector.project(messages), broker)).toBeLessThanOrEqual(
      120000,
    );
  }
});

test("end to end: every request body a broker-path turn sends is within limits.contextChars, whole body measured", async () => {
  const saved = limits.contextChars;
  limits.contextChars = 60000;
  const fixture = runtimeFixture();
  const bodies: number[] = [];
  try {
    // A restored chat whose bare projection is just under the budget: found by growing it turn by turn.
    const events = (n: number) => {
      const out: AgentEvent[] = [];
      const add = (payload: AgentEvent["payload"], user = false) =>
        out.push(
          (() => {
            const output = { sessionId: "wire", sequence: out.length + 1 };
            if (user) Object.assign(output, { commandId: `p${out.length}` });
            const outputWithDetails = Object.assign(output, {
              sender: { kind: user ? "user" : "agent" },
              payload,
            });
            return outputWithDetails;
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
                { type: "text", text: `prompt ${i} ` + words(700, "p") },
              ],
            },
          },
          true,
        );
        add({
          type: "toolCall",
          turnId: `t${i}`,
          toolCallId: `r${i}`,
          toolName: "execute_code",
          title: "Code mode: execute_code",
          status: "completed",
          input: { code: "return 1" },
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "completed",
                stdout: words(600, "o" + i),
                stderr: "",
                truncated: false,
                calls: [],
                approvals: [],
              }),
            },
          ],
        });
        add({
          type: "messageEnd",
          turnId: `t${i}`,
          messageId: `m${i}`,
          content: [{ type: "text", text: `done ${i}` }],
        });
        add({ type: "turnEnd", turnId: `t${i}`, stopReason: "endTurn" });
      }
      return out;
    };
    // Prompts are never cut, so a long enough chat sits at its floor. Find a length where the old projection (bare budget) would send a body over the budget.
    const asSent = (n: number) => {
      const ev = events(n);
      return [
        ...history(
          { history: [...ev], fileBase: [], turnId: "active" },
          new SavedResults(ev),
        ),
        { role: "user" as const, content: "Continue." },
      ];
    };
    let n = 0;
    for (let k = 20; k <= 90 && !n; k++) {
      let old: unknown[];
      try {
        old = new ContextProjector(limits.contextChars, true).project(
          asSent(k),
        );
      } catch {
        break;
      }
      if (wireChars(old, broker) > limits.contextChars) n = k;
    }
    expect(
      n,
      "a chat length where the bare-budget projection exceeds the wire budget",
    ).toBeGreaterThan(0);
    const model = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const b = readJsonRecord(await req.json());
        bodies.push(JSON.stringify(b).length);
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "Done." },
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        });
      },
    });
    const agent = createAgentServer({
      name: "Wire budget",
      runTurn: (ctx) =>
        runTurn(ctx, {
          runtime: fixture.runtime,
          model: {
            completionsUrl: `http://127.0.0.1:${model.port}`,
            bearer: "synthetic",
            model: "work",
            via: "broker",
            aliases: {},
          },
          syncBound: { requests: 0 },
        }),
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: agent.fetch,
    });
    const chatSession = await new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    }).resumeSession("wire", events(n));
    try {
      await chatSession.promptAndWait("Continue.");
    } finally {
      await chatSession.close();
      server.stop(true);
      model.stop(true);
    }
  } finally {
    limits.contextChars = saved;
    fixture.server.stop(true);
  }
  expect(bodies.length).toBeGreaterThan(0);
  for (const chars of bodies) expect(chars).toBeLessThanOrEqual(60000);
}, 60000);

// Served images are NOT budgeted as text (Dec 3, 2026). 0.2.42 measured the wire WITH the session image message, so c7's two PNGs (279,528 base64 chars) were
// counted twice in `wireOverhead` (fixed about 561k, budget negative: every turn FLOOR_OVERFLOW) and made every request look over the compaction trigger.
// Images stay bounded by their own caps (four, 2 MiB each); every budget, trigger and fits measure now excludes them, only the sent body carries them.
test("a chat with a served 150 KB PNG still sends its main request: text-only request under the trigger, no compaction, image bytes not budgeted", async () => {
  const savedTrigger = limits.compactionTrigger;
  limits.compactionTrigger = "budget"; // the trigger that reads the measured request size
  const fixture = runtimeFixture();
  const bodies: JsonObject[] = [];
  let memoryRequests = 0;
  const png = new Uint8Array(150 * 1024);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]); // valid signature; the rest is padding, only the size matters
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const first = readJsonRecords(b.messages)[0]?.content;
      if (
        String(
          Array.isArray(first)
            ? readWire(first[0], z.looseObject({ text: z.string() })).text
            : first,
        ).startsWith("Summarize completed conversation")
      ) {
        memoryRequests++;
        return new Response("memory unavailable", { status: 500 });
      }
      bodies.push(b);
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Done." },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    },
  });
  const agent = createAgentServer({
    name: "Image budget",
    files: { store: new MemoryFileStore() },
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "work",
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
  try {
    const session = await new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    }).createSession({ platform: "test" });
    await session.connect();
    for (let i = 0; i < 5; i++)
      await session.promptAndWait(`Question ${i} ` + words(4000, "q" + i));
    await session.uploadFile(png, {
      name: "screen.png",
      mimeType: "image/png",
    });
    bodies.length = 0;
    memoryRequests = 0;
    await session.promptAndWait("Describe the screenshot.");
    await session.close();
  } finally {
    limits.compactionTrigger = savedTrigger;
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
  expect(bodies.length, "a main request is sent").toBeGreaterThan(0);
  const body = bodies[0]!,
    messages = readJsonRecords(body.messages);
  expect(JSON.stringify(messages.at(-1))).toContain("data:image/png;base64,"); // the image message is appended last
  expect(JSON.stringify(body)).toContain("data:image/png;base64,"); // the image does reach the model
  const withoutImages = JSON.stringify({
    ...body,
    messages: messages.slice(0, -1),
  }).length;
  expect(withoutImages).toBeLessThanOrEqual(limits.contextChars);
  expect(
    memoryRequests,
    "no memory or compaction request when the text-only request is under the trigger",
  ).toBe(0);
}, 30000);
