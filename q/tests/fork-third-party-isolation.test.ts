// Third-party sandbox: the bwrap profile for an agent somebody else wrote (src/fork-isolation.ts), its detection, and the refusals.
// Part 1 runs anywhere (argument building, detection with fake probes, refusals through ForkHost with injected plans).
// Part 2 needs a working bwrap (Linux; a container needs `docker run --privileged`, see docs/TESTING.md) and is SKIPPED otherwise: it
// runs real commands under the real profile and checks what a child can read, write and reach. Test names say which part they belong to.

import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  detectThirdPartyIsolation,
  ENTER_SCRIPT,
  prepareThirdPartyControl,
  SandboxSpecError,
  type SystemLayout,
  THIRD_PARTY_HOME,
  type ThirdPartyDetectDeps,
  type ThirdPartyPlan,
  thirdPartyBwrapArgs,
  thirdPartyUnshareArgs,
  UNSHARE_UID,
  unshareSpecText,
  wrapThirdParty,
} from "../src/fork-isolation.ts";
import { TargetRefused } from "../src/fork-target.ts";
import { ForkHost } from "../src/fork-test.ts";
import {
  createTargetFixture,
  realPlan,
  startTarget,
} from "./fork-target-fixture.ts";
import { readWire } from "./wire-fixture.ts";

setDefaultTimeout(30_000);
const fx = await createTargetFixture();
afterAll(fx.cleanup);

const layout: SystemLayout = [
  { path: "/usr", kind: "bind" },
  { path: "/bin", kind: "link", target: "usr/bin" },
];
const spec = {
  testDir: "/work/test",
  command: ["bun", "dist/agent.js"],
  cutNetwork: true,
  layout,
  etc: ["/etc/ssl"],
};
const pairs = (args: string[], flag: string) =>
  args.flatMap((a, i) => (a === flag ? [[args[i + 1]!, args[i + 2]!]] : []));

// ---------------------------------------------------------------- part 1: runs anywhere
test("[args] system paths read-only, only the test directory writable, a tmpfs home, never the whole filesystem", () => {
  const args = thirdPartyBwrapArgs(spec);
  expect(pairs(args, "--ro-bind")).toContainEqual(["/usr", "/usr"]);
  expect(pairs(args, "--ro-bind")).toContainEqual(["/etc/ssl", "/etc/ssl"]);
  expect(pairs(args, "--symlink")).toContainEqual(["usr/bin", "/bin"]); // merged-usr links are recreated, not bound
  expect(pairs(args, "--bind")).toEqual([["/work/test", "/work/test"]]); // the one writable host path
  expect(pairs(args, "--tmpfs").map((p) => p[0])).toEqual([
    "/tmp",
    THIRD_PARTY_HOME,
  ]); // tmp and home are empty tmpfs mounts
  expect(args.some((a, i) => a === "/" && args[i + 1] === "/")).toBe(false); // no `--bind / /` or `--ro-bind / /`
  for (const flag of [
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--die-with-parent",
    "--new-session",
  ])
    expect(args).toContain(flag);
  expect(
    args.slice(args.indexOf("--cap-drop"), args.indexOf("--cap-drop") + 2),
  ).toEqual(["--cap-drop", "ALL"]);
  expect(args.slice(-5)).toEqual(
    ["--chdir", "/work/test", "--", "bun", "dist/agent.js"].slice(-5),
  );
  // Every tmpfs comes before any bind, so a bind inside /tmp or the home is not hidden by it.
  expect(args.lastIndexOf("--tmpfs")).toBeLessThan(args.indexOf("--ro-bind"));
});

test("[args] the network is cut exactly when asked, and name resolution files are mounted only when it is shared", () => {
  expect(thirdPartyBwrapArgs({ ...spec, cutNetwork: true })).toContain(
    "--unshare-net",
  );
  expect(thirdPartyBwrapArgs({ ...spec, cutNetwork: false })).not.toContain(
    "--unshare-net",
  );
  const cut = thirdPartyBwrapArgs({
    testDir: "/work/test",
    command: ["true"],
    cutNetwork: true,
    layout,
  });
  const shared = thirdPartyBwrapArgs({
    testDir: "/work/test",
    command: ["true"],
    cutNetwork: false,
    layout,
  });
  const names = ["/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf"];
  expect(pairs(cut, "--ro-bind").filter(([p]) => names.includes(p))).toEqual(
    [],
  );
  expect(
    pairs(shared, "--ro-bind")
      .filter(([p]) => names.includes(p))
      .map(([p]) => p),
  ).toEqual(names.filter((n) => existsSync(n)));
});

