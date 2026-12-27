// QA matrix: real Portal, Bun worker, model/runtime HTTP and scene reducer. External services use synthetic data.
// Independently checks provider requests, UTF-8 payload sizes, emitted telemetry and replay after fresh scene state.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { createTerminalState, reduceEvent } from "../scene/terminal.js";
import { runTurn } from "../src/harness.ts";
import { contextMetrics } from "./fixtures/context-metrics.js";
import { runtimeFixture } from "./runtime-fixture.ts";

for (const scenario of [
  "approved",
  "denied",
  "ambiguous",
  "batch",
  "unicode",
  "missing-tool",
  "failed-after-read",
  "workspace",
])
  test(`metrics agree with independent payloads and requests for ${scenario}`, async () => {
    const fixture = runtimeFixture();
    fixture.state.decision = scenario === "denied" ? "denied" : "approved";
    fixture.state.ambiguous = scenario === "ambiguous";
    fixture.state.skipApproval = ["batch", "unicode"].includes(scenario);
    fixture.state.text = "é🦊漢字";
    const tool = scenario === "missing-tool" ? "missing" : "fixture_write";
    const amount = scenario === "workspace" ? 0 : scenario === "batch" ? 12 : 1;
    let code = `const outcomes=await Promise.allSettled(Array.from({length:${amount}},()=>tools.call(${JSON.stringify(tool)},{value:"qa"})));const refs=await results.list({query:"fixture_write"});const read=[];if(refs.results.length){read.push(await results.read({id:refs.results[0].id}));read.push(await results.search({id:refs.results[0].id,query:"é"}));}try{await results.read({id:"missing"})}catch{}return {read};`;
    if (scenario === "failed-after-read")
      code = code.replace(
        "return {read};",
        'print(JSON.stringify(read));throw new Error("failure after successful retrieval");',
      );
    if (scenario === "workspace")
      code =
        'const ref=await results.save({name:"facts",value:{owner:"Mira",deadline:"Friday"}});await tasks.save({name:"brief",revision:0,objective:"finish",sources:[ref.id]});await q.help();return {read:[await results.find({query:"friday"}),await results.select({id:ref.id,path:["value"]})]};';
    let round = 0;
    const model = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        round++;
        return Response.json({
          choices: [
            {
              message:
                round <= 2
                  ? {
                      role: "assistant",
                      content: null,
                      tool_calls: [
                        {
                          id: `c${round}`,
                          type: "function",
                          function:
                            round === 1
                              ? {
                                  name: "search_tools",
                                  arguments: '{"query":"fixture"}',
                                }
                              : {
                                  name: "execute_code",
                                  arguments: JSON.stringify({ code }),
                                },
                        },
                      ],
                    }
                  : { role: "assistant", content: "QA complete." },
            },
          ],
        });
      },
    });
    const agent = createAgentServer({
      name: "QA",
      runTurn: (ctx) =>
        runTurn(ctx, {
          runtime: fixture.runtime,
          model: {
            completionsUrl: `http://127.0.0.1:${model.port}`,
            bearer: "synthetic",
            model: "qa",
            via: "direct",
            aliases: {},
          },
          workerPath: fileURLToPath(
            new URL("../src/child.ts", import.meta.url),
          ),
        }),
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: agent.fetch,
    });
    const session = await new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    }).createSession({ platform: "qa" });
    try {
      await session.promptAndWait("Run synthetic metric checks.");
      const state = createTerminalState();
      for (const event of session.log) reduceEvent(state, event);
      const m = contextMetrics(state);
      expect(m.dispatched).toBe(scenario === "missing-tool" ? 0 : amount);
      expect(fixture.state.requests.filter((r) => !r.requestState).length).toBe(
        scenario === "missing-tool" ? 0 : amount,
      );
      expect(m.active).toBe(0);
      expect(m.queued).toBe(0);
      expect(m.running).toBe(0);
      expect(m.approvals).toBe(0);
      expect(m.unresolvedTools).toBe(scenario === "ambiguous" ? 1 : 0);
      expect(m.schemas).toEqual(["fixture_write"]);
      expect(m.codes.length).toBe(1);
      expect(m.lines).toBe(1);
      const end = session.log
        .map((e) => e.payload)
        .find(
          (p) =>
            p.type === "toolCall" &&
            p.toolName === "execute_code" &&
            ["completed", "failed"].includes(p.status),
        );
      const envelope = JSON.parse(
        end.content?.find((b) => b.type === "text")?.text ?? end.output.text,
      );
      const reads =
        scenario === "failed-after-read"
          ? JSON.parse(envelope.stdout.trim())
          : envelope.value.read;
      if (scenario === "failed-after-read") expect(m.failed).toBe(1);
      expect(m.reads).toBe(reads.length);
      expect(m.retrieved).toBe(
        reads.reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r)), 0),
      );
      const payloads = new Map();
      for (const { payload: p } of session.log) {
        if (
          p.type === "toolCall" &&
          ["completed", "failed"].includes(p.status)
        ) {
          if (p.output?.qLocal?.kind === "saved")
            payloads.set(p.output.qLocal.id, p.output.qLocal.text);
          if (p.output?.runtimeOutcome)
            payloads.set(p.toolCallId, JSON.stringify(p.output.runtimeOutcome));
          else if (p.content?.length)
            payloads.set(
              p.toolCallId,
              p.content
                .filter((b) => b.type === "text")
                .map((b) => b.text)
                .join("\n"),
            );
          else if (p.output?.text) payloads.set(p.toolCallId, p.output.text);
        }
        if (p.type === "unblocked" && p.result?.output?.runtimeOutcome)
          payloads.set(
            p.toolCallId,
            JSON.stringify(p.result.output.runtimeOutcome),
          );
      }
      for (const ref of m.saved)
        expect(ref.bytes).toBe(Buffer.byteLength(payloads.get(ref.id)));
      expect(m.bytes).toBe(
        m.saved.reduce((n, r) => n + Buffer.byteLength(payloads.get(r.id)), 0),
      );
      const replay = createTerminalState();
      for (const event of session.log) reduceEvent(replay, event);
      for (const event of session.log) reduceEvent(replay, event);
      expect(contextMetrics(replay)).toEqual(m);
      if (scenario === "unicode" && process.env.Q_METRICS_ARTIFACT) {
        if (!process.env.Q_METRICS_RUN_ID)
          throw new Error("Missing metrics run identity");
        await Bun.write(
          process.env.Q_METRICS_ARTIFACT,
          JSON.stringify({
            runId: process.env.Q_METRICS_RUN_ID,
            events: session.log,
            expected: {
              reads: m.reads,
              retrieved: m.retrieved,
              attempts: amount,
            },
          }),
        );
      }
    } finally {
      await session.close();
      server.stop(true);
      model.stop(true);
      fixture.server.stop(true);
    }
  }, 15000);
