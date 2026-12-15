// Builds morphy on @5d-tech/scene-loop into loop/, a folder `aex run` takes:
// the server bundled into loop/dist/agent.js, with the canvas, SYSTEM.md
// and DESIGN.md copied beside loop/agent.json (src/loop/main.ts finds them
// there). Run `bun run build:canvas` first; `bun run build:loop` does both.

import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const out = join(root, "loop");
await mkdir(join(out, "dist"), { recursive: true });
const built = await Bun.build({
  entrypoints: [join(root, "src", "loop", "main.ts")],
  target: "bun",
  outdir: join(out, "dist"),
  naming: "agent.js",
});
if (!built.success) {
  for (const log of built.logs) console.error(log);
  throw new Error("the loop morphy did not build");
}
await copyFile(
  join(root, "dist", "canvas.html"),
  join(out, "dist", "canvas.html"),
);
for (const name of ["SYSTEM.md", "DESIGN.md"])
  await copyFile(join(root, name), join(out, name));
console.log("loop/: dist/agent.js, dist/canvas.html, SYSTEM.md, DESIGN.md");
