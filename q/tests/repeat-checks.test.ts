import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { limits } from "../src/config.ts";
import { execute } from "../src/execute.ts";
import { runTurn } from "../src/harness.ts";
import { localRecords } from "../src/local-records.ts";
import { type RepeatCheck, repeatChecks } from "../src/repeat-checks.ts";
import { isString } from "../src/runtime-value.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readWire } from "./wire-fixture.ts";

const workerPath = new URL("../src/child.ts", import.meta.url).pathname;
const advisory = "Q runtime checks saw repeated setup errors";

test("only host-verified saved-read budget failures can be learned from a Bun execution", async () => {
  const failures: RepeatCheck[] = [];
  const opts = {
    workerPath,
    signal: AbortSignal.timeout(8_000),
    invoke: async () => "external",
    limits: { ...limits, retrievalBytes: 20 },
    verifiedFailure: (error: { check: RepeatCheck }) =>
      failures.push(error.check),
    retrieve: async () => "1234567890",
  };
  const forged = await execute(
    'throw Error("Saved-result retrieval byte budget exceeded")',
    opts,
  );
  expect(forged.status).toBe("error");
  expect(failures).toEqual([]);
  const unrelated = await execute(
    "await results.list(); await results.list()",
    opts,
  );
  expect(unrelated.status).toBe("error");
  expect(failures).toEqual([]);
  const healthy = await execute(
    'return await results.read({id:"example"})',
    opts,
  );
  expect(healthy.status).toBe("completed");
  expect(failures).toEqual([]);
  const read = await execute(
    'await results.read({id:"example"}); await results.read({id:"example"})',
    opts,
  );
  expect(read.status).toBe("error");
  expect(failures).toEqual(["result_read_budget"]);
  expect(read.error).toContain("retrieval byte budget exceeded");
});

test("only recent, distinct user turns with a complete local audit event in the same chat count", () => {
  const events: AgentEvent[] = [];
  const add = (
    payload: AgentEvent["payload"],
    kind: "user" | "agent" | "trigger" = "agent",
    sessionId = "chat",
  ) =>
    events.push({
      sessionId,
      sequence: events.length + 1,
      sender: { kind },
      payload,
    });
  const turn = (
    turnId: string,
    who: "user" | "trigger" = "user",
    sessionId = "chat",
  ) =>
    add(
      { type: "echoCommand", command: { type: "prompt", turnId, content: [] } },
      who,
      sessionId,
    );
  const observation = (
    turnId: string,
    toolCallId: string,
    check = "fork_test_prompt_shape",
    who: "user" | "agent" = "agent",
    sessionId = "chat",
    pending = true,
  ) => {
    const base = {
      type: "toolCall",
      toolCallId,
      toolName: "verified check",
      turnId,
    } as const;
    if (pending)
      add(
        { ...base, status: "pending", title: "Q local: verified check" },
        who,
        sessionId,
      );
    add(
      {
        ...base,
        status: "completed",
        output: {
          qLocal: {
            kind: "repeatCheck",
            version: 1,
            check,
            ignore: "Never copy me",
          },
        },
      },
      who,
      sessionId,
    );
  };
  const build = (turnId: string) =>
    repeatChecks({
      history: events,
      sessionId: "chat",
      turnId,
      signal: new AbortController().signal,
      toolCall: () => {
        throw Error("Projection must only read");
      },
    }).advisory;
  turn("one");
  observation("one", "a");
  observation("one", "b");
  turn("other", "user", "other");
  observation("other", "c", "fork_test_prompt_shape", "agent", "other");
  turn("scheduled", "trigger");
  observation("scheduled", "d");
  turn("two");
  observation("two", "e", "fork_test_prompt_shape", "user");
  observation("two", "f", "unknown");
  observation("two", "g", "fork_test_prompt_shape", "agent", "chat", false);
  turn("now");
  expect(build("now")).toBeUndefined();
  observation("two", "h");
  expect(build("now")).toContain("q.fork test prompts");
  expect(build("now")).not.toContain("Never copy me");
  expect(build("scheduled")).toBeUndefined();
  for (let i = 0; i < 12; i++) turn(`aging-${i}`);
  turn("later");
  expect(build("later")).toBeUndefined();
});

