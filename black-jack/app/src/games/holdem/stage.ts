// The poker table's 3D spots (each seat's cards, bet and name plate; the
// board, the pot, the deck; Delphine), the camera at the player's seat, and
// the store the DOM over the canvas reads them from.

import { createSpotStore } from "../../stage/spots";
import type { DealerPlacement, Framing } from "../../stage/TableStage";
import {
  ovalPoint,
  POKER_TABLE,
  SEAT_ANGLES,
} from "../../threejs_components/PokerTable/layout";

type Vec3 = readonly [number, number, number];

const y = POKER_TABLE.surfaceY + 0.02;

/** How far out each seat's cards sit (the top seats come further in, clear
 * of their name plates in perspective). */
const CARD_SCALE = [0.62, 0.7, 0.72, 0.5, 0.5, 0.72];

function seatSpots(): [string, Vec3][] {
  return SEAT_ANGLES.flatMap((angle, seat): [string, Vec3][] => [
    [`seat${seat}`, ovalPoint(angle, CARD_SCALE[seat] ?? 0.7)],
    [`bet${seat}`, ovalPoint(angle, seat === 0 ? 0.36 : 0.5)],
    [`plate${seat}`, ovalPoint(angle, 1.1, y + 0.15)],
  ]);
}

export const SPOTS: ReadonlyMap<string, Vec3> = new Map<string, Vec3>([
  ...seatSpots(),
  ["board", [0, y, -0.35]],
  ["pot", [0, y, 0.45]],
  ["deck", [0.9, y, -POKER_TABLE.rz + 0.45]],
  ["button", [0, y, 0]],
  ["caption", [0, 3.5, -2.2]],
]);

/** Delphine behind the far side of the oval. */
export const DEALER: DealerPlacement = {
  position: [0, 2.02, -POKER_TABLE.rz - 0.95],
  scale: 3.15,
};

/** The player's seat: high and back, to see the whole oval. */
export const framing: Framing = (aspect) => {
  // Portrait screens look down from higher up: the oval then fills the
  // screen's height as well as its width.
  if (aspect < 1)
    return {
      position: [0, 15 + (1 - aspect) * 6, 6.5 + (1 - aspect) * 5],
      lookAt: [0, 2.2, 0.4],
      fov: 62,
    };
  return {
    position: [0, 8.6, aspect < 1.4 ? 8.9 : 8.0],
    lookAt: [0, 2.3, -0.2],
    fov: 44,
  };
};

export const spotStore = createSpotStore();
