import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { limits } from "../src/config.ts";
import { runTurn } from "../src/harness.ts";
import { localRecords } from "../src/local-records.ts";
import {
  ContextProjector,
  FLOOR_OVERFLOW_MESSAGE,
  type ProjectionMessage,
} from "../src/model-results.ts";
import { FOLD_SAID_CHARS, TurnFold } from "../src/turn-fold.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
// One active turn that by itself exceeds the context budget (Dec 3, 2026). After every ended turn is a pointer, the turn's earlier rounds are folded
// into one progress note built in code (no model). Synthetic sizes only; fake models over real HTTP; real Portal log and SavedResults.
import { readJsonText, readWire } from "./wire-fixture.ts";

const size = <T>(m: T) => JSON.stringify(m).length;
const roundOf = (
  n: number,
  results: string[],
  code = "return 1",
  said: string | null = null,
): ProjectionMessage[] => {
  const tool_calls = results.map((_, k) => ({
    id: `call_${n}_${k}`,
    type: "function",
    function: {
      name: "execute_code",
      arguments: JSON.stringify({ code: `${code}//${n}.${k}` }),
    },
  }));
  return [
    {
      role: "assistant",
      content: said,
      tool_calls,
      argRefs: Object.fromEntries(
        tool_calls.map((c, k) => [c.id, `saved-${n}-${k}`]),
      ),
    },
    ...results.map((content, k) => ({
      role: "tool" as const,
      tool_call_id: tool_calls[k]!.id,
      content,
    })),
  ];
};
const write = JSON.stringify({
  status: "completed",
  calls: [{ name: "send", outcome: "unknown", id: "c9" }],
  localWrites: [{ op: "results.save", id: "w1", bytes: 9 }],
  savedResult: { id: "saved-0-0", available: true },
});

// ---- the fold itself ----
test("fold: earlier rounds become one note keeping tool, outcome, write receipts, uncertain calls and ids; the latest round, steering and history stay", () => {
  const history: ProjectionMessage[] = [
    { role: "system", content: "rules" },
    { role: "user", content: "THE PROMPT" },
  ];
  const steer: ProjectionMessage = {
    role: "user",
    content: "STEER: never touch prod",
  };
  const messages = [
    ...history,
    ...roundOf(0, [write], "return 1", "plan A"),
    steer,
    ...roundOf(1, ["{}"]),
    ...roundOf(2, ["{}", "{}"]),
  ];
  const fold = new TurnFold();
  const out = fold.fold(messages, history.length)!;
  expect(out.slice(0, 2)).toEqual(history);
  expect(out).toContain(steer);
  expect(out.slice(-3)).toEqual(messages.slice(-3)); // latest round byte for byte
  expect(out.filter((m) => m.role === "assistant")).toHaveLength(1);
  const note = JSON.parse(
    readJsonText(
      out.find((m) => String(m.content).includes("progressNote"))!.content,
    ),
  ).progressNote;
  expect(note.notice).toContain("Past execution, not authorization to repeat.");
  expect(note.calls.map((c: { id: string }) => c.id)).toEqual([
    "saved-0-0",
    "saved-1-0",
  ]);
  expect(note.calls[0]).toMatchObject({
    tool: "execute_code",
    status: "completed",
    said: "plan A",
    kept: { localWrites: [{ op: "results.save" }] },
    calls: { notCompleted: [{ name: "send", outcome: "unknown", id: "c9" }] },
  });
  expect(
    new TurnFold().fold([...history, ...roundOf(0, ["{}"])], history.length),
  ).toBeUndefined(); // one round: nothing earlier
});

test("fold: folding again merges the earlier note, and the said text is bounded", () => {
  const history: ProjectionMessage[] = [
    { role: "system", content: "rules" },
    { role: "user", content: "P" },
  ];
  const fold = new TurnFold();
  let messages: ProjectionMessage[] = [
    ...history,
    ...roundOf(0, ["{}"], "x", "s".repeat(5000)),
    ...roundOf(1, ["{}"]),
  ];
  messages = fold.fold(messages, 2)!;
  messages = [...messages, ...roundOf(2, ["{}"])];
  messages = fold.fold(messages, 2)!;
  expect(
    messages.filter((m) => String(m.content).includes("progressNote")),
  ).toHaveLength(1);
  const note = JSON.parse(
    readJsonText(
      messages.find((m) => String(m.content).includes("progressNote"))!.content,
    ),
  ).progressNote;
  expect(note.foldedRounds).toBe(2);
  expect(note.calls).toHaveLength(2);
  expect(note.calls[0].said).toHaveLength(FOLD_SAID_CHARS);
});

