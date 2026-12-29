// The generic launcher's pieces for a foreign agent: command splitting without a shell, the packed manifest, the protocol check, the
// copy or unpack into a test directory, and the model aliases to offer. The launch itself is in fork-target-e2e.test.ts.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { packDirectory, parseManifest } from "@axe-protocol/core";
import type { JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  modelName,
  planModels,
  prepareTargetDir,
  readTargetManifest,
  splitCommand,
  TargetRefused,
  targetView,
} from "../src/fork-target.ts";
import { boundedWait } from "../src/fork-test.ts";
import { createTargetFixture, startTarget } from "./fork-target-fixture.ts";
import { readWire } from "./wire-fixture.ts";

setDefaultTimeout(30_000);
const fx = await createTargetFixture();
afterAll(fx.cleanup);

const refusal = <T>(fn: () => T, code: TargetRefused["code"]) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(TargetRefused);
    expect(readWire(error, z.instanceof(TargetRefused)).code).toBe(code);
    return;
  }
  throw new Error("expected a refusal");
};

test("a command is split into words without a shell: spaces, quotes and escapes group; everything a shell would interpret is refused", () => {
  expect(splitCommand("bun dist/agent.js")).toEqual(["bun", "dist/agent.js"]);
  expect(splitCommand(`bun run "my script.ts" --name='a b' c\\ d`)).toEqual([
    "bun",
    "run",
    "my script.ts",
    "--name=a b",
    "c d",
  ]);
  expect(splitCommand("  bun   x  ")).toEqual(["bun", "x"]);
  expect(splitCommand(`bun ""`)).toEqual(["bun", ""]); // an empty quoted argument is an argument
  for (const bad of [
    "bun a && bun b",
    "bun a | cat",
    "bun a; rm -rf x",
    "bun a > out",
    "bun $HOME/x",
    "bun `id`",
    'bun "$HOME"',
    "bun $(id)",
    "FOO=1 bun a",
    "bun *.js",
    "bun (a)",
    "bun a &",
    "bun ~/x",
  ])
    refusal(() => splitCommand(bad), "command");
  refusal(() => splitCommand('bun "unterminated'), "command");
  refusal(() => splitCommand("   "), "command");
});

test("a bundle may declare portal.v1 or its old name agentrpc.v1; any other protocol, a broken manifest or a missing one is refused", async () => {
  expect(readTargetManifest(await fx.bundle("ok")).manifest.protocol).toBe(
    "agentrpc.v1",
  );
  expect(
    readTargetManifest(await fx.bundle("portal", { protocol: "portal.v1" }))
      .manifest.protocol,
  ).toBe("portal.v1");
  refusal(
    () => readTargetManifest(fx.root + "/bundle-ok-nonexistent"),
    "manifest",
  );
  refusal(() => readTargetManifest(fx.root), "manifest"); // a directory with no agent.json
  const other = await fx.bundle("other", { protocol: "grpc.v9" });
  refusal(() => readTargetManifest(other), "manifest"); // the manifest schema itself refuses an unknown protocol
  const broken = await fx.bundle("broken");
  writeFileSync(join(broken, "agent.json"), "{not json");
  refusal(() => readTargetManifest(broken), "manifest");
});

test("the entrypoint and setup are read from the manifest and split; network none stays none, anything else needs the user's yes", async () => {
  const dir = await fx.bundle("cmds", {
    entrypoint: "bun dist/agent.js --flag 'x y'",
    setup: "bun install --frozen-lockfile",
    network: "*",
  });
  const t = readTargetManifest(dir);
  expect(t.argv).toEqual(["bun", "dist/agent.js", "--flag", "x y"]);
  expect(t.setupArgv).toEqual(["bun", "install", "--frozen-lockfile"]);
  expect(t.network).toBe("internet");
  expect(readTargetManifest(await fx.bundle("quiet")).network).toBe("none");
  expect(
    readTargetManifest(await fx.bundle("quiet")).setupArgv,
  ).toBeUndefined();
  expect(
    readTargetManifest(
      await fx.bundle("hosts", { network: ["api.example.com"] }),
    ).network,
  ).toBe("internet"); // a host list cannot be enforced here
});

