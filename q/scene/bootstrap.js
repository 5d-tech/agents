import { isObjectValue } from "../src/runtime-value.ts";
// Display-only state transport for Agency's post-install event boundary.
export function encodeState(state) {
  const ledger = state.metricsLedger;
  return JSON.stringify({
    version: 1,
    turns: state.turns,
    theme: state.theme,
    auto: state.auto,
    ledger: ledger
      ? [...ledger.turns.values()].map((t) => ({
          ...t,
          rows: [...t.rows.values()],
          saved: [...t.saved.values()],
        }))
      : [],
  });
}
export function restoreState(state, text) {
  const value = JSON.parse(text);
  if (
    value.version !== 1 ||
    !Array.isArray(value.turns) ||
    !Array.isArray(value.ledger)
  )
    throw Error("Invalid scene snapshot");
  const turns = new Map(),
    owners = new Map();
  for (const t of value.ledger) {
    turns.set(t.id, {
      ...t,
      rows: new Map(t.rows.map((r) => [r.id, r])),
      saved: new Map(t.saved.map((r) => [r.id, r])),
    });
    for (const row of t.rows) owners.set(row.id, t.id);
  }
  state.turns = value.turns;
  state.theme = value.theme;
  if (value.auto && isObjectValue(value.auto)) state.auto = value.auto;
  state.metricsLedger = { turns, owners };
}
