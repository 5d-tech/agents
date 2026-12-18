// Angie over real HTTP, on a scripted model and a fake runtime: the
// assembly loads with every module, she speaks first, her system prompt
// has SOUL.md and SYSTEM.md, her tools include `decide` and the scene
// tools, and the fixed part of her first request (system prompt and tool
// definitions) stays under the plan's 15k tokens. Then the whole Portal
// conformance suite.

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectPiRuntime, promptFiles } from "@5d-tech/agent-core/pi";
import {
  AgentClient,
  MemoryFileStore,
  OPENING_TURN_ID,
  runConformance,
} from "@portal-protocol/core/v1";
import {
  type ModelRequest,
  scriptedModel,
} from "../../tools/scripted-model.ts";
import { angieModules, createAngieServer } from "../src/angie.ts";
import { fakeAngieRuntime } from "./fakes.ts";

const BUNDLE = join(import.meta.dir, "..", "bundle");
/** The plan's target for the fixed part of the first request. */
const FIXED_TOKENS_TARGET = 15_000;
/** Bytes per token, as the scripted model counts them. */
const BYTES_PER_TOKEN = 4;

const servers: Bun.Server<undefined>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

/** Serves Angie, with her bundle's prompt files, on a scripted model and
 * a fake runtime. */
async function serveAngie(options: { opening?: boolean } = {}) {
  const model = scriptedModel();
  const runtime = fakeAngieRuntime(["Erik prefers stacked PRs"]);
  servers.push(model.server, runtime.server);
  const env = {
    TOKENS_URL: `${model.url}/v1/`,
    AGRT_AUTH_TOKEN: "tok-0123456789abcdef",
    RT_URL: runtime.url,
  };
  const filesRoot = mkdtempSync(join(tmpdir(), "angie-files-"));
  // What the scripted model's "attach" prompt attaches.
  writeFileSync(join(filesRoot, "report.txt"), "the report");
  const opening = (await readFile(join(BUNDLE, "OPENING.md"), "utf8")).trim();
  const agent = createAngieServer({
    runtime: await connectPiRuntime(env),
    systemPrompt: await promptFiles(BUNDLE),
    openingPrompt: options.opening === false ? undefined : opening,
    cwd: mkdtempSync(join(tmpdir(), "angie-cwd-")),
    agentDir: mkdtempSync(join(tmpdir(), "angie-pi-")),
    skillPaths: [
      join(import.meta.dir, "..", "..", "..", ".agents", "skills"),
      join(import.meta.dir, "..", "skills"),
    ],
    files: { store: new MemoryFileStore() },
    filesRoot,
    env,
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch, idleTimeout: 60 });
  servers.push(server);
  return { url: `http://localhost:${server.port}`, model };
}

/** Opens a session and waits for Angie's greeting to end. */
async function greeted(url: string) {
  const session = await new AgentClient({ baseUrl: url }).createSession();
  await session.connect();
  while (
    !session.log.some(
      (event) =>
        event.payload.type === "turnEnd" &&
        event.payload.turnId === OPENING_TURN_ID,
    )
  )
    await Bun.sleep(10);
  return session;
}

/** The text of a chat completions message's content. */
function textOf(content: ModelRequest["messages"][number]["content"]): string {
  if (content === undefined || content === null) return "";
  if (Array.isArray(content))
    return content.map((part) => part.text ?? "").join("");
  return content;
}

test("the assembly has every module, in order", () => {
  expect(angieModules({}).map((module) => module.name)).toEqual([
    "model-facts",
    "runtime-tools",
    "stream-retry",
    "interaction",
    "triggers",
    "context",
    "models",
    "files",
    "redaction",
    "web-fetch",
    "budgets",
    "compaction",
  ]);
});

test("she speaks first, with SOUL.md and SYSTEM.md, every module's tools and a fixed part under 15k tokens", async () => {
  const { url, model } = await serveAngie();
  const session = await greeted(url);
  await session.close();

  const first = model.requests[0];
  const body = model.bodies[0];
  if (!first || !(body instanceof Object) || !("tools" in body))
    throw new Error("the model got no request");
  const system = textOf(
    first.messages.find((message) => message.role === "system")?.content,
  );
  const soul = (await readFile(join(BUNDLE, "SOUL.md"), "utf8")).trim();
  const operating = (await readFile(join(BUNDLE, "SYSTEM.md"), "utf8")).trim();
  expect(system).toContain(soul);
  expect(system).toContain(operating);
  // context(): the user summary and the workspace; the scenes skill.
  expect(system).toContain("<user-summary>");
  expect(system).toContain("# Workspace");
  expect(system).toContain("scenes");

  const opening = textOf(first.messages.at(-1)?.content);
  expect(opening).toContain("A person just opened a new conversation");
  expect(opening).toContain("<retrieved-memories>");

  const names = (first.tools ?? []).map((tool) => tool.function.name);
  expect(names).toEqual(
    expect.arrayContaining([
      // Pi's own.
      "read",
      "bash",
      "edit",
      "write",
      // The scene tools and publish_file.
      "show_html",
      "show_scene",
      "update_scene",
      "scene_view",
      "remove_scene",
      "publish_file",
      // interaction(), triggers(), models(), webFetch().
      "ask_user",
      "decline",
      "attach_file",
      "skip_turn",
      "decide",
      "web_fetch",
      // runtimeTools(): the runtime's tools, by Pi's MCP names.
      "mcp__rt__memory_search",
      "mcp__rt__memory_capture",
      "mcp__rt__web_search",
      "mcp__rt__schedule_resume",
      "mcp__rt__list_scheduled_resumes",
      "mcp__rt__cancel_scheduled_resume",
    ]),
  );

  // The fixed part: the system prompt and the tool definitions, as sent.
  const systemBytes = Buffer.byteLength(system, "utf8");
  const toolBytes = Buffer.byteLength(JSON.stringify(body.tools), "utf8");
  const tokens = Math.ceil((systemBytes + toolBytes) / BYTES_PER_TOKEN);
  console.log(
    `angie: fixed part of the first request: about ${tokens} tokens (system prompt ${systemBytes} bytes, ${names.length} tools ${toolBytes} bytes, at ${BYTES_PER_TOKEN} bytes a token)`,
  );
  expect(tokens).toBeLessThan(FIXED_TOKENS_TARGET);
}, 30_000);

test("an assembly of Angie passes the whole Portal conformance suite", async () => {
  // Without the opening: the suite starts each check on a quiet session.
  const { url } = await serveAngie({ opening: false });
  const report = await runConformance({
    baseUrl: url,
    streamPrompt: "echo conformance",
    longPrompt: "slow",
    toolPrompt: "tool web_fetch",
    elicitPrompt: "ask",
    declinePrompt: "decline",
    artifactPrompt: "attach",
    thinkingPrompt: "think",
    scenePrompt: "scene",
  });
  expect(report.results.filter((result) => result.status !== "pass")).toEqual(
    [],
  );
}, 60_000);
