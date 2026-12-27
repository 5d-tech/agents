export function completeUsage(value) {
  return value?.version === 1 &&
    value.complete === true &&
    Number.isSafeInteger(value.inputTokens) &&
    value.inputTokens >= 0 &&
    Number.isSafeInteger(value.outputTokens) &&
    value.outputTokens >= 0
    ? value
    : null;
}
// Turn metrics use visible rows; Chat metrics use the independent metadata ledger.
export function contextMetrics(state, scope = "turn", now = Date.now()) {
  if (scope === "chat") return chatMetrics(state, now);
  const turn = state.turns.at(-1);
  if (!turn) return null;
  const codes = turn.rows.filter((r) => r.root && r.label === "execute_code");
  const tools = turn.rows.filter((r) => r.kind === "tool");
  const saved = (turn.saved ?? []).filter((r) => r.available);
  const measured = codes.every(
    (r) =>
      Number.isSafeInteger(r.metrics?.savedReads) &&
      r.metrics.savedReads >= 0 &&
      Number.isSafeInteger(r.metrics?.retrievalBytes) &&
      r.metrics.retrievalBytes >= 0,
  );
  const usage = completeUsage(
    state.metricsLedger?.turns.get(turn.id)?.usage ?? turn.usage,
  );
  const live = turn.status === "running";
  const unfinished = (r) =>
    ["pending", "inProgress", "approval"].includes(r.status);
  const unresolved = (r) => r.status === "unknown" || (!live && unfinished(r));
  const times = codes.filter((r) => r.status !== "inProgress");
  const wall = times.every(
    (r) =>
      Number.isFinite(r.started) &&
      Number.isFinite(r.ended) &&
      r.ended >= r.started,
  )
    ? times.reduce((n, r) => n + r.ended - r.started, 0)
    : null;
  return {
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    turnId: turn.id,
    partial: !!turn.clipped,
    status: turn.status,
    started: turn.started,
    ended: turn.ended,
    schemas: [...new Set(turn.rows.flatMap((r) => r.schemas ?? []))],
    saved,
    bytes: saved.reduce((n, r) => n + r.bytes, 0),
    reads: measured
      ? codes.reduce((n, r) => n + r.metrics.savedReads, 0)
      : null,
    retrieved: measured
      ? codes.reduce((n, r) => n + r.metrics.retrievalBytes, 0)
      : null,
    dispatched: tools.filter((r) => Number.isFinite(r.started)).length,
    active: live ? tools.filter((r) => r.status === "inProgress").length : 0,
    queued: live ? tools.filter((r) => r.status === "pending").length : 0,
    approvals: live ? tools.filter((r) => r.status === "approval").length : 0,
    codes,
    unresolvedTools: tools.filter(unresolved).length,
    unresolvedCode: codes.filter(unresolved).length,
    lines: codes.every((r) => Number.isSafeInteger(r.lines))
      ? codes.reduce((n, r) => n + r.lines, 0)
      : null,
    completed: codes.filter((r) => r.status === "completed").length,
    failed: codes.filter((r) => r.status === "failed").length,
    running: live ? codes.filter((r) => r.status === "inProgress").length : 0,
    wall,
  };
}

/** Sum metadata, not the evictable UI; idle gaps never count as working time. */
function chatMetrics(state, now) {
  const turns = [...(state.metricsLedger?.turns.values() ?? [])];
  if (!turns.length) return null;
  const parts = turns.map((t) =>
    contextMetrics({
      turns: [
        { ...t, rows: [...t.rows.values()], saved: [...t.saved.values()] },
      ],
    }),
  );
  const result = {
    ...parts.at(-1),
    scope: "chat",
    partial: false,
    status: parts.some((p) => p.status === "running") ? "running" : "complete",
  };
  for (const key of [
    "inputTokens",
    "outputTokens",
    "reads",
    "retrieved",
    "dispatched",
    "active",
    "queued",
    "approvals",
    "unresolvedTools",
    "unresolvedCode",
    "lines",
    "completed",
    "failed",
    "running",
    "wall",
  ])
    result[key] = parts.every((p) => p[key] !== null)
      ? parts.reduce((n, p) => n + p[key], 0)
      : null;
  if (
    !Number.isSafeInteger(result.inputTokens) ||
    !Number.isSafeInteger(result.outputTokens)
  ) {
    result.inputTokens = null;
    result.outputTokens = null;
  }
  result.codes = parts.flatMap((p) => p.codes);
  result.schemas = [...new Set(parts.flatMap((p) => p.schemas))];
  result.saved = [
    ...new Map(
      parts.flatMap((p) => p.saved).map((ref) => [ref.id, ref]),
    ).values(),
  ];
  result.bytes = result.saved.reduce((n, ref) => n + ref.bytes, 0);
  const durations = parts.map((p) => {
    const end = p.status === "running" ? now : p.ended;
    return Number.isFinite(p.started) &&
      Number.isFinite(end) &&
      end >= p.started
      ? end - p.started
      : null;
  });
  result.workingMs = durations.every((n) => n !== null)
    ? durations.reduce((a, b) => a + b, 0)
    : null;
  return result;
}

/** The chip's counts in words: code runs and tool calls are different things (a run can make no provider call at all), so both are said. */
export function runCallLabel(runs, calls) {
  const n = (v, w) => `${v} ${v === 1 ? w : w + "s"}`;
  return `${n(runs, "run")} · ${n(calls, "call")}`;
}
