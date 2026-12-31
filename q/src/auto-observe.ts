// Auto mode needs what a turn wrote, but a turn's history is the log as it was when the turn started.
// This wrapper mirrors the turn's own local records and file publications as synthetic history events.
import type {
  AgentEvent,
  JsonObject,
  ToolCallEvent,
} from "@portal-protocol/core/v1";
import { LOCAL_TITLE } from "./local-records.ts";
import type { VersionedFileContext } from "./session-file-cleanup.ts";

type ObservedPayload = Pick<
  ToolCallEvent,
  "turnId" | "toolCallId" | "toolName" | "title"
> & { status: "pending" | "completed"; output?: JsonObject };

export function observeTurn<T extends VersionedFileContext>(ctx: T) {
  const extra: AgentEvent[] = [];
  let seq = 0;
  const push = (payload: ObservedPayload) => {
    seq++;
    extra.push({
      sessionId: ctx.sessionId,
      createdAt: new Date().toISOString(),
      sequence: Number.MAX_SAFE_INTEGER - 1_000_000 + seq,
      sender: { kind: "agent" },
      payload: { type: "toolCall", ...payload },
    });
  };
  const wrapped: T = {
    ...ctx,
    toolCall: (toolName, input, title) => {
      const card = ctx.toolCall(toolName, input, title);
      const local = title?.startsWith(LOCAL_TITLE) === true;
      const base = {
        turnId: ctx.turnId,
        toolCallId: card.toolCallId,
        toolName,
        title,
      };
      if (local || title?.startsWith("Code mode: "))
        push({ ...base, status: "pending" });
      return {
        ...card,
        toolCallId: card.toolCallId,
        inProgress: () => card.inProgress(),
        block: (blockId, kind, payload) => card.block(blockId, kind, payload),
        complete: (output, content) => {
          card.complete(output, content);
          if (local || title?.startsWith("Code mode: "))
            push({ ...base, status: "completed", output: output ?? {} });
        },
        fail: (output) => {
          card.fail(output);
        },
      };
    },
    publishFile: async (path, bytes, mimeType) => {
      const event = await ctx.publishFile(path, bytes, mimeType);
      extra.push(event);
      return event;
    },
  };
  const publish = ctx.publishFileVersion?.bind(ctx);
  if (publish) {
    wrapped.publishFileVersion = async (path, bytes, expected) => {
      const event = await publish(path, bytes, expected);
      if (event) extra.push(event);
      return event;
    };
  }
  return {
    ctx: wrapped,
    history: () => [...ctx.history, ...extra],
  };
}
