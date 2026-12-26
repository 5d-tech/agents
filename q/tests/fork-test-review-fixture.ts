import { afterAll, expect } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type TurnContext,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { type ForkOptions, ForkWorkspace } from "../src/fork.ts";
import { localRecords } from "../src/local-records.ts";
// Shared fixture for the fork review/test tests (fork-test-review.test.ts, fork-test-deadline.test.ts): a fake broker, a tiny real Portal
// fork, and a ForkWorkspace served by a real agent. Each test file calls createReviewHarness() itself, so the two never share a temp folder or broker.
import { isString } from "../src/runtime-value.ts";
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";
import { type FixtureValue, readWire } from "./wire-fixture.ts";

export async function createReviewHarness() {
  const BEARER = "broker-bearer-SECRET-0123456789";
  const portalIndex = fileURLToPath(
    import.meta.resolve("@portal-protocol/core/v1"),
  );
  const root = await mkdtemp(join(tmpdir(), "fork-review-"));
  afterAll(() => rm(root, { recursive: true, force: true }));

  interface Broker {
    usage: boolean;
    cost: number;
    delayMs: number;
  }
  const brokerConfig: Broker = { usage: true, cost: 0.01, delayMs: 0 };
  const brokerSeen: { auth: string | null }[] = [];
  const broker = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readWire(
        await req.json(),
        z.looseObject({ model: z.string().optional() }),
      );
      brokerSeen.push({ auth: req.headers.get("authorization") });
      if (brokerConfig.delayMs) await Bun.sleep(brokerConfig.delayMs);
      const enc = new TextEncoder();
      const sse = <T>(o: T) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
      const base = {
        id: "c",
        object: "chat.completion.chunk",
        model: body.model,
      };
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              sse({
                ...base,
                choices: [
                  {
                    index: 0,
                    delta: { content: "Hello from the model." },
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
            if (brokerConfig.usage)
              c.enqueue(
                sse({
                  ...base,
                  choices: [],
                  usage: {
                    prompt_tokens: 100,
                    completion_tokens: 20,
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
    bearer: BEARER,
  };

  /** A fork that is a real Portal agent: a scene on its opening turn, then one model request per prompt, answering with what the model said. */
  const FORK_SERVER = `import { createAgentServer } from ${JSON.stringify(portalIndex)};
	const agent = createAgentServer({ name: "Tiny", capabilities: ["scene.v1"], openingPrompt: "start", runTurn: async (ctx) => {
	  if (ctx.turnId === "opening") { ctx.setScene({ sceneId: ctx.newSceneId(), title: "Tiny", html: "<p>tiny scene</p>" }); return { usage: { inputTokens: 0, outputTokens: 0 } }; }
	  const r = await fetch(process.env.TOKENS_URL + "/chat/completions", { method: "POST", headers: { authorization: "Bearer " + process.env.AGRT_AUTH_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ model: "default", stream: true, messages: [] }) });
	  const text = await r.text();
	  ctx.message().text(text.includes("Hello from the model.") ? "Hello from the tiny fork." : "no answer");
	  return { usage: { inputTokens: 0, outputTokens: 0 } };
	} });
	Bun.serve({ hostname: process.env.HOST, port: Number(process.env.PORT), fetch: agent.fetch });
	`;

  /** `history: false` leaves the raw log out of each turn's reply: it nests the previous replies, so a test with many turns would grow it exponentially. */
  async function fixture(
    options: Partial<ForkOptions> = {},
    wrap: (ctx: TurnContext) => TurnContext = (c) => c,
    flags: { history?: boolean } = {},
  ) {
    const dir = await mkdtemp(join(root, "f-"));
    const source = join(dir, "source");
    await mkdir(join(source, "src"), { recursive: true });
    await mkdir(join(source, "tests"));
    await writeFile(
      join(source, "agent.json"),
      JSON.stringify({
        manifestVersion: 1,
        name: "original-q",
        version: "1.0.0",
        entrypoint: "bun dist/server.js",
        protocol: "agentrpc.v1",
        files: ["src/**", "package.json", "bun.lock", "tests/**"],
      }),
    );
    await writeFile(join(source, "src/server.ts"), FORK_SERVER);
    await writeFile(
      join(source, "package.json"),
      JSON.stringify({
        name: "fixture",
        scripts: {
          typecheck: 'bun -e "process.exit(0)"',
          build: "bun build src/server.ts --outdir dist --target bun",
        },
      }),
    );
    await writeFile(
      join(source, "tests/fixture.test.ts"),
      'import {test,expect} from "bun:test";test("x",()=>expect(1).toBe(1));',
    );
    expect(
      await Bun.spawn([process.execPath, "install", "--ignore-scripts"], {
        cwd: source,
        stdout: "ignore",
        stderr: "ignore",
      }).exited,
    ).toBe(0);
    const customs: { name: string; data: unknown }[] = [];
    const snapshots = new Map<string, { history: string; records: string }>();
    let task: (fork: ForkWorkspace, ctx: TurnContext) => Promise<FixtureValue> =
      async () => null;
    const agent = createAgentServer({
      name: "Fork fixture",
      files: { store: new FilesRootStore(join(dir, "files")) },
      runTurn: async (real) => {
        const ctx = wrap(real);
        const sceneId = ctx.newSceneId();
        ctx.setScene({ sceneId, title: "Fixture", html: "<p>fixture</p>" });
        const fork = new ForkWorkspace(ctx, {
          sourceDir: source,
          workerPath: fileURLToPath(
            new URL("../src/child.ts", import.meta.url),
          ),
          sceneId,
          model,
          test: { deadlineMs: 60_000 },
          ...options,
        });
        const originalCustom = ctx.custom.bind(ctx);
        ctx.custom = (
          sceneId: string,
          name: string,
          data: Parameters<TurnContext["custom"]>[2],
        ) => {
          customs.push({ name, data });
          return originalCustom(sceneId, name, data);
        };
        try {
          let reply: { result: FixtureValue } | { error: string };
          try {
            reply = { result: await task(fork, ctx) };
          } catch (error) {
            reply = { error: String(error) };
          }
          // Keep assertion data outside the conversation. Sending its history as
          // a reply would embed the previous copies again on every fixture turn.
          snapshots.set(ctx.turnId, {
            history: flags.history === false ? "" : JSON.stringify(ctx.history),
            records: JSON.stringify(localRecords(ctx.history)),
          });
          ctx.message().text(JSON.stringify(reply));
        } finally {
          await fork.close();
        }
      },
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: agent.fetch,
    });
    // `f.asTrigger(true)` stamps later prompts with the Portal `trigger` sender, as a host-scheduled run would be.
    const stamp = { trigger: false };
    const stamped = Object.assign(
      async (
        url: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        if (stamp.trigger && init?.method === "POST" && isString(init.body)) {
          try {
            const body = JSON.parse(init.body);
            if (body?.payload?.type === "prompt")
              init = {
                ...init,
                body: JSON.stringify({
                  ...body,
                  sender: { kind: "trigger", handle: "schedule" },
                }),
              };
          } catch {}
        }
        return fetch(url, init);
      },
      { preconnect: fetch.preconnect },
    );
    const chat = await new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
      fetch: stamped,
    }).createSession({ platform: "test" });
    await chat.connect();
    return {
      customs,
      asTrigger: (on: boolean) => {
        stamp.trigger = on;
      },
      run: async (fn: typeof task, prompt = "continue") => {
        task = fn;
        const { text, turnEnd } = await chat.promptAndWait(prompt);
        const snapshot = snapshots.get(turnEnd.turnId);
        if (!snapshot) throw Error("Fork fixture did not capture the turn");
        snapshots.delete(turnEnd.turnId);
        const reply = readWire(
          JSON.parse(text),
          z.object({
            result: z
              .any()
              .refine((value) => z.json().safeParse(value).success)
              .optional(),
            error: z.string().optional(),
          }),
        );
        return { ...reply, ...snapshot };
      },
      close: async () => {
        await chat.close();
        server.stop(true);
      },
    };
  }
  const named = async (f: Awaited<ReturnType<typeof fixture>>) => {
    await f.run(async (w, ctx) => {
      await w.call({ action: "start", name: "Tiny fork" }, ctx.signal);
      return null;
    });
  };
  const change = [{ text: "Say a different thing.", expect: "Some answer." }];
  return {
    BEARER,
    root,
    brokerConfig,
    brokerSeen,
    model,
    fixture,
    named,
    change,
  };
}
