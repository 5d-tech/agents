// Shared fixture for the nested fork host tests (fork-test.test.ts, fork-test-stop.test.ts): a temp copy of this bundle with a
// test-only startup hook, a fake upstream broker, and helpers that check processes from outside. Each test file calls
// createForkFixture() itself, so the two files never share a temp folder.

import { afterAll, beforeAll, expect } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { IsolationPlan } from "../src/fork-isolation.ts";
import { type ForkTestResult, runForkTest } from "../src/fork-test.ts";
import { readWire } from "./wire-fixture.ts";

/**
 * These tests check pid tracking from outside: the stand-in writes its grandchild's pid and the test compares it with what the host tracked. Inside a
 * PID namespace (Linux with bwrap or unshare) that pid is the namespace's own (say 6), never the host's, so the comparison fails and a SIGKILL of it
 * would hit an unrelated host process. They run the child directly, as on macOS; the namespace path has its own test in fork-test-stop.test.ts.
 */
export const unisolated = async (): Promise<IsolationPlan> => ({
  isolation: "none",
  reason: "pid tracking tests compare host pids",
});

export interface BrokerConfig {
  usage: boolean;
  /** Provider-reported dollar cost in usage, when set. */
  cost?: number;
  hang?: boolean;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
}

export async function createForkFixture() {
  const BROKER_TOKEN = "broker-secret-0123456789abcdef";
  const OPENROUTER_SENTINEL = "or-secret-fedcba9876543210";
  const root = await mkdtemp(join(tmpdir(), "fork-test-"));
  const forkDir = join(root, "fork");
  const crashDir = join(root, "crash");
  const harness = join(import.meta.dir, "..");

  beforeAll(async () => {
    await mkdir(forkDir, { recursive: true });
    // System cp: Bun 1.4.4's fs.cp hangs on this tree.
    for (const name of [
      "src",
      "prompts",
      "scene",
      "vendor",
      "docs",
      "agent.json",
      "package.json",
    ]) {
      const copy = Bun.spawn([
        "cp",
        "-R",
        join(harness, name),
        join(forkDir, name),
      ]);
      if ((await copy.exited) !== 0) throw new Error(`could not copy ${name}`);
    }
    await symlink(join(harness, "node_modules"), join(forkDir, "node_modules"));
    await writeFile(
      join(forkDir, "src/env-hook.ts"),
      `import { writeFileSync } from "node:fs";
	writeFileSync("env.json", JSON.stringify(process.env));
	const g = Bun.spawn(["sleep", "600"], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
	writeFileSync("grandchild.pid", String(g.pid));
	`,
    );
    const server = join(forkDir, "src/server.ts");
    await writeFile(
      server,
      `import "./env-hook.ts";\n${await readFile(server, "utf8")}`,
    );
    const build = await Bun.build({
      entrypoints: [server],
      outdir: join(forkDir, "dist"),
      target: "bun",
    });
    if (!build.success)
      throw new AggregateError(build.logs, "fork fixture build failed");
    await mkdir(join(crashDir, "dist"), { recursive: true });
    await writeFile(
      join(crashDir, "dist/server.js"),
      `console.error("boom: Run through AEX with Agency authentication"); process.exit(3);\n`,
    );
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  function fakeBroker(config: BrokerConfig) {
    const seen: { auth: string | null; model: unknown; path: string }[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const body = readWire(
          await req.json(),
          z.looseObject({ model: z.string().optional() }),
        );
        seen.push({
          auth: req.headers.get("authorization"),
          model: body.model,
          path: new URL(req.url).pathname,
        });
        if (config.hang) await new Promise<never>(() => {});
        const enc = new TextEncoder();
        const sse = <T>(o: T) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
        const base = {
          id: "chatcmpl-fake",
          object: "chat.completion.chunk",
          model: config.model ?? body.model,
        };
        const payload = {
          prompt_tokens: config.promptTokens ?? 1000,
          completion_tokens: config.completionTokens ?? 500,
        };
        if (config.cost !== undefined)
          Object.assign(payload, { cost: config.cost });
        const usage = payload;
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(
                sse({
                  ...base,
                  choices: [
                    {
                      index: 0,
                      delta: { role: "assistant", content: "" },
                      finish_reason: null,
                    },
                  ],
                }),
              );
              for (const part of ["Hello! ", "Nice to meet you."])
                c.enqueue(
                  sse({
                    ...base,
                    choices: [
                      {
                        index: 0,
                        delta: { content: part },
                        finish_reason: null,
                      },
                    ],
                  }),
                );
              c.enqueue(
                sse({
                  ...base,
                  choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                }),
              );
              if (config.usage) c.enqueue(sse({ ...base, choices: [], usage }));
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
      config,
      url: `http://127.0.0.1:${server.port}/v1/chat/completions`,
      stop: () => server.stop(true),
    };
  }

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
  const gone = async (pid: number) => {
    for (let i = 0; i < 40; i++) {
      if (!alive(pid)) return true;
      await Bun.sleep(50);
    }
    return false;
  };
  const prompt = [
    { text: "Say hello in one sentence.", expect: "A greeting." },
  ];

  async function run(
    config: BrokerConfig,
    overrides: Partial<Parameters<typeof runForkTest>[0]> = {},
  ) {
    const broker = fakeBroker(config);
    await rm(join(forkDir, "env.json"), { force: true });
    await rm(join(forkDir, "grandchild.pid"), { force: true });
    try {
      const result = await runForkTest({
        forkDir,
        prompts: prompt,
        budgetUsd: 5,
        model: { completionsUrl: broker.url, bearer: BROKER_TOKEN },
        isolation: unisolated,
        ...overrides,
      });
      return { result, broker };
    } finally {
      broker.stop();
    }
  }
  const readEnv = async () =>
    readWire(
      JSON.parse(await readFile(join(forkDir, "env.json"), "utf8")),
      z.record(z.string(), z.string()),
    );
  const readGrandchild = async () =>
    Number(await readFile(join(forkDir, "grandchild.pid"), "utf8"));
  const noSurvivors = async (result: ForkTestResult) => {
    const grandchild = await readGrandchild();
    expect(result.child?.survivors).toEqual([]);
    // The grandchild was found by pid tracking (no group is assumed) and is gone, checked with kill(pid,0), not ps.
    expect(result.child?.tracked).toContain(grandchild);
    expect(await gone(grandchild)).toBe(true);
    expect(result.child?.groupGone).toBe(true);
  };
  return {
    BROKER_TOKEN,
    OPENROUTER_SENTINEL,
    root,
    forkDir,
    crashDir,
    harness,
    fakeBroker,
    alive,
    gone,
    prompt,
    run,
    readEnv,
    readGrandchild,
    noSurvivors,
  };
}
