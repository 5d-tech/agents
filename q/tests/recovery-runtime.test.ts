// Real model/runtime/Portal HTTP and Bun execution. The synthetic provider loses a write response.
// Pins no repeat dispatch on a later turn or after hydration, and local helper routing with two model tools.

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

test("Q blocks identical uncertain calls across turns and rehydration while local checkpoints remain usable", async () => {
  const fixture = runtimeFixture();
  Object.assign(fixture.state, {
    decision: "approved",
    ambiguous: true,
    skipApproval: true,
  });
  let request = 0;
  const observed: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      observed.push(body);
      request++;
      if (request % 2 === 0) {
        const messages = readJsonRecords(body.messages);
        return Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                content: String(
                  messages.findLast((m) => m.role === "tool")?.content,
                ),
              },
            },
          ],
        });
      }
      const code =
        request === 1
          ? 'const s=await results.save({name:"progress",value:{done:1}});await tasks.save({name:"work",revision:0,objective:"finish",pending:["reconcile write"],sources:[s.id]});try{await tools.call("fixture_write",{value:"once"})}catch(e){return {error:e.message}}'
          : 'const task=await tasks.load({name:"work"});try{await tools.call("fixture_write",{value:"once"})}catch(e){return {task,error:e.message}}';
      return Response.json({
        choices: [
          {
            message: {
              role: "assistant",
              tool_calls: [
                {
                  id: `c${request}`,
                  type: "function",
                  function: {
                    name: "execute_code",
                    arguments: JSON.stringify({ code }),
                  },
                },
              ],
            },
          },
        ],
      });
    },
  });
  const servers: ReturnType<typeof Bun.serve>[] = [];
  function start() {
    const agent = createAgentServer({
      name: "Test",
      runTurn: (ctx) =>
        runTurn(ctx, {
          runtime: fixture.runtime,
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
    servers.push(server);
    return new AgentClient({ baseUrl: `http://127.0.0.1:${server.port}` });
  }
  try {
    const chat = await start().createSession({ platform: "test" });
    await chat.promptAndWait("Start work");
    expect(fixture.state.requests).toHaveLength(1);
    const next = await chat.promptAndWait("Resume");
    expect(next.text).toContain("Automatic replay is blocked");
    expect(next.text).toContain("reconcile write");
    expect(fixture.state.requests).toHaveLength(1);
    const events = [...chat.log],
      id = chat.id;
    await chat.close();
    servers[0].stop(true);
    const resumed = await start().resumeSession(id, events);
    const again = await resumed.promptAndWait("Resume after restart");
    expect(again.text).toContain("Automatic replay is blocked");
    expect(fixture.state.requests).toHaveLength(1);
    expect(fixture.state.writes).toEqual([{ value: "once" }]);
    for (const r of observed)
      expect(
        readJsonRecords(r.tools).map((t) => readJsonRecord(t.function).name),
      ).toEqual(["search_tools", "execute_code"]);
    await resumed.close();
  } finally {
    servers.forEach((s) => {
      s.stop(true);
    });
    model.stop(true);
    fixture.server.stop(true);
  }
});

test("a pre-dispatch refusal permits the same call after attachment and restart", async () => {
  const fixture = runtimeFixture();
  fixture.state.attached = false;
  fixture.state.skipApproval = true;
  fixture.state.decision = "approved";
  let requests = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      return Response.json({
        choices: [
          {
            message:
              ++requests % 2
                ? {
                    role: "assistant",
                    tool_calls: [
                      {
                        id: `c${requests}`,
                        type: "function",
                        function: {
                          name: "execute_code",
                          arguments: JSON.stringify({
                            code: 'try{return await tools.call("fixture_write",{value:"attached"})}catch(e){return e.message}',
                          }),
                        },
                      },
                    ],
                  }
                : { role: "assistant", content: "Done" },
          },
        ],
      });
    },
  });
  const servers: ReturnType<typeof Bun.serve>[] = [];
  const start = () => {
    const agent = createAgentServer({
      name: "Test",
      runTurn: (ctx) =>
        runTurn(ctx, {
          runtime: fixture.runtime,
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
    servers.push(server);
    return new AgentClient({ baseUrl: `http://127.0.0.1:${server.port}` });
  };
  try {
    const chat = await start().createSession({ platform: "test" });
    await chat.promptAndWait("Try");
    expect(fixture.state.requests).toHaveLength(0);
    const history = [...chat.log],
      id = chat.id;
    await chat.close();
    servers[0].stop(true);
    fixture.state.attached = true;
    const resumed = await start().resumeSession(id, history);
    await resumed.promptAndWait("Attached now; try again");
    expect(fixture.state.requests).toHaveLength(1);
    expect(fixture.state.writes).toEqual([{ value: "attached" }]);
    await resumed.close();
  } finally {
    servers.forEach((s) => {
      s.stop(true);
    });
    model.stop(true);
    fixture.server.stop(true);
  }
});

// A stateful provider counts every dispatch; truncation models the durable crash boundary.
for (const recorded of [true, false])
  test(`an interrupted accepted turn ${recorded ? "reuses its completed receipt" : "blocks an unrecorded outcome"} without another side effect`, async () => {
    const fixture = runtimeFixture();
    Object.assign(fixture.state, {
      decision: "approved",
      skipApproval: true,
      countEveryWrite: true,
    });
    let requests = 0;
    const model = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const body = readJsonRecord(await req.json());
        const messages = readJsonRecords(body.messages);
        return Response.json({
          choices: [
            {
              message:
                ++requests % 2
                  ? {
                      role: "assistant",
                      tool_calls: [
                        {
                          id: `c${requests}`,
                          type: "function",
                          function: {
                            name: "execute_code",
                            arguments: JSON.stringify({
                              code: 'try{return await tools.call("fixture_write",{value:"once"})}catch(e){return e.message}',
                            }),
                          },
                        },
                      ],
                    }
                  : {
                      role: "assistant",
                      content: String(
                        messages.findLast((m) => m.role === "tool")?.content,
                      ),
                    },
            },
          ],
        });
      },
    });
    const servers: ReturnType<typeof Bun.serve>[] = [];
    const start = () => {
      const agent = createAgentServer({
        name: "Replay test",
        runTurn: (ctx) =>
          runTurn(ctx, {
            midTurnCompaction: true,
            runtime: fixture.runtime,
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
      servers.push(server);
      return new AgentClient({ baseUrl: `http://127.0.0.1:${server.port}` });
    };
    try {
      const chat = await start().createSession({ platform: "test" });
      await chat.promptAndWait("Write once");
      expect(fixture.state.writes).toEqual([{ value: "once" }]);
      const end = chat.log.findIndex(
        (e) =>
          e.payload.type === "toolCall" &&
          e.payload.toolName === "fixture_write" &&
          e.payload.status === (recorded ? "completed" : "inProgress"),
      );
      expect(end).toBeGreaterThan(-1);
      const prefix = structuredClone(chat.log.slice(0, end + 1)),
        id = chat.id;
      expect(prefix.some((e) => e.payload.type === "turnEnd")).toBe(false);
      await chat.close();
      servers[0].stop(true);
      const replay = await start().resumeSession(id, prefix);
      await replay.connect();
      const deadline = Date.now() + 5000;
      while (
        !replay.log.some((e) => e.payload.type === "turnEnd") &&
        Date.now() < deadline
      )
        await Bun.sleep(10);
      expect(
        replay.log.filter((e) => e.payload.type === "turnEnd"),
      ).toHaveLength(1);
      expect(fixture.state.requests).toHaveLength(1);
      expect(fixture.state.writes).toEqual([{ value: "once" }]);
      expect(JSON.stringify(replay.log)).toContain(
        recorded ? "original receipt" : "Automatic replay is blocked",
      );
      if (recorded) {
        await replay.promptAndWait("Write once again as a new request");
        expect(fixture.state.writes).toEqual([
          { value: "once" },
          { value: "once" },
        ]);
      }
      await replay.close();
    } finally {
      servers.forEach((s) => {
        s.stop(true);
      });
      model.stop(true);
      fixture.server.stop(true);
    }
  }, 15000);
