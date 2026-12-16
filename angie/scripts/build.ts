// Builds Angie's agent file contents into bundle/: the entrypoint as one
// file (dist/agent.js), the scenes skill copied from the repository's
// bundle-skills/scenes, which tells the model how to use the scene tools,
// and Angie's own skills from skills/ (when and how she draws cards).
// `bundlePiAgent` puts Pi's image resizer (Photon) wasm beside agent.js.

import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { bundlePiAgent } from "@5d-tech/agent-core/build";

const root = join(import.meta.dir, "..");
const bundle = join(root, "bundle");

await bundlePiAgent({
  entrypoint: join(root, "src", "server.ts"),
  outdir: join(bundle, "dist"),
});

const skills = join(bundle, "skills");
rmSync(skills, { recursive: true, force: true });
cpSync(
  join(root, "..", "..", "bundle-skills", "scenes"),
  join(skills, "scenes"),
  { recursive: true },
);
cpSync(join(root, "skills"), skills, { recursive: true });
console.log(`built ${join(bundle, "dist", "agent.js")} and ${skills}`);
