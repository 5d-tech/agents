// The smallest Portal agent: no model, no runtime. It answers each prompt
// with the prompt's text. Build: `bun run build:echo`.

import { contentText, createAgentServer } from "@portal-protocol/core/v1";

export const agent = createAgentServer({
  name: "echo",
  description: "Says back what you said.",
  runTurn: async (ctx) => {
    const message = ctx.message();
    message.text(`You said: ${contentText(ctx.prompt)}`);
    message.end();
    return { usage: { inputTokens: 0, outputTokens: 0 } };
  },
});

if (import.meta.main)
  Bun.serve({
    hostname: process.env.HOST,
    port: Number(process.env.PORT ?? 8080),
    fetch: agent.fetch,
    // Above the SDK's 5-second heartbeat, so event streams stay open.
    idleTimeout: 255,
  });
