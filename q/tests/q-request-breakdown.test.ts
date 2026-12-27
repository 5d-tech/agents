import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packDirectory } from "@axe-protocol/core";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { z } from "zod";
import { ForkSessionManager } from "../src/fork-session.ts";
import { runTurn } from "../src/harness.ts";
// (Copy of the flow harness for the request breakdown.) Q's own model requests for the three target flows, through the real harness with a scripted fake model (no real model, no spend): how many requests Q makes and how big each is
// Where Q's input goes in a typical fork turn: the real prompt builder and the real tools with a scripted fake model (no real model, no spend). Every request's JSON is split into the
// system prompt, the tool definitions, the history (user and assistant messages, tool-call arguments included) and the tool results. The breakdown is written to $Q_BREAKDOWN_RECORD.
import { isFunction } from "../src/runtime-value.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readWire } from "./wire-fixture.ts";

setDefaultTimeout(120_000);
const fx = await createTargetFixture();
const sandbox = await fx.sandbox();
const ALLOW = ["agent.json", "dist/**", "package.json"];
const upBytes = (
  await packDirectory(
    await fx.bundle("bd-up", { name: "bd-up", allowlist: ALLOW }),
  )
).bytes;
const upPath = join(fx.root, "up.axe");
await Bun.write(upPath, upBytes);
afterAll(async () => {
  await fx.cleanup();
});
const textOf = <T>(c: T): string =>
  Array.isArray(c)
    ? c.map((x: any) => x?.text ?? "").join("")
    : String(c ?? "");
interface Req {
  turn: number;
  total: number;
  system: number;
  tools: number;
  history: number;
  results: number;
  messages: number;
}

