// Screen positions of named spots on a 3D table (a card box, a bet circle, a
// seat). The table's stage projects them whenever the canvas size changes;
// the DOM cards and chips over the canvas read them here.

import { useSyncExternalStore } from "react";

export interface Point {
  x: number;
  y: number;
  /** Pixels per table unit at this point (perspective scale). */
  unit: number;
}

export interface Spots {
  ready: boolean;
  width: number;
  height: number;
  points: ReadonlyMap<string, Point>;
}

export interface SpotStore {
  publish(next: Spots): void;
  subscribe(listener: () => void): () => void;
  get(): Spots;
}

/** The spots, re-rendering whenever the stage republishes them. */
export function useSpots(store: SpotStore): Spots {
  return useSyncExternalStore(store.subscribe, store.get);
}

const ORIGIN: Point = { x: 0, y: 0, unit: 1 };

/** The point named `name`, or the canvas origin before the first frame. */
export function at(spots: Spots, name: string): Point {
  return spots.points.get(name) ?? ORIGIN;
}

export function createSpotStore(): SpotStore {
  let current: Spots = { ready: false, width: 0, height: 0, points: new Map() };
  const listeners = new Set<() => void>();
  return {
    publish(next) {
      current = next;
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => current,
  };
}