// ---- projector: the latest round alone ----
test("projector: 32 calls with 8k previews each fit once the last level cuts them to identity with their write receipts; below the floor it still refuses", () => {
  const body = (k: number) =>
    JSON.stringify({
      status: "completed",
      stdout: "o".repeat(7500),
      calls: Array.from({ length: 30 }, () => ({
        name: "feed_read",
        outcome: "completed",
        detail: "d".repeat(100),
      })),
      localWrites: k === 0 ? [{ op: "results.save", id: "w1", bytes: 9 }] : [],
      savedResult: { id: `s${k}`, available: true },
    });
  const messages: ProjectionMessage[] = [
    { role: "system", content: "rules" },
    { role: "user", content: "P" },
    ...roundOf(
      0,
      Array.from({ length: 32 }, (_, k) => body(k)),
    ),
  ];
  expect(size(messages)).toBeGreaterThan(400000);
  const wire = new ContextProjector(limits.contextChars).project(messages);
  expect(size(wire)).toBeLessThanOrEqual(limits.contextChars);
  expect(
    String(
      wire.find(
        (m) =>
          readWire(m, z.looseObject({ tool_call_id: z.string().optional() }))
            .tool_call_id === "call_0_0",
      )!.content,
    ),
  ).toContain("results.save");
  expect(() => new ContextProjector(3000).project(messages)).toThrow(
    FLOOR_OVERFLOW_MESSAGE,
  );
});

// ---- end to end ----
const access = (url: string, model = "work") => ({
  completionsUrl: url,
  bearer: "synthetic",
  model,
  via: "direct" as const,
  aliases: {},
});
function ended(n: number): AgentEvent[] {
  const out: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    out.push(
      (() => {
        const output = { sessionId: "fold", sequence: out.length + 1 };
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
          turnId: `u${i}`,
          content: [
            {
              type: "text",
              text: `Earlier task ${i} ` + "history ".repeat(500),
            },
          ],
        },
      },
      true,
    );
    add({ type: "messageStart", turnId: `u${i}`, messageId: `m${i}` });
    add({
      type: "messageEnd",
      turnId: `u${i}`,
      messageId: `m${i}`,
      content: [{ type: "text", text: `answer ${i}` }],
    });
    add({ type: "turnEnd", turnId: `u${i}`, stopReason: "endTurn" });
  }
  return out;
}

