// Starts Desktop 97 using the launcher's primary and fast model aliases.
import { readFile } from "node:fs/promises";
import { modelAccessFrom } from "@5d-tech/agent-core";
import { createDesktopAgent } from "./agent.ts";
import { brokerCompletion } from "./builder.ts";
import { desktopFileStore, openDesktopStore } from "./persistence.ts";

const access = modelAccessFrom(process.env, "default", {
  fast: process.env.DESKTOP_FAST_MODEL ?? "",
});
const complete = access
  ? brokerCompletion(access)
  : async () => {
      throw new Error(
        "Custom app building needs a model connection. Your installed apps and templates are still available.",
      );
    };
const agent = createDesktopAgent({
  files: desktopFileStore(
    process.env,
    new URL("../.desktop-state", import.meta.url).pathname,
  ),
  iterative: true,
  routeRequests: true,
  store: await openDesktopStore(
    process.env,
    new URL("../.desktop-state", import.meta.url).pathname,
  ),
  html: await readFile(new URL("../scene/index.html", import.meta.url), "utf8"),
  complete,
});
const server = Bun.serve({
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? "8083"),
  fetch: agent.fetch,
  idleTimeout: 255,
});
console.log(`Desktop 97 listening on http://localhost:${server.port}`);
