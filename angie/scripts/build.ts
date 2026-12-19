// Builds Angie's agent file contents into bundle/: the entrypoint as one
// file (dist/agent.js), the scenes skill copied from .agents/bundle-skills/scenes in
// a 5d-tech/protocols checkout (PROTOCOLS, or a `protocols` clone beside this
// repository), which tells the model how to use the scene tools,
// and Angie's own skills from skills/ (when and how she draws cards).
// `bundlePiAgent` puts Pi's image resizer (Photon) wasm beside agent.js.

import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { bundlePiAgent } from "@5d-tech/agent-core/build";

const root = join(import.meta.dir, "..");
const bundle = join(root, "bundle");
const protocols = process.env.PROTOCOLS ?? join(root, "..", "..", "protocols");
const scenesSkill = join(protocols, ".agents", "bundle-skills", "scenes");
if (!existsSync(scenesSkill)) {
  throw new Error(
    `No scenes skill at ${scenesSkill}. Set PROTOCOLS to a 5d-tech/protocols checkout.`,
  );
}

await bundlePiAgent({
  entrypoint: join(root, "src", "server.ts"),
  outdir: join(bundle, "dist"),
});

const skills = join(bundle, "skills");
rmSync(skills, { recursive: true, force: true });
cpSync(scenesSkill, join(skills, "scenes"), { recursive: true });
cpSync(join(root, "skills"), skills, { recursive: true });
console.log(`built ${join(bundle, "dist", "agent.js")} and ${skills}`);
