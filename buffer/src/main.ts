// The buffer agent's entry point: `bun run build` bundles it to
// dist/agent.js, which `aex run` starts. The buffers, the modes' code and
// the images are kept in $STATE_ROOT/buffer in a sandbox, or ./buffer-state
// on your machine, and every buffer's mode starts again here. CodeMirror
// ships beside the bundle in vendor/ and is read once here.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { serveApp } from "@5d-tech/scene-loop";
import { picAccessFrom } from "@5d-tech/agent-core";
import { createBuffer, SCENE_FILE_ACCESS } from "./app.ts";

// dist/agent.js and src/main.ts are both one folder below the agent's root.
const root = new URL("../", import.meta.url);
const codemirror = new Uint8Array(
  await readFile(new URL("vendor/codemirror.iife.min.js", root)),
);

const buffer = createBuffer({
  codemirror,
  agrt: picAccessFrom(process.env).root
    ? (Bun.which("agrt") ?? undefined)
    : undefined,
  stateDir: process.env.STATE_ROOT
    ? join(process.env.STATE_ROOT, "buffer")
    : "buffer-state",
});
const agent = await serveApp(buffer.app, {
  manifestPath: new URL("agent.json", root).pathname,
  scene: { fileAccess: SCENE_FILE_ACCESS },
});
await buffer.start(agent.engine);
Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT ?? 8080),
  fetch: agent.fetch,
  // Above the SDK's 5-second heartbeat, so event streams stay open.
  idleTimeout: 255,
});
console.log(
  `buffer: serving on ${process.env.HOST ?? "localhost"}:${process.env.PORT ?? 8080}`,
);
