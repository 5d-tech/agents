// The model's side: one Pi session per conversation. The studio's prompt
// replaces Pi's coding-assistant preamble, and Pi's built-in tools are off.

import {
  type AgentSession,
  type ContextEvent,
  compact,
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionAPI,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  brokerStreamRetry,
  type PiRuntime,
  runtimeMcpExtensions,
} from "@5d-tech/agent-core/pi";
import type { PiSessionRequest, SceneSlot } from "@portal-protocol/core/pi";
import type { TurnOutputContext } from "@portal-protocol/core/v1";
import { markChatPayload } from "./cache.ts";
import { knowledgeTools, readSampleIndex } from "./knowledge.ts";
import type { Song } from "./song.ts";
import { beatNote, beatTools, type Helpers } from "./tools.ts";

/** What every session shares: the runtime and the prompt. */
export type SessionOptions = {
  runtime: PiRuntime;
  systemPrompt: string;
  cwd: string;
  /** Pi's private config folder, so the host's ~/.pi stays out. */
  agentDir: string;
  song: Song;
  /** The bundle root: samples/ and .agents/skills/ live there. */
  root: string;
  /** Opens the studio scene for this session; false if already open. */
  openStudio: (ctx: TurnOutputContext, slot: SceneSlot) => Promise<boolean>;
  /** The other models' jobs (research, design), for every chat. */
  helpers: Omit<Helpers, "sessionId">;
};

/** The tools whose `hits`/`notes` arguments are whole parts. */
const PART_TOOLS = new Set(["add_track", "edit_part"]);

/** One message of the conversation, as Pi hands it to its extensions. */
type AgentMessage = ContextEvent["messages"][number];
/** A message the person wrote. */
type UserMessage = Extract<AgentMessage, { role: "user" }>;
/** True for a message the person wrote. */
const isUser = (m: AgentMessage): m is UserMessage => m.role === "user";

/** An assistant message with each part argument cut to a count. */
function trimParts(m: AgentMessage): AgentMessage {
  if (m.role !== "assistant") return m;
  let changed = false;
  const content = m.content.map((block) => {
    if (block.type !== "toolCall" || !PART_TOOLS.has(block.name)) return block;
    const args = { ...block.arguments };
    for (const k of ["hits", "notes"]) {
      const part = args[k];
      if (Array.isArray(part)) {
        args[k] = `[${part.length} ${k}]`;
        changed = true;
      }
    }
    return { ...block, arguments: args };
  });
  return changed ? { ...m, content } : m;
}

/** Adds the beat, as text, after the current turn's message: the beat as it
 * stood when the turn began. It isn't stored in the conversation. */
function beatContext(
  slot: SceneSlot,
  song: Song,
  profile: () => string,
  /** Receives each assistant message as it ends: its text and the names of
   * the tools it calls. */
  onMessage: (text: string, tools: string[]) => void,
): (pi: ExtensionAPI) => void {
  return (pi) => {
    // How much of each model call came from the prompt cache, for the logs.
    pi.on("message_end", (event) => {
      const m = event.message;
      if (m.role !== "assistant") return;
      onMessage(
        m.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
        m.content.flatMap((b) => (b.type === "toolCall" ? [b.name] : [])),
      );
      const usage = m.usage;
      if (usage)
        console.log(
          `the-studio: default call: ${usage.input} new prompt tokens, ${usage.cacheRead} from cache, ${usage.cacheWrite} written`,
        );
    });
    // The current turn's note (the artist profile, then the beat) is written
    // once, at the turn's first request, and placed right after the turn's
    // message on each request of that turn. Within a turn the start of each
    // request is the same as the last one's, so the prompt cache matches it.
    // Only the newest turn carries a note: a copy of the beat per past turn
    // would grow every request by a whole beat (160k tokens in 30 turns).
    // The cost is a small cache write when a turn starts.
    let note: { at: number; text: string } | undefined;
    pi.on("context", (event) => {
      const last = [...event.messages].reverse().find(isUser);
      if (last !== undefined && note?.at !== last.timestamp) {
        try {
          const text = [profile(), beatNote(song.beat(slot.activeTurn()))]
            .filter(Boolean)
            .join("\n\n");
          note = { at: last.timestamp, text };
        } catch {
          // Outside a turn there is no beat to describe.
        }
      }
      // Before the current turn, a part written with add_track or edit_part
      // shows as a count ("[32 hits]"): the note above holds the parts as
      // they are now. The same message always trims the same way, so the
      // trimmed history stays cacheable.
      const current = note;
      const at = current
        ? event.messages.findIndex(
            (m) => isUser(m) && m.timestamp === current.at,
          )
        : -1;
      const messages = event.messages.flatMap((m, i) => {
        const shown = i < at ? trimParts(m) : m;
        if (!current || i !== at) return [shown];
        const studioNote: AgentMessage = {
          role: "custom",
          customType: "studio_beat",
          content: current.text,
          display: false,
          timestamp: current.at,
        };
        return [shown, studioNote];
      });
      return { messages };
    });
    // One more cache marker, before the note, so the next turn reads the
    // chat up to there from the cache (cache.ts).
    pi.on("before_provider_request", (event) => {
      if (!note) return undefined;
      return markChatPayload(event.payload, note.text);
    });
  };
}

