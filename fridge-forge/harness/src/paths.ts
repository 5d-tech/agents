// Where the bundle's files are: the folder holding agent.json. The built
// harness runs as dist/agent.js (bundle root one level up); in development it
// runs as harness/src/server.ts (two levels up).

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function findBundleRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    if (existsSync(join(dir, "agent.json"))) return dir;
    dir = dirname(dir);
  }
  throw new Error("could not find agent.json above the harness");
}
