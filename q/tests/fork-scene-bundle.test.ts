// Scene bundles in nested tests: an agent that sends its scene as files (`entry` + `files`), like @agency/croaker (index.html plus
// three.iife.min.js as a `files:` reference), must show that scene in Q's nested test window. Before, only a one-file page was shown and the
// window fell back to the chat (Ash's "Testing Croaker" session, Dec 27, 2026). @agency/duet sends one inline `html` and always worked.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonObject } from "@portal-protocol/core/v1";
import {
  foldSceneBundle,
  isSceneBundle,
  scenePage,
} from "../src/fork-relay.ts";
import {
  type ForkHost,
  MAX_SCENE_FILE_BYTES,
  openSessionFilesRoot,
  readSessionFileFrom,
} from "../src/fork-test.ts";
import { isObjectValue, isString } from "../src/runtime-value.ts";
import { createTargetFixture, startTarget } from "./fork-target-fixture.ts";

setDefaultTimeout(30_000);

const reader =
  (files: Record<string, string | Uint8Array>) =>
  (path: string, sha: string | undefined) => {
    const v = files[path];
    if (v === undefined) return undefined;
    const bytes = isString(v) ? new TextEncoder().encode(v) : v;
    if (
      sha !== undefined &&
      createHash("sha256").update(bytes).digest("hex") !== sha
    )
      return undefined;
    return bytes;
  };

test("a bundle's classic script sent as a session file is inlined, as Croaker's three.js is", () => {
  const three = "window.THREE={REVISION:'x'};\n// </script> inside";
  const sha = createHash("sha256").update(three).digest("hex");
  const payload: JsonObject = {
    entry: "index.html",
    files: {
      "index.html": {
        text: '<!doctype html><body><canvas></canvas><script src="three.iife.min.js"></script><script>go()</script></body>',
      },
      "three.iife.min.js": {
        file: `files:scene/three.iife.min.js?sha256=${sha}`,
      },
    },
  };
  expect(isSceneBundle(payload)).toBe(true);
  expect(scenePage(payload).notShown).toContain("2 files");
  const folded = foldSceneBundle(
    payload,
    reader({ "scene/three.iife.min.js": three }),
  );
  expect(folded.notShown).toBeUndefined();
  expect(folded.html).not.toMatch(/<script[^>]*\ssrc=/);
  expect(folded.html).toContain("window.THREE={REVISION:'x'};");
  expect(folded.html).toContain("<\\/script> inside");
  expect(folded.html).toContain("<script>go()</script>");
});

test("stylesheets, CSS urls, images and module imports of bundle files are folded in; a missing file says why", () => {
  const payload: JsonObject = {
    entry: "index.html",
    fileAccess: ["out/"],
    files: {
      "index.html": {
        text: '<link rel="stylesheet" href="css/a.css"><img src="img/p.svg"><script type="module" src="js/app.js"></script>',
      },
      "css/a.css": {
        text: '@import "b.css"; body{background:url(../img/p.svg)}',
      },
      "css/b.css": { text: "p{color:red}" },
      "img/p.svg": { text: "<svg/>" },
      "js/app.js": {
        text: 'import { n } from "./lib.js"; export const m = n;',
      },
      "js/lib.js": { text: "export const n = 1;" },
    },
  };
  const folded = foldSceneBundle(payload, reader({}));
  expect(folded.notShown).toBeUndefined();
  expect(folded.fileAccess).toEqual(["out/"]);
  expect(folded.html).toContain("<style>p{color:red}");
  expect(folded.html).toContain('url("data:image/svg+xml;base64,');
  expect(folded.html).toContain('<img src="data:image/svg+xml;base64,');
  const mod = /import \{ n \} from "data:text\/javascript;base64,([^"]+)"/.exec(
    folded.html ?? "",
  );
  expect(mod).not.toBeNull();
  expect(Buffer.from(mod?.[1] ?? "", "base64").toString()).toBe(
    "export const n = 1;",
  );
  const missing = foldSceneBundle(
    {
      entry: "index.html",
      files: {
        "index.html": { text: '<script src="gone.js"></script>' },
        "gone.js": { file: "files:scene/gone.js" },
      },
    },
    reader({}),
  );
  expect(missing.html).toBeUndefined();
  expect(missing.notShown).toContain("gone.js");
  // A file whose bytes do not match the pinned hash is not used.
  const bad = foldSceneBundle(
    {
      entry: "index.html",
      files: {
        "index.html": { text: '<script src="a.js"></script>' },
        "a.js": { file: `files:scene/a.js?sha256=${"0".repeat(64)}` },
      },
    },
    reader({ "scene/a.js": "x" }),
  );
  expect(bad.notShown).toContain("a.js");
  // One inline page is not a bundle to fold.
  expect(isSceneBundle({ html: "<p>x</p>" })).toBe(false);
  expect(
    isSceneBundle({
      entry: "index.html",
      files: { "index.html": { text: "x" } },
    }),
  ).toBe(false);
});

