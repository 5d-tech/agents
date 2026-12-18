// The scene's state, rebuilt only from the agent's events, plus the host
// status. It subscribes to window.scene when this module loads — before React
// renders — so no replayed event is missed.
import { useSyncExternalStore } from "react";
import {
  EMPTY_STATE,
  PREP_SAY,
  PREP_STATE,
  type PrepState,
  readPrepState,
  readSayLine,
  type SayLine,
} from "./contract";
import { scene } from "./scene/bridge";
import type { SceneStatus } from "./scene/types";

export interface Snapshot {
  prep: PrepState;
  status: SceneStatus;
  /** The latest line to say, and whether it arrived during replay (never speak those). */
  say?: SayLine & { replay: boolean };
}

let snapshot: Snapshot = {
  prep: EMPTY_STATE,
  status: { mode: "replay", busy: true, visible: true },
};
const listeners = new Set<() => void>();

function update(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

scene.onInit((initial) => {
  const prep = readPrepState(initial);
  if (prep) update({ prep });
});

scene.onEvent((event, replay) => {
  const p = event.payload;
  if (p.type !== "custom" || event.commandId) return; // our own sends echo with a commandId
  if (p.name === PREP_STATE) {
    const prep = readPrepState(p.data);
    if (!prep) return;
    update({ prep, say: prep.say ? { ...prep.say, replay } : snapshot.say });
  } else if (p.name === PREP_SAY) {
    const line = readSayLine(p.data);
    if (line) update({ say: { ...line, replay } });
  }
});

scene.onStatus((status) => update({ status }));

export function usePrep(): Snapshot {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}
