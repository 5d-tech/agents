// The agent's entry point. `bun run build` bundles it into dist/agent.js,
// which agent.json starts; then run it as any axe agent (`aex run . --web`).
import { serveApp } from "@5d-tech/scene-loop";
import { tally } from "./app.ts";

const agent = await serveApp(tally, {
  manifestPath: new URL("../agent.json", import.meta.url).pathname,
});
Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT ?? 8080),
  fetch: agent.fetch,
  idleTimeout: 255,
});
console.log(
  `tally: serving on ${process.env.HOST ?? "localhost"}:${process.env.PORT ?? 8080}`,
);
