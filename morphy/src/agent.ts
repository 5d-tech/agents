// The Pi agent's parts, as modules of an @5d-tech/agent-core assembly.
//
// Pi owns the agent: the loop, tools, skills, compaction, retries and MCP.
// The assembly (`createAxeAgent`) builds each session; this file picks what
// goes in it: the runtime's tools as an MCP server, stream retry, the
// reasoning effort, and the canvas (canvas.ts) with its tools.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  type AxeModule,
  type PiRuntime,
  runtimeTools,
  streamRetry,
} from "@5d-tech/agent-core/pi";
import type { PiAgentServerOptions } from "@portal-protocol/core/pi";
import { Canvas, type CanvasSource } from "./canvas.ts";
import type { ImageFetcher } from "./images.ts";
import type { Memory } from "./memory/memory.ts";
import { turnTiming } from "./timing.ts";

/** The server's tools morphy keeps: cards for the chat, the canvas view, and
 * `publish_file` (present with a files folder). The canvas replaces the
 * generic scene tools: a new scene would replace it. */
export const KEPT_SERVER_TOOLS = ["show_html", "scene_view", "publish_file"];

/** How hard the model thinks before it answers: enough to design a good
 * screen, without the long unbounded think that was most of a turn's wait. */
const REASONING_EFFORT = "medium";
/** How hard it thinks when a designer draws the screens: it only talks,
 * searches and briefs, and even low effort thought for 4 to 8 seconds
 * before each brief. The lowest effort: with tools, Gemini refuses "none". */
const BRIEFING_EFFORT = "minimal";
/** How hard it thinks after it only changed the screen it already
 * designed: it says what it did, or makes the next small change. */
const AFTER_PATCH_EFFORT = "low";
/** Tools after which the next request thinks less, when each succeeded. */
const SMALL_CHANGES = new Set(["patch", "toast"]);

/** Sets the model's reasoning effort on every request. The runtime's model
 * is not marked as a reasoning model, so Pi's own thinking level never
 * reaches the request, and the model would think as long as it likes. A
 * request that follows only successful patches and toasts thinks less. */
function reasoningEffort(
  normal: string,
  afterPatch: string,
): (pi: ExtensionAPI) => void {
  return (pi) => {
    /** The tools that ran since the last request, and whether all of them
     * were small changes that succeeded. */
    let ran = 0;
    let allSmall = true;
    pi.on("tool_execution_end", (event) => {
      if (event.parentToolCallId) return;
      ran += 1;
      if (event.isError || !SMALL_CHANGES.has(event.toolName)) allSmall = false;
    });
    pi.on("before_provider_request", (event) => {
      const effort = ran > 0 && allSmall ? afterPatch : normal;
      ran = 0;
      allSmall = true;
      return event.payload instanceof Object && !Array.isArray(event.payload)
        ? { ...event.payload, reasoning_effort: effort }
        : undefined;
    });
  };
}

export type PiAgentOptions = {
  runtime: PiRuntime;
  /** The token every Portal route but the card requires, when set. */
  bearerToken?: string;
  /** Agent instructions, appended to Pi's own system prompt. */
  systemPrompt: string;
  /** Working directory for Pi's tools and resource discovery. */
  cwd: string;
  /** Pi's private config directory; keeps the host's ~/.pi out of the agent. */
  agentDir: string;
  /** Skill folders shipped with the agent. */
  skillPaths?: string[];
  /** The canvas scene, installed when a session opens. */
  canvas: CanvasSource;
  /** Fetches images for the canvas and the image search; tests pass a fake. */
  fetchImage?: ImageFetcher;
  /** Where the session files live: the canvas's images (images.ts). Without
   * it, they are kept in memory, for as long as the process runs. */
  files?: PiAgentServerOptions["files"];
  /** The session's files folder (the host's $FILES_ROOT). With it, the model
   * has the `publish_file` tool, so a file it writes there is announced
   * before a message names it. */
  filesRoot?: string;
  /** Where a session file is on local disk once present
   * (`FilesRootStore.localPath`), for the notes of the files a prompt names. */
  localFile?: PiAgentServerOptions["localFile"];
  /** The person's memory across all chats; with it, Pi's compaction is off
   * and the memory's view keeps each request in bounds. */
  memory?: Memory;
};

/**
 * Morphy's own module: the canvas (its tools, and the outline of its screen
 * last in the prompt) and the memory (its view first, and its tool). The
 * two are one module because their order matters: the memory's view comes
 * before the canvas's outline.
 */
export function canvasModule(options: PiAgentOptions): AxeModule {
  return {
    name: "canvas",
    session: (request) => {
      const canvas = new Canvas(
        request.slot,
        request.ctx.history,
        options.canvas,
        options.fetchImage,
        request.checkpoint,
      );
      return {
        tools: [
          ...canvas.tools(),
          ...(options.memory ? [options.memory.tool()] : []),
        ],
        extensions: [
          // Before the canvas: the view goes first, the outline last.
          ...(options.memory
            ? [
                {
                  name: "memory",
                  factory: options.memory.extension(request.ctx.sessionId),
                },
              ]
            : []),
          { name: "canvas", factory: canvas.extension() },
        ],
      };
    },
  };
}

/**
 * The modules that come before the canvas, in order: timing, the runtime's
 * tools, stream retry and the reasoning effort.
 */
export function sessionModules(options: PiAgentOptions): AxeModule[] {
  return [
    {
      name: "timing",
      session: (request) => ({
        extensions: [
          { name: "timing", factory: turnTiming(request.ctx.sessionId) },
        ],
      }),
    },
    runtimeTools(),
    streamRetry(),
    {
      name: "reasoning-effort",
      session: () => ({
        extensions: [
          {
            name: "reasoning-effort",
            factory: options.canvas.designer
              ? reasoningEffort(BRIEFING_EFFORT, BRIEFING_EFFORT)
              : reasoningEffort(REASONING_EFFORT, AFTER_PATCH_EFFORT),
          },
        ],
      }),
    },
  ];
}
