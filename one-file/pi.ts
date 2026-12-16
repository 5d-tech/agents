// A Pi coding agent (read, write, edit, bash) on the agrt APIs: the model
// broker, the runtime's tools, memory recall and the agent folders. Each
// module that needs the runtime turns itself off without one.
// Build: `bun run build:pi`.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connectPiRuntime,
  context,
  createAxeAgent,
  files,
  modelFacts,
  runtimeTools,
  streamRetry,
} from "@5d-tech/agent-core/pi";

export async function createAgent(env = process.env) {
  return createAxeAgent({
    name: "pi-agent",
    description: "A coding agent that works in its own folder.",
    runtime: await connectPiRuntime(env),
    systemPrompt: "You are a careful coding agent. Say what you actually did.",
    // Pi's tools work here; STATE_ROOT outlives the sandbox.
    cwd: env.STATE_ROOT ?? process.cwd(),
    // Pi's own config folder: private, so ~/.pi stays out of the agent.
    agentDir: mkdtempSync(join(tmpdir(), "pi-agent-")),
    modules: [
      modelFacts(),
      runtimeTools(),
      streamRetry(),
      context({ env }),
      files({ env }),
    ],
  });
}

if (import.meta.main) {
  const agent = await createAgent();
  Bun.serve({
    hostname: process.env.HOST,
    port: Number(process.env.PORT ?? 8080),
    fetch: agent.fetch,
    // Above the SDK's 5-second heartbeat, so event streams stay open.
    idleTimeout: 255,
  });
}