test("[args] extra read-only files, the control and socket directories, and refusal of an unsafe test directory", () => {
  const args = thirdPartyBwrapArgs({
    ...spec,
    extraReadOnly: ["/opt/bun/bun"],
    ctlDir: "/tmp/ctl",
    sockDir: "/tmp/sock",
  });
  expect(pairs(args, "--ro-bind")).toContainEqual([
    "/opt/bun/bun",
    "/opt/bun/bun",
  ]);
  expect(pairs(args, "--ro-bind")).toContainEqual(["/tmp/ctl", "/tmp/ctl"]); // control files: read-only
  expect(pairs(args, "--bind")).toContainEqual(["/tmp/sock", "/tmp/sock"]); // sockets: writable
  for (const bad of ["/", "relative/dir", "/work/../etc"])
    expect(() => thirdPartyBwrapArgs({ ...spec, testDir: bad })).toThrow(
      SandboxSpecError,
    );
  expect(
    wrapThirdParty(
      {
        isolation: "namespace",
        tool: "bwrap",
        path: "/usr/bin/bwrap",
        unprivileged: true,
        canCutNetwork: true,
        profile: "third-party",
      },
      spec,
    )[0],
  ).toBe("/usr/bin/bwrap");
});

// The unshare profile (guests with root and util-linux but no bwrap): same guarantees, built with mount and pivot_root.
const unshareSpec = {
  testDir: "/work/test",
  command: ["bun", "dist/agent.js"],
  cutNetwork: true,
  layout,
  etc: ["/etc/ssl"],
  ctlDir: "/tmp/ctl",
  sockDir: "/tmp/sock",
  extraReadOnly: ["/opt/bun/bun"],
};
const lines = (text: string) => text.trim().split("\n");

test("[unshare args] read-only system paths, one writable test directory, tmpfs home and /tmp, a minimal /dev, an unprivileged user, never the whole filesystem", () => {
  const spec = lines(unshareSpecText(unshareSpec, "/opt/bun/bun"));
  expect(spec).toContain("ro /usr");
  expect(spec).toContain("link /bin usr/bin");
  expect(spec).toContain("ro /etc/ssl");
  expect(spec).toContain("ro /opt/bun/bun");
  expect(spec).toContain("ro /tmp/ctl");
  expect(spec.filter((l) => l.startsWith("rw "))).toEqual([
    "rw /work/test",
    "rw /tmp/sock",
  ]); // the test directory and the sockets, nothing else
  expect(spec).toContain("tmpfs /tmp");
  expect(spec).toContain(`tmpfs ${THIRD_PARTY_HOME}`);
  expect(spec).toContain("dev");
  expect(spec).toContain(`uid ${UNSHARE_UID}`);
  expect(spec).toContain("cwd /work/test");
  expect(spec.some((l) => /^(ro|rw) \/$/u.test(l))).toBe(false);
  // Order: tmpfs mounts come before binds placed inside them.
  expect(spec.indexOf("tmpfs /tmp")).toBeLessThan(
    spec.indexOf("rw /work/test"),
  );
});

test("[unshare args] the loopback helper runs only when the network is cut; unsafe paths and a bad test directory are refused", () => {
  expect(lines(unshareSpecText(unshareSpec, "/opt/bun/bun"))).toContain(
    "lo /opt/bun/bun",
  );
  expect(
    lines(
      unshareSpecText({ ...unshareSpec, cutNetwork: false }, "/opt/bun/bun"),
    ).some((l) => l.startsWith("lo ")),
  ).toBe(false);
  for (const bad of ["/work/a b", "/work/$(id)", "/work/a;b", "/work/../x"])
    expect(() => unshareSpecText({ ...unshareSpec, testDir: bad })).toThrow(
      SandboxSpecError,
    );
  for (const bad of ["/", "rel"])
    expect(() => unshareSpecText({ ...unshareSpec, testDir: bad })).toThrow(
      SandboxSpecError,
    );
});

