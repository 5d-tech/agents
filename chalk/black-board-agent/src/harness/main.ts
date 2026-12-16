// The blackboard's entrypoint: a custom Portal harness. agrt starts it with
// `sh -c` in the bundle root and the platform's environment
// (protocols/axe/specs/agent-process.md); it must serve portal.v1 on HOST:PORT.
// Locally: `bun src/harness/main.ts` (after `bun run build`, for board.html).
//
// The opening turn installs the board with no model call, so it is on screen
// and approved before the first request. Each request streams the model's op
// lines onto the board (agent.ts).
//
// Env: TOKENS_URL + AGRT_AUTH_TOKEN (platform) or OPENROUTER_API_KEY (local;
// TOKENS_MODEL and LOOK_MODEL pick the models). BOARD_DEBUG=1 shows the latency
// readout; BOARD_PACE sets the default drawing pace; BOARD_LOOKS how many rounds
// the agent looks at its drawing, fixes it and checks the fix (default 1, 0 = never).
// Whether the drawing model can see (then it looks too) comes from rt://info.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAgentServer } from "@portal-protocol/core/v1";
import { createTexRenderer } from "../board/tex.ts";
import { blackboardAgent } from "./agent.ts";
import { createStreamChat, modelAccessFrom } from "./model.ts";
import { drawerSeesFrom, runtimeAccessFrom } from "./runtime.ts";

/** The scene document: next to the bundle when packed, in dist/ in dev. */
function loadBoard(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.BOARD_HTML,
    join(here, "board.html"),
    join(here, "../../dist/board.html"),
  ];
  for (const file of candidates)
    if (file && existsSync(file)) return readFileSync(file, "utf8");
  throw new Error("board.html not found: run `bun run build` first");
}

const access = modelAccessFrom(process.env);
// A drawing is a few dozen elements; a cap also keeps the credit a provider
// reserves per request small.
// Detailed passes write many elements (shading is several per shape).
const streamChat = access
  ? createStreamChat(access, { maxTokens: 6000 })
  : undefined;
const looks = Number(process.env.BOARD_LOOKS ?? 1);
// Locally, DRAW_SEES=1 says the drawing model (TOKENS_MODEL) can see.
const drawerSees = drawerSeesFrom(
  runtimeAccessFrom(process.env),
  process.env.DRAW_SEES === "1",
);

const agent = createAgentServer(
  blackboardAgent({
    boardHtml: loadBoard(),
    debug: process.env.BOARD_DEBUG === "1",
    pace: Number(process.env.BOARD_PACE ?? 1) || 1,
    streamChat,
    // Loaded now so the first equation doesn't wait on MathJax.
    tex: createTexRenderer(),
    looks: Number.isFinite(looks) ? looks : 1,
    drawerSees,
  }),
);

const server = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number(process.env.PORT ?? 4760),
  // Bun's maximum: a turn that waits on a model must not lose its stream.
  idleTimeout: 255,
  fetch: agent.fetch,
});

console.log(
  `blackboard listening on http://localhost:${server.port}; model ${access ? `draw ${access.models.draw}, look ${access.models.look} via ${access.via}` : "not configured"}`,
);

for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    void server.stop(true).then(() => process.exit(0));
  });
