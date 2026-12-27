// Project audit events for the model without replaying intermediate runtime data.
// The original Portal log stays intact for the UI, debugging, and approval audit.

import type { AgentEvent, JsonObject } from "@portal-protocol/core/v1";
import type { RuntimeToolOutcome } from "../vendor/axe-kit/runtime-tools.ts";
import { limits } from "./config.ts";
import { isObjectValue } from "./runtime-value.ts";

export const MODEL_CALL_TITLE = "Code mode: ";

/** Keep the complete runtime outcome in audit within a separate byte budget; flag oversized records explicitly. */
export function auditOutcome(outcome: RuntimeToolOutcome): JsonObject {
  const serialized = JSON.stringify(outcome);
  if (Buffer.byteLength(serialized) <= limits.auditBytes)
    return { runtimeOutcome: JSON.parse(serialized) };
  return {
    truncated: true,
    bytes: Buffer.byteLength(serialized),
    warning:
      "Audit result exceeded its byte budget. The tool may have completed; do not replay a write.",
    preview: serialized.slice(0, limits.auditBytes / 4),
  };
}

/** Bound nested history to dispositions, never arguments, raw results, media, or approval-card payloads. */
export function modelHistoryEvents(
  events: readonly AgentEvent[],
): AgentEvent[] {
  const roots = new Set<string>();
  const latest = new Map<string, AgentEvent>();
  const blocked = new Set<string>();
  for (const event of events) {
    const p = event.payload;
    if (p.type === "toolCall") {
      if (p.title?.startsWith(MODEL_CALL_TITLE)) roots.add(p.toolCallId);
      latest.set(p.toolCallId, event);
    }
    if (p.type === "blocked" && p.toolCallId) blocked.add(p.toolCallId);
  }
  // The server handles this synthetic scene bootstrap without a model call.
  // Keep it in the durable/UI log, but never present it as unfinished user work.
  return events
    .filter(
      ({ sender, payload: p }) =>
        !(
          sender?.kind === "system" &&
          sender.handle === "runtime" &&
          p.type === "echoCommand" &&
          p.command.type === "prompt" &&
          p.command.turnId === "opening"
        ),
    )
    .map((event) => {
      const p = event.payload;
      if (p.type === "toolCall") {
        const incomplete =
          latest.get(p.toolCallId) === event &&
          !blocked.has(p.toolCallId) &&
          (p.status === "pending" ||
            p.status === "inProgress" ||
            p.status === "cancelled");
        if (roots.has(p.toolCallId))
          return incomplete
            ? {
                ...event,
                payload: {
                  ...p,
                  status: "failed",
                  output: {
                    text: "Execution interrupted; side-effect outcomes are unknown. Reconcile before retrying.",
                  },
                },
              }
            : event;
        const state = incomplete ? "unknown after interruption" : p.status;
        const outcome = p.output?.runtimeOutcome;
        const reason =
          p.output?.error ??
          (outcome &&
          isObjectValue(outcome) &&
          !Array.isArray(outcome) &&
          outcome.isError === true
            ? outcome.text
            : undefined);
        const recorded =
          reason === undefined
            ? ""
            : ` Recorded error: ${JSON.stringify(reason)}. Failed is the execution status; a denied reason is not a conflicting outcome.`;
        const summary = `Runtime call ${p.toolName}: ${state}. ${p.status === "completed" ? "May have changed data; do not replay." : "Reconcile possible side effects before retrying."}${recorded}`;
        return {
          ...event,
          payload: {
            ...p,
            input: {},
            content: undefined,
            output: { text: summary },
            status: incomplete ? "failed" : p.status,
          },
        };
      }
      if (p.type === "blocked" && p.toolCallId && !roots.has(p.toolCallId))
        return { ...event, payload: { ...p, payload: undefined } };
      if (p.type === "unblocked" && p.toolCallId && !roots.has(p.toolCallId))
        return {
          ...event,
          payload: {
            ...p,
            result: {
              output: {
                text: `Runtime approval/call outcome: ${p.outcome}. Details are in the audit log; reconcile any uncertain write before retrying.`,
              },
              isError: p.result?.isError,
            },
          },
        };
      return event;
    });
}
