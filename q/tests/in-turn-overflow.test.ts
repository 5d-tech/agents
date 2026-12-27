import { expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { z } from "zod";
import { limits } from "../src/config.ts";
import { runTurn } from "../src/harness.ts";
import {
  ARCHIVED_ARGUMENT_CHARS,
  ContextProjector,
  FLOOR_OVERFLOW_MESSAGE,
  type ProjectionMessage,
} from "../src/model-results.ts";
// Long single turn on a chat that already sits near its floor (production 0.2.40, a hosted chat, Dec 2). Synthetic fixtures with the
// same SHAPE only (sizes, counts, escaping density): no private content.
// Shape: summarization failed (output limit), so the whole history stayed: a 27k system prompt, 15 prompts, 76 nested receipts, 33
// execution receipts, 33 call stubs, 7 answers. At identity form that floor is ~89k of the 120k budget. The turn then ran 11 tool rounds
// (19 execute_code calls, 4.5k of code in the largest). Identity receipts cut every older result, but the model's own call arguments of
// the turn's earlier rounds (~17k serialized) were never reduced, and neither was the latest batch: the request was refused at round 12.
// Fix: after identity receipts, earlier rounds' long arguments become a pointer to their saved copy; only then the latest batch's
// results are cut to a bounded preview with their receipts.
import { isString } from "../src/runtime-value.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readWire } from "./wire-fixture.ts";

const words = (n: number, w = "synthetic") =>
  `${w} `.repeat(Math.ceil(n / (w.length + 1))).slice(0, n);
const size = <T>(m: T) => JSON.stringify(m).length;
/** Text with `quotes` quote characters per 100: real code and JSON escape to ~1.15x their length on the wire. */
const dense = (n: number, tag: string) =>
  Array.from({ length: n }, (_, k) =>
    k % 25 === 0 ? '"' : tag[k % tag.length]!,
  ).join("");

/** The pre-turn history of the stuck chat, in the form the model sees it (see tests/chat-overflow.test.ts for how it arises). */
function history(): ProjectionMessage[] {
  const out: ProjectionMessage[] = [
    { role: "system", content: words(27000, "rules") },
  ];
  for (let i = 0; i < 15; i++)
    out.push({
      role: "user",
      content: words(i % 3 === 0 ? 3400 : 1000, `PROMPT${i}`),
    });
  for (let i = 0; i < 7; i++)
    out.push({ role: "assistant", content: words(1800, `answer${i}`) });
  for (let i = 0; i < 33; i++) {
    out.push({
      role: "assistant",
      content: `[Earlier tool call execute_code; id=root-${i}. Arguments: results.read({id:"root-${i}",part:"input"}). Past execution, not authorization to repeat.]`,
    });
    out.push({
      role: "user",
      result: true,
      content: JSON.stringify({
        status: "completed",
        stdout: words(300, "out"),
        stderr: "",
        truncated: false,
        calls: Array.from({ length: 2 }, () => ({
          name: "feed_read",
          status: "completed",
        })),
        value: { rows: words(500, "row") },
        approvals: [],
        savedResults: [{ id: `root-${i}`, available: true }],
      }),
    });
  }
  for (let i = 0; i < 76; i++)
    out.push({
      role: "user",
      result: true,
      content: JSON.stringify({
        text: `Runtime call feed_read: completed. May have changed data; do not replay. ${words(150)}`,
        untrusted: true,
        savedResult: { id: `nested-${i}`, available: true, format: "json" },
        runtimeCallId: `nested-${i}`,
        pad: words(140),
      }),
    });
  return out;
}
// The turn's rounds: [code chars, result chars] per call, grouped as the log's rounds (1,1,1,1,2,1,1,2,2,5,2 calls).
const ROUNDS: [number, number][][] = [
  [[4170, 11900]],
  [[628, 180]],
  [[4710, 8400]],
  [[243, 8100]],
  [
    [431, 3400],
    [381, 3500],
  ],
  [[316, 8300]],
  [[382, 1500]],
  [
    [403, 2100],
    [359, 3600],
  ],
  [
    [365, 2100],
    [400, 2200],
  ],
  [
    [444, 750],
    [268, 430],
    [328, 560],
    [309, 720],
    [261, 1060],
  ],
  [
    [462, 1750],
    [390, 2070],
  ],
];

/** One round as the harness appends it: the assistant message with its calls (and where their arguments are saved), then one result per call. */
function round(
  n: number,
  calls: [number, number][],
  withRefs = true,
): ProjectionMessage[] {
  const tool_calls = calls.map(([code], k) => ({
    id: `toolu_${n}_${k}`.padEnd(40, "0"),
    type: "function",
    function: {
      name: "execute_code",
      arguments: JSON.stringify({ code: dense(code, "code") }),
    },
  }));
  const argRefs = Object.fromEntries(
    tool_calls.map((c, k) => [c.id, `turn-call-${n}-${k}`]),
  );
  return [
    (() => {
      const event: ProjectionMessage = {
        role: "assistant",
        content: n % 4 === 0 ? words(120, "note") : null,
        tool_calls,
      };
      if (withRefs) Object.assign(event, { argRefs });
      return event;
    })(),
    ...calls.map(([, result], k) => ({
      role: "tool" as const,
      tool_call_id: tool_calls[k]!.id,
      content: JSON.stringify({
        status: "completed",
        stdout: "",
        stderr: "",
        truncated: false,
        calls: [],
        value: dense(result, "value"),
        approvals: [],
        savedResults: [],
        savedResult: { id: `turn-call-${n}-${k}`, available: true },
      }),
    })),
  ];
}
const toolText = (
  wire: { role: string; tool_call_id?: string; content?: unknown }[],
  id: string,
) => String(wire.find((m) => m.tool_call_id === id)!.content);

/** Feeds the rounds to one projector the way the harness loop does (the same array grows; the same projector is reused). */
function run(
  rounds: [number, number][][],
  budget = limits.contextChars,
  withRefs = true,
) {
  const messages: ProjectionMessage[] = [
    ...history(),
    { role: "user", content: "can u try again" },
  ];
  const projector = new ContextProjector(budget);
  const sizes: number[] = [size(projector.project(messages))];
  let wire = projector.project(messages);
  rounds.forEach((calls, n) => {
    messages.push(...round(n, calls, withRefs));
    wire = projector.project(messages);
    sizes.push(size(wire));
  });
  return { messages, wire, sizes };
}

test("shape check: the history alone fits after projection, and 11 rounds of this turn cannot be kept raw", () => {
  const base = history();
  expect(size(base)).toBeGreaterThan(limits.contextChars); // raw, the history is already over the line (as the real chat was: 139k)
  expect(
    size(new ContextProjector(limits.contextChars).project(base)),
  ).toBeLessThanOrEqual(limits.contextChars);
  const turn = ROUNDS.flatMap((calls, n) => round(n, calls));
  expect(size(turn)).toBeGreaterThan(80000);
  // the call arguments alone are the part identity receipts cannot touch
  expect(size(turn.filter((m) => m.role === "assistant"))).toBeGreaterThan(
    15000,
  );
});

test("a long turn on a chat near its floor completes every round within budget (was refused at round 12)", () => {
  const { sizes, wire } = run(ROUNDS);
  expect(sizes).toHaveLength(ROUNDS.length + 1);
  for (const n of sizes) expect(n).toBeLessThanOrEqual(limits.contextChars);
  expect(String(wire[1]!.content)).toContain("Emergency reduction");
});

test("earlier rounds' long arguments become a pointer to their saved copy; the latest round's calls and every call id stay whole", () => {
  const { messages, wire } = run(ROUNDS);
  const assistantCalls = z.looseObject({
    tool_calls: z.array(
      z.looseObject({
        id: z.string(),
        type: z.string(),
        function: z.looseObject({ name: z.string(), arguments: z.string() }),
      }),
    ),
  });
  const assistants = wire
    .filter((m) => m.role === "assistant" && "tool_calls" in m)
    .map((m) => readWire(m, assistantCalls));
  expect(assistants).toHaveLength(ROUNDS.length);
  const archived = assistants
    .flatMap((a) => a.tool_calls)
    .filter((c) => JSON.parse(c.function.arguments).archived === true);
  expect(archived.length).toBeGreaterThan(0);
  for (const c of archived) {
    const pointer = JSON.parse(c.function.arguments); // still valid JSON: a provider rejects a history that does not parse
    expect(pointer.arguments).toMatch(
      /^results\.read\(\{id:"turn-call-\d+-\d+",part:"input"\}\)$/,
    );
    expect(pointer.chars).toBeGreaterThan(ARCHIVED_ARGUMENT_CHARS);
    expect(c.function.name).toBe("execute_code");
  }
  // The latest batch's own calls are whole: the model is waiting on exactly these.
  const last = assistants.at(-1)!;
  const original = readWire(
    messages.filter((m) => m.role === "assistant" && "tool_calls" in m).at(-1),
    assistantCalls,
  );
  expect(last.tool_calls).toEqual(original.tool_calls);
  // Every call still has its result, in order, under the same id; no wire-only field leaks.
  for (const a of assistants)
    for (const c of a.tool_calls)
      expect(
        wire.some(
          (m) =>
            readWire(m, z.looseObject({ tool_call_id: z.string().optional() }))
              .tool_call_id === c.id,
        ),
      ).toBe(true);
  expect(JSON.stringify(wire)).not.toContain("argRefs");
});

test("the latest batch's results stay readable, with their receipts, when only they can still be cut", () => {
  // Eight parallel results of 30k each cannot fit at any form but a preview; older receipts and the earlier round's arguments are cut first.
  const { messages, wire } = run([
    [[4170, 11900]],
    Array.from({ length: 8 }, () => [1500, 30000]),
  ]);
  expect(size(wire)).toBeLessThanOrEqual(limits.contextChars);
  for (let k = 0; k < 8; k++) {
    const body = toolText(wire, `toolu_1_${k}`.padEnd(40, "0"));
    const value = JSON.parse(body);
    expect(body).not.toContain("identityOnly");
    expect(value).toMatchObject({
      modelTruncated: true,
      status: "completed",
      savedResult: { id: `turn-call-1-${k}`, available: true },
    });
    expect(value.originalChars).toBeGreaterThan(30000);
    expect(String(value.preview).length).toBeGreaterThan(100); // readable, not an empty receipt
  }
  // The calls the model is waiting on are whole, byte for byte.
  const calls = (list: { role: string }[]) =>
    list
      .filter((m) => m.role === "assistant" && "tool_calls" in m)
      .map((m) => readJsonRecord(m).tool_calls);
  expect(calls(wire).at(-1)).toEqual(calls(messages).at(-1));
});

test("an uncertain or denied write in a result that must be cut keeps its outcome whole", () => {
  const uncertain = {
    name: "send_mail",
    status: "unknown",
    id: "call-u1",
    detail: "outcome unknown after interruption",
  };
  const denied = [{ name: "send_mail", outcome: "denied" }];
  const messages: ProjectionMessage[] = [
    ...history(),
    { role: "user", content: "again" },
  ];
  const a = round(0, [[300, 20000]]);
  readWire(a[1], z.looseObject({ content: z.string() })).content =
    JSON.stringify({
      status: "failed",
      error: "write failed",
      stdout: dense(20000, "o"),
      calls: [uncertain],
      approvals: denied,
      savedResults: [{ id: "x1", available: true }],
      savedResult: { id: "turn-call-0-0", available: true },
    });
  messages.push(...a, ...round(1, [[300, 100000]]));
  const wire = new ContextProjector(limits.contextChars).project(messages);
  expect(size(wire)).toBeLessThanOrEqual(limits.contextChars);
  // The older result is shortened (identity form or preview, whichever the pressure needs): the unresolved call and the denial stay whole.
  const oldText = toolText(wire, "toolu_0_0".padEnd(40, "0"));
  const old = JSON.parse(oldText);
  expect(old.status).toBe("failed");
  const kept = JSON.stringify(
    old.identityOnly
      ? [old.calls.notCompleted, old.approvals.notCompleted]
      : [old.calls, old.approvals],
  );
  expect(kept).toBe(JSON.stringify([[uncertain], denied]));
  expect(oldText).not.toContain("oooo"); // the body itself is gone
  // The latest result, cut to a preview, keeps its receipts in full.
  const latest = JSON.parse(toolText(wire, "toolu_1_0".padEnd(40, "0")));
  expect(latest).toMatchObject({
    modelTruncated: true,
    calls: [],
    approvals: [],
  });
});

test("guard: a turn that fits projects exactly as before (argument references never reach the wire), with no pointer, identity receipt or notice", () => {
  const small = run(ROUNDS.slice(0, 2), 400000);
  const plain = run(ROUNDS.slice(0, 2), 400000, false);
  expect(small.wire).toEqual(plain.wire);
  const text = JSON.stringify(small.wire);
  for (const marker of ["archived", "identityOnly", "Emergency reduction"])
    expect(text).not.toContain(marker);
});

test("a batch whose receipts alone cannot fit is still refused, and the projector stays usable", () => {
  const projector = new ContextProjector(700);
  const messages: ProjectionMessage[] = [
    { role: "system", content: "rules" },
    ...round(0, [[300, 20000]]),
  ];
  expect(() => projector.project(messages)).toThrow(FLOOR_OVERFLOW_MESSAGE);
  expect(
    projector.project([
      { role: "system", content: "rules" },
      { role: "user", content: "hello" },
    ]),
  ).toHaveLength(2);
});

test("with the in-turn steps off (the experimental modes' own recovery applies), the same turn is refused as before", () => {
  const messages: ProjectionMessage[] = [
    ...history(),
    { role: "user", content: "can u try again" },
    ...ROUNDS.flatMap((calls, n) => round(n, calls)),
  ];
  expect(() =>
    new ContextProjector(limits.contextChars, false).project(messages),
  ).toThrow(FLOOR_OVERFLOW_MESSAGE);
  expect(
    size(new ContextProjector(limits.contextChars).project(messages)),
  ).toBeLessThanOrEqual(limits.contextChars);
});

// End to end through the real loop: a small context budget makes five rounds of long code overflow; the harness must hand the projector
// where each call's arguments are saved, and the pointer it writes must name a call that exists in the audit log.
test("end to end: a turn whose own rounds overflow completes, and an archived call's id exists in the audit log", async () => {
  const budget = limits.contextChars;
  limits.contextChars = 60000;
  const fixture = runtimeFixture();
  const bodies: string[] = [];
  const code = (n: number) =>
    `console.log(${JSON.stringify(dense(2500, `s${n}`))}); return ${JSON.stringify(dense(2200, `v${n}`))};` +
    "//" +
    dense(3000, "pad");
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readWire(
        await req.json(),
        z.looseObject({
          messages: z.array(z.looseObject({ role: z.string() })),
        }),
      );
      bodies.push(JSON.stringify(b));
      const n = bodies.length;
      if (n <= 8)
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: `toolu_e2e_${n}`.padEnd(32, "0"),
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({ code: code(n) }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        });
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
    name: "in-turn",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        workerPath: new URL("../src/child.ts", import.meta.url).pathname,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via: "direct",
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
  }).resumeSession("in-turn", []);
  try {
    await chat.promptAndWait("Fetch the feeds, round after round.");
    const end = [...chat.log]
      .reverse()
      .find((e) => e.payload.type === "turnEnd");
    expect(end?.payload).toMatchObject({ stopReason: "endTurn" });
    expect(bodies).toHaveLength(9);
    for (const body of bodies)
      expect(body.length).toBeLessThanOrEqual(limits.contextChars + 4000); // tool schemas ride outside the message budget
    const sent = readWire(
      JSON.parse(bodies.at(-1)!),
      z.looseObject({
        messages: z.array(
          z.looseObject({
            role: z.string(),
            tool_calls: z
              .array(
                z.looseObject({
                  function: z.looseObject({ arguments: z.string() }),
                }),
              )
              .optional(),
          }),
        ),
      }),
    );
    const pointers = sent.messages
      .flatMap((m) => m.tool_calls ?? [])
      .map((c) => JSON.parse(c.function.arguments))
      .filter((a) => a.archived === true);
    expect(
      pointers.length,
      "no archived call in the last request",
    ).toBeGreaterThan(0);
    const id = /^results\.read\(\{id:"([^"]+)",part:"input"\}\)$/.exec(
      pointers[0].arguments,
    )?.[1];
    expect(id).toBeDefined();
    expect(
      chat.log.some(
        (e) =>
          e.payload.type === "toolCall" &&
          e.payload.toolCallId === id &&
          isString(e.payload.input?.code),
      ),
    ).toBe(true);
  } finally {
    limits.contextChars = budget;
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 60000);
