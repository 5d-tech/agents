// Scene bundles in nested tests: an agent that sends its scene as files (`entry` + `files`), like @agency/croaker (index.html plus
// three.iife.min.js as a `files:` reference), must show that scene in Q's nested test window. Before, only a one-file page was shown and the
// window fell back to the chat (Ash's "Testing Croaker" session, Dec 27, 2026). @agency/duet sends one inline `html` and always worked.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { JsonObject } from "@portal-protocol/core/v1";
import {
  foldSceneBundle,
  isSceneBundle,
  scenePage,
} from "../src/fork-relay.ts";
import { createTargetFixture, startTarget } from "./fork-target-fixture.ts";

setDefaultTimeout(30_000);

const reader =
  (files: Record<string, string | Uint8Array>) =>
  (path: string, sha: string | undefined) => {
    const v = files[path];
    if (v === undefined) return undefined;
    const bytes = typeof v === "string" ? new TextEncoder().encode(v) : v;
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
  const payload = {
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
  expect(isSceneBundle(payload as JsonObject)).toBe(true);
  expect(scenePage(payload as JsonObject).notShown).toContain("2 files");
  const folded = foldSceneBundle(
    payload as JsonObject,
    reader({ "scene/three.iife.min.js": three }),
  );
  expect(folded.notShown).toBeUndefined();
  expect(folded.html).not.toMatch(/<script[^>]*\ssrc=/);
  expect(folded.html).toContain("window.THREE={REVISION:'x'};");
  expect(folded.html).toContain("<\\/script> inside");
  expect(folded.html).toContain("<script>go()</script>");
});

test("stylesheets, CSS urls, images and module imports of bundle files are folded in; a missing file says why", () => {
  const payload = {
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
  const folded = foldSceneBundle(payload as JsonObject, reader({}));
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
    } as JsonObject,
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
    } as JsonObject,
    reader({ "scene/a.js": "x" }),
  );
  expect(bad.notShown).toContain("a.js");
  // One inline page is not a bundle to fold.
  expect(isSceneBundle({ html: "<p>x</p>" } as JsonObject)).toBe(false);
  expect(
    isSceneBundle({
      entry: "index.html",
      files: { "index.html": { text: "x" } },
    } as JsonObject),
  ).toBe(false);
});

type SeenScene = {
  html: string | undefined;
  notShown?: string;
};
/** The host keeps its options private; a test may still watch the scenes it relays. */
type SceneHookHost = {
  options: { onScene?: (scene: SeenScene) => void };
};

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
  (t.host as unknown as SceneHookHost).options.onScene = (scene) =>
    seen.push(scene);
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
  (t.host as unknown as SceneHookHost).options.onScene = (scene) =>
    seen.push(scene);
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