test("[unshare args] own mount, PID, UTS and IPC namespaces, and a network namespace exactly when cut", () => {
  const plan = {
    isolation: "namespace",
    tool: "unshare",
    path: "/usr/bin/unshare",
    unprivileged: false,
    canCutNetwork: true,
    profile: "third-party",
  } as const;
  const cut = thirdPartyUnshareArgs(plan, unshareSpec);
  for (const flag of [
    "--mount",
    "--pid",
    "--fork",
    "--kill-child",
    "--uts",
    "--ipc",
    "--net",
  ])
    expect(cut).toContain(flag);
  expect(
    thirdPartyUnshareArgs(plan, { ...unshareSpec, cutNetwork: false }),
  ).not.toContain("--net");
  expect(cut.slice(-3)).toEqual(["--", "bun", "dist/agent.js"]);
  expect(() =>
    thirdPartyUnshareArgs(plan, { ...unshareSpec, ctlDir: undefined }),
  ).toThrow(SandboxSpecError);
});

test("[unshare script] the enter script makes mounts private, pivots into the new root, detaches the old one, and starts the command with no capabilities and no new privileges", () => {
  expect(ENTER_SCRIPT).toContain("mount --make-rprivate /");
  expect(ENTER_SCRIPT).toContain("pivot_root . old");
  expect(ENTER_SCRIPT).toContain("umount -l /old");
  expect(ENTER_SCRIPT).toContain("remount,bind,ro"); // read-only is enforced by remount, not left to the bind
  expect(ENTER_SCRIPT).toMatch(
    /setpriv --reuid="\$uid" --regid="\$uid" --clear-groups --bounding-set=-all --inh-caps=-all --no-new-privs --/u,
  );
  expect(ENTER_SCRIPT.indexOf("umount -l /old")).toBeLessThan(
    ENTER_SCRIPT.indexOf("exec setpriv"),
  ); // the old root is gone before anything of the agent's runs
});

function deps(
  over: Partial<ThirdPartyDetectDeps> & {
    exits?: boolean[];
    tools?: string[];
  } = {},
) {
  const runs: string[][] = [];
  const exits = [...(over.exits ?? [])];
  const payload: ThirdPartyDetectDeps = {
    platform: "linux",
    uid: 1000,
    probeDir: "/work/probe",
    layout,
    which: (n) =>
      (over.tools ?? ["bwrap", "unshare"]).includes(n) ? `/usr/bin/${n}` : null,
    run: async (argv) => {
      runs.push(argv);
      return exits.length ? (exits.shift()! ? 0 : 1) : 0;
    },
  };
  if (over.platform) payload.platform = over.platform;
  if (over.uid !== undefined) payload.uid = over.uid;
  const d: ThirdPartyDetectDeps = payload;
  return { d, runs };
}

test("[detect] third-party agents are refused on macOS, with no bwrap and no root, and with unshare but without setpriv, mount or pivot_root, with no probe run where it cannot work", async () => {
  const mac = deps({ platform: "darwin" });
  expect(await detectThirdPartyIsolation(mac.d)).toMatchObject({
    isolation: "none",
    reason: expect.stringContaining("darwin"),
  });
  expect(mac.runs).toEqual([]);
  const noBwrap = deps({ tools: ["unshare"] }); // non-root, so the unshare profile does not qualify; its tools are tested below
  expect(await detectThirdPartyIsolation(noBwrap.d)).toMatchObject({
    isolation: "none",
    reason: expect.stringContaining("bubblewrap"),
  });
  expect(noBwrap.runs).toEqual([]);
  const blocked = deps({ exits: [false] }); // a container that forbids namespaces
  expect(await detectThirdPartyIsolation(blocked.d)).toMatchObject({
    isolation: "none",
    reason: expect.stringContaining("could not set up"),
  });
});

test("[detect] the probe runs the real third-party profile once with the network shared and once cut, and records whether cutting works", async () => {
  const ok = deps({ exits: [true, true] });
  expect(await detectThirdPartyIsolation(ok.d)).toEqual({
    isolation: "namespace",
    tool: "bwrap",
    path: "/usr/bin/bwrap",
    unprivileged: true,
    canCutNetwork: true,
    profile: "third-party",
  });
  expect(ok.runs.map((r) => r.includes("--unshare-net"))).toEqual([
    false,
    true,
  ]);
  expect(ok.runs[0]).toContain("--ro-bind");
  const noCut = deps({ exits: [true, false] });
  expect(await detectThirdPartyIsolation(noCut.d)).toMatchObject({
    isolation: "namespace",
    canCutNetwork: false,
  });
});

