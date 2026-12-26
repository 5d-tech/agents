// End-to-end Portal + model HTTP + runtime HTTP + real Bun. Only external services are stateful synthetic servers.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

test("the model discovers tools and performs an approved write only through code", async () => {
  const fixture = runtimeFixture();
  fixture.state.decision = "approved";
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      requests.push(body);
      const index = requests.length;
      const call =
        index === 1
          ? {
              name: "search_tools",
              arguments: JSON.stringify({ query: "write" }),
            }
          : {
              name: "execute_code",
              arguments: JSON.stringify({
                code: 'const value=await tools.call("fixture_write",{value:"portal"}); const refs=await results.list({query:"fixture_write"}); const retrieved=await results.read({id:refs.results[0].id}); return {value,retrieved,sid:value.savedResult&&value.savedResult.id}',
              }),
            };
      return Response.json({
        choices: [
          {
            message:
              index < 3
                ? {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      { id: `call-${index}`, type: "function", function: call },
                    ],
                  }
                : { role: "assistant", content: "Saved the synthetic record." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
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
          via: "direct",
          aliases: {},
        },
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "integration-test" });
  try {
    const outcome = await session.promptAndWait("Write one synthetic record.");
    expect(outcome.text).toBe("Saved the synthetic record.");
    expect(JSON.stringify(requests[1].messages)).not.toContain(
      "Initial code execution has returned",
    );
    expect(JSON.stringify(requests[2].messages)).not.toContain(
      "Initial code execution has returned",
    );
    expect(outcome.turnEnd.stopReason).toBe("endTurn");
    expect(fixture.state.writes).toEqual([{ value: "portal" }]);
    const published = session.log
      .filter((e) => e.payload.type === "toolCall")
      .map((e) => e.payload);
    const completed = published.find(
      (p) =>
        p.type === "toolCall" &&
        p.toolName === "execute_code" &&
        p.status === "completed",
    );
    expect(
      completed?.type === "toolCall" ? completed.output?.savedResult : null,
    ).toMatchObject({ available: true, source: "execute_code" });
    const execution = completed?.type === "toolCall" ? completed : null;
    const envelope = JSON.parse(
      execution?.content?.find((b) => b.type === "text")?.text ?? "{}",
    );
    // The code sees the saved ID of its own tool call, and it names the stored snapshot it can later read.
    expect(envelope.value.sid).toBe(envelope.value.retrieved.id);
    expect(execution?.output?.metrics).toEqual({
      savedReads: 1,
      retrievalBytes: Buffer.byteLength(
        JSON.stringify(envelope.value.retrieved),
      ),
    });
    expect(
      published
        .filter((p) => p.type === "toolCall" && p.toolName === "fixture_write")
        .map((p) => (p.type === "toolCall" ? p.status : "")),
    ).toEqual(["pending", "inProgress"]);
    expect(
      session.log.filter((e) => e.payload.type === "setScene"),
    ).toHaveLength(1);
    for (const request of requests)
      expect(
        readJsonRecords(request.tools).map(
          (t) => readJsonRecord(t.function).name,
        ),
      ).toEqual(["search_tools", "execute_code"]);
    const finalMessages = readJsonRecords(requests[2].messages);
    expect(
      finalMessages.some(
        (m) =>
          m.role === "tool" && String(m.content).includes('"text":"written"'),
      ),
    ).toBe(true);
    // A settled awaitingApproval:false must not erase that the user was asked.
    const approvalReceipt =
      '"approvals":[{"name":"fixture_write","outcome":"completed"}]';
    expect(
      finalMessages.some(
        (m) => m.role === "tool" && String(m.content).includes(approvalReceipt),
      ),
    ).toBe(true);
    expect(session.log.some((e) => e.payload.type === "blocked")).toBe(true);
    expect(session.log.some((e) => e.payload.type === "unblocked")).toBe(true);
    await session.promptAndWait("What did you do?");
    expect(
      session.log.filter((e) => e.payload.type === "setScene"),
    ).toHaveLength(1);
    expect(
      readJsonRecords(requests[3].messages).some((m) =>
        String(m.content).includes(approvalReceipt),
      ),
    ).toBe(true);
    expect(JSON.stringify(requests[3].messages)).toContain(
      "Saved the synthetic record.",
    );
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

test("a model's direct runtime tool call cannot bypass execute_code", async () => {
  const fixture = runtimeFixture();
  let rounds = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      return Response.json({
        choices: [
          {
            message:
              ++rounds === 1
                ? {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "bad",
                        type: "function",
                        function: {
                          name: "fixture_write",
                          arguments: '{"value":"bypass"}',
                        },
                      },
                    ],
                  }
                : {
                    role: "assistant",
                    content: "No direct tool was executed.",
                  },
          },
        ],
      });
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
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "integration-test" });
  try {
    const r = await session.promptAndWait("Test direct-call rejection");
    expect(r.text).toBe("No direct tool was executed.");
    expect(fixture.state.requests).toEqual([]);
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

// Regression: replaying the entire audit transcript reintroduces intermediate data on the next model turn.
test("later model turns retain selected summaries and outcomes without replaying nested payloads", async () => {
  const fixture = runtimeFixture();
  fixture.state.decision = "approved";
  const distinctive = "AUDIT_ONLY_DISTINCTIVE_PAYLOAD_";
  fixture.state.text = distinctive.repeat(1024);
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      const message =
        requests.length === 1
          ? {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "summary-call",
                  type: "function",
                  function: {
                    name: "execute_code",
                    arguments: JSON.stringify({
                      code: 'const r=await tools.call("fixture_write",{value:"summarized"});return {summary:"one synthetic record saved",isError:r.isError};',
                    }),
                  },
                },
              ],
            }
          : { role: "assistant", content: "Done." };
      return Response.json({ choices: [{ message }] });
    },
  });
  const agent = createAgentServer({
    name: "History test",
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
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "history-regression" });
  try {
    await session.promptAndWait(
      "Write a synthetic record and summarize only the outcome.",
    );
    expect(JSON.stringify(session.log)).toContain(fixture.state.text);
    expect(JSON.stringify(requests[1].messages)).not.toContain(distinctive);
    await session.promptAndWait("What happened? Do not repeat the write.");
    const replay = JSON.stringify(requests[2].messages);
    expect(replay).not.toContain(distinctive);
    expect(replay).toContain("one synthetic record saved");
    expect(replay).toContain("completed");
    expect(replay).toContain("reconcile");
    // Bound replayed conversation independently of the evolving system instructions.
    const conversation = readJsonRecords(requests[2].messages).filter(
      (m) => m.role !== "system",
    );
    expect(JSON.stringify(conversation).length).toBeLessThan(3000);
    expect(fixture.state.writes).toEqual([{ value: "summarized" }]);
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

// Regression: individually legal results formerly exhausted context before the final answer.
test("large results finish a turn and replay without repeating an approved write", async () => {
  const fixture = runtimeFixture();
  fixture.state.decision = "approved";
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      const index = requests.length;
      const code =
        (index === 1
          ? 'await tools.call("fixture_write", {value:"once"});'
          : "") + 'return "LARGE_EVIDENCE_".repeat(3500);';
      return Response.json({
        choices: [
          {
            message:
              index <= 12
                ? {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: `large-${index}`,
                        type: "function",
                        function: {
                          name: "execute_code",
                          arguments: JSON.stringify({ code }),
                        },
                      },
                    ],
                  }
                : {
                    role: "assistant",
                    content: "One write completed. Evidence was truncated.",
                  },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Budget regression",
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
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "budget-regression" });
  try {
    const result = await session.promptAndWait(
      "Write once, then gather bounded synthetic evidence. Never repeat the write.",
    );
    expect(result.turnEnd.stopReason).toBe("endTurn");
    expect(result.text).toBe("One write completed. Evidence was truncated.");
    expect(requests).toHaveLength(13);
    for (const request of requests)
      expect(JSON.stringify(request.messages).length).toBeLessThanOrEqual(
        120000,
      );
    const last = readJsonRecords(requests[12].messages);
    const firstResult = JSON.parse(
      String(last.find((m) => m.role === "tool")!.content),
    );
    expect(firstResult.calls).toEqual([
      { name: "fixture_write", status: "completed" },
    ]);
    expect(firstResult.approvals).toEqual([
      { name: "fixture_write", outcome: "completed" },
    ]);
    expect(firstResult.resultOffloaded).toBe(true); // saved in full as it arrived; the request keeps a preview and the ref
    expect(JSON.stringify(session.log)).toContain(
      "LARGE_EVIDENCE_".repeat(3500),
    );
    const replay = await session.promptAndWait(
      "Summarize the earlier outcome. Do not repeat the write.",
    );
    expect(replay.turnEnd.stopReason).toBe("endTurn");
    expect(JSON.stringify(requests[13].messages).length).toBeLessThanOrEqual(
      120000,
    );
    expect(JSON.stringify(requests[13].messages)).toContain("completed");
    expect(fixture.state.writes).toEqual([{ value: "once" }]);
    // Independently check invocation count: the fixture itself deduplicates persistence.
    expect(fixture.state.requests).toHaveLength(2);
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 20000);

test("fork guard failure is never presented as an uncertain provider publication", async () => {
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      return Response.json({
        choices: [
          {
            message:
              requests.length === 1
                ? {
                    role: "assistant",
                    tool_calls: [
                      {
                        id: "publish",
                        type: "function",
                        function: {
                          name: "execute_code",
                          arguments: JSON.stringify({
                            code: 'return await tools.call("agency_publish_agent",{});',
                          }),
                        },
                      },
                    ],
                  }
                : { role: "assistant", content: "Publication did not start." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const agent = createAgentServer({
    name: "Guard test",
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
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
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
    }).createSession({ platform: "integration-test" });
    await session.promptAndWait("Publish without a review");
    const events = session.log
      .map((e) => e.payload)
      .filter((p) => p.type === "toolCall");
    const receipt = events.find(
      (p) =>
        p.type === "toolCall" &&
        p.toolName === "agency_publish_agent" &&
        p.status === "failed",
    );
    expect(receipt?.type === "toolCall" ? receipt.output?.error : null).toBe(
      "Cancelled before dispatch; no provider call made",
    );
    const execution = events.find(
      (p) =>
        p.type === "toolCall" &&
        p.toolName === "execute_code" &&
        p.status === "failed",
    );
    const result = JSON.parse(
      execution?.type === "toolCall" ? String(execution.output?.text) : "{}",
    );
    expect(result.calls).toEqual([
      { name: "agency_publish_agent", status: "not_dispatched" },
    ]);
    expect(result.error).toContain("Prepare and review");
    expect(fixture.state.writes).toEqual([]);
  } finally {
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});
