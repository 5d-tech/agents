import { afterAll } from "bun:test";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import {
  ForkSessionManager,
  type ForkSessionManagerOptions,
  type SessionSink,
} from "../src/fork-session.ts";
import { boundedWait } from "../src/fork-test.ts";
// Shared fixture for the live fork test session tests: a tiny stand-in fork (a real Portal agent built as dist/server.js), a fake upstream
// broker with a configurable cost, and a sink that records what a driving turn would receive. Each test file calls createSessionFixture() itself.
import { readJsonNumber, readJsonText } from "./wire-fixture.ts";

const portalIndex = fileURLToPath(
  import.meta.resolve("@portal-protocol/core/v1"),
);

const filesStore = fileURLToPath(
  new URL("../vendor/axe-kit/files-store.ts", import.meta.url),
);
/** The stand-in fork. "crash" exits, "slow" waits until cancelled, anything else makes one model request and echoes, naming the files the prompt carries.
 * It keeps session files in its FILES_ROOT, as Q's own harness does. A grandchild `sleep` proves process cleanup. */
const FORK = `import { createAgentServer } from ${JSON.stringify(portalIndex)};
import { FilesRootStore } from ${JSON.stringify(filesStore)};
import { writeFileSync } from "node:fs";
const g = Bun.spawn(["sleep", "600"], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
writeFileSync("grandchild.pid", String(g.pid));
const zero = { usage: { inputTokens: 0, outputTokens: 0 } };
const model = async (signal) => (await fetch(process.env.TOKENS_URL + "/chat/completions", { signal, method: "POST", headers: { authorization: "Bearer " + process.env.AGRT_AUTH_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ model: "default", stream: true, max_tokens: 1024, messages: [{ role: "user", content: "hi" }] }) })).text();
const agent = createAgentServer({ name: "Tiny", capabilities: ["scene.v1"], openingPrompt: "start", ...(process.env.FILES_ROOT ? { files: { store: new FilesRootStore(process.env.FILES_ROOT) } } : {}),
  runTurn: async (ctx) => {
    if (ctx.turnId === "opening") { ctx.setScene({ sceneId: ctx.newSceneId(), title: "Tiny", html: "<p>tiny scene</p>" }); return zero; }
    const text = ctx.prompt.map((b) => b.text ?? "").join("");
    if (text === "crash") process.exit(3);
    if (text === "delay") await Bun.sleep(1500);
    if (text.startsWith("search ")) {
      // As an agent on Agency does: call the runtime's web_search, retrying while it waits for an approval (the kit's input_required loop).
      const rpc = async (params) => (await (await fetch(process.env.RT_URL + "/mcp", { method: "POST", headers: { authorization: "Bearer " + process.env.AGRT_AUTH_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) })).json()).result;
      let out = await rpc({ name: "web_search", arguments: { query: text.slice(7) } });
      for (let i = 0; i < 200 && out?.resultType === "input_required"; i++) { await Bun.sleep(50); out = await rpc({ name: "web_search", arguments: { query: text.slice(7) }, requestState: out.requestState }); }
      ctx.message().text("search said: " + (out?.content?.[0]?.text ?? JSON.stringify(out)));
      return zero;
    }
    if (text === "make files") {
      // As Studio Session does: publish sounds, then open a page sent as files that reads them through fileAccess.
      await ctx.publishFile("samples/kit-0.wav", new TextEncoder().encode("RIFF kit zero"), "audio/wav");
      await ctx.publishFile("samples/kit-1.wav", new TextEncoder().encode("RIFF kit one"), "audio/wav");
      ctx.setScene({ sceneId: ctx.newSceneId(), title: "Studio", entry: "index.html", fileAccess: ["samples/"], files: { "index.html": { text: "<p>studio page</p>" } } });
      ctx.message().text("made files");
      return zero;
    }
    if (text === "slow") await new Promise((res) => { const t = setTimeout(res, 60000); ctx.signal.addEventListener("abort", () => { clearTimeout(t); res(); }); });
    else await model(ctx.signal);
    const files = ctx.prompt.filter((b) => b.type === "resource").map((b) => b.uri);
    ctx.message().text("echo: " + text + (files.length ? " files: " + files.join(",") : ""));
    return zero;
  },
  runCustomTurn: async (ctx) => { await model(ctx.signal); ctx.message().text("scene input " + ctx.input.name + " " + JSON.stringify(ctx.input.data)); return zero; },
});
Bun.serve({ hostname: process.env.HOST, port: Number(process.env.PORT), fetch: agent.fetch });
`;
/** A fork whose opening turn never ends (it answers the probe and serves a session, but the turn it starts on connect hangs). */
const HANG = FORK.replace(
  'if (ctx.turnId === "opening") {',
  'if (ctx.turnId === "opening") { await new Promise(() => {});',
);
/** A fork whose grandchild ignores SIGTERM: only SIGKILL ends it, so a test can tell which kill reached it. */
const STUBBORN = FORK.replace(
  'Bun.spawn(["sleep", "600"]',
  'Bun.spawn(["sh", "-c", "trap \\"\\" TERM; exec sleep 600"]',
);
const CRASH = `console.error("boom"); process.exit(3);\n`;
/** A fork whose opening page is sent as files and reads its sounds through fileAccess, as Studio Session's does. */
/** A fork whose file store hands each file to the host with `agrt files publish`, as Studio Session's and Q's own do on Agency. */
const AGRT_PUBLISH = FORK.replace(
  "new FilesRootStore(process.env.FILES_ROOT)",
  'new FilesRootStore(process.env.FILES_ROOT, { publish: async (path) => { const code = await Bun.spawn(["agrt", "files", "publish", path]).exited; if (code !== 0) throw new Error("agrt files publish " + path + " exited " + code); } })',
);
/** A fork whose page has a script file besides its entry: the window cannot show it. */
const MULTI_PAGE = FORK.replace(
  'ctx.setScene({ sceneId: ctx.newSceneId(), title: "Tiny", html: "<p>tiny scene</p>" });',
  'ctx.setScene({ sceneId: ctx.newSceneId(), title: "Two", entry: "index.html", files: { "index.html": { text: "<script src=app.js></script>" }, "app.js": { text: "1" } } });',
);
const FILES_PAGE = FORK.replace(
  'ctx.setScene({ sceneId: ctx.newSceneId(), title: "Tiny", html: "<p>tiny scene</p>" });',
  'ctx.setScene({ sceneId: ctx.newSceneId(), title: "Studio", entry: "index.html", fileAccess: ["samples/"], files: { "index.html": { text: "<p>studio page</p>" } } });',
);

