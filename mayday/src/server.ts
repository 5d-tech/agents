// The entrypoint: serves the Mayday agent over Portal on HOST:PORT. The
// controller's model comes from the platform broker in a sandbox, or from
// OpenRouter when OPENROUTER_API_KEY is set on a developer's machine. The
// built cockpit (dist/cockpit) is read once at start; its script reaches the
// client as a session file (src/scene-files.ts).

import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  modelAccessFrom,
  stopOnSignals,
  withModelAlias,
} from "@5d-tech/agent-core";
import { createAgentServer } from "@portal-protocol/core/v1";
import { maydayAgent } from "./agent.ts";
import { readSceneFolder, sessionFileStore } from "./scene-files.ts";

/** The model the `default` alias stands for outside the broker. */
const DIRECT_MODEL = "anthropic/claude-haiku-5.5";

/** The built cockpit folder: beside the bundle, or in `dist/` from source. */
function cockpitDirectory(): string {
  const beside = join(import.meta.dir, "cockpit");
  return existsSync(join(beside, "index.html"))
    ? beside
    : join(import.meta.dir, "..", "dist", "cockpit");
}

const access = modelAccessFrom(process.env, DIRECT_MODEL, {
  default: DIRECT_MODEL,
});
const agent = createAgentServer({
  ...maydayAgent({
    cockpit: await readSceneFolder(cockpitDirectory()),
    model: access ? withModelAlias(access, "default") : undefined,
  }),
  // The cockpit's script is a session file (src/scene-files.ts).
  files: { store: sessionFileStore(process.env) },
});
const server = Bun.serve({
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 4760),
  fetch: agent.fetch,
});
stopOnSignals(server);
console.log(`mayday listening on http://${server.hostname}:${server.port}`);
if (!access)
  console.log("no model access: the controller speaks from the guidance alone");
