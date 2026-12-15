// The horse's entry point: `bun run build` bundles it to dist/agent.js,
// which `aex run` starts. The horse is kept in $STATE_ROOT/horse.json in a
// sandbox, or ./horse-state.json on your machine. HORSE_HOUR_SECONDS sets
// how long an hour of its day lasts (default 20).

import { join } from "node:path";
import { serveApp } from "@5d-tech/scene-loop";
import { createHorse } from "./app.ts";

const hourSeconds = Number(process.env.HORSE_HOUR_SECONDS ?? 20);

const agent = await serveApp(
  createHorse({
    stateFile: process.env.STATE_ROOT
      ? join(process.env.STATE_ROOT, "horse.json")
      : "horse-state.json",
    hourMs:
      Number.isFinite(hourSeconds) && hourSeconds > 0
        ? hourSeconds * 1000
        : 20_000,
  }),
  // From src/main.ts and from the bundle in dist/, the manifest is one up.
  { manifestPath: new URL("../agent.json", import.meta.url).pathname },
);
Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT ?? 8080),
  fetch: agent.fetch,
  idleTimeout: 255,
});
console.log(
  `horse: serving on ${process.env.HOST ?? "localhost"}:${process.env.PORT ?? 8080}`,
);
