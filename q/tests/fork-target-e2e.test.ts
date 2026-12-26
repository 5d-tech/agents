// End to end: a non-Q agent bundle (a self-contained Portal agent) launched through the generic launcher into a ForkHost, with a fake model.
// On a machine with a working bwrap this runs inside the real third-party sandbox; elsewhere a stand-in wrapper runs the same code path
// without isolation, and the isolation assertions in this file are skipped (they are covered by fork-third-party-isolation.test.ts on Linux).
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { createTargetFixture, startTarget } from "./fork-target-fixture.ts";

setDefaultTimeout(30_000);
const fx = await createTargetFixture();
afterAll(fx.cleanup);

test("a foreign bundle starts from an unpacked copy, shows its scene, answers, and its models are metered under Q's rules", async () => {
  const upstream = fx.fakeUpstream();
  const bundle = await fx.bundle("e2e");
  const t = await startTarget(fx, bundle, upstream.url);
  try {
    await t.launch();
    expect(t.host.scenes.map((s) => s.html)).toContain("<p>foreign agent</p>");
    expect(await t.ask("hello")).toBe("ECHO:hello");
    // rt://info offers the manifest's aliases (not Q's `memory`), and the proxy serves each, forwarding Q's own alias upstream.
    expect(await t.ask("info")).toBe("INFO:default,fast");
    expect(await t.ask("model:fast")).toBe("MODEL:200");
    expect(await t.ask("model:default")).toBe("MODEL:200");
    expect(upstream.seen.map((s) => s.model)).toEqual(["memory", "default"]);
    expect(await t.ask("model:memory")).toBe("MODEL:400"); // not declared by this agent: refused
    const stats = t.host.proxy.snapshot();
    expect(stats.requests).toBe(2);
    expect(stats.missingUsage).toBe(0);
    expect(stats.costUsd).toBeGreaterThan(0); // priced from the table via the serving alias, never zero by default
    expect(t.host.plan).toMatchObject({
      isolation: "namespace",
      profile: "third-party",
    });
  } finally {
    const closed = await t.host.close(undefined, 1500);
    expect(closed.child?.survivors).toEqual([]);
    upstream.stop();
  }
  expect(await Bun.file(`${t.testDir}/dist/agent.js`).exists()).toBe(true);
  expect(await Bun.file(`${bundle}/dist/agent.js`).exists()).toBe(true); // the original bundle was copied, not used
});

test("an agent whose packed manifest says portal.v1 (Alexi's) starts and answers like an agentrpc.v1 one", async () => {
  const upstream = fx.fakeUpstream();
  const t = await startTarget(
    fx,
    await fx.bundle("portal-v1", { protocol: "portal.v1" }),
    upstream.url,
  );
  try {
    await t.launch();
    expect(await t.ask("hello")).toBe("ECHO:hello");
  } finally {
    await t.host.close(undefined, 1500);
    upstream.stop();
  }
});

test("two agents with no network run at the same time without sharing ports", async () => {
  const upstream = fx.fakeUpstream();
  const [a, b] = await Promise.all([
    startTarget(fx, await fx.bundle("par-a"), upstream.url),
    startTarget(fx, await fx.bundle("par-b"), upstream.url),
  ]);
  try {
    await Promise.all([a.launch(), b.launch()]); // each launch picks its own loopback ports, so a stand-in without a network namespace cannot collide
    expect(await a.ask("hello a")).toBe("ECHO:hello a");
    expect(await b.ask("hello b")).toBe("ECHO:hello b");
  } finally {
    await Promise.all([
      a.host.close(undefined, 1500),
      b.host.close(undefined, 1500),
    ]);
    upstream.stop();
  }
});

const real = (await fx.sandbox()).real;
const onReal = real ? test : test.skip;

onReal(
  "[real sandbox] through the live agent path: a foreign agent cannot read Q's planted files or reach a listener, and the portal and model proxy still work across the cut network",
  async () => {
    const workspace = mkdtempSync(join(tmpdir(), "q-workspace-"));
    const homePlant = join(homedir(), `.q-planted-e2e-${process.pid}`);
    mkdirSync(homePlant, { recursive: true });
    writeFileSync(join(workspace, "secret.txt"), "PLANTED");
    writeFileSync(join(homePlant, "secret.txt"), "PLANTED");
    let hits = 0;
    const canary = Bun.listen({
      hostname: "0.0.0.0",
      port: 0,
      socket: { open: () => void hits++, data() {}, close() {} },
    });
    const upstream = fx.fakeUpstream();
    const t = await startTarget(
      fx,
      await fx.bundle("isolated", { network: "none" }),
      upstream.url,
    );
    try {
      await t.launch();
      expect(await t.ask(`read:${join(workspace, "secret.txt")}`)).toStartWith(
        "READ_FAIL:",
      );
      expect(await t.ask(`read:${join(homePlant, "secret.txt")}`)).toStartWith(
        "READ_FAIL:",
      );
      expect(await t.ask(`read:${t.testDir}/agent.json`)).toStartWith(
        "READ_OK:",
      ); // control: its own files are readable
      expect(await t.ask("write:made.txt")).toBe("WRITE_OK"); // it can write in its own directory...
      expect(await Bun.file(`${t.testDir}/made.txt`).text()).toBe("x");
      expect(await t.ask("write:/usr/made.txt")).toStartWith("WRITE_FAIL:"); // ...and nowhere else
      expect(await t.ask(`net:127.0.0.1:${canary.port}`)).toStartWith(
        "NET_FAIL:",
      );
      // Q itself may have network (its manifest asks for it); a child whose own manifest says none must not inherit it: not Q's loopback, not the machine's own address.
      const lan = Object.values(networkInterfaces())
        .flat()
        .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
      if (lan)
        expect(await t.ask(`net:${lan}:${canary.port}`)).toStartWith(
          "NET_FAIL:",
        );
      expect(hits).toBe(0);
      const env = await t.ask("env");
      expect(env).not.toMatch(/OPENROUTER|ANTHROPIC|BROKER|SECRET/u);
      expect(await t.ask("model:default")).toBe("MODEL:200"); // metered traffic still crosses through the forwarder
    } finally {
      await t.host.close(undefined, 1500);
      upstream.stop();
      canary.stop(true);
      rmSync(workspace, { recursive: true, force: true });
      rmSync(homePlant, { recursive: true, force: true });
    }
  },
);

onReal(
  "[real sandbox] an agent that declares network * is refused, never run with the shared network: nothing is spawned",
  async () => {
    const upstream = fx.fakeUpstream();
    const t = await startTarget(
      fx,
      await fx.bundle("open", { network: "*" }),
      upstream.url,
    );
    try {
      await expect(t.launch()).rejects.toThrow(
        /needs internet, which Q can't give tested agents yet/,
      );
      expect(t.host.proc).toBeUndefined();
    } finally {
      await t.host.close(undefined, 1500);
      upstream.stop();
    }
  },
);
