// The hold'em table's scene state: the shared table store reading ph.state.

import { HOLDEM_STATE } from "../../../../src/games/holdem/contract.ts";
import { readHoldemView } from "../../../../src/games/holdem/read-view.ts";
import { createTableStore } from "../../casino/tableStore";
import { SEAT_ANGLES } from "../../threejs_components/PokerTable/layout";

/** Delphine reaches across the table toward the seat being dealt to: her
 * reach takes a position from 0 (far left) to 4 (far right) of 5. */
function reach(to: string) {
  const angle = SEAT_ANGLES[Number(to.replace("seat", ""))];
  if (!to.startsWith("seat") || angle === undefined) return { to: 2, hands: 5 };
  return { to: ((Math.cos((angle * Math.PI) / 180) + 1) / 2) * 4, hands: 5 };
}

export const holdemStore = createTableStore(
  HOLDEM_STATE,
  readHoldemView,
  reach,
);
