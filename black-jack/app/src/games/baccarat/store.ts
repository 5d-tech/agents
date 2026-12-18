// The baccarat table's scene state: the shared table store reading bc.state.

import { BACCARAT_STATE } from "../../../../src/games/baccarat/contract.ts";
import { readBaccaratView } from "../../../../src/games/baccarat/read-view.ts";
import { createTableStore } from "../../casino/tableStore";

export const baccaratStore = createTableStore(
  BACCARAT_STATE,
  readBaccaratView,
  // Delphine reaches left for the Player hand and right for the Banker.
  (to) => ({ to: to === "player" ? 0 : 1, hands: 2 }),
);
