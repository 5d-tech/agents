// Croaker's entry point. `bun run build` bundles it into dist/agent.js, which
// agent.json starts; three.js ships beside it in vendor/ and is read once here.

import { readFile } from "node:fs/promises";
import { serveApp } from "@5d-tech/scene-loop";
import { croaker } from "./app.ts";

// dist/agent.js and src/main.ts are both one folder below the agent's root.
const root = new URL("../", import.meta.url);
const three = new Uint8Array(
  await readFile(new URL("vendor/three.iife.min.js", root)),
);

const agent = await serveApp(croaker(three), {
  manifestPath: new URL("agent.json", root).pathname,
});
Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT ?? 8080),
  fetch: agent.fetch,
  // Above the SDK's 5-second heartbeat, so event streams stay open.
  idleTimeout: 255,
});
console.log(
  `croaker: serving on ${process.env.HOST ?? "localhost"}:${process.env.PORT ?? 8080}`,
);
