// Entrypoint: the custom harness. agrt starts it (agent.json `entrypoint`)
// in the bundle root with HOST, PORT, TOKENS_URL and AGRT_AUTH_TOKEN
// (protocols/axe/specs/agent-process.md). It serves portal.v1 on HOST:PORT; the
// card at /portal.v1/ is the readiness probe. The same file runs from
// source on a developer machine: `bun src/agent/main.ts`.
//
// The scene is the built Vite app (app/ -> dist/scene). It is read once at
// start; a missing or invalid build stops the process before it serves. Its
// large text (the JS) reaches the client as session files, which each
// session publishes the first time it installs the scene
// (src/agent/scene-files.ts).

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AgentServer, createAgentServer } from "@portal-protocol/core/v1";
import { gzipEventStream } from "@portal-protocol/core/v1/node";
import { EVENT_SAY } from "../games/blackjack/contract/view.ts";
import { createBanter } from "../games/blackjack/dealer/banter.ts";
import { blackjackAgent } from "./brain.ts";
import {
  createComplete,
  createCompleteTools,
  modelAccessFrom,
  teacherAccessFrom,
} from "./model.ts";
import { loadPrompts } from "./prompts.ts";
import { readSceneFolder, sessionFileStore } from "./scene-files.ts";

/** The built scene folder: BLACKJACK_SCENE_DIR, beside the bundled
 * entrypoint, or dist/scene from source. Throws when none has index.html. */
function sceneDirectory(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.BLACKJACK_SCENE_DIR,
    join(here, "scene"), // dist/agent.bundle.js -> dist/scene
    join(here, "..", "..", "dist", "scene"), // src/agent/main.ts
  ].filter((p): p is string => !!p);
  const found = candidates.find((dir) => existsSync(join(dir, "index.html")));
  if (!found)
    throw new Error(
      `scene build not found; run \`bun run build\` (looked in ${candidates.join(", ")})`,
    );
  return found;
}

const prompts = loadPrompts();
const scene = await readSceneFolder(sceneDirectory());
const access = modelAccessFrom(process.env);
const complete = access ? createComplete(access) : undefined;
// The teacher needs tool calling: its own alias (`teacher`) on the broker.
// BLACKJACK_TEACHER=off keeps the scripted coach even with model access.
const teacherAccess =
  process.env.BLACKJACK_TEACHER === "off"
    ? undefined
    : teacherAccessFrom(process.env);
const completeTools = teacherAccess
  ? createCompleteTools(teacherAccess)
  : undefined;

let server: AgentServer | undefined;
const banter = complete
  ? createBanter(complete, prompts, (sessionId, sceneId, line) => {
      try {
        server?.custom(
          sessionId,
          sceneId,
          EVENT_SAY,
          JSON.parse(JSON.stringify(line)),
        );
      } catch {
        // The scene was replaced or the session closed: drop the line.
      }
    })
  : undefined;

server = createAgentServer({
  ...blackjackAgent({
    prompts,
    scene,
    complete,
    banter,
    completeTools,
    server: () => server,
    // Teacher run diagnostics on stderr: tool names, refusals, faults.
    teacherOptions: { log: (line) => console.error(line) },
  }),
  // The scene's large text files are session files (src/agent/scene-files.ts).
  files: { store: sessionFileStore(process.env) },
  compressEvents: gzipEventStream,
});

const listener = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number(process.env.PORT ?? 4760),
  // Bun's maximum: a chat turn that waits for a model must not lose its stream.
  idleTimeout: 255,
  fetch: server.fetch,
});

console.log(
  `black-jack listening on http://localhost:${listener.port}/portal.v1/`,
);
console.log(`prompts from ${prompts.dir}`);
console.log(
  access
    ? `model ${access.model} via ${new URL(access.completionsUrl).host}`
    : "no model access: scripted dealer only (set TOKENS_URL + AGRT_AUTH_TOKEN, or OPENROUTER_API_KEY)",
);
console.log(
  teacherAccess
    ? `teacher ${teacherAccess.model}`
    : "no teacher model: the scripted coach teaches",
);

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    listener.stop(true);
    process.exit(0);
  });
