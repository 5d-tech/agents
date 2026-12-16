// The entrypoint. The host starts it with `sh -c` in the bundle root and
// the platform's environment (axe/specs/agent-process.md); it serves
// portal.v1 on HOST:PORT. Locally: `bun run build`, then `bun src/main.ts`.
//
// PenGPT runs in this process from weights/pengpt.npz, which ships in the
// agent file. The scene gets only the strokes.
//
// Env: TOKENS_URL + AGRT_AUTH_TOKEN (a host's model broker), or
// OPENROUTER_API_KEY (a developer's machine; TOKENS_MODEL picks the model).
// PENGPT_WEIGHTS and PENGPT_PAGE override where the weights and the scene
// document are read from.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  modelAccessFrom,
  stopOnSignals,
  withModelAlias,
} from "@5d-tech/agent-core";
import { createAgentServer } from "@portal-protocol/core/v1";
import { penAgent } from "./agent.ts";
import { createComplete } from "./model.ts";
import { PenEngine } from "./pen/engine.ts";

const here = dirname(fileURLToPath(import.meta.url));

/** The first of `candidates` that exists. */
function find(what: string, candidates: (string | undefined)[]): string {
  for (const file of candidates) if (file && existsSync(file)) return file;
  throw new Error(`${what} not found: run \`bun run build\` first`);
}

// From dist/agent.js and from src/main.ts, the bundle root is one up.
const weights = find("weights/pengpt.npz", [
  process.env.PENGPT_WEIGHTS,
  join(here, "../weights/pengpt.npz"),
]);
const page = find("dist/page.html", [
  process.env.PENGPT_PAGE,
  join(here, "page.html"),
  join(here, "../dist/page.html"),
]);

const started = performance.now();
const pen = new PenEngine(weights);

// Through the broker the alias "default" is the model the launch pinned;
// OpenRouter needs a real model id for it.
const access = modelAccessFrom(process.env, "default", {
  default: "anthropic/claude-sonnet-5.5",
});
const model =
  access?.model === "default" ? withModelAlias(access, "default") : access;

const agent = createAgentServer(
  penAgent({
    pageHtml: readFileSync(page, "utf8"),
    pen,
    complete: model
      ? createComplete(model, { hands: pen.hands.length })
      : undefined,
  }),
);

const server = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number(process.env.PORT ?? 4770),
  // Bun's maximum: a turn that waits on a model must not lose its stream.
  idleTimeout: 255,
  fetch: agent.fetch,
});

console.log(
  `pengpt listening on http://localhost:${server.port}; ${pen.hands.length} hands, ${pen.fast ? "WebAssembly SIMD" : "plain JavaScript"}, handwriting model ready in ${Math.round(performance.now() - started)} ms; thinking model ${model ? `${model.model} via ${model.via}` : "not configured"}`,
);

// The drawing model is read once the server answers, so that the first
// drawing does not wait for it and the greeting does not wait at all.
setTimeout(() => {
  const at = performance.now();
  pen.loadSketch();
  console.log(
    `drawing model ready in ${Math.round(performance.now() - at)} ms`,
  );
}, 50);

stopOnSignals(server);
