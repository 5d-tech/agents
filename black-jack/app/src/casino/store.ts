// Which table the player sits at, from the agent's casino.state (never from
// the URL or local memory), and the floor's list of tables.

import type { AgentEvent, SceneStatus } from "@portal-protocol/core/v1";
import { useSyncExternalStore } from "react";
import {
  CASINO_STATE,
  type CasinoState,
  type GameId,
  readCasinoState,
  SWITCH_COMMAND,
} from "../../../src/casino/contract.ts";
import { scene } from "../scene/bridge";

export interface CasinoSnapshot {
  state: CasinoState | null;
  status: SceneStatus;
  pending: boolean;
}

let snapshot: CasinoSnapshot = {
  state: null,
  status: { mode: "replay", busy: true, visible: true },
  pending: false,
};
const listeners = new Set<() => void>();
const seatListeners = new Set<
  (from: GameId | null, to: GameId | null) => void
>();

function update(patch: Partial<CasinoSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const l of listeners) l();
}

function apply(state: CasinoState): void {
  const before = snapshot.state;
  if (before && state.seq < before.seq) return;
  update({ state, pending: false });
  const from = before?.current ?? null;
  if (before && from !== state.current)
    for (const l of seatListeners) l(from, state.current);
}

/** The casino's part of the host (app/src/casino/host.ts). */
export const casinoScene = {
  init(state: CasinoState): void {
    apply(state);
  },
  event(event: AgentEvent): boolean {
    const payload = event.payload;
    if (
      payload.type !== "custom" ||
      event.commandId ||
      payload.name !== CASINO_STATE
    )
      return false;
    const state = readCasinoState(payload.data);
    if (state) apply(state);
    return true;
  },
  status(status: SceneStatus): void {
    update({ status });
    if (!status.busy && snapshot.pending)
      window.setTimeout(() => {
        if (snapshot.pending && !snapshot.status.busy)
          update({ pending: false });
      }, 2000);
  },
  /** Called when the player changes tables (the host stops the old one). */
  onSeat(listener: (from: GameId | null, to: GameId | null) => void): void {
    seatListeners.add(listener);
  },
};

export function useCasino(): CasinoSnapshot {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

export function canSwitch(s: CasinoSnapshot = snapshot): boolean {
  return (
    s.status.mode === "live" && !s.status.busy && s.status.visible && !s.pending
  );
}

/** Sits the player at `game`, or takes them back to the floor (null). */
export async function sitAt(game: GameId | null): Promise<void> {
  if (!canSwitch()) return;
  update({ pending: true });
  try {
    await scene.send(SWITCH_COMMAND, { game });
  } catch {
    update({ pending: false });
  }
}
