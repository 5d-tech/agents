// Conservative replay guard: unknown calls are never automatically retried, including after hydration.

import { createHash } from "node:crypto";
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";
import { MODEL_CALL_TITLE } from "./history.ts";
import { LOCAL_TITLE } from "./local-records.ts";
import { isObjectValue } from "./runtime-value.ts";

function canonical(value: JsonValue | undefined): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && isObjectValue(value))
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(value[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export function callKey(name: string, args: JsonObject): string {
  return createHash("sha256").update(canonical({ name, args })).digest("hex");
}
export function uncertainOperations(events: readonly AgentEvent[]) {
  const calls = new Map<
    string,
    {
      name: string;
      args: JsonObject;
      local: boolean;
      started: boolean;
      known: boolean;
    }
  >();
  for (const event of events) {
    if (event.sender?.kind !== "agent") continue;
    const p = event.payload;
    if (p.type === "toolCall") {
      const r = calls.get(p.toolCallId) ?? {
        name: p.toolName,
        args: p.input ?? {},
        local: false,
        started: false,
        known: false,
      };
      r.local ||= !!(
        p.title?.startsWith(LOCAL_TITLE) ||
        p.title?.startsWith(MODEL_CALL_TITLE)
      );
      if (p.input) r.args = p.input;
      r.started ||= p.status === "inProgress";
      if (p.output?.runtimeOutcome !== undefined) r.known = true;
      calls.set(p.toolCallId, r);
    } else if (p.type === "unblocked" && p.toolCallId) {
      const r = calls.get(p.toolCallId);
      if (r && p.result?.output?.runtimeOutcome !== undefined) r.known = true;
    }
  }
  return [...calls.entries()]
    .filter(([, r]) => !r.local && r.started && !r.known)
    .map(([id, r]) => ({ id, name: r.name, key: callKey(r.name, r.args) }));
}
export function uncertainCalls(events: readonly AgentEvent[]): Set<string> {
  return new Set(uncertainOperations(events).map((r) => r.key));
}

/** Exact settled calls from this accepted turn only. A restarted turn must read
 * its original receipt rather than dispatch the same operation again. This is
 * deliberately independent of derived checkpoints and permits later user turns. */
export function settledTurnCalls(
  events: readonly AgentEvent[],
  turnId: string,
): Map<string, string> {
  const calls = new Map<
    string,
    { name: string; args: JsonObject; turnId?: string; settled: boolean }
  >();
  for (const event of operationReceipts(events)) {
    if (event.sender?.kind !== "agent") continue;
    const p = event.payload;
    if (p.type === "toolCall") {
      const call = calls.get(p.toolCallId) ?? {
        name: p.toolName,
        args: {},
        turnId: p.turnId,
        settled: false,
      };
      if (p.input) call.args = p.input;
      call.turnId ??= p.turnId;
      call.settled ||= p.output?.runtimeOutcome !== undefined;
      calls.set(p.toolCallId, call);
    } else if (
      p.type === "unblocked" &&
      p.toolCallId &&
      p.result?.output?.runtimeOutcome !== undefined
    ) {
      const call = calls.get(p.toolCallId);
      if (call) call.settled = true;
    }
  }
  return new Map(
    [...calls]
      .filter(([, c]) => c.turnId === turnId && c.settled)
      .map(([id, c]) => [callKey(c.name, c.args), id]),
  );
}

/** Connector/runtime receipts only; derived notes and model-generated code are not receipts. */
export function operationReceipts(events: readonly AgentEvent[]): AgentEvent[] {
  const internal = new Set(
    events.flatMap(({ payload: p }) =>
      p.type === "toolCall" &&
      (p.title?.startsWith(LOCAL_TITLE) ||
        p.title?.startsWith(MODEL_CALL_TITLE))
        ? [p.toolCallId]
        : [],
    ),
  );
  return events.filter(
    ({ payload: p }) =>
      (p.type === "toolCall" ||
        p.type === "blocked" ||
        p.type === "unblocked") &&
      !("toolCallId" in p && p.toolCallId && internal.has(p.toolCallId)),
  );
}
