// Actual Q loop, Portal HTTP, Bun execution and durable events; deterministic model
// server only. Proves threshold crossings and repeated commits in one active turn,
// and capacity refresh prevents a request after the host switches to a smaller model.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { runTurn } from "../src/harness";
import { localRecords } from "../src/local-records";
import { SavedResults } from "../src/saved-results";
import { seed as seedLog } from "./fixtures/overlap-history";
import { runtimeFixture } from "./runtime-fixture";
import { readJsonRecord, readJsonRecords, readWire } from "./wire-fixture.ts";

/** The shared seed plus the request bulk its 200 local rows used to carry: Q's own local rows no longer reach the model, so 213 ordinary nested receipts stand in for them (the same request size). */
function seed() {
  const events = seedLog();
  for (let i = 0; i < 213; i++)
    events.push({
      sessionId: "recovery-acceptance",
      sequence: events.length + 1,
      sender: { kind: "agent" },
      payload: {
        type: "toolCall",
        turnId: "t6",
        toolCallId: "bulk-" + i,
        toolName: "q_local",
        status: "completed",
        output: {
          runtimeOutcome: { text: "Unrelated lamp-37 EAST-9999 WEST-9999" },
        },
      },
    });
  return events;
}
for (const scenario of [120000, 500000, "shrinking"] as const)
  test(`one long turn crosses the early threshold and commits multiple segments at ${scenario}`, async () => {
    const ceiling = scenario === "shrinking" ? 120000 : scenario;
    const fixture = runtimeFixture();
    let work = 0,
      memory = 0;
    const memoryAtWork: number[] = [];
    const requestSizes: number[] = [];
    const model = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const b = readJsonRecord(await req.json());
        const messages = readJsonRecords(b.messages);
        let message: JsonObject;
        if (
          String(messages[0]?.content).startsWith(
            "Summarize completed conversation",
          )
        ) {
          // Execution IDs are bare IDs, while completed-turn IDs may be prefixed.
          // The instruction must not tell the model to transform either kind.
          expect(String(messages[0]?.content)).toContain(
            "copy its exact id verbatim; never add or remove a prefix",
          );
          expect(String(messages[0]?.content)).not.toContain(
            "including turn: prefix",
          );
          expect(String(messages[0]?.content)).toContain(
            "refs must contain 1–12 supplied original IDs per claim",
          );
          memory++;
          memoryAtWork.push(work);
          const input = JSON.parse(String(messages[1]?.content)),
            sources = input.sources;
          // Segment path: the active turn's prompt reaches the summarizer (audit rows 16-17).
          expect(input.activeTurn.text).toBe(
            "Finish the local computation. Keep all original evidence.",
          );
          // Segment requests are delta-mode (budget.mode) and accept only deltas; completed-turn requests still take a full brief.
          const archives = sources.turns.map((t: { id: string }) => ({
            id: t.id,
            label: "Execution evidence",
            terms: ["artifact"],
          }));
          message = {
            role: "assistant",
            content: JSON.stringify(
              input.budget?.mode === "delta"
                ? (() => {
                    const event = { delta: true };
                    if (!input.parent)
                      Object.assign(event, {
                        objective: "Finish local artifact",
                        evidence: [
                          {
                            field: "objective",
                            index: 0,
                            refs: [sources.turns[0].id],
                            status: "current",
                          },
                        ],
                      });
                    const eventWithDetails = Object.assign(event, { archives });
                    return eventWithDetails;
                  })()
                : {
                    objective: "Finish local artifact",
                    constraints: [],
                    decisions: [],
                    openIssues: [],
                    nextActions: [],
                    evidence: [
                      {
                        field: "objective",
                        index: 0,
                        refs: [sources.turns[0].id],
                        status: "current",
                      },
                    ],
                    archives,
                  },
            ),
          };
        } else {
          requestSizes.push(JSON.stringify(b).length);
          work++;
          message =
            work <= 9
              ? {
                  role: "assistant",
                  tool_calls: [
                    {
                      id: `step-${work}`,
                      type: "function",
                      function: {
                        name: "execute_code",
                        arguments: JSON.stringify({
                          code: `/* ${"bounded computation context ".repeat(scenario === "shrinking" ? 280 : 600)} */ return {step:${work},detail:"EAST-7227 shelf 2"}`,
                        }),
                      },
                    },
                  ],
                }
              : { role: "assistant", content: "Finished local computation." };
        }
        return Response.json({ choices: [{ finish_reason: "stop", message }] });
      },
    });
    const agent = createAgentServer({
      name: "Long turn",
      runTurn: (ctx) =>
        runTurn(ctx, {
          runtime: fixture.runtime,
          midTurnCompaction: true,
          contextCeiling: ceiling,
          contextCapacity: async () => ({
            contextWindow:
              scenario === "shrinking" && work >= 5 ? 80000 : 1000000,
            maxTokens: 8192,
          }),
          workerPath: fileURLToPath(
            new URL("../src/child.ts", import.meta.url),
          ),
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
    }).createSession();
    try {
      const out = await chat.promptAndWait(
        "Finish the local computation. Keep all original evidence.",
      );
      expect(out.text).toBe("Finished local computation.");
      expect(work).toBe(10);
      expect(memory).toBeGreaterThan(1);
      const commits = localRecords(chat.log).filter(
        (r) => r.kind === "segmentBrief",
      );
      expect(commits.length).toBe(memory);
      const ids = commits.flatMap((r) =>
        readWire(r.roots, z.array(z.looseObject({ id: z.string() }))).map(
          (r) => r.id,
        ),
      );
      expect(new Set(ids).size).toBe(ids.length);
      expect(Math.max(...requestSizes)).toBeGreaterThan(45000);
      expect(Math.max(...requestSizes)).toBeLessThan(120000);
      const saved = new SavedResults(chat.log);
      for (const id of ids)
        expect(saved.text(id)).toContain("EAST-7227 shelf 2");
      if (scenario === "shrinking")
        expect(memoryAtWork.filter((n) => n === 5).length).toBeGreaterThan(1);
      expect(fixture.state.requests).toHaveLength(0);
    } finally {
      await chat.close();
      server.stop(true);
      model.stop(true);
      fixture.server.stop(true);
    }
  }, 15000);

