// Where a turn's time goes. One line per step as it happens, then a
// breakdown when the turn ends, all starting with "morphy timing:". A turn
// is getting ready (the memory, the context), and for each model request:
// waiting for its first token, thinking, writing text, writing each tool
// call's arguments; then running the tools. Images log their own fetches.
// Nothing is logged until the server sets a sink (`setTimingLog`), so
// tests stay quiet.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

let sink: ((line: string) => void) | undefined;

/** Where the timing lines go; unset, they go nowhere. */
export function setTimingLog(log: (line: string) => void) {
  sink = log;
}

/** Logs one timing line, when a sink is set. */
export function timingLine(line: string) {
  sink?.(`morphy timing: ${line}`);
}

/** Seconds, to a tenth. */
export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Kilobytes, rounded. */
function kb(chars: number): string {
  return `${Math.round(chars / 1024)} KB`;
}

/** The part of a model request the stream is in. */
type Phase = "wait" | "think" | "text" | `tool ${string}`;

/** A Pi extension that logs where each turn's time goes, for one session. */
export function turnTiming(sessionId: string): (pi: ExtensionAPI) => void {
  const session = sessionId.slice(0, 8);
  return (pi) => {
    let start = 0;
    let requests = 0;
    /** Time per part of the turn, added up over its requests and tools. */
    let totals = new Map<string, number>();
    /** The current request's phase, and since when. */
    let phase: Phase | undefined;
    let phaseSince = 0;
    /** When the last request ended or the last tool finished: the time
     * until the next request is getting ready. */
    let idleSince = 0;
    const toolsRunning = new Map<string, { name: string; since: number }>();

    const at = () => `+${seconds(performance.now() - start)}`;
    const add = (part: string, ms: number) =>
      totals.set(part, (totals.get(part) ?? 0) + ms);
    const log = (line: string) => timingLine(`[${session}] ${at()} ${line}`);

    /** Moves the request to a new phase, adding up the time of the last. */
    const enter = (next: Phase | undefined) => {
      const now = performance.now();
      if (phase)
        add(phase === "wait" ? "first token" : phase, now - phaseSince);
      if (next && next !== phase) {
        if (next !== "wait") log(`request ${requests}: ${next}`);
      }
      phase = next;
      phaseSince = now;
    };

    pi.on("agent_start", () => {
      start = performance.now();
      idleSince = start;
      requests = 0;
      totals = new Map();
      phase = undefined;
      log("turn starts");
    });

    pi.on("before_provider_request", (event) => {
      add("getting ready", performance.now() - idleSince);
      requests += 1;
      log(
        `request ${requests} sent (${kb(JSON.stringify(event.payload).length)})`,
      );
      enter("wait");
    });

    pi.on("message_update", (event) => {
      const update = event.assistantMessageEvent;
      if (update.type === "thinking_start") enter("think");
      else if (update.type === "text_start") enter("text");
      else if (update.type === "toolcall_start") {
        const call = update.partial.content[update.contentIndex];
        enter(`tool ${call?.type === "toolCall" ? call.name : "?"}`);
      } else if (update.type === "toolcall_end")
        log(
          `request ${requests}: ${update.toolCall.name} written (${kb(JSON.stringify(update.toolCall.arguments).length)})`,
        );
    });

    pi.on("message_end", (event) => {
      if (event.message.role !== "assistant" || !phase) return;
      enter(undefined);
      idleSince = performance.now();
      const usage = event.message.usage;
      log(
        `request ${requests} done: ${usage.input + usage.cacheRead} tokens in (${usage.cacheRead} cached), ${usage.output} out${usage.reasoning ? ` (${usage.reasoning} reasoning)` : ""}`,
      );
    });

    pi.on("tool_execution_start", (event) => {
      if (event.parentToolCallId) return;
      toolsRunning.set(event.toolCallId, {
        name: event.toolName,
        since: performance.now(),
      });
    });

    pi.on("tool_execution_end", (event) => {
      const running = toolsRunning.get(event.toolCallId);
      if (!running) return;
      toolsRunning.delete(event.toolCallId);
      const now = performance.now();
      add(`run ${running.name}`, now - running.since);
      idleSince = now;
      log(
        `${running.name} ran in ${seconds(now - running.since)}${event.isError ? " (failed)" : ""}`,
      );
    });

    pi.on("agent_end", () => {
      const total = performance.now() - start;
      const parts = [...totals]
        .sort(([, a], [, b]) => b - a)
        .map(([part, ms]) => `${part} ${seconds(ms)}`)
        .join(", ");
      log(`turn ends after ${seconds(total)}, ${requests} requests: ${parts}`);
    });
  };
}
