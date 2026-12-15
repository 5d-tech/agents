// Builds the agent:
//   dist/page.html  the scene (shell + bundled script), shipped and sent with setScene
//   dist/agent.js   the agent, one file, run by the host (agent.json entrypoint)
// The weights are fetched by scripts/weights.ts (`bun run build` runs it first).
//
// Run: bun scripts/build.ts

import { existsSync, mkdirSync } from "node:fs";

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
const page = shell.replace(SLOT, () => `<script>${script}</script>`);
await Bun.write(path("dist/page.html"), page);

const agent = await Bun.build({
  entrypoints: [path("src/main.ts")],
  target: "bun",
  outdir: path("dist"),
  naming: "agent.js",
});
if (!agent.success)
  throw new Error(`agent build failed:\n${agent.logs.join("\n")}`);

console.log(
  `page.html ${(page.length / 1024).toFixed(1)} KiB · agent.js built${existsSync(path("weights/pengpt.npz")) ? "" : " · weights/pengpt.npz is missing: run `bun run weights`"}`,
);
