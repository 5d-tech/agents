// Bundles Morphy's server (src/server.ts) into dist/agent.js, with
// Pi's image resizer (Photon) wasm beside it, so Pi can resize images in the
// sandbox (`bundlePiAgent`).

import { join } from "node:path";
import { bundlePiAgent } from "@5d-tech/agent-core/build";

const root = join(import.meta.dir, "..");
await bundlePiAgent({
  entrypoint: join(root, "src", "server.ts"),
  outdir: join(root, "dist"),
});