export async function createSessionFixture() {
  const root = await mkdtemp(join(tmpdir(), "fork-session-"));
  const sessionsRoot = await realpath(await mkdtemp(join(root, "sessions-")));
  const builtDir = join(root, "built");
  const crashDir = join(root, "crash");
  const hangDir = join(root, "hang");
  const stubbornDir = join(root, "stubborn");
  const filesPageDir = join(root, "files-page");
  const multiPageDir = join(root, "multi-page");
  const agrtDir = join(root, "agrt-publish");
  await mkdir(join(agrtDir, "dist"), { recursive: true });
  await mkdir(join(multiPageDir, "dist"), { recursive: true });
  await mkdir(join(filesPageDir, "dist"), { recursive: true });
  await mkdir(join(builtDir, "dist"), { recursive: true });
  await writeFile(join(builtDir, "dist/server.js"), FORK);
  await writeFile(join(builtDir, "agent.json"), "{}");
  await mkdir(join(crashDir, "dist"), { recursive: true });
  await writeFile(join(crashDir, "dist/server.js"), CRASH);
  await mkdir(join(hangDir, "dist"), { recursive: true });
  await writeFile(join(hangDir, "dist/server.js"), HANG);
  await writeFile(join(hangDir, "agent.json"), "{}");
  await mkdir(join(stubbornDir, "dist"), { recursive: true });
  await writeFile(join(stubbornDir, "dist/server.js"), STUBBORN);
  await writeFile(join(stubbornDir, "agent.json"), "{}");
  await writeFile(join(filesPageDir, "dist/server.js"), FILES_PAGE);
  await writeFile(join(filesPageDir, "agent.json"), "{}");
  await writeFile(join(multiPageDir, "dist/server.js"), MULTI_PAGE);
  await writeFile(join(multiPageDir, "agent.json"), "{}");
  await writeFile(join(agrtDir, "dist/server.js"), AGRT_PUBLISH);
  await writeFile(join(agrtDir, "agent.json"), "{}");
  afterAll(() => rm(root, { recursive: true, force: true }));

  /** `hold`: answer with one chunk and then never finish (a request still in flight). `noUsage`: finish without a usage chunk (usage unknown). */
  const brokerConfig = { cost: 0.01, requests: 0, hold: false, noUsage: false };
  const broker = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      await req.json();
      brokerConfig.requests++;
      const enc = new TextEncoder();
      const sse = <T>(o: T) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
      const base = {
        id: "c",
        object: "chat.completion.chunk",
        model: "default",
      };
      const hold = brokerConfig.hold;
      const noUsage = brokerConfig.noUsage;
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              sse({
                ...base,
                choices: [
                  { index: 0, delta: { content: "ok" }, finish_reason: null },
                ],
              }),
            );
            if (hold) return;
            c.enqueue(
              sse({
                ...base,
                choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              }),
            );
            if (!noUsage)
              c.enqueue(
                sse({
                  ...base,
                  choices: [],
                  usage: {
                    prompt_tokens: 10,
                    completion_tokens: 2,
                    cost: brokerConfig.cost,
                  },
                }),
              );
            c.enqueue(enc.encode("data: [DONE]\n\n"));
            c.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  afterAll(() => void broker.stop(true));
  const model = {
    completionsUrl: `http://127.0.0.1:${broker.port}/v1/chat/completions`,
    bearer: "broker-secret-0123456789",
  };

  /** A manager whose sessions live under this fixture's folder, unisolated (no PID namespace on a developer machine), with short timeouts. */
  const manager = (options: ForkSessionManagerOptions = {}) =>
    new ForkSessionManager({
      rootDir: sessionsRoot,
      isolation: async () => ({ isolation: "none", reason: "test" }),
      startupTimeoutMs: 8000,
      graceMs: 500,
      turnMs: 10_000,
      ...options,
    });

  /** The first download requires the child bearer. Other routes use the real Portal server. */
  const forkWithFileResponse = async (name: string, response: string) => {
    const dir = join(root, name);
    await mkdir(join(dir, "dist"), { recursive: true });
    await writeFile(
      join(dir, "dist/server.js"),
      FORK.replace(
        "fetch: agent.fetch",
        `fetch: (req) => {
          if (req.method !== "GET" || !new URL(req.url).pathname.endsWith("/samples/kit-0.wav")) return agent.fetch(req);
          if (req.headers.get("authorization") !== "Bearer " + process.env.AGRT_AUTH_TOKEN) return new Response(null, { status: 401 });
          return ${response};
        }`,
      ),
    );
    return dir;
  };

  /** A sink that keeps every custom message and record, as a driving turn would receive them. */
  const collector = () => {
    const customs: { name: string; data: any }[] = [];
    const records: any[] = [];
    const sink: SessionSink = {
      custom: (name, data) => void customs.push({ name, data: data }),
      record: (record) => void records.push(record),
    };
    const states = () =>
      customs
        .filter((c) => c.name === "q.forkSession")
        .map((c) => readJsonText(c.data.state));
    return { sink, customs, records, states };
  };
  const params = (
    budgetUsd = 0.2,
    over: Partial<{ builtDir: string; sourceStamp: string }> = {},
  ) => ({ builtDir, sourceStamp: "stamp-1", budgetUsd, model, ...over });
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (
        error instanceof Error && "code" in error && error.code === "EPERM"
      );
    }
  };
  const waitFor = async (what: string, fn: () => boolean, ms = 8000) => {
    const until = Date.now() + ms;
    while (!fn()) {
      if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
      await Bun.sleep(25);
    }
  };
  /** Await `work` for at most `ms`, failing with what it was waiting for, so a hang fails in seconds instead of at the test timeout. */
  const within = <T>(what: string, work: Promise<T>, ms = 10_000) =>
    boundedWait(what, work, ms);
  /** The directory and pids of a session from its "started" record, and the grandchild the stand-in started. */
  const processesOf = async (records: any[]) => {
    const started = records.find((r) => r.phase === "started");
    const grandchild = Number(
      await readFile(join(started.dir, "grandchild.pid"), "utf8"),
    );
    return {
      dir: readJsonText(started.dir),
      pid: readJsonNumber(started.pid),
      grandchild,
    };
  };
  return {
    root,
    sessionsRoot,
    builtDir,
    crashDir,
    hangDir,
    stubbornDir,
    filesPageDir,
    multiPageDir,
    agrtDir,
    forkWithFileResponse,
    brokerConfig,
    model,
    manager,
    collector,
    params,
    alive,
    waitFor,
    within,
    processesOf,
    exists: existsSync,
  };
}
