import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packDirectory } from "@axe-protocol/core";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { ForkSessionManager } from "../src/fork-session.ts";
import { runTurn } from "../src/harness.ts";
// Q's own model requests for the three target flows, through the real harness with a scripted fake model (no real model, no spend): how many requests Q makes and how big each is
// (request JSON characters; tokens are about characters / 4), plus the size of each fork tool result Q reads. The numbers are written to $Q_FLOW_RECORD when set (the before/after
// record in IMPLEMENTATION_PLAN.md). The script is a rule-following stand-in: it makes one code call per user request and then answers, and it polls (`sessionList`) only
// when a result gives it no explicit `next` step, so the counts show what the results enable, not what a real model does.
import { isFunction } from "../src/runtime-value.ts";
import { startFakePlatform } from "./fake-platform.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readWire } from "./wire-fixture.ts";

setDefaultTimeout(120_000);
const fx = await createTargetFixture();
const sandbox = await fx.sandbox();
const ALLOW = ["agent.json", "dist/**", "package.json"];
const upBytes = (
  await packDirectory(
    await fx.bundle("flow-up", { name: "flow-up", allowlist: ALLOW }),
  )
).bytes;
const linkAgent = {
  owner: "sam",
  name: "flow-link",
  version: "1.0.0",
  bytes: (
    await packDirectory(
      await fx.bundle("flow-link", {
        name: "flow-link",
        version: "1.0.0",
        allowlist: ALLOW,
      }),
    )
  ).bytes,
};
const platform = startFakePlatform([linkAgent]);
const upPath = join(fx.root, "up.axe");
await Bun.write(upPath, upBytes);
afterAll(async () => {
  platform.stop();
  await fx.cleanup();
});

const textOf = <T>(c: T): string =>
  Array.isArray(c)
    ? c.map((x: any) => x?.text ?? "").join("")
    : String(c ?? "");
interface Req {
  chars: number;
  tools: number;
  system: number;
}
const record: JsonObject = {};
/** The same flows before the explicit next steps and the smaller prompt (Dec 3, 2026): requests, total request characters, system characters. */
const BEFORE = {
  a_link: { qRequests: 3, totalChars: 106_519, systemChars: 31_698 },
  b_upload: { qRequests: 5, totalChars: 180_398, systemChars: 31_698 },
  c_fork: { qRequests: 11, totalChars: 442_155, systemChars: 31_698 },
} as const;

