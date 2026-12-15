// The agent's entry point. `bun run build` bundles it into dist/agent.js,
// which agent.json starts; then run it as any axe agent (`aex run . --web`).
// The manifest is one folder up from the bundle, in dist/.
import { serveApp } from "@5d-tech/scene-loop";
import { createTriage } from "./app.ts";

const agent = await serveApp(createTriage(), {
  manifestPath: new URL("../agent.json", import.meta.url).pathname,
});
Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT ?? 8080),
  fetch: agent.fetch,
  idleTimeout: 255,
});
console.log(
  `triage: serving on ${process.env.HOST ?? "localhost"}:${process.env.PORT ?? 8080}`,
);
