// The baccarat table's 3D spots (card boxes, bet spots, the shoe, Delphine)
// from the printed layout, the camera at the player's seat, and the store
// the DOM over the canvas reads them from.

import { createSpotStore } from "../../stage/spots";
import type { DealerPlacement, Framing } from "../../stage/TableStage";
import {
  CARD_BOXES,
  CHIP_SPOTS,
} from "../../threejs_components/BaccaratTable/layout";
import { clothPoint } from "../../threejs_components/tableKit/geometry";

type Vec3 = readonly [number, number, number];

export const SPOTS: ReadonlyMap<string, Vec3> = new Map<string, Vec3>([
  ["player", clothPoint(CARD_BOXES.player.x, CARD_BOXES.player.y)],
  ["banker", clothPoint(CARD_BOXES.banker.x, CARD_BOXES.banker.y)],
  ["bet:player", clothPoint(CHIP_SPOTS.player.x, CHIP_SPOTS.player.y)],
  ["bet:banker", clothPoint(CHIP_SPOTS.banker.x, CHIP_SPOTS.banker.y)],
  ["bet:tie", clothPoint(CHIP_SPOTS.tie.x, CHIP_SPOTS.tie.y)],
  [
    "bet:playerPair",
    clothPoint(CHIP_SPOTS.playerPair.x, CHIP_SPOTS.playerPair.y),
  ],
  [
    "bet:bankerPair",
    clothPoint(CHIP_SPOTS.bankerPair.x, CHIP_SPOTS.bankerPair.y),
  ],
  ["shoe", [2.35, 2.32, -0.95]],
  ["caption", [0, 3.25, -1.75]],
]);

/** Delphine behind the straight edge, as at blackjack. */
export const DEALER: DealerPlacement = {
  position: [0, 2.02, -2.45],
  scale: 3.15,
};

/** The player's seat; narrow screens sit further back. */
export const framing: Framing = (aspect) => {
  const back = aspect < 1 ? 7.9 + (1 - aspect) * 6 : aspect < 1.4 ? 7.6 : 6.9;
  return {
    position: [0, 7.0, back - 0.4],
    lookAt: [0, 2.85, -0.75],
    fov: aspect < 1 ? 50 : 42,
  };
};

export const spotStore = createSpotStore();