/** One flow: for each user message a scripted code call, then the answer; follows `next`, else polls once. */
async function flow(
  name: string,
  steps: {
    say: string;
    code: string | ((vars: { path?: string }) => string);
  }[],
) {
  interface PromptVariables {
    path?: string;
  }
  const vars: PromptVariables = {};
  const requests: Req[] = [];
  const resultSizes: { step: number; chars: number }[] = [];
  const upstream = fx.fakeUpstream();
  const fixture = runtimeFixture();
  let step = 0;
  const answered = new Set<number>();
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
        }); // the agent under test
      const messages = body.messages ?? [];
      requests.push({
        chars: JSON.stringify(body).length,
        tools: body.tools!.length,
        system: textOf(messages[0]?.content).length,
      });
      const last = messages.at(-1)!;
      const reply = (message: JsonObject, reason: string) =>
        Response.json({
          choices: [{ finish_reason: reason, message }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        });
      if (last.role !== "tool") {
        const s = steps[step]!;
        return reply(
          {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: `c${step}`,
                type: "function",
                function: {
                  name: "execute_code",
                  arguments: JSON.stringify({
                    code: s.code instanceof Function ? s.code(vars) : s.code,
                  }),
                },
              },
            ],
          },
          "tool_calls",
        );
      }
      const text = textOf(last.content);
      resultSizes.push({ step, chars: text.length });
      vars.path = /"path":"([^"]*up\.axe)"/u.exec(text)?.[1] ?? vars.path;
      if (process.env.Q_FLOW_TEXT)
        console.log(`[${name} step ${step}] ${text.slice(0, 400)}`);
      // Explicit next step in the result: follow it. Without one, a cautious model checks the live session once.
      const explicit = /"next":/u.test(text);
      if (!explicit && !answered.has(step) && /sessionId/u.test(text)) {
        answered.add(step);
        return reply(
          {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: `p${step}`,
                type: "function",
                function: {
                  name: "execute_code",
                  arguments: JSON.stringify({
                    code: `return await q.fork({action:"sessionList"});`,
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
    name: "Flow",
    files: {
      store: new (
        await import("../vendor/axe-kit/files-store.ts")
      ).FilesRootStore(join(fx.root, `files-${name}`)),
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
          agentDownload: { platformUrl: platform.url, allowInsecure: true },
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
  }).createSession({ platform: "flow" });
  const t0 = Date.now();
  try {
    for (step = 0; step < steps.length; step++) {
      const out = await session.promptAndWait(steps[step]!.say);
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
  const result = {
    turns: steps.length,
    qRequests: requests.length,
    requestChars: requests.map((r) => r.chars),
    systemChars: requests[0]?.system,
    totalChars: requests.reduce((a, r) => a + r.chars, 0),
    resultChars: resultSizes.map((r) => r.chars),
    ms: Date.now() - t0,
  };
  record[name] = result;
  return result;
}

const code = (s: string) => `const r = await ${s}; return r;`;

test("flow (a): test an Open agent by link", async () => {
  const r = await flow("a_link", [
    {
      say: "Test @sam/flow-link in the window.",
      code: code(`q.fork({action:"sessionStart", agent:"@sam/flow-link"})`),
    },
  ]);
  expect(r.qRequests).toBe(2); // one code call and the answer: the result says to end the turn, so there is no polling request
  expect(r.systemChars!).toBeLessThan(28_000); // the fork rules left the system prompt (31,698 before)
  expect(r.totalChars).toBeLessThan(BEFORE.a_link.totalChars * 0.7);
});

test("flow (b): upload a bundle and test it", async () => {
  const r = await flow("b_upload", [
    {
      say: "Here is a bundle.",
      code: `const bytes = await Bun.file(${JSON.stringify(upPath)}).bytes(); return await files.write({name:"up.axe", bytes, mimeType:"application/octet-stream"});`,
    },
    {
      say: "Test it in the window.",
      code: (v) =>
        code(
          `q.fork({action:"sessionStart", bundle:${JSON.stringify(v.path)}})`,
        ),
    },
  ]);
  expect(r.qRequests).toBe(4); // upload turn and test turn, two requests each
  expect(r.totalChars).toBeLessThan(BEFORE.b_upload.totalChars * 0.8);
});

test("flow (c): fork, edit, review, retest", async () => {
  const r = await flow("c_fork", [
    {
      say: "Here is a bundle.",
      code: `const bytes = await Bun.file(${JSON.stringify(upPath)}).bytes(); return await files.write({name:"up.axe", bytes, mimeType:"application/octet-stream"});`,
    },
    {
      say: "Fork this.",
      code: (v) =>
        code(
          `q.fork({action:"start", bundle:${JSON.stringify(v.path)}, name:"Flow Fork"})`,
        ),
    },
    {
      say: "Change the echo.",
      code: `const r = await q.fork({action:"resume"}); const p = r.directory + "/dist/agent.js"; await Bun.write(p, (await Bun.file(p).text()).replace(/ECHO:/g, "EDITED:")); return await q.fork({action:"save"});`,
    },
    {
      say: "Review it.",
      code: code(`q.fork({action:"review", skipTest:true})`),
    },
    { say: "Test the edit.", code: code(`q.fork({action:"sessionStart"})`) },
  ]);
  expect(r.qRequests).toBe(10); // five turns, two requests each
  expect(r.totalChars).toBeLessThan(BEFORE.c_fork.totalChars * 0.85);
});

test("record", () => {
  if (process.env.Q_FLOW_RECORD)
    writeFileSync(process.env.Q_FLOW_RECORD, JSON.stringify(record, null, 2));
  expect(Object.keys(record)).toEqual(["a_link", "b_upload", "c_fork"]);
});