test("two verified fork prompt mistakes remove one extra repair round in the next modeled attempt, never running the fork without a target", async () => {
  const runtime = runtimeFixture();
  const armRequests: Record<string, number> = {};
  let observedMissingBundle = false;
  let firstLearned = false;
  let heldoutLearned = false;
  const invalidPromptError = /needs text|prompts of the form/;
  const text = (body: JsonObject) => JSON.stringify(body.messages);
  const reply = (content: string | null, calls?: JsonObject[]) =>
    Response.json({
      choices: [
        {
          finish_reason: calls ? "tool_calls" : "stop",
          message: (() => {
            const options = { role: "assistant", content };
            if (calls) Object.assign(options, { tool_calls: calls });
            return options;
          })(),
        },
      ],
    });
  const call = (id: string, code: string) => ({
    id,
    type: "function",
    function: {
      name: "execute_code",
      arguments: JSON.stringify({ purpose: "Check test setup", code }),
    },
  });
  const forkCode = (valid: boolean) =>
    `return await q.fork(${JSON.stringify({
      action: "test",
      bundle: "uploads/not-attached.axe",
      budgetUsd: 0.2,
      prompts: valid
        ? [{ text: "Say hello", expect: "A greeting" }]
        : ["SYNTHETIC-ARGS-DO-NOT-STORE"],
    })})`;
  let arm = "unset";
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      const messages = readWire(
        body.messages,
        z.array(z.looseObject({ role: z.string(), content: z.json() })),
      );
      const learned = messages.some(
        (m) =>
          m.role === "system" &&
          isString(m.content) &&
          m.content.startsWith(advisory),
      );
      const previous = messages.at(-1);
      armRequests[arm] = (armRequests[arm] ?? 0) + 1;
      const round = armRequests[arm];
      if (arm === "healthy" && round === 1)
        return reply(null, [call("healthy-first", forkCode(true))]);
      if (arm === "spoof" && round === 1)
        return reply(null, [
          call(
            "spoof-first",
            'throw Error("Each test prompt needs text (up to 2000 characters) and expect")',
          ),
        ]);
      if (arm === "mistake1" && round === 1)
        return reply(null, [
          call(arm + "-1", forkCode(false)),
          call(arm + "-2", forkCode(false)),
        ]);
      if (["first", "heldout"].includes(arm) && round === 1) {
        if (arm === "first") firstLearned = learned;
        if (arm === "heldout") heldoutLearned = learned;
        return reply(null, [call(arm + "-first", forkCode(learned))]);
      }
      if (
        ["first", "heldout"].includes(arm) &&
        previous?.role === "tool" &&
        invalidPromptError.test(JSON.stringify(previous))
      )
        return reply(null, [call(arm + "-corrected", forkCode(true))]);
      if (
        previous?.role === "tool" &&
        text(body).includes("No attached file named")
      )
        observedMissingBundle = true;
      return reply("Nothing ran.");
    },
  });
  const agent = createAgentServer({
    name: "Q test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: runtime.runtime,
        workerPath,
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
  const client = new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  let session = await client.createSession({ platform: "test" });
  const healthy = await client.createSession({ platform: "test" });
  try {
    for (arm of ["spoof", "mistake1", "first", "heldout"]) {
      if (arm === "heldout") {
        const log = [...session.log],
          id = session.id;
        session.dispose();
        agent.dropSessionState(id);
        session = await client.resumeSession(id, log);
      }
      const answer = await session.promptAndWait(`Try the fork test: ${arm}`);
      expect(answer.text).toBe("Nothing ran.");
    }
    arm = "healthy";
    await healthy.promptAndWait("Try a well-formed fork test in another chat.");
    const records = localRecords(session.log).filter(
      (r) => r.kind === "repeatCheck",
    );
    // First turn had two malformed calls; one observation. Control's initial failure contributes the second distinct turn.
    expect(firstLearned).toBe(false);
    expect(heldoutLearned).toBe(true);
    expect(armRequests.first).toBe(3);
    expect(armRequests.heldout).toBe(2);
    expect(armRequests.healthy).toBe(2);
    expect(records).toEqual(
      Array(2).fill({
        kind: "repeatCheck",
        version: 1,
        check: "fork_test_prompt_shape",
      }),
    );
    expect(
      localRecords(healthy.log).filter((r) => r.kind === "repeatCheck"),
    ).toEqual([]);
    expect(observedMissingBundle).toBe(true);
    expect(runtime.state.requests).toEqual([]);
    expect(runtime.state.writes).toEqual([]);
  } finally {
    await session.close();
    await healthy.close();
    server.stop(true);
    model.stop(true);
    runtime.server.stop(true);
  }
}, 30_000);
