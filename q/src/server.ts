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
import {
  AUTO_COMMAND,
  AutoController,
  afterTurnFromScene,
  toggleFromScene,
} from "./auto-mode.ts";
import { observeTurn } from "./auto-observe.ts";
import { limits } from "./config.ts";
import { FORK_INVITATION, FORK_INVITATION_COMMAND } from "./fork-invitation.ts";
import { detectForkIsolation } from "./fork-isolation.ts";
import { ForkSessionManager } from "./fork-session.ts";
import { runForkSessionCommand } from "./fork-session-commands.ts";
import { isForkSessionCommand } from "./fork-session-turns.ts";
import { runTurn } from "./harness.ts";
import { memoryReasoningFrom } from "./memory-reasoning.ts";
import { networkState } from "./network.ts";
import {
  ensureTerminal,
  reinstallOnLoad as reinstallTerminalOnLoad,
} from "./scene.ts";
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
const aliasCapacity =
  (alias: "default" | "memory") => async (signal: AbortSignal) => {
    try {
      return (await readRuntimeInfo(runtime, signal)).models[alias];
    } catch {
      signal.throwIfAborted();
      return undefined;
    }
  };
const memoryContextCapacity = aliasCapacity("memory");
// The main model's limits size each turn's request budget, so a 1M-token model is not compacted at the 120,000-char default.
const modelCapacity = aliasCapacity("default");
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
// Auto mode: the latch and runs are derived from each chat's durable log; this controller schedules continuation turns.
let agentRef: ReturnType<typeof createAgentServer> | undefined;
const auto = new AutoController(
  {
    promptAsAgent: (sessionId, content) =>
      agentRef?.promptAsAgent(sessionId, content),
    custom: (sessionId, sceneId, name, data) =>
      agentRef?.custom(sessionId, sceneId, name, data),
  },
  { modelRounds: limits.modelRounds, delayMs: limits.autoHandoffMs },
);
// Session load reinstalls Q's page if needed, then tells it this chat's durable Auto state.
function reinstallOnLoad(
  server: Parameters<typeof reinstallTerminalOnLoad>[0],
  sessionId: string,
  history: Parameters<typeof reinstallTerminalOnLoad>[2],
  opts: Parameters<typeof reinstallTerminalOnLoad>[3],
) {
  const sceneId = reinstallTerminalOnLoad(server, sessionId, history, opts);
  auto.onSessionLoaded(sessionId, history);
  return sceneId;
}
const agent = createAgentServer({
  name: "Q",
  capabilities: ["scene.v1"],
  openingPrompt: "Initialize the read-only terminal.",
  description: "A hackable Bun harness for experimenting with code mode.",
  files: store ? { store } : undefined,
  // The Auto toggle is a scene call, so it is handled at once even while a turn runs (and as a short turn when idle). No model call.
  sceneCalls: {
    handles: (input) => input.name === AUTO_COMMAND,
    run: (ctx) => {
      const enabled = toggleFromScene(ctx.input.data);
      if (enabled === undefined)
        throw new Error("q.autoMode needs { enabled: boolean }");
      auto.toggle(
        ctx.sessionId,
        ctx.history,
        ctx.input.sceneId,
        enabled,
        afterTurnFromScene(ctx.input.data),
      );
    },
  },
  runCustomTurn: async (ctx) => {
    if (ctx.input.name === AUTO_COMMAND) {
      const enabled = toggleFromScene(ctx.input.data);
      if (enabled === undefined)
        throw new Error("q.autoMode needs { enabled: boolean }");
      auto.toggle(
        ctx.sessionId,
        ctx.history,
        ctx.input.sceneId,
        enabled,
        afterTurnFromScene(ctx.input.data),
      );
      return;
    }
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
        modelCapacity,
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
  runTurn: async (outer) => {
    if (outer.turnId === "opening") {
      ensureTerminal(outer);
      auto.onSessionLoaded(outer.sessionId, outer.history);
      return { usage: { inputTokens: 0, outputTokens: 0 } };
    }
    const observed = observeTurn(withVersionedFiles(outer));
    const ctx = observed.ctx;
    const sceneId = ensureTerminal(ctx, {
      liveWindow: forkSessions.liveView(ctx.sessionId) !== undefined,
    });
    const switched = auto.beginTurn(ctx, sceneId);
    if (switched) {
      const message = ctx.message();
      message.text(switched.reply);
      message.end();
      return { usage: { inputTokens: 0, outputTokens: 0 } };
    }
    const guidance = auto.guidanceFor(ctx);
    if (guidance) auto.announceTurn(ctx, sceneId, guidance.turn);
    let failed = false;
    let roundLimit = false;
    try {
      return await runTurn(ctx, {
        auto: {
          guidance: guidance?.text,
          report: (report) => auto.report(ctx.sessionId, report),
        },
        runtime: createRuntimeTools(runtime),
        model,
        memoryModel,
        memoryReasoning,
        memoryContextCapacity,
        modelCapacity,
        network: (signal) => networkState(runtime, signal),
        forkTestLimits,
        forkSessions,
        executionIsolation: detectForkIsolation,
      });
    } catch (error) {
      failed = true;
      const text =
        error instanceof Error
          ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`
          : String(error);
      roundLimit = text.includes("Tool-round limit reached");
      throw error;
    } finally {
      try {
        auto.endTurn({ ...ctx, history: observed.history() }, sceneId, {
          failed,
          roundLimit,
        });
      } catch {}
    }
  },
});
agentRef = agent;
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