test("[detect] with no bwrap, root with unshare, setpriv, mount and pivot_root gets the unshare profile; bwrap still wins when it works; a non-root caller does not", async () => {
  const tools = ["unshare", "setpriv", "mount", "pivot_root"];
  const prepared: string[] = [];
  const root = (over: Parameters<typeof deps>[0] = {}) =>
    deps({ uid: 0, tools, ...over });
  const viaUnshare = root({ exits: [true, true] });
  viaUnshare.d.prepare = (s) => void prepared.push(s.ctlDir ?? "");
  expect(await detectThirdPartyIsolation(viaUnshare.d)).toEqual({
    isolation: "namespace",
    tool: "unshare",
    path: "/usr/bin/unshare",
    unprivileged: false,
    canCutNetwork: true,
    profile: "third-party",
  });
  expect(viaUnshare.runs.map((r) => r.includes("--net"))).toEqual([
    false,
    true,
  ]);
  expect(prepared).toEqual(["/work/probe", "/work/probe"]); // the control files are written before each probe
  const both = root({ tools: ["bwrap", ...tools], exits: [true, true] });
  expect(await detectThirdPartyIsolation(both.d)).toMatchObject({
    tool: "bwrap",
  });
  const fallback = root({
    tools: ["bwrap", ...tools],
    exits: [false, true, true],
  }); // bwrap present but blocked: fall back
  fallback.d.prepare = () => {};
  expect(await detectThirdPartyIsolation(fallback.d)).toMatchObject({
    tool: "unshare",
  });
  expect(
    await detectThirdPartyIsolation(deps({ uid: 1000, tools }).d),
  ).toMatchObject({
    isolation: "none",
    reason: expect.stringContaining("needs root"),
  });
  expect(
    await detectThirdPartyIsolation(root({ tools: ["unshare"] }).d),
  ).toMatchObject({
    isolation: "none",
    reason: expect.stringContaining("setpriv"),
  });
});

// Refusals through the host: nothing is spawned, and the error names why.
const base = (
  over: Partial<Parameters<typeof ForkHost.create>[0]> & {
    plan: ThirdPartyPlan;
  },
) => {
  const { plan, ...rest } = over;
  return ForkHost.create({
    forkDir: "/work/never-used",
    budgetUsd: 1,
    model: { completionsUrl: "http://127.0.0.1:1/never", bearer: "b" },
    target: {
      argv: ["bun", "dist/agent.js"],
      network: "none",
      models: {
        aliasModels: { default: "claude-sonnet-5-5" },
        upstreamAliases: { default: "default" },
        offered: ["default"],
        mappings: [],
        unserved: [],
      },
    },
    targetIsolation: async () => plan,
    onHalt: () => {},
    ...rest,
  });
};
const ready: ThirdPartyPlan = {
  isolation: "namespace",
  tool: "bwrap",
  path: "/usr/bin/bwrap",
  unprivileged: true,
  canCutNetwork: true,
  profile: "third-party",
};
const refused = async (host: ForkHost, code: TargetRefused["code"]) => {
  try {
    await host.launch();
    throw new Error("launch should have been refused");
  } catch (error) {
    expect(error).toBeInstanceOf(TargetRefused);
    expect(readWire(error, z.instanceof(TargetRefused)).code).toBe(code);
    expect(host.proc).toBeUndefined(); // nothing was started
  } finally {
    await host.close();
  }
};

test("[refuse] a third-party agent is not run where the sandbox cannot be set up (macOS, no bwrap): never with Q's wider profile, never without isolation", async () => {
  await refused(
    base({
      plan: {
        isolation: "none",
        reason: "third-party agents need bubblewrap on Linux; this is darwin",
      },
    }),
    "isolation",
  );
});

test("[refuse] a manifest that declares no network is not run where the network cannot be cut", async () => {
  await refused(base({ plan: { ...ready, canCutNetwork: false } }), "network");
});

