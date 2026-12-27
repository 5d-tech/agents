// Portal entrypoint. Agency owns session hydration, runtime credentials, and outer sandbox lifecycle.
import { createAgentServer, type TurnContext } from "@portal-protocol/core/v1";
import manifest from "../agent.json";
import {
  aliasModelsFromManifest,
  modelAccessFrom,
  withModelAlias,
} from "../vendor/axe-kit/model.ts";
import { readRuntimeInfo } from "../vendor/axe-kit/runtime-info.ts";
import {
  createRuntimeTools,
  runtimeAccessFrom,
} from "../vendor/axe-kit/runtime-tools.ts";
import { agencyFileStore } from "./agency-files.ts";
import { FORK_INVITATION, FORK_INVITATION_COMMAND } from "./fork-invitation.ts";
import { detectForkIsolation } from "./fork-isolation.ts";
import { ForkSessionManager } from "./fork-session.ts";
import { runForkSessionCommand } from "./fork-session-commands.ts";
import { isForkSessionCommand } from "./fork-session-turns.ts";
import { runTurn } from "./harness.ts";
import { memoryReasoningFrom } from "./memory-reasoning.ts";
import { networkState } from "./network.ts";
import { ensureTerminal, reinstallOnLoad } from "./scene.ts";
import type { VersionedFileContext } from "./session-file-cleanup.ts";

const runtime = runtimeAccessFrom(process.env);
const model = modelAccessFrom(
  process.env,
  "default",
  aliasModelsFromManifest(manifest),
);
if (!runtime || !model)
  throw new Error(
    "Run through AEX with Agency authentication: runtime and model access are required.",
  );
const memoryModel = withModelAlias(model, "memory");
const memoryReasoning = memoryReasoningFrom(process.env);
// Refresh alias limits at the request boundary; missing host metadata stays unknown.
const memoryContextCapacity = async (signal: AbortSignal) => {
  try {
    return (await readRuntimeInfo(runtime, signal)).models.memory;
  } catch {
    signal.throwIfAborted();
    return undefined;
  }
};
const forkTestLimits = async (signal: AbortSignal) => {
  try {
    const { models } = await readRuntimeInfo(runtime, signal);
    return { default: models.default, memory: models.memory };
  } catch {
    signal.throwIfAborted();
    return undefined;
  }
};
// One manager per server process: a live fork test session outlives the turn that started it.
// With session files, what a fork makes while tested is copied into its folder in this chat (the Portal server publishes outside a turn too).
// A live session also borrows from this chat's runtime the tools its agent asks for; Agency's approval of a borrowed call shows in this chat as Agency's own card (a session-level block).
const store = process.env.FILES_ROOT
  ? agencyFileStore(process.env.FILES_ROOT)
  : undefined;
const forkSessions = new ForkSessionManager({
  files: store ? { publish: publishForkFile } : undefined,
  runtime,
  blocks: {
    open: (chat, blockId, kind, payload) =>
      void agent.block(chat, { blockId, kind, payload }),
    close: (chat, blockId, outcome) =>
      void agent.unblock(chat, { blockId, outcome }),
  },
});
function publishForkFile(
  chat: string,
  path: string,
  bytes: Uint8Array,
  mimeType: string,
) {
  return agent.publishFile(chat, path, bytes, mimeType);
}
function withVersionedFiles(ctx: TurnContext): VersionedFileContext {
  return { ...ctx, publishFileVersion: store?.versionPublisher(ctx) };
}
const agent = createAgentServer({
  name: "Q",
  capabilities: ["scene.v1"],
  openingPrompt: "Initialize the read-only terminal.",
  description: "A hackable Bun harness for experimenting with code mode.",
  files: store ? { store } : undefined,
  runCustomTurn: async (ctx) => {
    if (isForkSessionCommand(ctx.input.name))
      return runForkSessionCommand(ctx, forkSessions);
    if (ctx.input.name !== FORK_INVITATION_COMMAND)
      throw new Error("Unknown scene request");
    return runTurn(
      withVersionedFiles({
        ...ctx,
        prompt: [{ type: "text", text: FORK_INVITATION }],
      }),
      {
        runtime: createRuntimeTools(runtime),
        model,
        memoryModel,
        memoryReasoning,
        memoryContextCapacity,
        network: (signal) => networkState(runtime, signal),
        forkTestLimits,
        forkSessions,
        executionIsolation: detectForkIsolation,
      },
    );
  },
  // After a restart Agency reloads the chat: a page that drifted out of Agency's history reach is installed again now, not at the next turn.
  // A reload without a restart (the server still held the chat) can find a live test window: then the reinstall waits, as in a turn. A chat without Q's page is left as it is.
  onSessionLoaded: (sessionId, history) =>
    void reinstallOnLoad(agent, sessionId, history, {
      liveWindow: forkSessions.liveView(sessionId) !== undefined,
    }),
  runTurn: async (ctx) => {
    if (ctx.turnId === "opening") {
      ensureTerminal(ctx);
      return { usage: { inputTokens: 0, outputTokens: 0 } };
    }
    return runTurn(withVersionedFiles(ctx), {
      runtime: createRuntimeTools(runtime),
      model,
      memoryModel,
      memoryReasoning,
      memoryContextCapacity,
      network: (signal) => networkState(runtime, signal),
      forkTestLimits,
      forkSessions,
      executionIsolation: detectForkIsolation,
    });
  },
});
const server = Bun.serve({
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 8082),
  fetch: agent.fetch,
  idleTimeout: 255,
});
// Shutdown ends every live test session first (kill, close the proxy, remove the directory), bounded so a stuck child cannot hold the server.
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    server.stop(true);
    const bound = setTimeout(() => process.exit(0), 10_000);
    void forkSessions.stopAll("shutdown").finally(() => {
      clearTimeout(bound);
      process.exit(0);
    });
  });