test("an unpacked directory is copied, not used: the original is untouched and the copy is independent", async () => {
  const src = await fx.bundle("copy");
  const dest = join(fx.root, "copy-dest");
  await prepareTargetDir({ dir: src }, dest);
  expect(readFileSync(join(dest, "agent.json"), "utf8")).toBe(
    readFileSync(join(src, "agent.json"), "utf8"),
  );
  writeFileSync(join(dest, "dist/agent.js"), "changed");
  expect(readFileSync(join(src, "dist/agent.js"), "utf8")).not.toBe("changed");
  await expect(prepareTargetDir({ dir: src }, dest)).rejects.toThrow(
    /already exists/u,
  ); // never into an existing directory
  await expect(prepareTargetDir({ dir: src }, "/")).rejects.toThrow(
    TargetRefused,
  );
  await expect(prepareTargetDir({ dir: src }, "relative/dir")).rejects.toThrow(
    TargetRefused,
  );
});

test("an uploaded .axe is unpacked with the platform reader: packed manifest, executable bits kept, garbage refused", async () => {
  const src = await fx.bundle("axe", { network: ["api.example.com"] });
  writeFileSync(join(src, "run.sh"), "#!/bin/sh\necho hi\n");
  chmodSync(join(src, "run.sh"), 0o755);
  const sourceText = readFileSync(join(src, "agent.json"), "utf8");
  const packed = await packDirectory(src);
  const dest = join(fx.root, "axe-dest");
  await prepareTargetDir({ axe: packed.bytes }, dest);
  // The manifest in the test directory is the PACKED one, byte for byte; the source file differs (the packer rewrote it).
  expect(readFileSync(join(dest, "agent.json"), "utf8")).toBe(
    packed.manifestText,
  );
  expect(packed.manifestText).not.toBe(sourceText);
  expect(readTargetManifest(dest).manifest).toEqual(
    parseManifest(packed.manifestText),
  );
  expect(statSync(join(dest, "run.sh")).mode & 0o111).not.toBe(0);
  expect(statSync(join(dest, "dist/agent.js")).mode & 0o111).toBe(0);
  // A file that is not a bundle is refused (path and symlink safety are the platform reader's own, @axe-protocol/core).
  await expect(
    prepareTargetDir({ axe: new Uint8Array([1, 2, 3]) }, join(fx.root, "bad1")),
  ).rejects.toThrow(/could not be unpacked/u);
});

const manifestWith = (model: JsonValue | undefined) =>
  parseManifest(
    JSON.stringify({
      name: "x",
      version: "1.0.0",
      manifestVersion: 1,
      entrypoint: "bun x.js",
      protocol: "agentrpc.v1",
      runtime: model === undefined ? {} : { model },
    }),
  );

test("model aliases: every declared llm alias is offered, mapped to the Q alias that runs its recommended model, else to Q's default", () => {
  // Phil's shape: default recommends a model Q cannot serve (opus), fast recommends Haiku.
  const phil = planModels(
    manifestWith({
      default: {
        recommended: ["anthropic/claude-opus-5.5"],
        capabilities: ["tool_use"],
      },
      fast: {
        recommended: ["anthropic/claude-haiku-5.5"],
        capabilities: ["tool_use"],
      },
    }),
  );
  expect(phil.offered).toEqual(["default", "fast"]);
  expect(phil.upstreamAliases).toEqual({ default: "default", fast: "memory" });
  expect(phil.aliasModels).toEqual({
    default: "gemini-4-neon",
    fast: "claude-haiku-5-5",
  });
  expect(
    phil.mappings.map((m) => [m.alias, m.servedBy, m.matchedRecommendation]),
  ).toEqual([
    ["default", "default", false],
    ["fast", "memory", true],
  ]);
  // the-studio / Alexi shape: several extra aliases, some with no recommendation at all.
  const studio = planModels(
    manifestWith({
      default: { capabilities: [] },
      research: {
        recommended: ["anthropic/claude-sonnet-5.5"],
        capabilities: [],
      },
      summary: {
        recommended: ["anthropic/claude-haiku-5.5"],
        capabilities: [],
      },
      react: { capabilities: [] },
    }),
  );
  expect(studio.offered).toEqual(["default", "research", "summary", "react"]);
  expect(studio.upstreamAliases).toEqual({
    default: "default",
    research: "default",
    summary: "memory",
    react: "default",
  });
  // The first recommendation Q can serve wins, even when it is not first in the list.
  expect(
    planModels(
      manifestWith({
        default: {
          recommended: ["openai/gpt-x", "anthropic/claude-haiku-5.5"],
          capabilities: [],
        },
      }),
    ).upstreamAliases.default,
  ).toBe("memory");
  // No model block: `default` only. A systemone slot is reported, not offered.
  expect(planModels(manifestWith(undefined)).offered).toEqual(["default"]);
  const withSystemOne = planModels(
    manifestWith({
      default: { capabilities: [] },
      judge: { type: "systemone" },
    }),
  );
  expect(withSystemOne.offered).toEqual(["default"]);
  expect(withSystemOne.unserved.map((u) => u.alias)).toEqual(["judge"]);
});

