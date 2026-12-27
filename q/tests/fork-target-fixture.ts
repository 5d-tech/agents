import { fileURLToPath } from "node:url";
// A non-Q agent bundle for the third-party tests: a self-contained Portal agent (built with its portal SDK bundled in, so it runs from an
// empty sandbox), a packed agent.json, a stand-in `bwrap` for machines without one, and a fake model upstream that records what it receives.

import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonObject } from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  detectThirdPartyIsolation,
  realThirdPartyDeps,
  type ThirdPartyPlan,
} from "../src/fork-isolation.ts";
import { sharedScratch } from "../src/scratch.ts";
import { readWire } from "./wire-fixture.ts";

/** The real third-party sandbox on this machine, or none. `Q_THIRD_PARTY_TOOL=unshare` hides bwrap so the unshare profile is the one under test. */
export async function realPlan(): Promise<ThirdPartyPlan> {
  const probe = sharedScratch().lease("q-probe", "job");
  try {
    const deps = realThirdPartyDeps(probe.dir);
    if (process.env.Q_THIRD_PARTY_TOOL === "unshare")
      deps.which = (name) => (name === "bwrap" ? null : Bun.which(name));
    return await detectThirdPartyIsolation(deps);
  } finally {
    await probe.release();
  }
}

const portalIndex = fileURLToPath(
  import.meta.resolve("@portal-protocol/core/v1"),
);

/** The agent: answers `read:<path>`, `ls:<path>`, `net:<host>:<port>`, `model:<alias>`, `env` with one line, so a test can see what the sandbox allows. */
const AGENT = `import { createAgentServer } from ${JSON.stringify(portalIndex)};
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import net from "node:net";
const zero = { usage: { inputTokens: 0, outputTokens: 0 } };
const tryNet = (host, port) => new Promise((resolve) => { const s = net.connect({ host, port: Number(port), timeout: 1500 }); s.on("connect", () => { s.destroy(); resolve("NET_OK"); }); s.on("timeout", () => { s.destroy(); resolve("NET_FAIL:timeout"); }); s.on("error", (e) => resolve("NET_FAIL:" + e.code)); });
const agent = createAgentServer({ name: "Foreign", capabilities: ["scene.v1"], openingPrompt: "start",
  runTurn: async (ctx) => {
    if (ctx.turnId === "opening") { ctx.setScene({ sceneId: ctx.newSceneId(), title: "Foreign", html: "<p>foreign agent</p>" }); return zero; }
    const text = ctx.prompt.map((b) => b.text ?? "").join("");
    const [cmd, ...rest] = text.split(":"); const arg = rest.join(":");
    let out;
    try {
      if (cmd === "read") out = "READ_OK:" + readFileSync(arg, "utf8").slice(0, 80);
      else if (cmd === "ls") out = "LS:" + readdirSync(arg).join(",");
      else if (cmd === "write") { writeFileSync(arg, "x"); out = "WRITE_OK"; }
      else if (cmd === "net") { const [h, p] = arg.split(/:(?=[^:]*$)/); out = await tryNet(h, p); }
      else if (cmd === "tool") {
        const r = await fetch(process.env.RT_URL + "/mcp", { method: "POST", headers: { authorization: "Bearer " + process.env.AGRT_AUTH_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: arg, arguments: {} } }) });
        const body = await r.json(); out = "TOOL:" + (body.result?.isError ? "refused" : "ok");
      }
      else if (cmd === "env") out = "ENV:" + Object.keys(process.env).sort().join(",");
      else if (cmd === "model") {
        const r = await fetch(process.env.TOKENS_URL + "/chat/completions", { signal: ctx.signal, method: "POST", headers: { authorization: "Bearer " + process.env.AGRT_AUTH_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ model: arg, stream: true, max_tokens: 256, messages: [{ role: "user", content: "hi" }] }) });
        await r.text(); out = "MODEL:" + r.status;
      } else if (cmd === "info") {
        const r = await fetch(process.env.RT_URL + "/mcp", { method: "POST", headers: { authorization: "Bearer " + process.env.AGRT_AUTH_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "rt://info" } }) });
        const body = await r.json(); out = "INFO:" + Object.keys(JSON.parse(body.result.contents[0].text).config.models).join(",");
      } else out = "ECHO:" + text;
    } catch (e) { out = (cmd === "read" ? "READ_FAIL:" : cmd === "write" ? "WRITE_FAIL:" : cmd === "ls" ? "LS_FAIL:" : "ERR:") + (e.code ?? e.message); }
    ctx.message().text(out);
    return zero;
  },
});
Bun.serve({ hostname: process.env.HOST, port: Number(process.env.PORT), fetch: agent.fetch });
`;

export interface ForeignManifest {
  name?: string;
  protocol?: string;
  network?: string | string[];
  entrypoint?: string;
  setup?: string;
  models?: Record<string, { recommended?: string[]; type?: string }>;
  /** Extra runtime requests, e.g. `{ mcp: { agency: { type: "http", url: "http://localhost:3000/mcp", required: true } }, web: ["search"] }`. */
  runtime?: JsonObject;
  displayName?: string;
  version?: string;
  /** Extra files, by path inside the bundle. */
  files?: Record<string, string>;
  /** The manifest's `files` allowlist (needed to fork a bundle). */
  allowlist?: string[];
}

