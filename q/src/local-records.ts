// Durable local records use ordinary audit events, so they survive even without a scene.
import type {
  AgentEvent,
  JsonObject,
  TurnContext,
} from "@portal-protocol/core/v1";
import { object } from "./wire.ts";
export const LOCAL_TITLE = "Q local: ";
export function localRecords(events: readonly AgentEvent[]): JsonObject[] {
  const ids = new Set<string>();
  const completed = new Set<string>();
  const records: JsonObject[] = [];
  for (const e of events) {
    if (e.sender?.kind !== "agent") continue;
    const p = e.payload;
    if (p.type !== "toolCall") continue;
    if (p.title?.startsWith(LOCAL_TITLE)) ids.add(p.toolCallId);
    if (
      ids.has(p.toolCallId) &&
      !completed.has(p.toolCallId) &&
      p.status === "completed" &&
      object(p.output?.qLocal)
    ) {
      completed.add(p.toolCallId);
      records.push(p.output.qLocal);
    }
  }
  return records;
}
export function recordLocal(
  ctx: Pick<TurnContext, "toolCall">,
  name: string,
  record: JsonObject,
  savedResult?: JsonObject,
) {
  const card = ctx.toolCall(name, {}, LOCAL_TITLE + name);
  card.inProgress();
  card.complete(
    (() => {
      const record1 = { qLocal: record };
      if (savedResult) return { ...record1, savedResult };
      return record1;
    })(),
  );
}
