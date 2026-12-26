// Isolation of the nested fork's child from Q's process: detection and argument building with a fake spawner, and the real
// spawn path with a stand-in `bwrap` script, so it runs on macOS too. Real namespaces are checked separately (see docs/TESTING.md).

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  bwrapArgs,
  cachedDetector,
  type DetectDeps,
  detectIsolation,
  reportOf,
  unshareArgs,
  wrapCommand,
} from "../src/fork-isolation.ts";
import { runForkTest } from "../src/fork-test.ts";
import { readWire } from "./wire-fixture.ts";

setDefaultTimeout(60_000);

/** A fake host: which tools are installed and what each probe command exits with. Every probe is recorded. */
function host(
  over: Partial<DetectDeps> & {
    tools?: string[];
    exits?: Record<string, number | null>;
  } = {},
) {
  const probes: string[][] = [];
  const payload: DetectDeps = {
    platform: "linux",
    uid: 1000,
    which: (name) =>
      (over.tools ?? ["bwrap", "unshare"]).includes(name)
        ? `/usr/bin/${name}`
        : null,
    run: async (argv) => {
      probes.push(argv);
      const exits = over.exits ?? {};
      const tool = argv[0]!.split("/").pop()!;
      return tool in exits ? exits[tool]! : 0;
    },
  };
  if (over.platform) payload.platform = over.platform;
  if (over.uid !== undefined) payload.uid = over.uid;
  const deps: DetectDeps = payload;
  return { deps, probes };
}

test("bwrap gets its own PID and IPC namespaces, a fresh /proc and /dev, the filesystem as is, and the network shared", () => {
  const args = bwrapArgs("/work/fork", ["bun", "dist/server.js"]);
  expect(args).toEqual([
    "--unshare-pid",
    "--unshare-ipc",
    "--die-with-parent",
    "--bind",
    "/",
    "/",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--chdir",
    "/work/fork",
    "--",
    "bun",
    "dist/server.js",
  ]);
  expect(args).not.toContain("--unshare-net"); // loopback to the metering proxy must keep working
  expect(args).not.toContain("--unshare-all");
});

test("unshare gets a PID namespace with a mounted /proc, a user namespace only when unprivileged, and kills the child with itself", () => {
  expect(unshareArgs(["bun", "x"], true)).toEqual([
    "--user",
    "--map-root-user",
    "--pid",
    "--fork",
    "--kill-child",
    "--mount-proc",
    "--",
    "bun",
    "x",
  ]);
  expect(unshareArgs(["bun", "x"], false)).toEqual([
    "--pid",
    "--fork",
    "--kill-child",
    "--mount-proc",
    "--",
    "bun",
    "x",
  ]);
  expect(unshareArgs(["bun", "x"], false)).not.toContain("--net");
});

test("wrapCommand puts the tool in front, and leaves the command alone when not isolated", () => {
  const cmd = ["bun", "dist/server.js"];
  expect(wrapCommand({ isolation: "none", reason: "x" }, "/w", cmd)).toEqual(
    cmd,
  );
  expect(
    wrapCommand(
      { isolation: "namespace", tool: "bwrap", unprivileged: true },
      "/w",
      cmd,
    ).slice(0, 2),
  ).toEqual(["bwrap", "--unshare-pid"]);
  expect(
    wrapCommand(
      {
        isolation: "namespace",
        tool: "bwrap",
        unprivileged: true,
        path: "/opt/bin/bwrap",
      },
      "/w",
      cmd,
    )[0],
  ).toBe("/opt/bin/bwrap"); // the probed path, not a second PATH search
  expect(
    wrapCommand(
      { isolation: "namespace", tool: "unshare", unprivileged: false },
      "/w",
      cmd,
    ),
  ).toEqual(["unshare", ...unshareArgs(cmd, false)]);
});

test("detection prefers bwrap when its probe works, with the very arguments the test will use", async () => {
  const { deps, probes } = host();
  const plan = await detectIsolation(deps);
  expect(plan).toEqual({
    isolation: "namespace",
    tool: "bwrap",
    unprivileged: true,
    path: "/usr/bin/bwrap",
  });
  expect(probes).toHaveLength(1); // one cheap probe
  expect(probes[0]).toEqual(wrapCommand(plan, "/", ["true"]));
  expect(probes[0]![0]).toBe("/usr/bin/bwrap");
  expect(reportOf(plan)).toEqual({
    isolation: "namespace",
    isolationTool: "bwrap",
  });
});

test("a bwrap that cannot create namespaces falls back to unshare, and root needs no user namespace", async () => {
  const fallback = host({ exits: { bwrap: 1 } });
  expect(await detectIsolation(fallback.deps)).toEqual({
    isolation: "namespace",
    tool: "unshare",
    unprivileged: true,
    path: "/usr/bin/unshare",
  });
  expect(fallback.probes.map((p) => p[0])).toEqual([
    "/usr/bin/bwrap",
    "/usr/bin/unshare",
  ]);
  expect(
    await detectIsolation(host({ tools: ["unshare"], uid: 0 }).deps),
  ).toEqual({
    isolation: "namespace",
    tool: "unshare",
    unprivileged: false,
    path: "/usr/bin/unshare",
  });
  // A probe that timed out (null) counts as a failure.
  expect(
    await detectIsolation(
      host({ tools: ["bwrap"], exits: { bwrap: null } }).deps,
    ),
  ).toMatchObject({ isolation: "none" });
});

