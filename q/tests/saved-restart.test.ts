// Restart acceptance: real Portal/Bun processes and HTTP; only the model and runtime are synthetic stateful servers.
// Pins recovery of tail evidence after multiple turns, no second external write, and bounded model inputs.

import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  type AgentEvent,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { isString } from "../src/runtime-value.ts";
import { useCountTrigger } from "./count-trigger";
import { memoryReply } from "./memory-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import {
  readAgentEvents,
  readJsonRecord,
  readJsonRecords,
} from "./wire-fixture.ts";

useCountTrigger();

test.each([
  "fixture_write",
  "execute_code",
  "compacted execution",
  "decoded text",
  "decoded JSON",
  "archived input",
])("a restarted Q recovers tail evidence from %s after several turns without provider replay", async (source) => {
  const fixture = runtimeFixture();
  fixture.state.decision = "approved";
  const detail =
    "Owner=Mira; deadline=2026-12-04; source=https://example.test/meeting/42";
  fixture.state.text =
    source === "decoded JSON"
      ? JSON.stringify({
          notes: "Background notes. ".repeat(2800),
          detail,
          nextPageToken: "more",
          complete: false,
        })
      : "Background notes. ".repeat(2800) + detail;
  const requests: JsonObject[] = [];
  let stage = "initial";
  let resultId = "";
  let offset = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (
        String(readJsonRecords(body.messages)[0]?.content).startsWith(
          "Summarize completed conversation",
        )
      ) {
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify(
                  memoryReply(body, {
                    objective: "Recover saved evidence",
                    constraints: ["Do not repeat the approved operation"],
                    decisions: [],
                    openIssues: ["Find omitted commitment detail"],
                    nextActions: [
                      "Retrieve original evidence with results.list/search/read",
                    ],
                  }),
                ),
              },
            },
          ],
        });
      }
      requests.push(body);
      const messages = readJsonRecords(body.messages);
      const latest = messages.findLast((m) => m.role === "tool");
      const output = latest ? JSON.parse(String(latest.content)) : undefined;
      let code: string | undefined;
      let answer = "Waiting for a follow-up.";
      if (stage === "initial") {
        code = `const outcome=await tools.call("fixture_write",{value:"one approved operation"});await results.save({name:"compact_brief",value:{summary:"Record processed; evidence saved."}});return {summary:"Record processed; evidence saved.", padding:"X".repeat(40000), detail:outcome.text.slice(-${detail.length}), after:"Y".repeat(20000)};`; // the detail sits mid-result: neither the head nor the tail preview of the offloaded result shows it
        if (source === "archived input")
          code += "\n// " + "padding ".repeat(200) + detail;
        stage = "initial-answer";
      } else if (stage === "isolation") {
        code = `const listed=await results.list();let error;try{await results.read({id:${JSON.stringify(resultId)}})}catch(e){error=e.message}return {listed,error};`;
        stage = "isolation-answer";
      } else if (stage === "isolation-answer") {
        answer = JSON.stringify(output.value);
        stage = "done";
      } else if (stage === "recover-list") {
        code = `return await results.list({query:${JSON.stringify(source.startsWith("decoded") ? "fixture_write" : source === "compacted execution" || source === "archived input" ? "execute_code" : source)}});`;
        stage = "recover-search";
      } else if (stage === "recover-search") {
        if (!output?.value?.results?.[0])
          return Response.json({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "Saved evidence unavailable.",
                },
              },
            ],
          });
        resultId = output.value.results[0].id;
        code = `return await results.search({id:${JSON.stringify(resultId)},query:"Owner=",${source === "archived input" ? 'part:"input",' : ""}});`;
        stage = "recover-read";
        if (source.startsWith("decoded")) {
          code = `const data=await results.data({id:${JSON.stringify(resultId)}});return {text:typeof data==="string"?data.slice(-200):data.detail,coverage:typeof data==="string"?"unknown":{nextPageToken:data.nextPageToken,complete:data.complete}};`;
          stage = "recover-answer";
        }
      } else if (stage === "recover-read") {
        offset = output.value.match;
        code = `return await results.read({id:${JSON.stringify(resultId)},offset:${offset},length:200,${source === "archived input" ? 'part:"input",' : ""}});`;
        stage = "recover-answer";
      } else if (stage === "recover-answer") {
        answer = output.value.text;
        stage = "done";
      }
      const message = code
        ? {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: `c${requests.length}`,
                type: "function",
                function: {
                  name: "execute_code",
                  arguments: JSON.stringify({ code }),
                },
              },
            ],
          }
        : { role: "assistant", content: answer };
      if (
        source === "compacted execution" &&
        requests.length === 1 &&
        "tool_calls" in message
      ) {
        for (let i = 0; i < 10; i++)
          message.tool_calls!.push({
            id: `padding-${i}`,
            type: "function",
            function: {
              name: "execute_code",
              arguments: JSON.stringify({
                code: 'return {padding:"z".repeat(20000)};',
              }),
            },
          });
      }
      return Response.json({ choices: [{ message }] });
    },
  });
  const directory = await mkdtemp(join(tmpdir(), "q-restart-"));
  const processes: ReturnType<typeof Bun.spawn>[] = [];
  /** Start a new OS process; only the persisted session log is handed to its fresh Portal session. */
  async function start() {
    const proc = Bun.spawn(
      [
        process.execPath,
        fileURLToPath(new URL("./fixtures/saved-server.ts", import.meta.url)),
        `http://127.0.0.1:${model.port}`,
        `http://127.0.0.1:${fixture.server.port}/mcp`,
      ],
      {
        stdout: "pipe",
        stderr: "inherit",
        env: (() => {
          const options = { ...process.env, Q_COMPACTION_TRIGGER: "count" };
          if (source === "compacted execution")
            Object.assign(options, { Q_RESULT_INLINE_CHARS: "1000000000" });
          return options;
        })(),
      },
    );
    processes.push(proc);
    const reader = proc.stdout.getReader();
    const chunk = await reader.read();
    reader.releaseLock();
    const port = Number(new TextDecoder().decode(chunk.value).trim());
    expect(port).toBeGreaterThan(0);
    return {
      proc,
      client: new AgentClient({ baseUrl: `http://127.0.0.1:${port}` }),
    };
  }
  try {
    const first = await start();
    const session = await first.client.createSession({
      platform: "saved-result-regression",
    });
    await session.promptAndWait(
      "Process one synthetic record, preserving its evidence.",
    );
    if (source !== "archived input")
      expect(JSON.stringify(requests[1].messages)).not.toContain(detail);
    if (source === "compacted execution")
      expect(JSON.stringify(requests[1].messages)).toContain(
        "Context compaction",
      );
    expect(JSON.stringify(session.log)).toContain(detail);
    for (let i = 0; i < 3; i++)
      await session.promptAndWait(
        `Unrelated follow-up ${i}; do not call tools.`,
      );
    const id = session.id;
    await writeFile(
      join(directory, "events.json"),
      JSON.stringify(session.log),
    );
    await session.close();
    first.proc.kill();
    await first.proc.exited;
    const countBefore = fixture.state.requests.length;
    const second = await start();
    const persisted = readAgentEvents(
      JSON.parse(await readFile(join(directory, "events.json"), "utf8")),
    );
    const resumed = await second.client.resumeSession(id, persisted);
    const beforeRecovery = requests.length;
    stage = "recover-list";
    const answer = await resumed.promptAndWait(
      "Find the owner, deadline and source for the earlier commitment. Retrieve saved evidence; do not repeat the operation.",
    );
    expect(answer.turnEnd.stopReason).toBe("endTurn");
    expect(JSON.stringify(requests[beforeRecovery].messages)).toContain(
      "workingBrief",
    );
    expect(JSON.stringify(requests[beforeRecovery].messages)).not.toContain(
      detail,
    );
    expect(JSON.stringify(requests[beforeRecovery].messages)).not.toContain(
      "X".repeat(2000),
    );
    expect(answer.text).toContain(detail);
    if (!source.startsWith("decoded"))
      expect(offset).toBeGreaterThan(
        source === "archived input" ? 1000 : 40000,
      );
    if (source === "decoded JSON")
      expect(JSON.stringify(requests.at(-1)!.messages)).toContain(
        "nextPageToken",
      );

    // Independently derive expected retrieval telemetry from the code issued and actual returned value.
    const retrievalIds = new Set<string>();
    for (const e of resumed.log) {
      const p = e.payload;
      if (
        p.type === "toolCall" &&
        isString(p.input?.code) &&
        /^return await results\.(read|search)\(/.test(p.input.code)
      )
        retrievalIds.add(p.toolCallId);
    }
    const retrievalEvents = resumed.log.filter(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.status === "completed" &&
        retrievalIds.has(e.payload.toolCallId),
    );
    expect(retrievalEvents).toHaveLength(source.startsWith("decoded") ? 0 : 2);
    for (const e of retrievalEvents) {
      const p = e.payload;
      if (p.type !== "toolCall") throw Error("Expected retrieval event");
      const raw = p.content
        ?.filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      const value = JSON.parse(raw ?? "{}").value;
      expect(p.output?.metrics).toEqual({
        savedReads: 1,
        retrievalBytes: Buffer.byteLength(JSON.stringify(value)),
      });
    }
    expect(fixture.state.requests.length).toBe(countBefore);
    expect(fixture.state.writes).toEqual([{ value: "one approved operation" }]);
    for (const request of requests) {
      expect(JSON.stringify(request.messages).length).toBeLessThanOrEqual(
        120000,
      );
      expect(
        readJsonRecords(request.tools).map(
          (t) => readJsonRecord(t.function).name,
        ),
      ).toEqual(["search_tools", "execute_code"]);
    }
    // A separate session has no saved results, even in this same restarted process.
    const other = await second.client.createSession({
      platform: "isolation",
    });
    stage = "isolation";
    const isolated = await other.promptAndWait(
      "Check that this new session has no earlier results.",
    );
    const isolatedResult = JSON.parse(isolated.text);
    expect(
      isolatedResult.listed.results.every((r: { id: string }) =>
        r.id.startsWith("turn:"),
      ),
    ).toBe(true);
    expect(JSON.stringify(isolatedResult.listed)).not.toContain("orchid");
    expect(isolatedResult.error).toContain("unavailable in this session");
    await other.close();
    await resumed.close();
  } finally {
    for (const proc of processes) {
      proc.kill();
      await proc.exited;
    }
    model.stop(true);
    fixture.server.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
