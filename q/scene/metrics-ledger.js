import { isString } from "../src/runtime-value.ts";
import { foldUsage } from "./request-usage.js";
// Compact chat-lifetime metadata, independent of transcript eviction. No code, arguments, or result bodies retained.
export function recordMetrics(state, event) {
  state.metricsLedger ??= { turns: new Map(), owners: new Map() };
  const ledger = state.metricsLedger;
  const p = event.payload;
  if (!p) return;
  const timestamp = Date.parse(event.createdAt);
  const command = p.type === "echoCommand" ? p.command : null;
  if (
    command?.type === "prompt" &&
    command.turnId !== "opening" &&
    event.sender?.kind !== "system"
  ) {
    if (!ledger.turns.has(command.turnId))
      ledger.turns.set(command.turnId, {
        id: command.turnId,
        status: "running",
        started: timestamp,
        rows: new Map(),
        saved: new Map(),
      });
    return;
  }
  const turn = ledger.turns.get(p.turnId ?? ledger.owners.get(p.toolCallId));
  if (!turn) return;
  const retain = (ref) => {
    if (
      ref &&
      isString(ref.id) &&
      isString(ref.source) &&
      Number.isSafeInteger(ref.bytes) &&
      ref.bytes >= 0 &&
      ref.available === true &&
      !turn.saved.has(ref.id)
    )
      turn.saved.set(ref.id, {
        id: ref.id,
        source: ref.source,
        bytes: ref.bytes,
        available: true,
      });
  };
  if (p.type === "custom" && p.name === "q.usage") {
    turn.usage = foldUsage(turn.usage, p.data);
    return true;
  }
  if (p.type === "toolCall") {
    const row = turn.rows.get(p.toolCallId) ?? { id: p.toolCallId };
    row.root = !!(row.root || p.title?.startsWith("Code mode: "));
    row.local = !!(row.local || p.title?.startsWith("Q local: "));
    row.kind = row.root ? "code" : row.local ? "local" : "tool";
    row.label = p.toolName;
    row.status = p.status;
    if (p.status === "inProgress" && row.started === undefined)
      row.started = timestamp;
    if (["completed", "failed"].includes(p.status)) row.ended = timestamp;
    if (row.root && isString(p.input?.code))
      row.lines = p.input.code
        ? p.input.code.replace(/(?:\r\n|\r|\n)$/, "").split(/\r\n|\r|\n/).length
        : 0;
    if (row.root && p.output?.metrics)
      row.metrics = {
        savedReads: p.output.metrics.savedReads,
        retrievalBytes: p.output.metrics.retrievalBytes,
      };
    if (row.root) {
      try {
        const text =
          p.content
            ?.filter((b) => b.type === "text")
            .map((b) => b.text)
            .join("\n") || p.output?.text;
        const value = JSON.parse(text);
        if (p.toolName === "search_tools" && Array.isArray(value.tools))
          row.schemas = value.tools
            .map((t) => t?.name)
            .filter((n) => isString(n));
        for (const ref of value.savedResults ?? []) retain(ref);
      } catch {}
    }
    retain(p.output?.savedResult);
    turn.rows.set(row.id, row);
    ledger.owners.set(row.id, turn.id);
  } else if (p.type === "blocked" || p.type === "unblocked") {
    const id = p.toolCallId ?? p.blockId;
    const row = turn.rows.get(id) ?? { id, kind: "tool", label: p.toolName };
    row.status = p.type === "blocked" ? "approval" : p.outcome;
    if (p.type === "unblocked") row.ended = timestamp;
    retain(p.result?.output?.savedResult);
    turn.rows.set(id, row);
    ledger.owners.set(id, turn.id);
  } else if (p.type === "turnEnd") {
    turn.status = p.stopReason === "endTurn" ? "complete" : p.stopReason;
    turn.ended = timestamp;
  } else return false;
  return true;
}
