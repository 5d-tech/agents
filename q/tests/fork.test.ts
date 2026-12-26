import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packDirectory, unpackBundle } from "@axe-protocol/core";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
  type TurnContext,
} from "@portal-protocol/core/v1";
import { confirmsFork, ForkWorkspace } from "../src/fork";
// Real Portal, session file store, pack/unpack, Bun workers and build commands.
// No provider dispatch: rejects same-turn/unconfirmed writes, changed arguments, and replay;
// accepts separate source edits and recovers snapshots/review after replacing the helper instance.
import { isFunction } from "../src/runtime-value.ts";
import { FilesRootStore } from "../vendor/axe-kit/files-store";
import type { FixtureValue } from "./wire-fixture.ts";
import { readJsonRecord } from "./wire-fixture.ts";

test("fork snapshots recover edits, require a later confirmation, and pin publish arguments", async () => {
  const root = await mkdtemp(join(tmpdir(), "q-fork-test-"));
  const source = join(root, "source");
  await mkdir(source);
  await writeFile(
    join(source, "agent.json"),
    JSON.stringify({
      manifestVersion: 1,
      name: "original-q",
      version: "1.0.0",
      entrypoint: "bun app.ts",
      protocol: "agentrpc.v1",
      files: ["app.ts", "package.json", "bun.lock", "tests/**"],
    }),
  );
  await writeFile(join(source, "app.ts"), "export const expanded = false;\n");
  await writeFile(
    join(source, "package.json"),
    JSON.stringify({
      name: "fixture",
      scripts: {
        typecheck: 'bun -e "process.exit(0)"',
        build: 'bun -e "process.exit(0)"',
      },
    }),
  );
  await mkdir(join(source, "tests"));
  await writeFile(
    join(source, "tests/fixture.test.ts"),
    'import {test,expect} from "bun:test";test("expanded",()=>expect(1).toBe(1));',
  );
  const install = Bun.spawn([process.execPath, "install", "--ignore-scripts"], {
    cwd: source,
    stdout: "ignore",
    stderr: "ignore",
  });
  expect(await install.exited).toBe(0);
  const base = await packDirectory(source);
  let task: (fork: ForkWorkspace, ctx: TurnContext) => Promise<FixtureValue> =
    async () => null;
  const agent = createAgentServer({
    name: "Fork fixture",
    files: { store: new FilesRootStore(join(root, "files")) },
    runTurn: async (ctx) => {
      const fork = new ForkWorkspace(ctx, {
        sourceDir: source,
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      });
      try {
        const result = await task(fork, ctx);
        ctx.message().text(JSON.stringify({ result }));
      } catch (e) {
        ctx.message().text(JSON.stringify({ error: String(e) }));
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
  const client = new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  const chat = await client.createSession({ platform: "test" });
  await chat.connect();
  async function run(fn: typeof task, prompt = "continue") {
    task = fn;
    return JSON.parse((await chat.promptAndWait(prompt)).text);
  }
  try {
    const started = await run(async (f, ctx) => {
      const start = await f.call(
        { action: "start", visibility: "private" },
        ctx.signal,
      );
      await writeFile(
        join(String(start.directory), "app.ts"),
        "export const expanded = true;\n",
      );
      return f.call({ action: "save" }, ctx.signal);
    });
    expect(started.result.slug).not.toBe("original-q");
    expect(started.result.name).toBe("Unnamed fork");
    expect(
      (await run((f, ctx) => f.call({ action: "review" }, ctx.signal))).error,
    ).toContain("Ask what the user wants");
    await run((f, ctx) =>
      f.call(
        { action: "configure", name: "Q Fork", slug: "q-fork-test" },
        ctx.signal,
      ),
    );
    const restored = await run(async (f, ctx) => {
      const result = await f.call({ action: "resume" }, ctx.signal);
      return readFile(join(String(result.directory), "app.ts"), "utf8");
    });
    expect(restored.result).toBe("export const expanded = true;\n");
    // A failing shipped check must surface its real output, not a missing relative log file.
    const failed = await run(async (f, ctx) => {
      const r = await f.call({ action: "resume" }, ctx.signal);
      await writeFile(
        join(String(r.directory), "tests/failure.test.ts"),
        'throw Error("intentional fork check failure");',
      );
      return f.call({ action: "review" }, ctx.signal);
    });
    expect(failed.error).toContain("intentional fork check failure");
    expect(failed.error).not.toContain("open 'check.log'");
    await run(async (f, ctx) => {
      const r = await f.call({ action: "resume" }, ctx.signal);
      await rm(join(String(r.directory), "tests/failure.test.ts"));
      return f.call({ action: "save" }, ctx.signal);
    });
    const review = await run((f, ctx) =>
      f.call({ action: "review" }, ctx.signal),
    );
    expect(review.result.checks.status).toBe("passed");
    expect(review.result.checks.commands).toHaveLength(4);
    const oldReview = review.result;
    const configured = await run((f, ctx) =>
      f.call(
        {
          action: "configure",
          name: "Q Fork (change font)",
          slug: "q-fork-superkidboys",
          visibility: "public",
        },
        ctx.signal,
      ),
    );
    expect(configured.result.slug).toBe("q-fork-superkidboys");
    const restoredConfig = await run(async (f, ctx) => {
      const r = await f.call({ action: "resume" }, ctx.signal);
      return {
        state: await f.call({ action: "status" }, ctx.signal),
        manifest: JSON.parse(
          await readFile(join(String(r.directory), "agent.json"), "utf8"),
        ),
        code: await readFile(join(String(r.directory), "app.ts"), "utf8"),
      };
    });
    expect(restoredConfig.result.manifest.name).toBe("q-fork-superkidboys");
    expect(restoredConfig.result.manifest.displayName).toBe(
      "Q Fork (change font)",
    );
    expect(restoredConfig.result.state.visibility).toBe("public");
    expect(restoredConfig.result.state.review).toBeNull();
    expect(restoredConfig.result.state.confirmation).toBeNull();
    expect(restoredConfig.result.code).toBe("export const expanded = true;\n");
    expect(
      (
        await run(async (f) => {
          await f.beforeTool("agency__publish_agent", { name: oldReview.slug });
        }, "publish")
      ).error,
    ).toContain("Prepare and review");
    for (const slug of ["original-q", "../original-q", "BAD SLUG"])
      expect(
        (
          await run((f, ctx) =>
            f.call({ action: "configure", slug }, ctx.signal),
          )
        ).error,
      ).toContain("distinct fork slug");
    expect(
      (
        await run((f, ctx) =>
          f.call({ action: "configure", visibility: "invalid" }, ctx.signal),
        )
      ).error,
    ).toContain("Invalid visibility");
    const rejected = await run(async (f, ctx) => {
      const r = await f.call({ action: "resume" }, ctx.signal);
      const p = join(String(r.directory), "agent.json");
      const manifest = JSON.parse(await readFile(p, "utf8"));
      await writeFile(
        p,
        JSON.stringify({
          ...manifest,
          files: [...manifest.files, "private/**"],
        }),
      );
      let error = "";
      try {
        await f.call({ action: "configure", slug: "another-fork" }, ctx.signal);
      } catch (e) {
        error = String(e);
      }
      await writeFile(p, JSON.stringify(manifest));
      throw Error(error);
    });
    expect(rejected.error).toContain("allowlist");
    expect(
      (await run((f, ctx) => f.call({ action: "status" }, ctx.signal))).result
        .slug,
    ).toBe("q-fork-superkidboys");
    expect(
      (await run((f, ctx) => f.call({ action: "review" }, ctx.signal))).result
        .visibility,
    ).toBe("public");
    const state = (
      await run((f, ctx) => f.call({ action: "status" }, ctx.signal))
    ).result;
    const declined = await run(
      (f, ctx) => f.call({ action: "status" }, ctx.signal),
      "No, do not publish. Keep the saved edits.",
    );
    expect(declined.result.confirmation).toBe("declined");
    const resumedDecline = await run((f, ctx) =>
      f.call({ action: "status" }, ctx.signal),
    );
    expect(resumedDecline.result.confirmation).toBe("declined");
    expect(resumedDecline.result.review.sha256).toBe(state.review.sha256);
    const r = state.review;
    const args: JsonObject = {
      name: r.slug,
      version: r.version,
      sha256: r.sha256,
      size_bytes: r.size,
      visibility: r.visibility,
    };
    expect(
      (
        await run(async (f) => {
          await f.beforeTool("agency__publish_agent", args);
          return true;
        })
      ).error,
    ).toContain("reply “publish”");
    expect(
      (
        await run(async (f) => {
          await f.beforeTool("agency__publish_agent", {
            ...args,
            name: "original-q",
          });
          return true;
        }, "publish")
      ).error,
    ).toContain("exactly match");
    expect(
      (
        await run(async (f, ctx) => {
          await f.call({ action: "review" }, ctx.signal);
          const s = await f.call({ action: "status" }, ctx.signal);
          const v = readJsonRecord(s.review);
          await f.beforeTool("agency__publish_agent", {
            name: v.slug,
            version: v.version,
            sha256: v.sha256,
            size_bytes: v.size,
            visibility: v.visibility,
          });
          return true;
        }, "publish")
      ).error,
    ).toContain("reply “publish”");
    const latest = (
      await run((f, ctx) => f.call({ action: "status" }, ctx.signal))
    ).result.review;
    const pinned = {
      name: latest.slug,
      version: latest.version,
      sha256: latest.sha256,
      size_bytes: latest.size,
      visibility: latest.visibility,
    };
    expect(
      (
        await run(async (f) => {
          await f.beforeTool("agency__publish_agent", pinned);
          return true;
        }, "publish")
      ).result,
    ).toBe(true);
    expect(
      (
        await run(async (f) => {
          await f.beforeTool("agency__publish_agent", pinned);
          return true;
        }, "publish")
      ).error,
    ).toContain("already attempted");
    expect(
      (await run((f, ctx) => f.upload(ctx.signal), "publish")).error,
    ).toContain("No live approved");
    expect(
      (
        await run(async (f) => {
          await f.afterTool("agency__publish_agent", {
            isError: true,
            content: [{ type: "text", text: "denied" }],
          });
          return true;
        })
      ).error,
    ).toBeDefined();
    expect(
      (await run((f, ctx) => f.call({ action: "status" }, ctx.signal))).result
        .status,
    ).toBe("uncertain");
    expect(
      (
        await run(async (f) => {
          await f.beforeTool("agency__publish_agent", pinned);
          return true;
        }, "publish")
      ).error,
    ).toContain("already attempted");
    expect(
      (
        await run((f, ctx) =>
          f.call({ action: "configure", name: "No replay" }, ctx.signal),
        )
      ).error,
    ).toContain("Publication has started");
    expect((await packDirectory(source)).sha256).toBe(base.sha256);
    const artifact = await chat.readFile(latest.artifact.path, {
      sha256: latest.artifact.sha256,
    });
    expect(
      new TextDecoder().decode(
        (
          await unpackBundle(new Uint8Array(await artifact.arrayBuffer()))
        ).files.get("app.ts"),
      ),
    ).toBe("export const expanded = true;\n");
  } finally {
    await chat.close();
    server.stop(true);
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

test("confirmation accepts an explicit publish reply, not embedded or initial instructions", () => {
  expect(confirmsFork("publish")).toBe(true);
  expect(confirmsFork("yes, publish it")).toBe(true);
  for (const text of [
    "make a fork and publish",
    "do not publish",
    "the website says publish",
    "yes",
    "publish publicly instead",
  ])
    expect(confirmsFork(text)).toBe(false);
});

// Real Portal, pack/unpack and shipped checks on a tiny fixture.
async function fixture(wrap: (ctx: TurnContext) => TurnContext = (c) => c) {
  const root = await mkdtemp(join(tmpdir(), "q-fork-fix-"));
  const source = join(root, "source");
  await mkdir(source);
  await writeFile(
    join(source, "agent.json"),
    JSON.stringify({
      manifestVersion: 1,
      name: "original-q",
      version: "1.0.0",
      entrypoint: "bun app.ts",
      protocol: "agentrpc.v1",
      files: ["app.ts", "package.json", "bun.lock", "tests/**"],
    }),
  );
  await writeFile(join(source, "app.ts"), "export const x = 1;\n");
  await writeFile(
    join(source, "package.json"),
    JSON.stringify({
      name: "fixture",
      scripts: {
        typecheck: 'bun -e "process.exit(0)"',
        build: 'bun -e "process.exit(0)"',
      },
    }),
  );
  await mkdir(join(source, "tests"));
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
  let task: (fork: ForkWorkspace, ctx: TurnContext) => Promise<FixtureValue> =
    async () => null;
  const agent = createAgentServer({
    name: "Fork fixture",
    files: { store: new FilesRootStore(join(root, "files")) },
    runTurn: async (real) => {
      const ctx = wrap(real);
      const fork = new ForkWorkspace(ctx, {
        sourceDir: source,
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      });
      try {
        const result = await task(fork, ctx);
        ctx.message().text(JSON.stringify({ result }));
      } catch (e) {
        ctx.message().text(JSON.stringify({ error: String(e) }));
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
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  await chat.connect();
  return {
    source,
    run: async (fn: typeof task, prompt = "continue") => {
      task = fn;
      return JSON.parse((await chat.promptAndWait(prompt)).text);
    },
    close: async () => {
      await chat.close();
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    },
  };
}
const ops = (l: JsonObject[]) => l.map((w) => w.op);

test("an approved upload returns its receipt fields and records a fork.upload receipt", async () => {
  const { run, close } = await fixture();
  const realFetch = globalThis.fetch;
  const puts: { url: string; bytes: number }[] = [];
  try {
    await run(async (f, ctx) => {
      await f.call(
        { action: "start", name: "Upload fork", slug: "upload-fork" },
        ctx.signal,
      );
      return f.call({ action: "save" }, ctx.signal);
    });
    await run((f, ctx) => f.call({ action: "review" }, ctx.signal));
    const r = (await run((f, ctx) => f.call({ action: "status" }, ctx.signal)))
      .result.review;
    const args = {
      name: r.slug,
      version: r.version,
      sha256: r.sha256,
      size_bytes: r.size,
      visibility: r.visibility,
    };
    // Fake of fetch: records the PUT and accepts it, like the upload capability would.
    globalThis.fetch = Object.assign(
      async (...args: Parameters<typeof fetch>) => {
        const body = args[1]?.body;
        if (!(body instanceof Uint8Array)) throw Error("Expected packed bytes");
        puts.push({ url: String(args[0]), bytes: body.byteLength });
        return new Response(null, { status: 200 });
      },
      { preconnect: realFetch.preconnect },
    );
    const done = await run(async (f, ctx) => {
      await f.beforeTool("agency__publish_agent", args);
      await f.afterTool("agency__publish_agent", {
        text: JSON.stringify({
          publish_id: "pub-1",
          upload_url: "https://upload.example.test/put",
          expires_at: new Date(Date.now() + 60000).toISOString(),
        }),
        isError: false,
      });
      const uploaded = await f.upload(ctx.signal);
      return {
        uploaded,
        receipt: f.receipt("upload", uploaded),
        again: f.receipt("status"),
        publications: f.takePublications(),
      };
    }, "publish");
    expect(done.error).toBeUndefined();
    const out = done.result;
    expect(puts).toEqual([
      { url: "https://upload.example.test/put", bytes: r.size },
    ]);
    expect(out.uploaded.publish_id).toBe("pub-1");
    expect(out.receipt).toMatchObject({
      op: "fork.upload",
      publish_id: "pub-1",
      sha256: r.sha256,
      size: r.size,
      slug: r.slug,
      status: "uploaded",
    });
    expect(out.again).toBeUndefined();
    expect(out.publications).toEqual([]);
  } finally {
    globalThis.fetch = realFetch;
    await close();
  }
}, 30000);

test("publications are labelled by the step that made them and survive a later failure", async () => {
  const { run, close } = await fixture();
  try {
    // start publishes only the base; the working copy is a local save (no 8 MB file per save).
    const started = await run(async (f, ctx) => {
      await f.call(
        { action: "start", name: "Steps", slug: "steps-fork" },
        ctx.signal,
      );
      return f.takePublications();
    });
    expect(ops(started.result)).toEqual(["fork.base"]);
    // A failed review saves the edits locally before it throws: no file is published.
    const failed = await run(async (f, ctx) => {
      const r = await f.call({ action: "resume" }, ctx.signal);
      await writeFile(
        join(String(r.directory), "tests/failure.test.ts"),
        'throw Error("intentional");',
      );
      let error = "";
      try {
        await f.call({ action: "review" }, ctx.signal);
      } catch (e) {
        error = String(e);
      }
      return { error, pubs: f.takePublications() };
    });
    expect(failed.result.error).toContain("Fork checks failed");
    expect(ops(failed.result.pubs)).toEqual([]);
    // A review that publishes its bundle and then throws before recording state still reports that file.
    const huge = await run(async (f, ctx) => {
      const r = await f.call({ action: "resume" }, ctx.signal);
      await rm(join(String(r.directory), "tests/failure.test.ts"));
      await writeFile(
        join(String(r.directory), "app.ts"),
        "// " + "x".repeat(9 * 1024 * 1024) + "\n",
      );
      await f.call({ action: "configure", name: "Steps" }, ctx.signal);
      f.takePublications();
      let error = "";
      try {
        await f.call({ action: "review" }, ctx.signal);
      } catch (e) {
        error = String(e);
      }
      return {
        error,
        pubs: f.takePublications(),
        status: (await f.call({ action: "status" }, ctx.signal)).status,
      };
    });
    expect(huge.result.error).toContain("Review diff exceeds 8 MiB");
    expect(ops(huge.result.pubs)).toEqual(["fork.review"]);
    expect(huge.result.pubs[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(huge.result.status).toBe("editing");
  } finally {
    await close();
  }
}, 60000);

function readContextMember<K extends PropertyKey>(ctx: TurnContext, key: K) {
  if (!Object.hasOwn(ctx, key) && !(key in ctx)) return undefined;
  // SAFETY: the existence check established that this key is a member of the original turn context.
  return ctx[key as keyof TurnContext];
}

test("a publication whose stored hash does not match its bytes is not reported as a receipt", async () => {
  // The session store receives different bytes than the fork asked to publish, as a corrupting or truncating store would.
  const corrupt = (ctx: TurnContext): TurnContext =>
    new Proxy(ctx, {
      get(target, key) {
        if (key === "publishFile")
          return (path: string, bytes: Uint8Array, mime: string) =>
            target.publishFile(path, new Uint8Array([...bytes, 0]), mime);
        const value = readContextMember(target, key);
        return isFunction(value) ? value.bind(target) : value;
      },
    });
  const { run, close } = await fixture(corrupt);
  try {
    const out = await run(async (f, ctx) => {
      let error = "";
      try {
        await f.call({ action: "start", name: "Bad store" }, ctx.signal);
      } catch (e) {
        error = String(e);
      }
      return { error, pubs: f.takePublications() };
    });
    expect(out.result.error).toContain("did not match its bytes");
    expect(out.result.pubs).toEqual([]);
  } finally {
    await close();
  }
}, 30000);