export async function createTargetFixture() {
  const root = await mkdtemp(join(tmpdir(), "fork-target-"));
  const srcAgent = join(root, "agent-src");
  await mkdir(srcAgent, { recursive: true });
  await writeFile(join(srcAgent, "agent.ts"), AGENT);
  const built = await Bun.build({
    entrypoints: [join(srcAgent, "agent.ts")],
    outdir: join(root, "agent-dist"),
    target: "bun",
    naming: "agent.js",
  });
  if (!built.success)
    throw new AggregateError(built.logs, "foreign agent build failed");

  /** Write an unpacked, packed-style bundle directory and return it. */
  async function bundle(
    name: string,
    over: ForeignManifest = {},
  ): Promise<string> {
    const dir = join(root, `bundle-${name}`);
    await rm(dir, { recursive: true, force: true });
    await mkdir(join(dir, "dist"), { recursive: true });
    await Bun.write(
      join(dir, "dist/agent.js"),
      Bun.file(join(root, "agent-dist/agent.js")),
    );
    const payload = {
      name: over.name ?? "foreign",
      version: over.version ?? "1.0.0",
      manifestVersion: 1,
    };
    if (over.displayName)
      Object.assign(payload, { displayName: over.displayName });
    Object.assign(payload, {
      runtime: {
        model: over.models ?? {
          default: { recommended: ["anthropic/claude-sonnet-5.5"] },
          fast: { recommended: ["anthropic/claude-haiku-5.5"] },
        },
        memory: ["owned"],
        ...(over.runtime ?? {}),
      },
      network: over.network ?? "none",
      entrypoint: over.entrypoint ?? "bun dist/agent.js",
    });
    if (over.setup) Object.assign(payload, { setup: over.setup });
    Object.assign(payload, { protocol: over.protocol ?? "agentrpc.v1" });
    if (over.allowlist) Object.assign(payload, { files: over.allowlist });
    const manifest = payload;
    await writeFile(join(dir, "agent.json"), JSON.stringify(manifest));
    for (const [path, text] of Object.entries(over.files ?? {})) {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    return dir;
  }

  /** Stands in for bwrap where none works: drops its own options and runs the command after `--`. It hides nothing and cuts nothing. */
  async function standInBwrap(): Promise<string> {
    const bin = join(root, "standin-bwrap");
    await writeFile(
      bin,
      `#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n`,
    );
    await chmod(bin, 0o755);
    return bin;
  }

  /** The real third-party sandbox when this machine has one; otherwise the stand-in. `real` says which. */
  async function sandbox(): Promise<{
    plan: () => Promise<ThirdPartyPlan>;
    real: boolean;
  }> {
    const found = await realPlan();
    if (found.isolation === "namespace")
      return { plan: async () => found, real: true };
    const path = await standInBwrap();
    return {
      plan: async () => ({
        isolation: "namespace",
        tool: "bwrap",
        path,
        unprivileged: true,
        canCutNetwork: true,
        profile: "third-party",
      }),
      real: false,
    };
  }

  /** A fake model upstream: records each request body and answers with a streamed reply and usage (no cost field). */
  function fakeUpstream(
    usage = { prompt_tokens: 1000, completion_tokens: 20 },
  ) {
    const seen: { model?: string; max_tokens?: number }[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const body = readWire(
          await req.json(),
          z.looseObject({
            model: z.string().optional(),
            max_tokens: z.number().optional(),
          }),
        );
        seen.push({ model: body.model, max_tokens: body.max_tokens });
        const enc = new TextEncoder();
        const sse = <T>(o: T) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
        const base = {
          id: "x",
          object: "chat.completion.chunk",
          model: "claude-sonnet-5-5",
        };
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
              c.enqueue(
                sse({
                  ...base,
                  choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                }),
              );
              c.enqueue(sse({ ...base, choices: [], usage }));
              c.enqueue(enc.encode("data: [DONE]\n\n"));
              c.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    return {
      seen,
      url: `http://127.0.0.1:${server.port}/chat/completions`,
      stop: () => server.stop(true),
    };
  }

  return {
    root,
    bundle,
    sandbox,
    fakeUpstream,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

import {
  prepareTargetDir,
  readTargetManifest,
  type TargetLaunch,
} from "../src/fork-target.ts";
import { ForkHost, type ForkHostOptions } from "../src/fork-test.ts";

/** Start a target the way the product will: copy the bundle, read its packed manifest, launch in the sandbox, connect. */
export async function startTarget(
  fx: Awaited<ReturnType<typeof createTargetFixture>>,
  bundleDir: string,
  upstreamUrl: string,
  over: {
    budgetUsd?: number;
    plan?: () => Promise<ThirdPartyPlan>;
    patch?: (t: TargetLaunch) => TargetLaunch;
  } = {},
) {
  const testDir = join(fx.root, `run-${Math.random().toString(36).slice(2)}`);
  await prepareTargetDir({ dir: bundleDir }, testDir);
  const read = readTargetManifest(testDir);
  let target: TargetLaunch = {
    argv: read.argv,
    setupArgv: read.setupArgv,
    network: read.network,
    models: read.models,
  };
  if (over.patch) target = over.patch(target);
  const sandbox = over.plan
    ? { plan: over.plan, real: false }
    : await fx.sandbox();
  const halts: string[] = [];
  const options: ForkHostOptions = {
    forkDir: testDir,
    budgetUsd: over.budgetUsd ?? 5,
    model: { completionsUrl: upstreamUrl, bearer: "b" },
    target,
    targetIsolation: sandbox.plan,
    startupTimeoutMs: 15_000,
    onHalt: (r) => halts.push(r),
  };
  const host = ForkHost.create(options);
  const ask = async (text: string): Promise<string> => {
    const session = host.session!;
    const gen = session.prompt(text, { turnId: session.newTurnId() });
    for (;;) {
      const next = await gen.next();
      if (next.done)
        return (
          readWire(next.value, z.looseObject({ text: z.string().optional() }))
            .text ?? ""
        );
    }
  };
  return {
    host,
    testDir,
    ask,
    halts,
    real: sandbox.real,
    launch: async () => {
      await host.launch();
      await host.connect(() => false);
    },
  };
}
