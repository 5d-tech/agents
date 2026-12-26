// Request usage is model usage, not connector execution cost. Never estimate missing counts.
import { isObjectValue } from "../src/runtime-value.ts";
export function knownUsage(record) {
  return (
    Number.isSafeInteger(record?.inputTokens) &&
    record.inputTokens >= 0 &&
    Number.isSafeInteger(record?.outputTokens) &&
    record.outputTokens >= 0
  );
}
/** Fold one q.usage event into the turn's usage. Version 1 carries the whole list; version 2 carries one changed record plus running totals. */
export function foldUsage(prev, data) {
  if (!data || !isObjectValue(data) || Array.isArray(data)) return prev;
  const record = data.record;
  if (!record) return data; // version 1 (a full list) or a bare total
  if (!Number.isSafeInteger(record.request)) return prev;
  const { record: _, ...rest } = data;
  const records = (prev?.records ?? []).filter(
    (r) => r.request !== record.request,
  );
  records.push(record);
  records.sort((a, b) => a.request - b.request);
  return { ...rest, records };
}
// A replay that began mid-turn holds fewer records than the turn made requests: its sums would understate, so treat the turn as unknown.
const gapped = (u) =>
  Number.isSafeInteger(u?.requests) && u.records.length < u.requests;
export function unassignedUsage(turn, ledgerTurn) {
  const assigned = new Set(
    turn.rows
      .filter((r) => r.usage?.first && knownUsage(r.usage))
      .map((r) => r.usage.request),
  );
  return (ledgerTurn?.usage?.records ?? []).filter(
    (r) => r.kind !== "answer" && knownUsage(r) && !assigned.has(r.request),
  );
}
export function olderUsage(state) {
  const visible = new Set(state.turns.map((t) => t.id));
  const older = [...(state.metricsLedger?.turns.values() ?? [])].filter(
    (t) => !visible.has(t.id),
  );
  if (
    !older.length ||
    older.some((t) => !t.usage?.complete || !knownUsage(t.usage))
  )
    return null;
  const inputTokens = older.reduce((n, t) => n + t.usage.inputTokens, 0),
    outputTokens = older.reduce((n, t) => n + t.usage.outputTokens, 0);
  return knownUsage({ inputTokens, outputTokens })
    ? { turns: older.length, inputTokens, outputTokens }
    : null;
}

/** Only tool-producing requests belong to Work; answer usage remains in full totals. */
export function workUsage(ledgerTurn) {
  const records = ledgerTurn?.usage?.records;
  if (
    !Array.isArray(records) ||
    records.some(
      (r) => r.status === "pending" || (r.kind !== "answer" && !knownUsage(r)),
    )
  )
    return null;
  const tools = records.filter((r) => r.kind === "tools");
  if (!tools.length) return null;
  const inputTokens = tools.reduce((n, r) => n + r.inputTokens, 0),
    outputTokens = tools.reduce((n, r) => n + r.outputTokens, 0);
  return knownUsage({ inputTokens, outputTokens })
    ? { inputTokens, outputTokens }
    : null;
}

/** Every request of the turn, the final answer's included: the turn chip's total (the Work subtotal above leaves the answer out). Unknown or pending usage hides it, never estimates. */
export function turnUsage(ledgerTurn) {
  const records = ledgerTurn?.usage?.records;
  if (
    !Array.isArray(records) ||
    !records.length ||
    gapped(ledgerTurn.usage) ||
    records.some((r) => r.status === "pending" || !knownUsage(r))
  )
    return null;
  const inputTokens = records.reduce((n, r) => n + r.inputTokens, 0),
    outputTokens = records.reduce((n, r) => n + r.outputTokens, 0);
  return knownUsage({ inputTokens, outputTokens })
    ? { inputTokens, outputTokens }
    : null;
}

/** A finished turn with some requests unreported: the known part only, flagged incomplete. Never a total; null when complete, pending, gapped or nothing is known. */
export function incompleteTurnUsage(ledgerTurn) {
  const records = ledgerTurn?.usage?.records;
  if (
    !Array.isArray(records) ||
    !records.length ||
    gapped(ledgerTurn.usage) ||
    records.some((r) => r.status === "pending")
  )
    return null;
  const known = records.filter(knownUsage);
  if (!known.length || known.length === records.length) return null;
  const inputTokens = known.reduce((n, r) => n + r.inputTokens, 0),
    outputTokens = known.reduce((n, r) => n + r.outputTokens, 0);
  return knownUsage({ inputTokens, outputTokens })
    ? {
        inputTokens,
        outputTokens,
        unknownRequests: records.length - known.length,
      }
    : null;
}
