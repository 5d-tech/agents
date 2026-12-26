// Stuck-chat overflow (production 0.2.37, two real chats). Synthetic fixtures with the same SHAPE only: no private content.
// Shape: ~75 scheduling writes (1-4k-char arguments, in batches of 25 per execute_code), their per-call receipts, and then
// a scheduled run whose 3.4k-char prompt repeats daily. Every turn then threw "exceed the context budget after compaction".
// Cause: the floor (system prompt + prompts + code stubs + ONE receipt per nested call and per execution) is not trimmable
// below ~120k chars, so each later turn failed before any model request. Fix: identity-only receipts as a last resort.

import { expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import system from "../prompts/system.md" with { type: "text" };
import { limits } from "../src/config.ts";
import { history, runTurn } from "../src/harness.ts";
import { MODEL_CALL_TITLE } from "../src/history.ts";
import {
  ContextProjector,
  FLOOR_OVERFLOW_MESSAGE,
  identityReceipt,
  type ProjectionMessage,
} from "../src/model-results.ts";
import { SavedResults } from "../src/saved-results.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readWire } from "./wire-fixture.ts";

let seq = 0;
const ev = (
  payload: AgentEvent["payload"],
  kind: "agent" | "user" | "trigger" = "agent",
): AgentEvent => {
  const event = { sessionId: "synthetic" };
  if (payload.type === "echoCommand" && "turnId" in payload.command)
    Object.assign(event, { commandId: payload.command.turnId });
  const eventWithDetails = Object.assign(event, {
    createdAt: "2026-01-01T00:00:00Z",
    sequence: ++seq,
    sender: kind === "trigger" ? { kind, handle: "resume" } : { kind },
    payload,
  });
  return eventWithDetails;
};
const prompt = (
  turnId: string,
  text: string,
  kind: "user" | "trigger" = "user",
) => [
  ev(
    {
      type: "echoCommand",
      command: { type: "prompt", turnId, content: [{ type: "text", text }] },
    },
    kind,
  ),
  ev({ type: "turnStart", turnId }),
];
const end = (turnId: string, stopReason: "endTurn" | "error" = "endTurn") =>
  ev(
    (() => {
      const event: Extract<AgentEvent["payload"], { type: "turnEnd" }> = {
        type: "turnEnd",
        turnId,
        stopReason,
      };
      if (stopReason === "error")
        Object.assign(event, { error: { code: "turn-failed", message: "x" } });
      return event;
    })(),
  );
const words = (n: number, w = "synthetic") =>
  `${w} `.repeat(Math.ceil(n / (w.length + 1))).slice(0, n);

/** One execute_code that makes `count` nested writes of `tool`, each with an `argChars`-sized argument. */
function writeBatch(
  turnId: string,
  tool: string,
  count: number,
  argChars: (i: number) => number,
  tag: string,
): AgentEvent[] {
  const out: AgentEvent[] = [];
  const rootId = `${tag}-root`;
  out.push(
    ev({
      type: "toolCall",
      turnId,
      toolCallId: rootId,
      toolName: "execute_code",
      status: "pending",
      title: MODEL_CALL_TITLE + "execute_code",
      input: {
        code: `const days=[]; for (const d of days) await tools.call("${tool}", { prompt }); ${words(900)}`,
      },
    }),
  );
  const calls: { name: string; status: string }[] = [];
  for (let i = 0; i < count; i++) {
    const id = `${tag}-${tool}-${i}`;
    out.push(
      ev({
        type: "toolCall",
        turnId,
        toolCallId: id,
        toolName: tool,
        status: "inProgress",
        input: { at: `day-${i}`, prompt: words(argChars(i), `ARG${i}`) },
      }),
    );
    out.push(
      ev({
        type: "toolCall",
        turnId,
        toolCallId: id,
        toolName: tool,
        status: "completed",
        input: { at: `day-${i}`, prompt: words(argChars(i), `ARG${i}`) },
        output: {
          runtimeOutcome: { text: `Scheduled reminder ${id}`, isError: false },
        },
      }),
    );
    calls.push({ name: tool, status: "completed" });
  }
  const result = JSON.stringify({
    status: "completed",
    stdout: words(300),
    stderr: "",
    truncated: false,
    calls,
    value: { scheduled: count },
    approvals: calls.map((c) => ({ name: c.name, outcome: "completed" })),
  });
  out.push(
    ev({
      type: "toolCall",
      turnId,
      toolCallId: rootId,
      toolName: "execute_code",
      status: "completed",
      title: MODEL_CALL_TITLE + "execute_code",
      input: {
        code: `const days=[]; for (const d of days) await tools.call("${tool}", { prompt }); ${words(900)}`,
      },
      output: {
        savedResult: {
          id: rootId,
          bytes: result.length,
          chars: result.length,
          reason: null,
          source: "execute_code",
          available: true,
        },
      },
      content: [{ type: "text", text: result }],
    }),
  );
  return out;
}
// The floor was calibrated with a 24,897-byte system prompt; the shortened prompt (~16.4 KB, Dec 4, 2026) left the chat under budget,
// so the first user prompt carries the difference and the floor stays where it was whatever the prompt's length.
const PROMPT_BASE = 24897;
const PROMPT_PAD = Math.max(0, PROMPT_BASE - Buffer.byteLength(system));
/** Chat shaped like the stuck ones: 3 batches of 25 writes (arguments 1-4k), assistant prose, then `failedRuns` daily scheduled runs. */
function stuckChat(failedRuns = 12) {
  const events: AgentEvent[] = [];
  const arg = (i: number) => 1000 + ((i * 977) % 3000);
  events.push(
    ...prompt(
      "u1",
      "Send me a daily brief every morning. " + words(5000 + PROMPT_PAD, "ask"),
    ),
    ...writeBatch("u1", "schedule_resume", 25, arg, "a"),
  );
  events.push(
    ev({
      type: "messageEnd",
      turnId: "u1",
      messageId: "m1",
      content: [{ type: "text", text: "ok" }],
    }),
    end("u1"),
  );
  events.push(
    ...prompt("u2", "Make it more detailed. " + words(5000, "ask")),
    ...writeBatch("u2", "cancel_scheduled_resume", 25, () => 40, "b"),
    ...writeBatch("u2", "schedule_resume", 25, arg, "c"),
  );
  events.push(
    ev({
      type: "messageEnd",
      turnId: "u2",
      messageId: "m2",
      content: [{ type: "text", text: "ok" }],
    }),
    end("u2"),
  );
  events.push(
    ...prompt("u3", "Do I need to approve anything? " + words(5000, "ask")),
    ...writeBatch("u3", "list_scheduled_resumes", 1, () => 20, "d"),
  );
  events.push(
    ev({
      type: "messageEnd",
      turnId: "u3",
      messageId: "m3",
      content: [{ type: "text", text: "ok" }],
    }),
    end("u3"),
  );
  for (let i = 0; i < failedRuns; i++)
    events.push(
      ...prompt(
        `wake-${i}`,
        `[Scheduled resume run, day ${i}]\n${words(3400, "BRIEF")}`,
        "trigger",
      ),
      end(`wake-${i}`, "error"),
    );
  return events;
}
const nextRun = (n: number) =>
  prompt(
    `wake-${n}`,
    `[Scheduled resume run, day ${n}]\n${words(3400, "BRIEF")}`,
    "trigger",
  );
const messagesOf = (events: AgentEvent[]) =>
  history({ history: events, fileBase: [] }, new SavedResults(events));
const size = <T>(m: T) => JSON.stringify(m).length;
const stuck = () => {
  const e = stuckChat();
  e.push(...nextRun(12));
  return e;
};

test("shape check: the synthetic stuck chat is over budget before projection and keeps its call ids", () => {
  const messages = messagesOf(stuck());
  expect(size(messages)).toBeGreaterThan(limits.contextChars);
  expect(
    messages.filter((m) => m.content?.includes("schedule_resume")).length,
  ).toBeGreaterThan(50);
});

test("a stuck chat (75 writes then scheduled runs) now projects within budget, keeping every receipt's tool, outcome and call id", () => {
  const events = stuck();
  const messages = messagesOf(events);
  const wire = new ContextProjector(limits.contextChars).project(messages);
  expect(size(wire)).toBeLessThanOrEqual(limits.contextChars);
  const text = JSON.stringify(wire);
  // Identity of every nested write survives, with its outcome.
  for (const [tag, tool] of [
    ["a", "schedule_resume"],
    ["b", "cancel_scheduled_resume"],
    ["c", "schedule_resume"],
  ] as const)
    for (let i = 0; i < 25; i++)
      expect(text, `${tool} ${tag}#${i} lost its call id`).toContain(
        `${tag}-${tool}-${i}`,
      );
  expect(text).toContain('\\"state\\":\\"completed\\"');
  // The user's prompts and the scheduled-run prompts are constraints/instructions: never reduced.
  for (const e of events)
    if (e.payload.type === "echoCommand" && "content" in e.payload.command)
      for (const b of e.payload.command.content ?? [])
        if (b.type === "text")
          expect(text).toContain(JSON.stringify(b.text).slice(1, -1));
  // Write arguments were never model-facing and still are not.
  expect(text).not.toContain("ARG3 ");
  expect(wire[1]!.content).toContain("Emergency reduction");
});

test("a chat that already fits projects exactly as before: no identity-only receipt, no emergency notice (guard)", () => {
  const messages = messagesOf(stuckChat(0).slice(0, 40));
  const wire = new ContextProjector(limits.contextChars).project(messages);
  expect(JSON.stringify(wire)).not.toContain("identityOnly");
  expect(JSON.stringify(wire)).not.toContain("Emergency reduction");
});

test("uncertain and denied operations stay uncertain or denied after the emergency reduction", () => {
  const events = stuckChat(12);
  const head = events.slice(0, 2);
  const odd = [
    ev({
      type: "toolCall",
      turnId: "u1",
      toolCallId: "uncertain-write",
      toolName: "schedule_resume",
      status: "inProgress",
      input: { at: "x", prompt: "p" },
    }),
    ev({
      type: "unblocked",
      blockId: "b1",
      toolCallId: "denied-write",
      toolName: "schedule_resume",
      kind: "approval",
      outcome: "denied",
      result: { isError: true },
    }),
  ];
  const all = [...head, ...odd, ...events.slice(2), ...nextRun(12)];
  const text = JSON.stringify(
    new ContextProjector(limits.contextChars).project(messagesOf(all)),
  );
  expect(text).toContain("uncertain-write");
  expect(text).toContain("unknown after interruption");
  expect(text).toContain("denied");
});

test("identityReceipt keeps tool, state, ids and non-completed outcomes; drops bodies", () => {
  const nested = identityReceipt(
    JSON.stringify({
      text:
        "Runtime call send_mail: failed. Reconcile possible side effects before retrying. Recorded error: " +
        JSON.stringify("x".repeat(400)),
      untrusted: true,
      savedResult: { id: "call-1", available: true, format: "json" },
      runtimeCallId: "call-1",
    }),
  );
  const n = JSON.parse(nested);
  expect(n).toMatchObject({
    tool: "send_mail",
    state: "failed",
    callId: "call-1",
    identityOnly: true,
  });
  expect(n.recordedError.length).toBeLessThanOrEqual(170);
  const root = JSON.parse(
    identityReceipt(
      JSON.stringify({
        status: "failed",
        error: "boom",
        stdout: "S".repeat(5000),
        value: { big: "V".repeat(5000) },
        calls: [
          { name: "a", status: "completed" },
          { name: "a", status: "completed" },
          { name: "w", status: "unknown", id: "c9" },
        ],
        approvals: [{ name: "w", outcome: "denied" }],
        savedResult: { id: "root-1", available: true },
        savedResults: [{ id: "x" }, { id: "y" }],
      }),
    ),
  );
  expect(root).toMatchObject({
    status: "failed",
    error: "boom",
    savedResult: { id: "root-1" },
    savedResultsCount: 2,
    calls: {
      counts: { "a:completed": 2, "w:unknown": 1 },
      notCompleted: [{ name: "w", status: "unknown", id: "c9" }],
    },
    approvals: {
      counts: { "w:denied": 1 },
      notCompleted: [{ name: "w", outcome: "denied" }],
    },
  });
  expect(JSON.stringify(root)).not.toContain("SSSS");
  expect(JSON.parse(identityReceipt("not json"))).toMatchObject({
    identityOnly: true,
  });
});

test("the unread tool batch is never reduced to identity, even when older receipts must be", () => {
  const old = (i: number): ProjectionMessage[] => [
    { role: "assistant", content: `step ${i}` },
    {
      role: "user",
      content: JSON.stringify({
        text: `Runtime call w: completed. May have changed data; do not replay.`,
        savedResult: { id: `c${i}`, available: true },
        runtimeCallId: `c${i}`,
        pad: words(1500),
      }),
      result: true,
    },
  ];
  const messages: ProjectionMessage[] = [
    { role: "system", content: "rules" },
    ...Array.from({ length: 80 }, (_, i) => old(i)).flat(),
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "t1",
          type: "function",
          function: { name: "execute_code", arguments: "{}" },
        },
      ],
    },
    {
      role: "tool",
      tool_call_id: "t1",
      content: JSON.stringify({
        status: "completed",
        value: { fresh: "FRESH-" + words(900) },
      }),
    },
  ];
  const wire = new ContextProjector(30000).project(messages);
  expect(JSON.stringify(wire)).toContain("FRESH-");
  expect(String(wire.at(-1)!.content)).not.toContain("identityOnly");
  expect(JSON.stringify(wire)).toContain("identityOnly");
  // A fresh batch that alone cannot fit is never reduced to identity or emptied before the model has read it. Deliberate change
  // (2026-12-02): it used to be refused; it is now cut to a bounded preview with its receipts (see tests/in-turn-overflow.test.ts),
  // and refused only when even those cannot fit.
  const calls = [1, 2, 3].map((n) => ({
    id: `t${n}`,
    type: "function" as const,
    function: { name: "execute_code", arguments: "{}" },
  }));
  const fresh: ProjectionMessage[] = [
    { role: "system", content: "rules" },
    { role: "assistant", content: "", tool_calls: calls },
    ...calls.map((c) => ({
      role: "tool" as const,
      tool_call_id: c.id,
      content: JSON.stringify({
        status: "completed",
        savedResult: { id: `saved-${c.id}`, available: true },
        value: words(2900),
      }),
    })),
  ];
  const shortened = new ContextProjector(5000).project(fresh);
  for (const c of calls) {
    const body = String(
      shortened.find(
        (m) =>
          readWire(m, z.looseObject({ tool_call_id: z.string().optional() }))
            .tool_call_id === c.id,
      )!.content,
    );
    expect(body).not.toContain("identityOnly");
    expect(JSON.parse(body)).toMatchObject({
      status: "completed",
      modelTruncated: true,
      savedResult: { id: `saved-${c.id}` },
    });
    expect(JSON.parse(body).preview.length).toBeGreaterThan(100);
  }
  // Deliberate change (2026-12-03, huge-turn fold): a latest batch whose previews still cannot fit now goes to the identity receipt as a last level
  // (tool outcome, saved ids, write receipts); it is refused only when even that cannot fit.
  const identity = new ContextProjector(1500).project(fresh);
  for (const c of calls)
    expect(
      JSON.parse(
        String(
          identity.find(
            (m) =>
              readWire(
                m,
                z.looseObject({ tool_call_id: z.string().optional() }),
              ).tool_call_id === c.id,
          )!.content,
        ),
      ),
    ).toMatchObject({
      identityOnly: true,
      status: "completed",
      savedResult: { id: `saved-${c.id}` },
    });
  expect(() => new ContextProjector(600).project(fresh)).toThrow(
    FLOOR_OVERFLOW_MESSAGE,
  );
});