test("when nothing works the test is reported not isolated, with the reason", async () => {
  expect(await detectIsolation(host({ platform: "darwin" }).deps)).toEqual({
    isolation: "none",
    reason: "no PID namespaces on darwin",
  });
  expect(await detectIsolation(host({ tools: [] }).deps)).toEqual({
    isolation: "none",
    reason: "neither bwrap nor unshare is installed",
  });
  const refused = await detectIsolation(
    host({ exits: { bwrap: 1, unshare: 1 } }).deps,
  );
  expect(refused).toMatchObject({ isolation: "none" });
  expect(
    readWire(refused, z.looseObject({ reason: z.string() })).reason,
  ).toContain("bwrap exited 1");
  expect(reportOf(refused)).toEqual({ isolation: "none" });
  // No probe runs where it cannot work.
  const mac = host({ platform: "darwin" });
  await detectIsolation(mac.deps);
  expect(mac.probes).toEqual([]);
});

test("the probe runs once per process and its answer is cached", async () => {
  const { deps, probes } = host();
  const detect = cachedDetector(() => deps);
  const [a, b] = await Promise.all([detect(), detect()]);
  await detect();
  expect(a).toBe(b);
  expect(probes).toHaveLength(1);
});

// ---- the real spawn path, with a stand-in wrapper ----
const root = await mkdtemp(join(tmpdir(), "fork-isolation-"));
const fakeBin = join(root, "bin");
const forkDir = join(root, "fork");
beforeAll(async () => {
  await mkdir(fakeBin, { recursive: true });
  await mkdir(join(forkDir, "dist"), { recursive: true });
  // Stands in for bwrap: logs its arguments, then runs the command after `--` as a CHILD it must clean up on TERM, like a real wrapper.
  await writeFile(
    join(fakeBin, "bwrap"),
    `#!/bin/sh
echo "$@" > "${root}/bwrap.args"
while [ "$1" != "--" ]; do shift; done
shift
"$@" &
pid=$!
trap 'kill $pid 2>/dev/null' TERM
wait $pid
`,
  );
  await chmod(join(fakeBin, "bwrap"), 0o755);
  // The fork: never serves, starts a grandchild.
  await writeFile(
    join(forkDir, "dist/server.js"),
    `import { writeFileSync } from "node:fs";\nconst g = Bun.spawn(["sleep", "600"], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });\nwriteFileSync("grandchild.pid", String(g.pid));\nsetInterval(() => {}, 1000);\n`,
  );
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};
const model = { completionsUrl: "http://127.0.0.1:1/never", bearer: "b" };
const prompts = [{ text: "hi", expect: "hello" }];

test("an isolated child runs under the wrapper, the result says so, and stopping still leaves no survivor", async () => {
  const result = await runForkTest({
    forkDir,
    prompts,
    budgetUsd: 1,
    model,
    startupTimeoutMs: 1500,
    isolation: async () => ({
      isolation: "namespace",
      tool: "bwrap",
      unprivileged: true,
      path: join(fakeBin, "bwrap"),
    }),
  });
  expect(result.isolation).toBe("namespace");
  expect(result.isolationTool).toBe("bwrap");
  expect(await readFile(join(root, "bwrap.args"), "utf8")).toContain(
    "--unshare-pid",
  );
  const grandchild = Number(
    await readFile(join(forkDir, "grandchild.pid"), "utf8"),
  );
  // The wrapper's own pid is the tracked child; bun and the grandchild are found under it.
  expect(result.child!.tracked.length).toBeGreaterThanOrEqual(3);
  expect(result.child!.tracked).toContain(grandchild);
  expect(result.child!.survivors).toEqual([]);
  for (let i = 0; i < 40 && alive(grandchild); i++) await Bun.sleep(50);
  expect(alive(grandchild)).toBe(false);
  expect(alive(result.child!.pid)).toBe(false);
});

test("without isolation the child runs directly and the result says so", async () => {
  await rm(join(root, "bwrap.args"), { force: true });
  const result = await runForkTest({
    forkDir,
    prompts,
    budgetUsd: 1,
    model,
    startupTimeoutMs: 1500,
    isolation: async () => ({ isolation: "none", reason: "test" }),
  });
  expect(result.isolation).toBe("none");
  expect(result.isolationTool).toBeUndefined();
  expect(await Bun.file(join(root, "bwrap.args")).exists()).toBe(false);
  expect(result.child!.survivors).toEqual([]);
});

test("by default the result still reports a mode, whatever this machine can do", async () => {
  const result = await runForkTest({
    forkDir,
    prompts,
    budgetUsd: 1,
    model,
    startupTimeoutMs: 1000,
  });
  expect(["namespace", "none"]).toContain(result.isolation);
});
