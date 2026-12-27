// Memory-model compatibility (Haiku 5.5 benchmark): one fenced JSON block is accepted, unambiguous stray ids are repaired,
// and reasoning is controlled on memory requests only. Validation itself stays as strict as before.

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { aliasTable, mergeDelta, repairRef } from "../src/brief-delta";
import { runTurn } from "../src/harness";
import { localRecords } from "../src/local-records";
import { parseBrief, unfence } from "../src/turn-memory";
import { useCountTrigger } from "./count-trigger";
import { seed } from "./fixtures/overlap-history";
import { memoryReply } from "./memory-fixture";
import { runtimeFixture } from "./runtime-fixture";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

useCountTrigger();
const brief = {
  objective: "Handoff",
  constraints: ["No writes"],
  decisions: [],
  openIssues: [],
  nextActions: [],
  evidence: [],
  archives: [],
};
test("parseBrief accepts exactly one whole-reply fenced block and nothing else", () => {
  const raw = JSON.stringify(brief);
  expect(parseBrief("```json\n" + raw + "\n```").objective).toBe("Handoff");
  expect(parseBrief("```\n" + raw + "\n```").objective).toBe("Handoff");
  expect(parseBrief("  ```json\n" + raw + "```  \n").objective).toBe("Handoff");
  for (const bad of [
    "Here you go:\n```json\n" + raw + "\n```",
    "```json\n" + raw + "\n```\nDone.",
    "```json\n" + raw + "\n```\n```json\n" + raw + "\n```",
    '```json\n{"objective":"a ``` b"}\n```',
  ])
    expect(() => parseBrief(bad)).toThrow();
  expect(unfence(raw)).toBe(raw);
});
const sources = {
  turns: [{ id: "turn:t1", order: 0, artifacts: ["call-1"] }],
  refs: ["turn:x1", "turn:x2", "other:x2"],
};
test("a stray id is repaired only when exactly one supplied id has that tail", () => {
  const table = aliasTable(sources);
  expect(repairRef("t1", table)).toBe("turn:t1"); // one match
  expect(repairRef("x2", table)).toBe("x2"); // two supplied ids end in :x2, so ambiguous: left invalid
  expect(repairRef("nope", table)).toBe("nope"); // nothing supplied
  expect(repairRef("turn:nope", table)).toBe("turn:nope");
  expect(repairRef("activeTurn:turn:t1", table)).toBe("turn:t1"); // wrong prefix, unique tail
  expect(repairRef("activeTurn.ref", table)).toBe("activeTurn.ref"); // placeholder text, no supplied tail
  const delta = {
    delta: true,
    decisions: ["New"],
    evidence: [
      {
        field: "decisions",
        index: 0,
        refs: ["t1", "@2", "x2"],
        status: "current",
      },
    ],
    archives: [{ id: "t1", label: "L", terms: [] }],
  };
  const merged = mergeDelta(brief, delta, table);
  expect(merged.evidence[0]!.refs).toEqual(["turn:t1", "call-1", "x2"]);
  expect(merged.archives[0]!.id).toBe("turn:t1");
});
/** Real Portal + HTTP model boundary; the fake memory model answers fenced JSON and can reject the reasoning field. */
async function run(opts: {
  reject400?: boolean;
  reasoning?: "off" | "low";
  prompts?: string[];
}) {
  const seen: { model: string; reasoning: unknown; delta?: boolean }[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      seen.push({
        model: String(body.model),
        reasoning: body.reasoning,
        delta:
          body.model === "memory-model"
            ? JSON.parse(String(readJsonRecords(body.messages)[1]!.content))
                .budget?.mode === "delta"
            : undefined,
      });
      if (body.model === "memory-model") {
        if (opts.reject400 && body.reasoning !== undefined)
          return new Response("no", { status: 400 });
        const notes = {
          objective: "Handoff",
          constraints: ["No external writes"],
          decisions: ["Jon replaces Mira"],
          openIssues: ["Label uncertain; send denied"],
          nextActions: ["Finish"],
        };
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content:
                  "```json\n" +
                  JSON.stringify(memoryReply(body, notes)) +
                  "\n```",
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Done; no writes." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const url = `http://127.0.0.1:${model.port}`,
    fixture = runtimeFixture();
  const access = (name: string) => ({
    completionsUrl: url,
    bearer: "synthetic",
    model: name,
    via: "direct" as const,
    aliases: {},
  });
  const agent = createAgentServer({
    name: "Memory compat",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: access("work-model"),
        memoryModel: access("memory-model"),
        memoryReasoning: opts.reasoning,
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const events = seed().filter(
    (e) =>
      e.payload.type !== "toolCall" ||
      !e.payload.toolCallId.startsWith("distractor-"),
  );
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("memory-compat", events);
  let committed = false,
    briefs = 0;
  try {
    for (const p of opts.prompts ?? ["Finish"]) await chat.promptAndWait(p);
    briefs = localRecords(chat.log).filter(
      (r) => r.kind === "workingBrief",
    ).length;
    committed = briefs > 0;
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
  return { seen, committed, briefs };
}
test("a fenced memory reply commits", async () => {
  expect((await run({})).committed).toBe(true);
});
test("reasoning setting goes on memory requests only", async () => {
  const off = await run({ reasoning: "off" });
  expect(
    off.seen
      .filter((r) => r.model === "memory-model")
      .every((r) => JSON.stringify(r.reasoning) === '{"enabled":false}'),
  ).toBe(true);
  expect(
    off.seen
      .filter((r) => r.model === "work-model")
      .every((r) => r.reasoning === undefined),
  ).toBe(true);
  const low = await run({ reasoning: "low" });
  expect(
    low.seen
      .filter((r) => r.model === "memory-model")
      .every((r) => JSON.stringify(r.reasoning) === '{"effort":"low"}'),
  ).toBe(true);
  const none = await run({});
  expect(none.seen.every((r) => r.reasoning === undefined)).toBe(true);
});
test("a model that rejects the reasoning field with HTTP 400 is retried once without it", async () => {
  const r = await run({ reject400: true, reasoning: "off" });
  const memory = r.seen.filter((x) => x.model === "memory-model");
  expect(memory[0]!.reasoning).toBeDefined();
  expect(memory[1]!.reasoning).toBeUndefined();
  expect(memory.slice(1).every((x) => x.reasoning === undefined)).toBe(true);
  expect(r.committed).toBe(true);
});
test("a fenced reply to a delta request (a second compaction on an existing brief) commits", async () => {
  const r = await run({
    prompts: ["Finish", "Next A", "Next B", "Next C", "Next D", "Next E"],
  });
  expect(r.seen.some((x) => x.delta === true)).toBe(true);
  // the delta request was fenced like every memory reply here; it must have committed on top of the first brief
  expect(r.briefs).toBeGreaterThanOrEqual(2);
});
