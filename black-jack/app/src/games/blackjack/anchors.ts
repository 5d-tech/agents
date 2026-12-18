// Where things are on screen. The table and dealer are 3D; cards and chips
// are crisp DOM (the draft's SVG card faces), placed at screen points
// projected from fixed spots on the 3D table. The 3D stage recomputes these
// whenever the canvas size changes and publishes them here.

import { useSyncExternalStore } from "react";

export interface Point {
  x: number;
  y: number;
  /** Pixels per table unit at this point (perspective scale). */
  unit: number;
}

export interface Anchors {
  ready: boolean;
  width: number;
  height: number;
  shoe: Point;
  discard: Point;
  dealer: Point;
  tray: Point;
  /** Player hand spots for 1..4 hands: spots[n-1][i]. */
  spots: Point[][];
  /** Bet circles, same layout as spots. */
  bets: Point[][];
  dealerHead: Point;
}

const zero: Point = { x: 0, y: 0, unit: 1 };
let anchors: Anchors = {
  ready: false,
  width: 1,
  height: 1,
  shoe: zero,
  discard: zero,
  dealer: zero,
  tray: zero,
  spots: [],
  bets: [],
  dealerHead: zero,
};
const listeners = new Set<() => void>();

export function publishAnchors(next: Anchors): void {
  anchors = next;
  for (const l of listeners) l();
}

export function useAnchors(): Anchors {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => anchors,
  );
}

/** Table-space positions (BlackJackTable local units; +Z faces the player). */
export const TABLE_SPOTS = {
  shoe: [2.35, 2.32, -0.95] as const,
  discard: [-2.4, 2.3, -0.95] as const,
  dealer: [0, 2.27, -0.95] as const,
  tray: [0, 2.3, -1.3] as const,
  dealerHead: [0, 4.85, -2.35] as const,
  spot: (i: number, n: number) =>
    [(i - (n - 1) / 2) * 1.35, 2.27, 0.62] as const,
  bet: (i: number, n: number) =>
    [(i - (n - 1) / 2) * 1.35, 2.27, 1.28] as const,
};
