// The agent's entry point: `bun build assistant/main.ts --target
// bun --outfile assistant/dist/agent.js`, then run it as any axe
// agent. The state is kept in $ASSISTANT_STATE, or ./assistant-state.json.
import { serveApp } from "@5d-tech/scene-loop";
import { createAssistant } from "./app.ts";

const agent = await serveApp(
  createAssistant({
    stateFile: process.env.ASSISTANT_STATE ?? "assistant-state.json",
  }),
  { manifestPath: new URL("../agent.json", import.meta.url).pathname },
);
Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT ?? 8080),
  fetch: agent.fetch,
  idleTimeout: 255,
});
console.log(
  `assistant: serving on ${process.env.HOST ?? "localhost"}:${process.env.PORT ?? 8080}`,
);
