// The Pi Portal proxy over real HTTP, on a scripted model broker and a fake
// agrt runtime: verifies Pi's coding tools, runtime MCP tools, token routing
// through the broker, secret redaction, and Portal conformance.

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import {
  AgentClient,
  type JsonObject,
  MemoryFileStore,
  runConformance,
} from "@portal-protocol/core/v1";
import { scriptedModel } from "../../tools/scripted-model.ts";
import { createPiProxyServer, piModules } from "../src/pi.ts";
import { fakeRuntime } from "./fakes.ts";

const servers: Bun.Server<undefined>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

async function servePi() {
  const model = scriptedModel();
  const runtime = fakeRuntime(["Use bun test for this repo"]);
  servers.push(model.server, runtime.server);
  const env = {
    TOKENS_URL: `${model.url}/v1/`,
    AGRT_AUTH_TOKEN: "tok-0123456789abcdef",
    RT_URL: runtime.url,
  };
  const cwd = mkdtempSync(join(tmpdir(), "pi-cwd-"));
  const filesRoot = mkdtempSync(join(tmpdir(), "pi-files-"));
  writeFileSync(join(filesRoot, "report.txt"), "the report");
  const agent = createPiProxyServer({
    runtime: await connectPiRuntime(env),
    cwd,
    agentDir: mkdtempSync(join(tmpdir(), "pi-agent-")),
    files: { store: new MemoryFileStore() },
    filesRoot,
    env,
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch, idleTimeout: 60 });
  servers.push(server);
  return { url: `http://localhost:${server.port}`, model, runtime, cwd };
}

test("the assembly wires the expected runtime modules", () => {
  expect(piModules({}).map((module) => module.name)).toEqual([
    "model-facts",
    "runtime-tools",
    "codemode",
    "stream-retry",
    "interaction",
    "triggers",
    "context",
    "models",
    "files",
    "redaction",
    "compaction",
  ]);
});

test("exposes Pi coding tools and axe runtime tools without scene tools", async () => {
  const { url, model } = await servePi();
  const session = await new AgentClient({ baseUrl: url }).createSession();
  const reply = await session.promptAndWait("say hello");
  await session.close();

  expect(reply.text).toBe("hello");
  const first = model.requests[0];
  const body = model.bodies[0];
  if (!first || !(body instanceof Object) || !("model" in body))
    throw new Error("the model got no request");
  expect(body.model).toBe("default");

  const names = (first.tools ?? []).map((tool) => tool.function.name);
  expect(names).toEqual(
    expect.arrayContaining([
      // Pi's built-in coding tools and codemode.
      "read",
      "bash",
      "edit",
      "write",
      "codemode",
      // Session file and interaction tools.
      "publish_file",
      "ask_user",
      "decline",
      "attach_file",
      "skip_turn",
      // Axe runtime MCP tools.
      "mcp__rt__memory_search",
      "mcp__rt__memory_capture",
      "mcp__rt__web_search",
      "mcp__rt__web_fetch",
      "mcp__rt__schedule_resume",
      "mcp__rt__list_scheduled_resumes",
    ]),
  );
  // Pure Pi coding harness: no scene tools.
  expect(names).not.toContain("show_scene");
  expect(names).not.toContain("show_html");
}, 30_000);

test("executes runtime MCP tools against the agrt runtime", async () => {
  const { url, runtime } = await servePi();
  const session = await new AgentClient({ baseUrl: url }).createSession();
  await session.promptAndWait("tool mcp__rt__list_scheduled_resumes");
  await session.close();

  expect(
    runtime.toolCalls.some((call) => call.name === "list_scheduled_resumes"),
  ).toBeTrue();
}, 30_000);

test("executes a codemode script that calls a runtime MCP tool", async () => {
  const runtime = fakeRuntime();
  let calls = 0;
  let lastToolOutput = "";
  const broker = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = await request.json();
      calls += 1;
      const chunk = (delta: JsonObject, finish: string | null) =>
        `data: ${JSON.stringify({
          id: "c",
          object: "chat.completion.chunk",
          created: 0,
          model: "m",
          choices: [{ index: 0, delta, finish_reason: finish }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        })}\n\n`;
      if (calls === 1) {
        return new Response(
          chunk(
            {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "call_cm_1",
                  type: "function",
                  function: {
                    name: "codemode",
                    arguments: JSON.stringify({
                      code: "const res = await tools.mcp__rt__list_scheduled_resumes({}); return { sum: 2 + 2, res };",
                    }),
                  },
                },
              ],
            },
            null,
          ) +
            chunk({}, "tool_calls") +
            "data: [DONE]\n\n",
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (
        body instanceof Object &&
        "messages" in body &&
        Array.isArray(body.messages)
      ) {
        const last = body.messages.at(-1);
        if (last instanceof Object && "content" in last)
          lastToolOutput = String(last.content);
      }
      return new Response(
        chunk({ role: "assistant", content: "codemode ok" }, null) +
          chunk({}, "stop") +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  servers.push(runtime.server, broker);
  const env = {
    TOKENS_URL: `http://localhost:${broker.port}/v1/`,
    AGRT_AUTH_TOKEN: "tok-0123456789abcdef",
    RT_URL: runtime.url,
  };
  const agent = createPiProxyServer({
    runtime: await connectPiRuntime(env),
    cwd: mkdtempSync(join(tmpdir(), "pi-cm-cwd-")),
    agentDir: mkdtempSync(join(tmpdir(), "pi-cm-agent-")),
    env,
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch, idleTimeout: 60 });
  servers.push(server);

  const session = await new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  }).createSession();
  const reply = await session.promptAndWait("run codemode");
  await session.close();

  expect(reply.text).toBe("codemode ok");
  expect(
    runtime.toolCalls.some((call) => call.name === "list_scheduled_resumes"),
  ).toBeTrue();
  expect(lastToolOutput).toContain('"sum":4');
}, 30_000);

test("passes the Portal conformance suite", async () => {
  const { url } = await servePi();
  const report = await runConformance({
    baseUrl: url,
    streamPrompt: "say conformance",
    longPrompt: "slow",
    toolPrompt: "tool mcp__rt__list_scheduled_resumes",
    elicitPrompt: "ask",
    declinePrompt: "decline",
    artifactPrompt: "attach",
    thinkingPrompt: "think",
  });
  expect(report.results.filter((result) => result.status === "fail")).toEqual(
    [],
  );
}, 60_000);
