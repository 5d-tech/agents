// Pilots 7 and 8 lost their first summary to a reply whose evidence disagreed with its own claims: evidence for claims that do not
// exist (pilot-8: constraints[4] of 4, decisions[3] of 3) or a claim without evidence (pilot-7: constraints[5]). The reply is sent back
// once with the specific problems. Nothing weaker is accepted: the second reply is validated the same way, and invented refs stay invalid.

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { aliasTable, mergeDelta } from "../src/brief-delta";
import { MEMORY_SYSTEM, runTurn } from "../src/harness";
import { localRecords } from "../src/local-records";
import {
  MemoryValidationError,
  validateBrief,
  validationFailure,
  validationProblems,
  type WorkingBrief,
} from "../src/turn-memory";
import { useCountTrigger } from "./count-trigger";
import { seed } from "./fixtures/overlap-history";
import { memoryReply } from "./memory-fixture";
import { runtimeFixture } from "./runtime-fixture";
import {
  readJsonRecord,
  readOptionalJsonRecord,
  readWire,
} from "./wire-fixture.ts";

useCountTrigger();

const notes = {
  objective: "Handoff",
  constraints: ["No external writes", "Keep it unfinished"],
  decisions: ["Jon replaces Mira"],
  openIssues: ["Label uncertain; send denied"],
  nextActions: ["Finish"],
};
type Reply = ReturnType<typeof memoryReply>;
/** Real Portal + HTTP model boundary. `corrupt(n, reply)` rewrites the n-th (0-based) memory reply of the turn; the follow-up messages are recorded. */
async function run(
  corrupt: (n: number, reply: Reply, input: any) => JsonObject,
  opts: { prompts?: string[]; pad?: number } = {},
) {
  const memory: { messages: { role: string; content: string }[] }[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        const n = memory.length;
        memory.push({
          messages: readWire(
            body.messages,
            z.array(z.looseObject({ role: z.string(), content: z.string() })),
          ),
        });
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify(
                  corrupt(
                    n,
                    memoryReply(body, notes),
                    JSON.parse(memory[n]!.messages[1]!.content),
                  ),
                ),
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
    name: "Memory retry",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: access("work-model"),
        memoryModel: access("memory-model"),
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
  if (opts.pad)
    for (const e of events)
      if (
        e.payload.type === "echoCommand" &&
        e.payload.command.type === "prompt" &&
        e.payload.command.turnId === "t0"
      )
        readWire(
          e.payload.command.content,
          z.array(z.looseObject({ type: z.literal("text"), text: z.string() })),
        ).push({
          type: "text",
          text: "padding ".repeat(Math.ceil(opts.pad / 8)),
        });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("memory-retry", events);
  try {
    for (const p of opts.prompts ?? ["Finish"]) await chat.promptAndWait(p);
    const records = localRecords(chat.log);
    return {
      memory,
      progress: records.filter((r) => r.kind === "compactionProgress"),
      briefs: records.filter((r) => r.kind === "workingBrief"),
      retries: records.filter((r) => r.kind === "compactionRetry"),
      failures: records.filter((r) => r.kind === "compactionFailure"),
    };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
const isDelta = (input: any) => input.budget?.mode === "delta";
const lastUser = (m: { messages: { role: string; content: string }[] }) =>
  m.messages.at(-1)!.content;

test("evidence for a claim that does not exist is repaired in code: no retry, one request, the summary commits and the repair is counted", async () => {
  // pilot-8 shape: one evidence entry past the end of constraints. Before the repair step this cost a second request and a retry record.
  const r = await run((n, reply) =>
    n === 0
      ? {
          ...reply,
          evidence: [
            ...reply.evidence,
            {
              field: "constraints",
              index: readWire(
                readJsonRecord(reply).constraints,
                z.array(z.string()),
              ).length,
              refs: [reply.archives[0].id],
              status: "current",
            },
          ],
        }
      : reply,
  );
  expect(r.memory.length).toBe(1);
  expect(r.retries).toEqual([]);
  expect(r.failures).toEqual([]);
  expect(r.briefs.length).toBe(1);
  expect(r.progress.find((p) => p.outcome === "committed")!.repaired).toEqual({
    refsDropped: 0,
    evidenceDropped: 1,
    evidenceDeduped: 0,
    claimsDropped: 0,
    coerced: 0,
    archivesFixed: 0,
    tailStripped: 0,
  });
});
test("a claim without evidence is corrected by one retry (pilot-7 shape)", async () => {
  const r = await run((n, reply) =>
    n === 0
      ? {
          ...reply,
          evidence: reply.evidence.filter(
            (e: any) => !(e.field === "constraints" && e.index === 1),
          ),
        }
      : reply,
  );
  expect(r.memory.length).toBe(2);
  expect(lastUser(r.memory[1]!)).toContain(
    "constraints[1] has no evidence entry",
  );
  expect(r.briefs.length).toBe(1);
  expect(r.retries.map((x) => x.reason)).toEqual(["missing_claim_provenance"]);
});
test("the retry is bounded: a second invalid reply is rejected as before and no third request is made", async () => {
  const r = await run((_n, reply) => ({
    ...reply,
    evidence: reply.evidence.slice(1),
  }));
  expect(r.memory.length).toBe(2);
  expect(r.briefs.length).toBe(0);
  expect(r.failures.map((x) => x.validation)).toEqual([
    "missing_claim_provenance",
  ]);
});
test("an invented ref is dropped by repair, but a constraint left with no evidence still fails after one retry", async () => {
  const r = await run((_n, reply) => ({
    ...reply,
    evidence: reply.evidence.map((e: any) =>
      e.field === "constraints" && e.index === 0
        ? { ...e, refs: ["turn:invented-0000"] }
        : e,
    ),
  }));
  expect(r.memory.length).toBe(2);
  expect(lastUser(r.memory[1]!)).toContain(
    "constraints[0] has no evidence entry",
  );
  expect(JSON.stringify(r.briefs)).not.toContain("invented-0000");
  expect(r.briefs.length).toBe(0);
  expect(r.failures.map((x) => x.validation)).toEqual([
    "missing_claim_provenance",
  ]);
});
test("a valid first reply makes no retry request", async () => {
  const r = await run((_n, reply) => reply);
  expect(r.memory.length).toBe(1);
  expect(r.retries).toEqual([]);
  expect(r.briefs.length).toBe(1);
});
test("validationProblems reports every specific problem in validateBrief order, and validateBrief throws the first", () => {
  const sources = {
    turns: [{ id: "turn:t0", order: 0, artifacts: ["call-1"] }],
    refs: ["turn:t0", "call-1"],
  };
  const brief: WorkingBrief = {
    objective: "o",
    constraints: ["a", "b"],
    decisions: ["d"],
    openIssues: [],
    nextActions: [],
    archives: [{ id: "turn:t0", label: "L", terms: [] }],
    evidence: [
      { field: "objective", index: 0, refs: ["turn:t0"], status: "current" },
      { field: "constraints", index: 0, refs: ["turn:t0"], status: "current" },
      { field: "constraints", index: 2, refs: ["turn:t0"], status: "current" },
      { field: "decisions", index: 0, refs: ["call-9"], status: "current" },
    ],
  };
  const problems = validationProblems(brief, sources);
  expect(problems.map((p) => p.message)).toEqual([
    "Invalid memory evidence reference",
    "Invalid memory evidence reference",
    "Missing claim provenance",
  ]);
  expect(problems[0]!.detail).toContain("constraints has 2 entries");
  expect(problems[1]!.detail).toContain("call-9");
  expect(problems[2]!.detail).toBe("constraints[1] has no evidence entry");
  try {
    validateBrief(brief, sources);
    throw Error("should reject");
  } catch (e) {
    expect(e).toBeInstanceOf(MemoryValidationError);
    expect(readWire(e, z.instanceof(Error)).message).toBe(
      "Invalid memory evidence reference",
    );
    expect(validationFailure(e)).toBe("invalid_evidence_reference");
  }
  expect(validationProblems(brief, sources, { archives: false }).length).toBe(
    3,
  );
  expect(
    validationProblems({ ...brief, decisions: [] }, sources)[1]!.detail,
  ).toContain("valid indexes none");
  expect(
    validationProblems({ ...brief, archives: [] }, sources, { archives: false })
      .length,
  ).toBe(3); // archives are the last part's concern
  expect(
    validationProblems({ ...brief, archives: [] }, sources).map(
      (p) => p.message,
    ),
  ).toContain("Missing archive labels");
});
test("a rejected delta evidence entry says how many new claims the delta has", () => {
  const table = aliasTable({
    turns: [{ id: "turn:t0", order: 0, artifacts: [] }],
    refs: [],
  });
  const previous: WorkingBrief = {
    objective: "o",
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: [],
    archives: [],
    evidence: [
      { field: "objective", index: 0, refs: ["turn:t0"], status: "current" },
    ],
  };
  try {
    mergeDelta(
      previous,
      {
        delta: true,
        decisions: ["x"],
        evidence: [
          { field: "decisions", index: 1, refs: ["@1"], status: "current" },
        ],
      },
      table,
    );
    throw Error("should reject");
  } catch (e) {
    expect(e).toBeInstanceOf(MemoryValidationError);
    expect(readWire(e, z.instanceof(MemoryValidationError)).detail).toContain(
      "this reply has 1 new decisions claim",
    );
  }
});
test("the first-summary prompt tells the model how evidence indexes work", () => {
  expect(MEMORY_SYSTEM).toContain("zero-based position in its own array");
  expect(MEMORY_SYSTEM).toContain("none for a position that does not exist");
});

const PROMPTS = ["Finish", "Next A", "Next B", "Next C", "Next D", "Next E"];
test("delta path: the retry names the delta's own index and the @N alias, not merged indexes or resolved ids", async () => {
  let corrupted = -1;
  const r = await run(
    (n, reply, input) => {
      if (corrupted < 0 && isDelta(input)) {
        corrupted = n;
        return {
          ...reply,
          constraints: ["New one", "New two"],
          evidence: [
            {
              field: "constraints",
              index: 0,
              refs: ["@99"],
              status: "current",
            },
            {
              field: "constraints",
              index: 1,
              refs: [input.sources.turns[0].id],
              status: "current",
            },
            ...reply.evidence.filter((e: any) => e.field !== "constraints"),
          ],
        };
      }
      return reply;
    },
    { prompts: PROMPTS },
  );
  expect(corrupted).toBeGreaterThan(0);
  const retry = r.memory[corrupted + 1]!;
  expect(retry.messages.map((m) => m.role)).toEqual([
    "system",
    "user",
    "assistant",
    "user",
  ]);
  const text = lastUser(retry);
  expect(text).toContain("your new constraints[0] has no evidence entry"); // the unknown @99 was dropped by repair; a constraint with no evidence is not repairable
  expect(text).toContain("a position in your new array");
  expect(text).not.toMatch(/constraints\[[2-9]\]/); // merged indexes (the parent already has constraints) must not appear
  expect(r.retries.map((x) => x.reason)).toEqual(["missing_claim_provenance"]);
  expect(r.briefs.length).toBeGreaterThanOrEqual(2);
});
test("delta path: a new claim without evidence is reported at its own index", async () => {
  let corrupted = -1;
  const r = await run(
    (n, reply, input) => {
      if (corrupted < 0 && isDelta(input)) {
        corrupted = n;
        return {
          ...reply,
          constraints: ["New one", "New two"],
          evidence: [
            {
              field: "constraints",
              index: 0,
              refs: [input.sources.turns[0].id],
              status: "current",
            },
            ...reply.evidence.filter((e: any) => e.field !== "constraints"),
          ],
        };
      }
      return reply;
    },
    { prompts: PROMPTS },
  );
  expect(lastUser(r.memory[corrupted + 1]!)).toContain(
    "your new constraints[1] has no evidence entry (this reply has 2 new constraints claims",
  );
  expect(r.briefs.length).toBeGreaterThanOrEqual(2);
});
test("one retry per turn across parts: a second invalid part is rejected with no third request", async () => {
  // pad > 48k chars: the first summary is two parts. Part 1 is corrupted, its retry is valid, part 2 is corrupted and must not be retried.
  const r = await run(
    (n, reply, input) => {
      if (n === 0) return { ...reply, evidence: reply.evidence.slice(1) };
      if (n === 2 && isDelta(input))
        return { ...reply, evidence: reply.evidence.slice(1) };
      return reply;
    },
    { pad: 60000 },
  );
  expect(r.memory.length).toBe(3);
  expect(r.retries.length).toBe(1);
  expect(r.briefs.length).toBe(0);
  expect(r.failures.map((x) => x.validation)).toEqual([
    "missing_claim_provenance",
  ]);
});
test("archive labels are required only after the last part: a part-1 reply without them is not rejected or retried", async () => {
  const r = await run(
    (_n, reply, input) =>
      input.part === 1 && input.parts === 2
        ? { ...reply, archives: [] }
        : reply,
    { pad: 60000 },
  );
  // The oversized first turn is the two-part group; the later turns follow as a one-part group of their own (a second committed record).
  expect(r.memory.map((m) => JSON.parse(m.messages[1]!.content).part)).toEqual([
    1, 2, 1,
  ]);
  expect(r.retries).toEqual([]);
  expect(r.briefs.length).toBe(2);
});
test("the last part without archive labels is repaired with plain labels: no retry, every turn labelled", async () => {
  const r = await run(
    (_n, reply, input) =>
      input.part === 2 ? { ...reply, archives: [] } : reply,
    { pad: 60000 },
  );
  expect(r.retries).toEqual([]);
  expect(r.briefs.length).toBeGreaterThanOrEqual(1);
  for (const b of r.briefs) {
    const ids = readWire(
      b.turns,
      z.array(z.looseObject({ id: z.string() })),
    ).map((t) => `turn:${t.id}`);
    expect(
      readWire(
        b.brief,
        z.looseObject({ archives: z.array(z.looseObject({ id: z.string() })) }),
      )
        .archives.map((a) => a.id)
        .sort(),
    ).toEqual(ids.sort());
  }
  expect(
    r.progress
      .filter((p) => p.outcome === "committed")
      .some((p) => readOptionalJsonRecord(p.repaired)?.archivesFixed),
  ).toBe(true);
});