/** Writes Pi's compaction summary on the `summary` alias, not on whichever
 * model the turn runs (`default`, or `fast` on a Why? turn). If that call
 * fails, Pi falls back to its own summary on the turn's model. */
function summaryModel(
  runtime: PiRuntime,
  settings: SettingsManager,
): (pi: ExtensionAPI) => void {
  // The model facts are `default`'s; a summary never needs its output limit.
  const model = {
    ...runtime.model,
    id: "summary",
    name: "summary",
    maxTokens: 16_384,
  };
  return (pi) => {
    pi.on("session_before_compact", async (event) => {
      try {
        const auth = (
          await runtime.modelRuntime.getAuth(model, { signal: event.signal })
        )?.auth;
        const compaction = await compact(
          event.preparation,
          auth?.baseUrl ? { ...model, baseUrl: auth.baseUrl } : model,
          auth?.apiKey,
          // Pi's auth marks a dropped header as null.
          auth?.headers &&
            Object.fromEntries(
              Object.entries(auth.headers).filter(
                (h): h is [string, string] => h[1] !== null,
              ),
            ),
          event.customInstructions,
          event.signal,
          undefined,
          undefined,
          undefined,
          settings.getRetrySettings(),
        );
        console.log(
          `the-studio: summary call: ${compaction.tokensBefore} tokens summarised`,
        );
        return { compaction };
      } catch (e) {
        if (event.signal.aborted) throw e;
        console.error(
          "the-studio: the summary model failed; Pi summarises on the turn's model:",
          e,
        );
        return undefined;
      }
    });
  };
}

/** A Pi session for one conversation. */
export async function createSession(
  options: SessionOptions,
  request: PiSessionRequest,
): Promise<AgentSession> {
  const { runtime, cwd, agentDir } = options;
  // Pi summarises older turns (on the `summary` alias) once a chat's prompt
  // passes about 150k tokens, whatever the model's window (a long_context
  // model's is 500k+).
  const settingsManager = SettingsManager.inMemory({
    compaction: {
      enabled: true,
      reserveTokens: Math.max(
        16_384,
        (runtime.model.contextWindow ?? 128_000) - 150_000,
      ),
      keepRecentTokens: 40_000,
    },
  });
  // The latest assistant message's text, for ask_choice (tools.ts), and the
  // tools it calls.
  let lastText = "";
  let lastTools: string[] = [];
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    systemPrompt: options.systemPrompt,
    noSkills: true,
    noExtensions: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [
      ...runtimeMcpExtensions(runtime),
      { name: "broker-stream-retry", factory: brokerStreamRetry() },
      {
        name: "studio-summary",
        factory: summaryModel(runtime, settingsManager),
      },
      {
        name: "studio-beat",
        factory: beatContext(
          request.slot,
          options.song,
          () => options.helpers.research.note(request.ctx.sessionId),
          (text, tools) => {
            lastText = text;
            lastTools = tools;
          },
        ),
      },
    ],
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd,
    agentDir,
    model: runtime.model,
    thinkingLevel: "off",
    modelRuntime: runtime.modelRuntime,
    resourceLoader,
    sessionManager: request.sessionManager,
    noTools: "builtin",
    // When the model calls ask_choice with other tools in one message, each
    // of them ends the turn too: Pi stops only when every tool in the batch
    // says so, and the extra round after the buttons is where a probe saw
    // turns stall and call more tools.
    customTools: [
      ...beatTools(
        request.slot,
        options.song,
        () => readSampleIndex(options.root),
        () => options.openStudio(request.slot.activeTurn(), request.slot),
        {
          ...options.helpers,
          sessionId: request.ctx.sessionId,
          lastText: () => lastText,
        },
      ),
      ...knowledgeTools(options.root, cwd),
    ].map((tool) => ({
      ...tool,
      execute: async (...args: Parameters<typeof tool.execute>) => {
        const result = await tool.execute(...args);
        return lastTools.includes("ask_choice")
          ? { ...result, terminate: true }
          : result;
      },
    })),
    settingsManager,
  });
  await session.bindExtensions({});
  // Where a turn spends its time, for the logs: a model call that never
  // streams, or Pi retrying a cut-off stream, shows here (a probe saw a turn
  // go silent for minutes after a question).
  let callAt = 0;
  session.subscribe((event) => {
    if (event.type === "message_start" && event.message.role === "assistant") {
      callAt = Date.now();
      console.log("the-studio: model call started");
    } else if (
      event.type === "message_end" &&
      event.message.role === "assistant"
    )
      console.log(
        `the-studio: model call ended after ${((Date.now() - callAt) / 1000).toFixed(1)}s`,
      );
    else if (event.type === "auto_retry_start")
      console.log(
        `the-studio: retrying a failed model call (attempt ${event.attempt}): ${event.errorMessage}`,
      );
    else if (event.type === "auto_retry_end")
      console.log("the-studio: model call retry finished");
    else if (event.type === "agent_end")
      console.log(
        `the-studio: run ended${event.willRetry ? " (will retry)" : ""}`,
      );
  });
  return session;
}