test("setup runs once in the sandbox before the entrypoint; a failing setup refuses the launch and starts nothing", async () => {
  const ok = await fx.bundle("setup-ok", { setup: "bun dist/setup.js" });
  writeFileSync(
    join(ok, "dist/setup.js"),
    `import { writeFileSync, existsSync } from "node:fs"; writeFileSync("setup-ran.txt", String(existsSync("dist/agent.js")));`,
  );
  const upstream = fx.fakeUpstream();
  const t = await startTarget(fx, ok, upstream.url);
  try {
    await t.launch();
    expect(await t.ask("read:setup-ran.txt")).toBe("READ_OK:true"); // ran in the test directory, with the bundle already there
  } finally {
    await t.host.close(undefined, 1500);
  }
  const bad = await fx.bundle("setup-bad", { setup: "bun dist/boom.js" });
  writeFileSync(
    join(bad, "dist/boom.js"),
    `console.error("install exploded"); process.exit(7);`,
  );
  const failing = await startTarget(fx, bad, upstream.url);
  try {
    await expect(failing.launch()).rejects.toMatchObject({
      code: "setup",
      message: expect.stringContaining("code 7"),
    });
    expect(failing.host.proc).toBeUndefined();
    expect(failing.host.setupTail).toContain("install exploded");
  } finally {
    await failing.host.close();
  }
  const hang = await fx.bundle("setup-hang", { setup: "bun dist/hang.js" });
  writeFileSync(join(hang, "dist/hang.js"), `setInterval(() => {}, 1000);`);
  const slow = await startTarget(fx, hang, upstream.url, {
    patch: (t) => ({ ...t, setupTimeoutMs: 700 }),
  });
  try {
    // Bounded far below the test limit, naming what it waited for: the setup's own 700 ms limit, then the end of its whole process tree (a child that dropped privileges outlives its wrapper).
    await expect(
      boundedWait(
        "a setup that never ends to be stopped at its 700 ms limit",
        slow.launch(),
        8000,
      ),
    ).rejects.toMatchObject({
      code: "setup",
      message: expect.stringContaining("did not finish"),
    });
  } finally {
    await slow.host.close();
    upstream.stop();
  }
});

test("the launcher is no shell: an entrypoint like `bun a.js; touch pwned` is refused before any process starts", async () => {
  const dir = await fx.bundle("shelly", {
    entrypoint: "bun dist/agent.js; touch pwned",
  });
  refusal(() => readTargetManifest(dir), "command");
  expect(existsSync(join(dir, "pwned"))).toBe(false);
});

test("the target view says what the agent runs without, internet included (tested agents get none); models read in plain words", async () => {
  const dir = await fx.bundle("view", {
    network: "*",
    displayName: "View Agent",
    runtime: {
      mcp: {
        agency: {
          type: "http",
          url: "http://localhost:3000/mcp",
          required: true,
        },
      },
      web: ["search"],
      userSummary: ["read"],
    },
    models: {
      default: { recommended: ["anthropic/claude-opus-5.5"] },
      fast: { recommended: ["anthropic/claude-haiku-5.5"] },
    },
  });
  const read = readTargetManifest(dir);
  const info = { source: "bundle" as const, sha256: "a".repeat(64), size: 10 };
  const denied = targetView(read, info);
  expect(denied.missing).toEqual([
    "connector agency (required)",
    "web search",
    "memory",
    "user summary",
    "internet",
  ]);
  expect(denied.asked.internet).toBe(true);
  expect(denied.internetAllowed).toBe(false); // there is no yes that changes it
  expect(denied.displayName).toBe("View Agent");
  expect(
    denied.models.map((m) => [m.alias, m.runsAs, m.asRecommended]),
  ).toEqual([
    ["default", "Gemini 4 Neon", false],
    ["fast", "Haiku 5.5", true],
  ]);
  expect(denied.summary).toContain(
    "Default runs as Gemini 4 Neon (not Opus 5.5); fast runs as Haiku 5.5.",
  );
  expect(modelName("anthropic/claude-sonnet-5.5")).toBe("Sonnet 5.5");
  expect(modelName("google/gemini-4-neon")).toBe("Gemini 4 Neon");
  expect(modelName("claude-haiku-5-5-20261001")).toBe("Haiku 5.5");
  expect(modelName("some-other")).toBe("some-other");
  const quiet = targetView(
    readTargetManifest(
      await fx.bundle("view2", { runtime: {}, models: { default: {} } }),
    ),
    info,
  );
  expect(quiet.missing).toEqual(["memory"]);
});
