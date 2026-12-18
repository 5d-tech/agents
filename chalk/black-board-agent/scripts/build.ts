// Builds the agent:
//   dist/board.html       the scene (shell + bundled script), shipped and sent with setScene
//   dist/board.dev.html   the same scene as a standalone page, for dev mode in a browser
//   dist/agent.bundle.js  the harness, one file, run by agrt (agent.json entrypoint)
//
// Run: bun scripts/build.ts

import { mkdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const path = (p: string) => Bun.fileURLToPath(new URL(p, root));

mkdirSync(path("dist"), { recursive: true });

const scene = await Bun.build({
  entrypoints: [path("src/scene/main.ts")],
  target: "browser",
  format: "iife",
  minify: true,
});
if (!scene.success || !scene.outputs[0])
  throw new Error(`scene build failed:\n${scene.logs.join("\n")}`);
const script = (await scene.outputs[0].text()).replaceAll(
  "</script",
  "<\\/script",
);

const shell = await Bun.file(path("src/scene/shell.htm")).text();
const SLOT = "<!--SCENE_SCRIPT-->";
if (!shell.includes(SLOT))
  throw new Error("shell.htm has no SCENE_SCRIPT slot");
const board = shell.replace(SLOT, () => `<script>${script}</script>`);
await Bun.write(path("dist/board.html"), board);
await Bun.write(
  path("dist/board.dev.html"),
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Blackboard dev</title></head><body>${board}</body></html>`,
);

const harness = await Bun.build({
  entrypoints: [path("src/harness/main.ts")],
  target: "bun",
  outdir: path("dist"),
  naming: "agent.bundle.js",
});
if (!harness.success)
  throw new Error(`harness build failed:\n${harness.logs.join("\n")}`);

console.log(
  `board.html ${(board.length / 1024).toFixed(1)} KiB · agent.bundle.js built`,
);
