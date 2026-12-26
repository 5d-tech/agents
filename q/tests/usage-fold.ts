// Applies the scene's request-usage fold to a recorded Portal event log.
import type { AgentEvent, JsonObject } from "@portal-protocol/core/v1";
import { foldUsage } from "../scene/request-usage.js";
import { readJsonRecords } from "./wire-fixture.ts";

export function foldedUsage(events: readonly AgentEvent[]) {
  let usage: JsonObject | undefined;
  for (const event of events) {
    if (event.payload.type === "custom" && event.payload.name === "q.usage") {
      usage = foldUsage(usage, event.payload.data);
    }
  }
  return { ...usage, records: readJsonRecords(usage?.records) };
}
