// Q's own code worker runs in a PID namespace where one can be set up, so it cannot read /proc/<Q pid>/environ (Q's broker token). Where it cannot (macOS, an unprivileged container) it runs as
// before and the result says `isolation: "none"`, like a fork test's "Not isolated". Tests that need a real namespace skip like the other Linux-only tests.

import { expect, test } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { limits } from "../src/config.ts";
import { execute } from "../src/execute.ts";
import {
  detectForkIsolation,
  type IsolationPlan,
} from "../src/fork-isolation.ts";
import { readWire } from "./wire-fixture.ts";

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));
const opts = () => ({
  workerPath,
  signal: new AbortController().signal,
  invoke: async () => ({ text: "synthetic", isError: false }),
  limits: { ...limits, executionMs: 5000 },
});

test("with no isolation asked for, code runs as before and the result has no isolation field", async () => {
  const r = await execute("return 1 + 1;", opts());
  expect(r.status).toBe("completed");
  expect(r.value).toBe(2);
  expect(r.isolation).toBeUndefined();
});

test("where no namespace is available the code still runs, and the result says it was not isolated", async () => {
  const none: IsolationPlan = {
    isolation: "none",
    reason: "no PID namespaces on test",
  };
  const r = await execute("return await tools.call('t',{});", {
    ...opts(),
    isolation: none,
    invoke: async () => ({ ok: true }),
  });
  expect(r.status).toBe("completed");
  expect(r.value).toEqual({ ok: true });
  expect(r.isolation).toBe("none");
});

test("with a namespace plan the worker is started through the wrapper with its own PID namespace, in its working directory, and still talks over its control pipes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "exec-iso-"));
  try {
    const log = join(dir, "args");
    const wrapper = join(dir, "bwrap");
    // A stand-in for bwrap: record the arguments, drop everything up to `--`, and run the rest (the inherited pipes stay open across the exec).
    writeFileSync(
      wrapper,
      `#!/bin/sh\necho "$@" > ${log}\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n`,
    );
    chmodSync(wrapper, 0o755);
    const plan: IsolationPlan = {
      isolation: "namespace",
      tool: "bwrap",
      unprivileged: true,
      path: wrapper,
    };
    const r = await execute("return await tools.call('t',{n:3});", {
      ...opts(),
      isolation: plan,
      invoke: async (_n, a) => ({ got: a }),
    });
    expect(r.status).toBe("completed");
    expect(r.value).toEqual({ got: { n: 3 } });
    expect(r.isolation).toBeUndefined(); // isolated: nothing to report
    const args = readFileSync(log, "utf8").trim().split(" ");
    expect(args).toContain("--unshare-pid");
    expect(args).toContain("--die-with-parent");
    expect(args[args.indexOf("--chdir") + 1]).toMatch(/code-mode-/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const real = await detectForkIsolation();
const onReal =
  real.isolation === "namespace" && process.platform === "linux"
    ? test
    : test.skip;

onReal(
  `[real namespace: ${real.isolation === "namespace" ? real.tool : "none"}] an isolated worker cannot read another process's environment through /proc (Q's token), a plain one can (control)`,
  async () => {
    // Stand in for Q: a process of the same user with a secret in its environment (/proc/<pid>/environ holds the environment it started with).
    // Inside a new PID namespace the same number may name another process, so look for the secret, not for a readable file.
    const secret = "s3cret-" + Math.random().toString(36).slice(2);
    const holder = Bun.spawn(["sleep", "30"], {
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        Q_ISOLATION_PROBE_SECRET: secret,
      },
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      const probe = `try { return {leaked: (await Bun.file("/proc/${holder.pid}/environ").text()).includes(${JSON.stringify(secret)})}; } catch (e) { return {leaked:false}; }`;
      const plain = await execute(probe, opts());
      expect(
        readWire(plain.value, z.looseObject({ leaked: z.boolean() })).leaked,
      ).toBe(true); // same user, no namespace: the environment is readable
      const isolated = await execute(probe, { ...opts(), isolation: real });
      expect(isolated.status).toBe("completed");
      expect(
        readWire(isolated.value, z.looseObject({ leaked: z.boolean() })).leaked,
      ).toBe(false);
    } finally {
      holder.kill();
    }
  },
);

test("the server and the harness wire the isolation: the server passes the process-wide detector, the harness hands the plan to every execution", async () => {
  const server = await Bun.file(
    new URL("../src/server.ts", import.meta.url),
  ).text();
  expect(
    server.match(/\bexecutionIsolation\s*:\s*detectForkIsolation\b/g)?.length,
  ).toBe(2);
  const harness = await Bun.file(
    new URL("../src/harness.ts", import.meta.url),
  ).text();
  expect(harness).toMatch(
    /\bconst\s+isolation\s*=\s*await\s+deps\.executionIsolation\?\.\(\s*\)\s*;/,
  );
  expect(harness).toMatch(
    /\bif\s*\(\s*isolation\s*\)\s*options\.isolation\s*=\s*isolation\s*;/,
  );
  expect(harness).toMatch(
    /\bresult\s*=\s*await\s+execute\(\s*call\.args\.code\s*,\s*options\s*,?\s*\)/,
  );
});