/** Turns of the script: each user message, the code calls Q makes in order, then the answer. */
async function run(
  turns: {
    say: string;
    codes: (string | ((v: { path?: string }) => string))[];
  }[],
) {
  interface PromptVariables {
    path?: string;
  }
  const vars: PromptVariables = {};
  const requests: Req[] = [];
  const helpSizes: Record<string, number> = {};
  const upstream = fx.fakeUpstream();
  const fixture = runtimeFixture();
  let turn = 0;
  const broker = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readWire(
        await req.json(),
        z.looseObject({
          messages: z
            .array(
              z.looseObject({
                role: z.string(),
                content: z.json().optional(),
                tool_calls: z.json().optional(),
              }),
            )
            .optional(),
          tools: z.array(z.json()).optional(),
        }),
      );
      const isQ =
        Array.isArray(body.tools) &&
        body.tools.some((t: any) => t?.function?.name === "execute_code");
      if (!isQ)
        return fetch(upstream.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const messages = body.messages ?? [];
      const lastUser = messages.findLastIndex((m) => m.role === "user");
      const done = messages
        .slice(lastUser + 1)
        .filter((m) => m.role === "tool").length;
      const json = <T>(v: T) => JSON.stringify(v).length;
      requests.push({
        turn,
        total: json(body),
        system: json(messages[0]),
        tools: json(body.tools),
        history: messages
          .slice(1)
          .filter((m) => m.role !== "tool")
          .reduce((a, m) => a + json(m), 0),
        results: messages
          .filter((m) => m.role === "tool")
          .reduce((a, m) => a + json(m), 0),
        messages: messages.length,
      });
      const last = messages.at(-1)!;
      if (last.role === "tool")
        vars.path =
          /"path":"([^"]*up\.axe)"/u.exec(textOf(last.content))?.[1] ??
          vars.path;
      const reply = (message: JsonObject, reason: string) =>
        Response.json({
          choices: [{ finish_reason: reason, message }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        });
      const codes = turns[turn]!.codes;
      if (done < codes.length) {
        const c = codes[done]!;
        return reply(
          {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: `c${turn}-${done}`,
                type: "function",
                function: {
                  name: "execute_code",
                  arguments: JSON.stringify({
                    code: c instanceof Function ? c(vars) : c,
                  }),
                },
              },
            ],
          },
          "tool_calls",
        );
      }
      return reply({ role: "assistant", content: "Done." }, "stop");
    },
  });
  const forkSessions = new ForkSessionManager({
    targetIsolation: sandbox.plan,
    isolation: async () => ({ isolation: "none", reason: "test" }),
    startupTimeoutMs: 15_000,
    graceMs: 500,
  });
  const agent = createAgentServer({
    name: "Breakdown",
    files: {
      store: new (
        await import("../vendor/axe-kit/files-store.ts")
      ).FilesRootStore(join(fx.root, "files-bd")),
    },
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${broker.port}`,
          bearer: "synthetic",
          model: "test",
          via: "broker",
          aliases: {},
        },
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        forkSessions,
        forkOptions: {
          test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
          checkTimeoutMs: 20_000,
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
  }).createSession({ platform: "bd" });
  try {
    for (turn = 0; turn < turns.length; turn++) {
      const out = await session.promptAndWait(turns[turn]!.say);
      expect(out.turnEnd.stopReason).toBe("endTurn");
    }
  } finally {
    await forkSessions.stopAll("shutdown");
    await session.close();
    server.stop(true);
    broker.stop(true);
    fixture.server.stop(true);
    upstream.stop();
  }
  return requests;
}

const upload = `const bytes = await Bun.file(${JSON.stringify(upPath)}).bytes(); return await files.write({name:"up.axe", bytes, mimeType:"application/octet-stream"});`;
const sizes = `const a = await q.help(); const b = await q.help({topic:"fork"}); const c = await q.help({topic:"fork-test"}); return {base: a.text.length, fork: b.text.length, forkTest: c.text.length};`;

const sum = (k: keyof Req, rs: Req[]) => rs.reduce((a, r) => a + r[k], 0);
const forkTurn = (reads: string[]) => [
  { say: "Here is a bundle.", codes: [upload] },
  // The help results are returned whole, as the real chats did (app drive 6: the fork guide and the test rules rode every later request of the turn).
  {
    say: "Fork this and change the echo text.",
    codes: [
      ...reads.map((t) => `return await q.help({topic:${JSON.stringify(t)}});`),
      (v: { path?: string }) =>
        `return await q.fork({action:"start", bundle:${JSON.stringify(v.path)}, name:"Breakdown Fork"});`,
      `const r = await q.fork({action:"resume"}); const p = r.directory + "/dist/agent.js"; await Bun.write(p, (await Bun.file(p).text()).replace(/ECHO:/g, "EDITED:")); return await q.fork({action:"save"});`,
    ],
  },
];
const summary = (requests: Req[]) => {
  const t = requests.filter((r) => r.turn === 1);
  return {
    requests: t.length,
    total: sum("total", t),
    system: sum("system", t),
    tools: sum("tools", t),
    history: sum("history", t),
    results: sum("results", t),
    perRequest: t.map((r) => r.total),
  };
};
const record: JsonObject = {};

test("a typical fork turn as Q now does it: read the fork procedure, fork (the rules arrive with the result), edit, save", async () => {
  const requests = await run(forkTurn(["fork"]));
  record.after_fork_only = summary(requests);
  expect(requests.filter((r) => r.turn === 1).length).toBe(4); // the procedure, start, edit and save, and the answer
  for (const r of requests)
    expect(r.system + r.tools + r.history + r.results).toBeLessThanOrEqual(
      r.total,
    );
});

test("the same turn if Q still reads the test rules first (what the real chats did)", async () => {
  const requests = await run(forkTurn(["fork", "fork-test"]));
  record.after_fork_and_rules = summary(requests);
  expect(requests.filter((r) => r.turn === 1).length).toBe(5);
});

test("record", () => {
  if (process.env.Q_BREAKDOWN_RECORD)
    writeFileSync(
      process.env.Q_BREAKDOWN_RECORD,
      JSON.stringify(record, null, 2),
    );
  expect(Object.keys(record).length).toBe(2);
  const a = readWire(
    record.after_fork_only,
    z.looseObject({ total: z.number() }),
  );
  expect(a.total).toBeLessThan(357_355 * 0.6); // the scripted fork turn with both guides read whole was about 357k characters before the cuts
});