test("a model capacity decrease stops the complete request before dispatch", async () => {
  const fixture = runtimeFixture();
  let metadata = 0,
    dispatched = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      dispatched++;
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Should not dispatch" },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Capacity",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        contextCeiling: 500000,
        contextCapacity: async () =>
          ++metadata === 1
            ? { contextWindow: 1000000, maxTokens: 8192 }
            : { contextWindow: 8000, maxTokens: 4096 },
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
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
  }).createSession();
  try {
    await chat.promptAndWait("A normal prompt");
    expect(metadata).toBe(2);
    expect(dispatched).toBe(0); // The projector now follows the capacity the host reports mid-turn, so a window too small for even the floor stops the turn with the projector's own message
    // (before: the stale projector's request failed the size check with 'Complete model request exceeds capacity budget'). Either way nothing is dispatched.
    expect(JSON.stringify(chat.log)).toContain(
      "exceed the context budget on their own",
    );
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

// A smaller memory alias must not receive a request that fits the work alias only.
test("memory capacity rejects a summary before dispatch and retains originals", async () => {
  const fixture = runtimeFixture();
  let memoryDispatched = 0,
    capacityReads = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      if (
        String(readJsonRecords(b.messages)[0]?.content).startsWith(
          "Summarize completed conversation",
        )
      )
        memoryDispatched++;
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: "Original evidence remains available.",
            },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Memory capacity",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        memoryContextCapacity: async () => {
          capacityReads++;
          return { contextWindow: 8000, maxTokens: 4096 };
        },
        model: {
          completionsUrl: model.url.href,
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
  const original = seed();
  const chat = await new AgentClient({
    baseUrl: server.url.href,
  }).resumeSession("recovery-acceptance", original);
  try {
    await chat.promptAndWait("Who owns the handoff?");
    expect(memoryDispatched).toBe(0);
    expect(capacityReads).toBeGreaterThan(0);
    expect(
      localRecords(chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(0);
    const saved = new SavedResults(chat.log);
    expect(saved.text("inventory-east")).toContain("EAST-7227");
    expect(chat.log.slice(0, original.length)).toEqual(original);
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

// Fix-verification (post build 04): the memory summarizer is told the validator's 1-12 original references per claim
// and to split distinct claims. Verifies instruction DELIVERY only; it does not prove a real model complies.
test("the memory request tells the model to cite 1-12 original references per claim and to split distinct claims", async () => {
  const fixture = runtimeFixture();
  const instructions: string[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const first = String(readJsonRecords(b.messages)[0]?.content);
      if (first.startsWith("Summarize completed conversation")) {
        instructions.push(first);
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "not json" },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: "Answer from original evidence.",
            },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Instruction delivery",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: model.url.href,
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
    baseUrl: server.url.href,
  }).resumeSession("recovery-acceptance", seed());
  try {
    await chat.promptAndWait("Who owns the handoff?");
    expect(instructions.length).toBeGreaterThan(0);
    for (const text of instructions) {
      expect(text).toContain(
        "refs must contain 1–12 supplied original IDs per claim",
      );
      expect(text).toContain("Split distinct claims into separate entries");
      expect(text).toContain("never silently discard necessary sources");
    }
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

// Fix-verification (audit rows 16-17). Verifies the active turn's prompt is DELIVERED to both summarizer paths
// (completed-turn and execution segment), bounded and without mutating history; it does not prove a model uses it.
test("both memory summarizers receive the active turn prompt, bounded, and originals are unchanged", async () => {
  const fixture = runtimeFixture();
  const payloads: JsonObject[] = [];
  const instructions: string[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const m = readJsonRecords(b.messages);
      const first = String(m[0]?.content);
      if (first.startsWith("Summarize completed conversation")) {
        instructions.push(first);
        payloads.push(JSON.parse(String(m[1]?.content)));
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "not json" },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: "Answer from original evidence.",
            },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Active prompt",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: model.url.href,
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
    baseUrl: server.url.href,
  }).resumeSession("recovery-acceptance", seed());
  try {
    const original = structuredClone(chat.log);
    const prompt =
      "Audit all 12 pages and publish contract-audit.md. " +
      "pad ".repeat(1000);
    await chat.promptAndWait(prompt);
    expect(payloads.length).toBeGreaterThan(0);
    for (const p of payloads) {
      const a = readWire(
        p.activeTurn,
        z.looseObject({ text: z.string(), truncated: z.boolean() }),
      );
      expect(
        a.text.startsWith("Audit all 12 pages and publish contract-audit.md."),
      ).toBe(true);
      expect(a.text.length).toBe(2000);
      expect(a.truncated).toBe(true);
    }
    for (const i of instructions)
      expect(i).toContain("never report the goal as unknown or uncaptured");
    expect(chat.log.slice(0, original.length)).toEqual(original);
    expect(JSON.stringify(chat.log)).toContain(prompt);
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});