test("[refuse] an agent that asks for the internet is always refused: no yes, no shared network, nothing spawned", async () => {
  const target = {
    argv: ["true"],
    network: "internet" as const,
    models: {
      aliasModels: {},
      upstreamAliases: {},
      offered: [],
      mappings: [],
      unserved: [],
    },
  };
  await refused(base({ plan: ready, target }), "network");
  const dir = mkdtempSync(join(tmpdir(), "tp-args-"));
  const log = join(dir, "args");
  const wrapper = join(dir, "bwrap");
  writeFileSync(wrapper, `#!/bin/sh\necho "$@" > ${log}\nexit 0\n`, {
    mode: 0o755,
  });
  const legacyTarget = { ...target, allowInternet: true };
  // Even a launch that still carries the old `allowInternet` flag is refused: the sandbox wrapper is never run.
  await refused(
    base({
      forkDir: dir,
      plan: { ...ready, path: wrapper },
      target: legacyTarget,
    }),
    "network",
  );
  expect(existsSync(log)).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- part 2: needs a real bwrap
const detected = await realPlan();
const real = detected.isolation === "namespace" ? detected : undefined;
const onReal = real ? test : test.skip;
const label = real
  ? `real sandbox: ${real.tool}`
  : "SKIPPED: no usable bwrap or unshare profile here";

/** Run a command under the real profile; stdout, stderr and exit code. */
async function inSandbox(
  testDir: string,
  command: string[],
  cutNetwork: boolean,
) {
  let ctlDir: string | undefined;
  if (real!.tool === "unshare") {
    Bun.spawnSync(["chown", "-R", `${UNSHARE_UID}:${UNSHARE_UID}`, testDir]);
    ctlDir = mkdtempSync(join(tmpdir(), "q-ctl-"));
  }
  const payload = { testDir, command, cutNetwork };
  if (ctlDir) Object.assign(payload, { ctlDir });
  const spec = payload;
  prepareThirdPartyControl(real!, spec);
  const proc = Bun.spawn(wrapThirdParty(real!, spec), {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: THIRD_PARTY_HOME },
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { out: out.trim(), err: err.trim(), code };
}

onReal(
  `[${label}] a child cannot read a file planted in Q's workspace, cannot list Q's home or /tmp, and can only write inside its test directory`,
  async () => {
    const workspace = mkdtempSync(join(tmpdir(), "q-workspace-"));
    const homePlant = join(homedir(), `.q-planted-${process.pid}`);
    mkdirSync(homePlant, { recursive: true });
    writeFileSync(join(workspace, "secret.txt"), "PLANTED-IN-TMP");
    writeFileSync(join(homePlant, "secret.txt"), "PLANTED-IN-HOME");
    const testDir = mkdtempSync(join(tmpdir(), "q-testdir-"));
    try {
      for (const planted of [
        join(workspace, "secret.txt"),
        join(homePlant, "secret.txt"),
      ]) {
        const r = await inSandbox(testDir, ["cat", planted], true);
        expect(r.code).not.toBe(0);
        expect(r.out).not.toContain("PLANTED");
      }
      // Control: the same read works for a path inside the test directory, so the failure above is the sandbox, not the command.
      writeFileSync(join(testDir, "own.txt"), "OWN");
      expect(
        await inSandbox(testDir, ["cat", join(testDir, "own.txt")], true),
      ).toMatchObject({ out: "OWN", code: 0 });
      // Home is an empty tmpfs; /tmp is empty (the test directory is bound separately, wherever it is).
      expect(
        (await inSandbox(testDir, ["ls", "-A", THIRD_PARTY_HOME], true)).out,
      ).toBe("");
      expect(
        (await inSandbox(testDir, ["ls", "-A", "/tmp"], true)).out,
      ).not.toContain("q-workspace");
      // Writes: inside the test directory they land on the host; elsewhere they do not reach it.
      expect(
        (
          await inSandbox(
            testDir,
            ["sh", "-c", `echo hi > ${testDir}/made.txt`],
            true,
          )
        ).code,
      ).toBe(0);
      expect(await Bun.file(join(testDir, "made.txt")).text()).toBe("hi\n");
      expect(
        (await inSandbox(testDir, ["sh", "-c", "echo x > /usr/planted"], true))
          .code,
      ).not.toBe(0); // system paths are read-only
      await inSandbox(
        testDir,
        ["sh", "-c", `echo x > ${workspace}/written-by-child`],
        true,
      ); // may succeed inside a tmpfs, but never on the host
      expect(await Bun.file(join(workspace, "written-by-child")).exists()).toBe(
        false,
      );
    } finally {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(homePlant, { recursive: true, force: true });
      rmSync(testDir, { recursive: true, force: true });
    }
  },
);

onReal(
  `[${label}] a child with network none reaches no listener on Q's loopback or on the machine's own address; with the network shared the same probe connects`,
  async () => {
    let hits = 0;
    const canary = Bun.listen({
      hostname: "0.0.0.0",
      port: 0,
      socket: { open: () => void hits++, data() {}, close() {} },
    });
    const lan = Object.values(networkInterfaces())
      .flat()
      .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
    const testDir = mkdtempSync(join(tmpdir(), "q-testdir-"));
    const probe = (host: string) => [
      "bun",
      "-e",
      `import net from "node:net"; const s = net.connect({host:${JSON.stringify(host)}, port:${canary.port}, timeout:1500}); s.on("connect",()=>{console.log("OK");process.exit(0)}); s.on("error",e=>{console.log("FAIL:"+e.code);process.exit(1)}); s.on("timeout",()=>{console.log("FAIL:timeout");process.exit(1)});`,
    ];
    try {
      for (const host of ["127.0.0.1", ...(lan ? [lan] : [])]) {
        expect((await inSandbox(testDir, probe(host), true)).out).toStartWith(
          "FAIL",
        );
      }
      expect(hits).toBe(0); // nothing reached Q's listener
      // Control: shared network, same sandbox otherwise. The probe works, so the failures above were the network namespace.
      expect((await inSandbox(testDir, probe("127.0.0.1"), false)).out).toBe(
        "OK",
      );
      expect(hits).toBeGreaterThan(0);
    } finally {
      canary.stop(true);
      rmSync(testDir, { recursive: true, force: true });
    }
  },
);

onReal(
  `[${label}] the child sees only its own processes and none of Q's environment`,
  async () => {
    const testDir = mkdtempSync(join(tmpdir(), "q-testdir-"));
    process.env.Q_SECRET_PROBE = "SECRET-IN-Q-ENV";
    try {
      const r = await inSandbox(
        testDir,
        [
          "sh",
          "-c",
          "cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n'; ls /proc | grep -c '^[0-9]'",
        ],
        true,
      );
      expect(r.out).not.toContain("SECRET-IN-Q-ENV");
      expect(Number(r.out.split("\n").pop())).toBeLessThan(6); // its own sh, ls and grep, not Q's process table
    } finally {
      delete process.env.Q_SECRET_PROBE;
      rmSync(testDir, { recursive: true, force: true });
    }
  },
);

onReal(
  `[${label}] the system paths are mounted read-only and the child has no privileges to undo it`,
  async () => {
    const testDir = mkdtempSync(join(tmpdir(), "q-testdir-"));
    try {
      const mounts = (
        await inSandbox(testDir, ["cat", "/proc/self/mountinfo"], true)
      ).out.split("\n");
      const usr = mounts.find((l) => l.split(" ")[4] === "/usr");
      expect(usr).toBeDefined();
      expect(usr!.split(" ")[5]!.split(",")).toContain("ro"); // a read-only mount, not just a root-owned directory
      const own = mounts.find((l) => l.split(" ")[4] === testDir);
      expect(own).toBeDefined();
      expect(own!.split(" ")[5]!.split(",")).toContain("rw"); // the one writable place
      const status = Object.fromEntries(
        (await inSandbox(testDir, ["cat", "/proc/self/status"], true)).out
          .split("\n")
          .map((l) =>
            readWire(l.split(/:\s+/), z.tuple([z.string(), z.string()])),
          ),
      );
      expect(status.CapEff!.replace(/^0+/, "") || "0").toBe("0"); // no effective capabilities
      if (real!.tool === "unshare") {
        expect(status.NoNewPrivs).toBe("1");
        expect(status.Uid!.split(/\s+/)[0]).toBe(String(UNSHARE_UID)); // not root
        expect(status.CapBnd!.replace(/^0+/, "") || "0").toBe("0"); // and no way to get capabilities back
      }
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  },
);
