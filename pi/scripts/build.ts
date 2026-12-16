// Bundles the Pi Portal proxy into dist/agent.js with Photon's wasm beside it.

import { join } from "node:path";
import { bundlePiAgent } from "@5d-tech/agent-core/build";

const root = join(import.meta.dir, "..");

await bundlePiAgent({
  entrypoint: join(root, "src", "server.ts"),
  outdir: join(root, "dist"),
});

console.log(`built ${join(root, "dist", "agent.js")}`);
