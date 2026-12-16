// Bundles Fridge-Forge's harness (harness/src/server.ts) into dist/agent.js,
// with Pi's image resizer (Photon) wasm beside it, so Pi can resize an image
// the person uploads (`bundlePiAgent`).

import { join } from "node:path";
import { bundlePiAgent } from "@5d-tech/agent-core/build";

const root = join(import.meta.dir, "..");
await bundlePiAgent({
  entrypoint: join(root, "harness", "src", "server.ts"),
  outdir: join(root, "dist"),
});
