// A fork of Q is reviewed by its install, tests, typecheck and build. In a chat sandbox they take longer than one 180 s code execution, so the checks are a job of the
// session manager: `review` waits what its call can spare and returns pending, and the next `review` collects them. Real Portal, pack/unpack, workers and a real manager;
// the checks themselves are tiny real commands that wait on a gate file, so no test sleeps for a long time.
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  createAgentServer,
  type TurnContext,
} from "@portal-protocol/core/v1";
import {
  checkFailureDigest,
  ForkWorkspace,
  REVIEW_CHECK_COMMANDS,
} from "../src/fork";
import { ForkSessionManager } from "../src/fork-session";
import { reviewCheckCommands } from "../src/review-workers";
import { FilesRootStore } from "../vendor/axe-kit/files-store";
import type { FixtureValue } from "./wire-fixture.ts";

type Task = (fork: ForkWorkspace, ctx: TurnContext) => Promise<FixtureValue>;
async function fixture(reviewChecks?: {
  commands: string[][];
  limitMs?: number;
}) {
  const root = await mkdtemp(join(tmpdir(), "q-review-checks-"));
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
  const sessions = new ForkSessionManager();
  let task: Task = async () => null;
  const agent = createAgentServer({
    name: "Review checks fixture",
    files: { store: new FilesRootStore(join(root, "files")) },
    runTurn: async (ctx) => {
      const fork = new ForkWorkspace(
        ctx,
        (() => {
          const payload = {
            sourceDir: source,
            sessions,
            workerPath: fileURLToPath(
              new URL("../src/child.ts", import.meta.url),
            ),
          };
          if (reviewChecks) Object.assign(payload, { reviewChecks });
          return payload;
        })(),
      );
      try {
        ctx.message().text(JSON.stringify({ result: await task(fork, ctx) }));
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
    root,
    run: async (fn: Task) => {
      task = fn;
      return JSON.parse((await chat.promptAndWait("continue")).text);
    },
    close: async () => {
      await sessions.stopChecks();
      await chat.close();
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    },
  };
}
/** A review call whose own run has one second to spare after the test margin (30 s; skipTest drops the test's own minimum): the checks must outlive it. */
const short = (f: ForkWorkspace, ctx: TurnContext, args: JsonObject) =>
  f.call({ action: "review", skipTest: true, ...args }, ctx.signal, {
    deadlineAt: Date.now() + 31_000,
  });
const whole = (f: ForkWorkspace, ctx: TurnContext, args: JsonObject = {}) =>
  f.call({ action: "review", skipTest: true, ...args }, ctx.signal);
const start = (f: ForkWorkspace, ctx: TurnContext) =>
  f.call({ action: "start", name: "Q Fork" }, ctx.signal);

test("the plan runs the same suite and time limit as the package script, with up to five workers when memory allows", async () => {
  // The workers follow this machine's memory (a 1 GiB guest gets 1; a hosted chat lost tests to the OOM killer at 5).
  expect(REVIEW_CHECK_COMMANDS.map((c) => c.join(" "))).toEqual(
    reviewCheckCommands().map((c) => c.join(" ")),
  );
  const roomy = reviewCheckCommands(8 * 1024 ** 3).map((c) => c.join(" "));
  expect(roomy).toEqual([
    "bun install --frozen-lockfile --ignore-scripts",
    "bun test tests --parallel=5 --timeout=30000",
    "bun run typecheck",
    "bun run build",
  ]);
  expect(reviewCheckCommands(1024 ** 3)[1]).toContain("--parallel=1");
  // The developer command builds the scene before running the same tests serially.
  const pkg = await Bun.file(
    new URL("../package.json", import.meta.url),
  ).json();
  expect(pkg.scripts.test).toBe(
    "bun scripts/build-scene.ts && " + roomy[1]?.replace(" --parallel=5", ""),
  );
});

test("a review whose checks outlive one execution returns pending, then collects the same run and records it", async () => {
  const root0 = await mkdtemp(join(tmpdir(), "q-review-gate-"));
  const gate = join(root0, "gate"),
    counter = join(root0, "runs");
  const command = [
    "bun",
    "-e",
    `require("fs").appendFileSync(${JSON.stringify(counter)},"x");while(!require("fs").existsSync(${JSON.stringify(gate)}))await Bun.sleep(20)`,
  ];
  const f = await fixture({ commands: [command] });
  try {
    await f.run(start);
    const first = await f.run((fork, ctx) => short(fork, ctx, {}));
    // Not recorded, not "passed": the checks are still running and say so.
    expect(first.error).toBeUndefined();
    expect(first.result.pending).toBe(true);
    expect(first.result.checks.state).toBe("running");
    expect(first.result.reviewId).toBeUndefined();
    expect(first.result.next).toContain("review");
    expect(
      (await f.run((fork, ctx) => fork.call({ action: "status" }, ctx.signal)))
        .result.review,
    ).toBeNull();
    await writeFile(gate, "open");
    const second = await f.run((fork, ctx) => whole(fork, ctx));
    expect(second.error).toBeUndefined();
    expect(second.result.checks).toMatchObject({
      status: "passed",
      reused: true,
    });
    expect(second.result.reviewId).toBeDefined();
    // One run served both calls.
    expect(await readFile(counter, "utf8")).toBe("x");
    expect(
      (await f.run((fork, ctx) => fork.call({ action: "status" }, ctx.signal)))
        .result.status,
    ).toBe("reviewed");
  } finally {
    await f.close();
    await rm(root0, { recursive: true, force: true });
  }
}, 60000);

test("a failed check is delivered once and never reused: the next review runs the checks again", async () => {
  const root0 = await mkdtemp(join(tmpdir(), "q-review-fail-"));
  const ok = join(root0, "ok"),
    counter = join(root0, "runs");
  const command = [
    "bun",
    "-e",
    `require("fs").appendFileSync(${JSON.stringify(counter)},"x");console.error("suite broke");process.exit(require("fs").existsSync(${JSON.stringify(ok)})?0:1)`,
  ];
  const f = await fixture({ commands: [command] });
  try {
    await f.run(start);
    for (const runs of ["x", "xx"]) {
      const failed = await f.run((fork, ctx) => whole(fork, ctx));
      expect(failed.error).toContain("Fork checks failed");
      expect(failed.result).toBeUndefined();
      expect(await readFile(counter, "utf8")).toBe(runs);
    }
    await writeFile(ok, "1");
    const passed = await f.run((fork, ctx) => whole(fork, ctx));
    expect(passed.result.checks.status).toBe("passed");
    expect(passed.result.checks.reused).toBeUndefined();
    expect(await readFile(counter, "utf8")).toBe("xxx");
    // A pass for the same source is kept.
    const again = await f.run((fork, ctx) => whole(fork, ctx));
    expect(again.result.checks.reused).toBe(true);
    expect(await readFile(counter, "utf8")).toBe("xxx");
  } finally {
    await f.close();
    await rm(root0, { recursive: true, force: true });
  }
}, 60000);

test("an edit while the checks run stops that run; the next review checks the new source", async () => {
  const root0 = await mkdtemp(join(tmpdir(), "q-review-edit-"));
  const gate = join(root0, "gate"),
    counter = join(root0, "runs");
  const command = [
    "bun",
    "-e",
    `require("fs").appendFileSync(${JSON.stringify(counter)},"x");while(!require("fs").existsSync(${JSON.stringify(gate)}))await Bun.sleep(20)`,
  ];
  const f = await fixture({ commands: [command] });
  try {
    await f.run(start);
    expect(
      (await f.run((fork, ctx) => short(fork, ctx, {}))).result.pending,
    ).toBe(true);
    await f.run(async (fork, ctx) => {
      const r = await fork.call({ action: "resume" }, ctx.signal);
      await writeFile(
        join(String(r.directory), "tests/fixture.test.ts"),
        'import {test,expect} from "bun:test";test("x",()=>expect(2).toBe(2));',
      );
      return fork.call({ action: "save" }, ctx.signal);
    });
    await writeFile(gate, "open");
    const done = await f.run((fork, ctx) => whole(fork, ctx));
    expect(done.error).toBeUndefined();
    expect(done.result.checks.status).toBe("passed");
    expect(done.result.checks.reused).toBeUndefined();
    expect(await readFile(counter, "utf8")).toBe("xx");
  } finally {
    await f.close();
    await rm(root0, { recursive: true, force: true });
  }
}, 60000);

test("checks that pass the limit are stopped and reported as not finished, not as passed", async () => {
  const f = await fixture({
    commands: [["bun", "-e", "await Bun.sleep(60000)"]],
    limitMs: 1500,
  });
  try {
    await f.run(start);
    const out = await f.run((fork, ctx) => whole(fork, ctx));
    expect(out.error).toContain("did not finish within");
    expect(out.result).toBeUndefined();
  } finally {
    await f.close();
  }
}, 30000);

test("a failed suite's error names its failing tests first, whole, even when passing tests fill the tail of the log", async () => {
  const f = await fixture({ commands: [["bun", "test", "tests"]] });
  try {
    await f.run(start);
    await f.run(async (fork, ctx) => {
      const r = await fork.call({ action: "resume" }, ctx.signal);
      const dir = String(r.directory);
      await writeFile(
        join(dir, "tests/a-fail.test.ts"),
        'import {test,expect} from "bun:test";test("the failing check that must be named in full",()=>expect(16).toBe(34120));',
      );
      // Passing output after the failure, more than the tail the error used to carry.
      const names = Array.from(
        { length: 80 },
        (_, i) =>
          `test("a passing test with a long descriptive name that fills the log, number ${i}",()=>expect(1).toBe(1));`,
      );
      await writeFile(
        join(dir, "tests/b-pass.test.ts"),
        `import {test,expect} from "bun:test";${names.join("")}`,
      );
      return fork.call({ action: "save" }, ctx.signal);
    });
    const out = await f.run((fork, ctx) => whole(fork, ctx));
    expect(out.error).toContain(
      "Fork checks failed: bun test tests failed: 1 failing test:",
    );
    expect(out.error).toContain(
      "(fail) the failing check that must be named in full",
    );
    expect(out.error).toContain("1 fail");
    expect(out.error).toContain("34120");
    // It fits the 2000 characters a code execution's error keeps.
    expect(out.error.length).toBeLessThan(1900);
  } finally {
    await f.close();
  }
}, 60000);

test("the digest lists every failing test once, caps a long list, and falls back to the tail without test failures", () => {
  const block = (n: number) =>
    `tests/x.test.ts:\nerror: expect(received).toBe(expected)\nExpected: ${n}\n(fail) failing test ${n} [12.5ms]\n(pass) fine ${n} [1ms]`;
  const log = [
    block(1),
    block(2),
    "(fail) failing test 1 [3ms]",
    " 2 pass",
    " 2 fail",
    "Ran 4 tests across 1 file.",
  ].join("\n");
  const d = checkFailureDigest(log);
  expect(
    d.startsWith(
      "2 failing tests:\n(fail) failing test 1\n(fail) failing test 2\n2 pass, 2 fail, Ran 4 tests",
    ),
  ).toBe(true);
  expect(d).toContain(
    "First failure:\nerror: expect(received).toBe(expected)\nExpected: 1",
  );
  const many = Array.from(
    { length: 200 },
    (_, i) => `(fail) failing test number ${i} with a long name`,
  ).join("\n");
  const capped = checkFailureDigest(many);
  expect(capped.length).toBeLessThanOrEqual(1500);
  expect(capped).toMatch(/… and \d+ more failing tests/);
  expect(
    checkFailureDigest("x".repeat(3000) + "error TS2322: type mismatch"),
  ).toBe(("x".repeat(3000) + "error TS2322: type mismatch").slice(-1500));
});