type SeenScene = {
  html: string | undefined;
  notShown?: string;
};
/** The host keeps its options private; a test may still watch the scenes it relays. */
function sceneHook(host: ForkHost) {
  const options = Object.getOwnPropertyDescriptor(host, "options")?.value;
  if (!isObjectValue(options)) throw Error("The host has no options");
  return {
    set onScene(fn: (scene: SeenScene) => void) {
      Object.defineProperty(options, "onScene", {
        value: fn,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    },
  };
}

const fx = await createTargetFixture();
afterAll(fx.cleanup);

const LIB = "window.LIB = 'lib loaded';";
const bundleAgent = (
  scene: string,
) => `import { createAgentServer } from ${JSON.stringify(fileURLToPath(import.meta.resolve("@portal-protocol/core/v1")))};
import { FilesRootStore } from ${JSON.stringify(new URL("../vendor/axe-kit/files-store.ts", import.meta.url).pathname)};
import { createHash } from "node:crypto";
const lib = new TextEncoder().encode(${JSON.stringify(LIB)});
const agent = createAgentServer({ name: "Bundled", capabilities: ["scene.v1"], openingPrompt: "start", files: { store: new FilesRootStore(process.env.FILES_ROOT) },
  runTurn: async (ctx) => {
    if (ctx.turnId === "opening" || ${JSON.stringify(scene)} === "later") {
      if (ctx.turnId === "opening" && ${JSON.stringify(scene)} === "later") { ctx.message().text("chat only at first"); return { usage: { inputTokens: 0, outputTokens: 0 } }; }
      const saved: any = await ctx.publishFile("scene/lib.js", lib);
      const sha = saved?.payload?.sha256 ?? createHash("sha256").update(lib).digest("hex");
      ctx.setScene({ sceneId: ctx.newSceneId(), title: "Bundled", entry: "index.html", files: { "index.html": { text: '<!doctype html><p>bundled scene</p><script src="lib.js"></script>' }, "lib.js": { file: "files:scene/lib.js?sha256=" + sha } } });
    }
    ctx.message().text("ok");
    return { usage: { inputTokens: 0, outputTokens: 0 } };
  },
});
Bun.serve({ hostname: process.env.HOST, port: Number(process.env.PORT), fetch: agent.fetch });
`;

async function bundledTarget(name: string, when: "opening" | "later") {
  const dir = await fx.bundle(name);
  const src = `${dir}/../${name}-agent.ts`;
  await Bun.write(src, bundleAgent(when));
  const out = await Bun.build({
    entrypoints: [src],
    target: "bun",
    naming: "agent.js",
  });
  if (!out.success)
    throw new AggregateError(out.logs, "bundle agent build failed");
  await Bun.write(`${dir}/dist/agent.js`, (await out.outputs[0]?.text()) ?? "");
  return dir;
}

test("a nested agent whose opening scene is a bundle shows the folded page, script included", async () => {
  const upstream = fx.fakeUpstream();
  const seen: SeenScene[] = [];
  const t = await startTarget(
    fx,
    await bundledTarget("bundle-open", "opening"),
    upstream.url,
  );
  sceneHook(t.host).onScene = (scene) => seen.push(scene);
  try {
    await t.launch();
    await Bun.sleep(500);
    const scene = t.host.scenes[0];
    expect(scene).toBeDefined();
    expect(scene.html).toContain("bundled scene");
    expect(scene.html).toContain(LIB);
    expect(scene.html).not.toMatch(/<script[^>]*\ssrc=/);
    expect(seen[0]?.html).toContain(LIB);
    expect(seen[0]?.notShown).toBeUndefined();
  } finally {
    await t.host.close(undefined, 1500);
    upstream.stop();
  }
});

test("a nested agent that installs a bundle scene later, in a turn, shows it too", async () => {
  const upstream = fx.fakeUpstream();
  const seen: SeenScene[] = [];
  const t = await startTarget(
    fx,
    await bundledTarget("bundle-later", "later"),
    upstream.url,
  );
  sceneHook(t.host).onScene = (scene) => seen.push(scene);
  try {
    await t.launch();
    expect(t.host.scenes.length).toBe(0);
    await t.ask("open scene");
    await Bun.sleep(500);
    expect(seen.length).toBe(1);
    expect(seen[0].html).toContain(LIB);
    expect(seen[0].notShown).toBeUndefined();
  } finally {
    await t.host.close(undefined, 1500);
    upstream.stop();
  }
});

test("session files fold from FILES_ROOT, and symlinks, FIFOs, and oversized files are refused", () => {
  const root = mkdtempSync(join(tmpdir(), "q-scene-root-"));
  const outside = mkdtempSync(join(tmpdir(), "q-scene-out-"));
  const files = openSessionFilesRoot(root);
  try {
    mkdirSync(join(root, "scene"));
    const body = "console.log('ok')\n";
    writeFileSync(join(root, "scene", "lib.js"), body);
    const sha = createHash("sha256").update(body).digest("hex");
    const plain = readSessionFileFrom(files, "scene/lib.js", undefined);
    expect(plain && new TextDecoder().decode(plain)).toBe(body);
    const pinned = readSessionFileFrom(files, "scene/lib.js", sha);
    expect(pinned && new TextDecoder().decode(pinned)).toBe(body);
    expect(
      readSessionFileFrom(files, "scene/lib.js", "0".repeat(64)),
    ).toBeUndefined();

    writeFileSync(join(outside, "secret.txt"), "host secret");
    symlinkSync(join(outside, "secret.txt"), join(root, "scene", "leak.txt"));
    expect(
      readSessionFileFrom(files, "scene/leak.txt", undefined),
    ).toBeUndefined();

    symlinkSync(outside, join(root, "escape"));
    expect(
      readSessionFileFrom(files, "escape/secret.txt", undefined),
    ).toBeUndefined();

    const fifo = join(root, "scene", "pipe");
    const made = Bun.spawnSync(["mkfifo", fifo]);
    expect(made.exitCode).toBe(0);
    const started = Date.now();
    expect(readSessionFileFrom(files, "scene/pipe", undefined)).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);

    writeFileSync(join(root, "scene", "big.bin"), Buffer.alloc(64, 1));
    expect(
      readSessionFileFrom(files, "scene/big.bin", undefined, 32),
    ).toBeUndefined();
    expect(
      readSessionFileFrom(files, "scene/big.bin", undefined, 64)?.byteLength,
    ).toBe(64);
    expect(MAX_SCENE_FILE_BYTES).toBe(16 * 1024 * 1024);

    expect(
      readSessionFileFrom(files, "../secret.txt", undefined),
    ).toBeUndefined();
    expect(
      readSessionFileFrom(files, "/etc/passwd", undefined),
    ).toBeUndefined();
  } finally {
    closeSync(files.fd);
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

// A scene uses the files directory that the host opened at creation, even if the same name is reused.
test("a replaced scene files root is refused even when the file matches its hash", () => {
  const dir = mkdtempSync(join(tmpdir(), "q-scene-root-"));
  const root = join(dir, "files");
  const moved = join(dir, "moved");
  mkdirSync(root);
  const files = openSessionFilesRoot(root);
  try {
    const body = "original file";
    const sha = createHash("sha256").update(body).digest("hex");
    writeFileSync(join(root, "sample.txt"), body);
    expect(readSessionFileFrom(files, "sample.txt", sha)).toEqual(
      new TextEncoder().encode(body),
    );

    renameSync(root, moved);
    symlinkSync(moved, root);
    expect(readSessionFileFrom(files, "sample.txt", sha)).toBeUndefined();

    rmSync(root);
    mkdirSync(root);
    writeFileSync(join(root, "sample.txt"), body);
    expect(readSessionFileFrom(files, "sample.txt", sha)).toBeUndefined();
  } finally {
    closeSync(files.fd);
    rmSync(dir, { recursive: true, force: true });
  }
});