test("when even identity receipts cannot fit, the error says what is safe and what to do, and the projector stays usable", () => {
  const projector = new ContextProjector(20000);
  expect(() =>
    projector.project([
      { role: "system", content: "rules" },
      { role: "user", content: words(30000) },
    ]),
  ).toThrow(FLOOR_OVERFLOW_MESSAGE);
  expect(FLOOR_OVERFLOW_MESSAGE).toContain("audit log");
  expect(FLOOR_OVERFLOW_MESSAGE).toContain("reset the context");
  expect(FLOOR_OVERFLOW_MESSAGE).not.toContain("new chat");
  expect(FLOOR_OVERFLOW_MESSAGE).not.toBe("");
  expect(
    projector.project([
      { role: "system", content: "rules" },
      { role: "user", content: "hello" },
    ]),
  ).toHaveLength(2);
});

test("end to end: a scheduled run on the stuck chat completes even when compaction cannot run (memory model down)", async () => {
  const events = stuck();
  const fixture = runtimeFixture();
  const main: { chars: number; body: string }[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readWire(
        await req.json(),
        z.looseObject({
          messages: z.array(z.looseObject({ content: z.json() })),
        }),
      );
      const first = b.messages[0]?.content;
      if (
        String(
          Array.isArray(first)
            ? readWire(first[0], z.looseObject({ text: z.string() })).text
            : first,
        ).startsWith("Summarize completed conversation")
      )
        return new Response("memory unavailable", { status: 500 });
      const body = JSON.stringify(b);
      main.push({ chars: body.length, body });
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Noted." },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    },
  });
  const agent = createAgentServer({
    name: "overflow",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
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
  const prior = events.slice(0, events.length - 2);
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("synthetic", structuredClone(prior));
  try {
    await chat.promptAndWait(
      `[Scheduled resume run, day 12]\n${words(3400, "BRIEF")}`,
    );
    const last = [...chat.log]
      .reverse()
      .find((e) => e.payload.type === "turnEnd");
    expect(last?.payload).toMatchObject({ stopReason: "endTurn" });
    expect(main.length).toBeGreaterThanOrEqual(1);
    expect(main[0]!.chars).toBeLessThanOrEqual(limits.contextChars + 8000);
    expect(main[0]!.body).toContain("a-schedule_resume-0");
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 30000);

// Instruction DELIVERY only (scheduling guidance, diagnosis cause: 25 per-day reminders each with its own long prompt); does not prove a model complies.
// Dec 4, 2026: the window mechanics moved behind q.help({topic:"scheduling"}), which the prompt says to read first.
test("the prompt asks for a short rolling window of reminders, one shared resume prompt and top-ups by each run", async () => {
  const { helpFor } = await import("../src/help-topics.ts");
  expect(system).toContain('Read `await q.help({topic:"scheduling"})` first');
  for (const text of [
    "short rolling window",
    "at most the next 7 occurrences",
    "write the resume prompt once in code",
    "top the window up",
  ])
    expect(helpFor("scheduling").text).toContain(text);
});
