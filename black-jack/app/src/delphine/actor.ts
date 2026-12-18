// A small event channel from the cue timeline to the 3D dealer: the timeline
// says "deal to hand 1", "flip", "flourish"; the dealer component turns that
// into bone motion. Kept out of React so animation never re-renders the UI.

import type { Gesture } from "../../../src/shared/delphine.ts";

export type ActorEvent =
  | { kind: "gesture"; gesture: Gesture }
  | { kind: "deal"; to: "dealer" | number; hands: number }
  | { kind: "flip" }
  | { kind: "shuffle" }
  | { kind: "chips"; dir: "collect" | "pay" | "push" };

type Listener = (event: ActorEvent) => void;
const listeners = new Set<Listener>();

export const actor = {
  emit(event: ActorEvent): void {
    for (const l of listeners) l(event);
  },
  on(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
