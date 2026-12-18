// A chat agent on the model broker: each turn sends the conversation so far
// to the model and writes its answer. In a sandbox it reaches the broker
// (PIC_TOKENS_URL, PIC_AUTH_TOKEN); on a laptop, OpenRouter
// (OPENROUTER_API_KEY). Build: `bun run build:chat`.

import {
  type ChatMessage,
  firstChoice,
  isRecord,
  modelAccessFrom,
  postChatCompletion,
  readNumber,
  readString,
  withModelAlias,
} from "@5d-tech/agent-core";
import {
  contentText,
  createAgentServer,
  eventsBeforeTurn,
  parseJsonText,
  transcriptFromEvents,
} from "@portal-protocol/core/v1";

const SYSTEM = "You are a helpful assistant. Answer briefly.";

export const agent = createAgentServer({
  name: "chat",
  description: "A short-spoken assistant.",
  // Rebuild the conversation from the log, not from memory.
  hydration: "events",
  runTurn: async (ctx) => {
    // Through the broker the alias "default" is the model the launch pinned;
    // OpenRouter needs a real model id for it.
    const access = modelAccessFrom(process.env, "default", {
      default: "deepseek/deepseek-v4-flash",
    });
    if (!access)
      throw new Error(
        "no model: set PIC_TOKENS_URL and PIC_AUTH_TOKEN, or OPENROUTER_API_KEY",
      );
    // TOKENS_MODEL, when set, wins.
    const model =
      access.model === "default" ? withModelAlias(access, "default") : access;

    const messages: ChatMessage[] = [{ role: "system", content: SYSTEM }];
    const earlier = eventsBeforeTurn(ctx.history, ctx.turnId);
    for (const turn of transcriptFromEvents(earlier, ctx.fileBase)) {
      if (turn.role === "tool") continue;
      const text = turn.blocks
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("");
      if (text) messages.push({ role: turn.role, content: text });
    }
    messages.push({ role: "user", content: contentText(ctx.prompt) });

    const body = parseJsonText(
      await postChatCompletion(
        model,
        { messages },
        { signal: ctx.signal, timeoutMs: 120_000 },
      ),
    );
    const message = ctx.message();
    message.text(readString(firstChoice(body)?.message.content) ?? "");
    message.end();

    const usage = isRecord(body) && isRecord(body.usage) ? body.usage : {};
    return {
      usage: {
        inputTokens: readNumber(usage.prompt_tokens) ?? 0,
        outputTokens: readNumber(usage.completion_tokens) ?? 0,
      },
    };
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