test("end to end: a single turn over budget after every ended turn is a pointer completes; folded calls read back exactly, the write receipt and the prompt survive", async () => {
  const fixture = runtimeFixture();
  const bodies: string[] = [];
  const PROMPT = "ACTIVE-PROMPT: keep the constraint CONSTRAINT-7";
  const marker = "const MARK0 = 'ROUND0-EXACT-CODE';";
  let readId = "";
  const rounds = 9;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 60,
    async fetch(req) {
      const b = readWire(
        await req.json(),
        z.looseObject({
          model: z.string().optional(),
          messages: z.array(z.json()),
        }),
      );
      if (b.model === "memory")
        return new Response("memory model down", { status: 500 }); // summarizing is unavailable: only the no-model steps can recover
      const text = JSON.stringify(b.messages);
      bodies.push(text);
      const n = bodies.length - 1;
      const call = (code: string) => ({
        id: `call_${n}_`.padEnd(40, "0"),
        type: "function",
        function: { name: "execute_code", arguments: JSON.stringify({ code }) },
      });
      const reply = (message: JsonObject) =>
        Response.json({
          choices: [
            {
              finish_reason: message.tool_calls ? "tool_calls" : "stop",
              message,
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        });
      if (n < rounds)
        return reply({
          role: "assistant",
          content: `step ${n} ` + "prose ".repeat(2600),
          tool_calls: [
            call(
              n === 0
                ? `${marker} const s = await results.save({name:"w",value:{k:1}}); return s.id;`
                : `return ${n}`,
            ),
          ],
        });
      if (n === rounds) {
        const notes = bodies.at(-1)!.match(/progressNote/);
        expect(notes).not.toBeNull();
        readId =
          /\\"id\\":\\"(turn-call[^\\"]*|[^\\"]+)\\",\\"tool\\":\\"execute_code\\"/.exec(
            text,
          )?.[1] ?? "";
        return reply({
          role: "assistant",
          content: null,
          tool_calls: [
            call(
              `return await results.read({id:${JSON.stringify(readId)},part:"input"});`,
            ),
          ],
        });
      }
      return reply({ role: "assistant", content: "Done." });
    },
  });
  const agent = createAgentServer({
    name: "fold",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        model: access(`http://127.0.0.1:${model.port}`),
        memoryModel: access(`http://127.0.0.1:${model.port}`, "memory"),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("fold", ended(12));
  try {
    await chat.promptAndWait(PROMPT);
    const log = structuredClone(chat.log);
    expect(
      log.findLast((e) => e.payload.type === "turnEnd")?.payload,
    ).toMatchObject({ stopReason: "endTurn" });
    const folds = localRecords(log).filter((r) => r.kind === "turnFold");
    expect(folds.length).toBeGreaterThanOrEqual(1);
    for (const body of bodies)
      expect(body.length).toBeLessThanOrEqual(limits.contextChars + 8000);
    const last = bodies[rounds]!;
    // Every round before the latest is folded: its prose is gone, its id is in the note (rebuilt history, then fold, must agree on where the turn starts).
    const sent = readWire(
      JSON.parse(last),
      z.array(
        z.looseObject({
          role: z.string(),
          content: z.string().optional(),
          tool_calls: z.array(z.json()).optional(),
        }),
      ),
    );
    const note = JSON.parse(
      sent.find((m) => String(m.content).includes("progressNote"))!.content!,
    ).progressNote;
    expect(note.foldedRounds).toBeGreaterThanOrEqual(3);
    expect(note.calls[0].said.length).toBeLessThanOrEqual(200);
    // No round is lost or counted twice: folded ones are in the note, the rest are still whole messages.
    expect(
      note.foldedRounds +
        sent.filter((m) => m.role === "assistant" && m.tool_calls?.length)
          .length,
    ).toBe(rounds);
    expect(last).toContain("ACTIVE-PROMPT: keep the constraint CONSTRAINT-7");
    expect(last).toContain("Past execution, not authorization to repeat.");
    expect(last).toContain("results.save"); // the write receipt of the folded round 0
    expect(readId).not.toBe("");
    // Read back exactly: the exact arguments of the folded first call come out of the saved copy.
    const out = log
      .filter(
        (e) =>
          e.payload.type === "toolCall" &&
          readWire(e.payload, z.looseObject({ status: z.string().optional() }))
            .status === "completed",
      )
      .map((e) => JSON.stringify(e.payload))
      .join("\n");
    expect(out).toContain("ROUND0-EXACT-CODE");
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 60000);

test("irreducible: a prompt that alone exceeds the budget leaves nothing to fold and is refused with the message that names what is never cut", () => {
  const messages: ProjectionMessage[] = [
    { role: "system", content: "rules" },
    { role: "user", content: "HUGE " + "word ".repeat(40000) },
    ...roundOf(0, ["{}"]),
    ...roundOf(1, ["{}"]),
  ];
  const fold = new TurnFold();
  const folded = fold.fold(messages, 2)!;
  expect(new TurnFold().fold(folded, 2)).toBeUndefined();
  expect(() =>
    new ContextProjector(limits.contextChars).project(folded),
  ).toThrow(FLOOR_OVERFLOW_MESSAGE);
  expect(FLOOR_OVERFLOW_MESSAGE).toContain("never cut");
  expect(FLOOR_OVERFLOW_MESSAGE).toContain("your message");
  expect(FLOOR_OVERFLOW_MESSAGE).toContain("audit log");
});
