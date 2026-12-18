// morphy's Portal server: an @5d-tech/agent-core assembly (`createAxeAgent`) on
// @portal-protocol/core/pi, with the modules from agent.ts. Each turn first reads
// the model's facts again, since the host can switch the model between
// turns. Every new session opens by installing the canvas, and what the
// person does on it reaches the model as canvasInput describes. Field values
// the canvas sends (`state`) are saved without the model. With the memory
// on, every 20 turns a Portal checkpoint records the canvas's state, so a
// long chat is rebuilt from there: the memory has the turns before it. The
// canvas's images are session files (images.ts), so the server has files.
// With a files folder ($FILES_ROOT), the model also has `publish_file` for
// the files it writes there itself.

import { createAxeAgent, refreshPiModel } from "@5d-tech/agent-core/pi";
import type { PiAgentServer } from "@portal-protocol/core/pi";
import { MemoryFileStore } from "@portal-protocol/core/v1";
import {
  canvasModule,
  KEPT_SERVER_TOOLS,
  type PiAgentOptions,
  sessionModules,
} from "./agent.ts";
import { canvasInput, canvasOf, installCanvas } from "./canvas.ts";
import { STATE_INPUT } from "./fields.ts";
import { seconds, timingLine } from "./timing.ts";

/** Turns between checkpoints. */
const CHECKPOINT_EVERY = 20;

/** What a model rebuilt from a checkpoint reads in place of the turns it
 * covers: they are in the memory. */
const CHECKPOINT_SUMMARY =
  "The earlier turns of this chat are in your memory: see <memory>, and zoom into its lines.";

export function createMorphyServer(options: PiAgentOptions): PiAgentServer {
  return createAxeAgent({
    name: "morphy",
    description: "A Pi agent that answers with a generated interface.",
    runtime: options.runtime,
    bearerToken: options.bearerToken,
    systemPrompt: options.systemPrompt,
    cwd: options.cwd,
    agentDir: options.agentDir,
    skillPaths: options.skillPaths,
    serverTools: KEPT_SERVER_TOOLS,
    files: options.files ?? { store: new MemoryFileStore() },
    filesRoot: options.filesRoot,
    localFile: options.localFile,
    modules: [
      {
        // The model's facts, read again before each turn, with a timing line.
        name: "model-facts",
        beforeTurn: async (ctx, runtime) => {
          const start = performance.now();
          await refreshPiModel(runtime, ctx.signal);
          timingLine(
            `[${ctx.sessionId.slice(0, 8)}] the model's facts read in ${seconds(performance.now() - start)}`,
          );
        },
      },
      ...sessionModules(options),
      {
        ...canvasModule(options),
        opening: async (ctx) => {
          await installCanvas(ctx, options.canvas);
        },
        customInput: canvasInput,
        checkpoint: ({ slot, turnsSince }) => {
          if (!options.memory || turnsSince < CHECKPOINT_EVERY)
            return undefined;
          // Without the canvas's state, a rebuild would lose its screen.
          const canvas = canvasOf(slot);
          if (!canvas) return undefined;
          return {
            summary: CHECKPOINT_SUMMARY,
            harness: canvas.checkpointState(),
          };
        },
        // The canvas carries each screen's markup; the log keeps its size.
        htmlInputTools: ["screen", "patch"],
        ownInput: {
          handles: (input) => input.name === STATE_INPUT,
          run: async (ctx, slot) => {
            const canvas = canvasOf(slot);
            if (canvas) await canvas.saveState(ctx);
            else
              ctx
                .toolCall("save_state", {}, "Saving your entries")
                .fail({ reason: "This session has no canvas." });
          },
        },
      },
    ],
  });
}
