// The one subscriber to `window.scene`. It is imported first (main.tsx), so
// it registers before React renders and never misses the host's replay of
// the log. It splits the casino's first state among the tables and routes
// each event to the store it belongs to.

import { type GameId, readCasinoInit } from "../../../src/casino/contract.ts";
import { baccaratStore } from "../games/baccarat/store";
import { blackjackScene } from "../games/blackjack/store";
import { holdemStore } from "../games/holdem/store";
import { scene } from "../scene/bridge";
import { voice } from "../voice/speech";
import { casinoScene } from "./store";

/** The tables beside blackjack. */
const TABLES = [holdemStore, baccaratStore];

function tableFor(id: GameId) {
  if (id === "holdem") return holdemStore;
  if (id === "baccarat") return baccaratStore;
  return undefined;
}

scene.onInit((initialState) => {
  const init = readCasinoInit(initialState);
  if (!init) return;
  blackjackScene.init(init.views.blackjack);
  holdemStore.init(init.views.holdem);
  baccaratStore.init(init.views.baccarat);
  casinoScene.init(init.casino);
});

scene.onEvent((event, replay) => {
  if (casinoScene.event(event)) return;
  if (blackjackScene.event(event, replay)) return;
  for (const table of TABLES) if (table.event(event, replay)) return;
});

scene.onStatus((status) => {
  casinoScene.status(status);
  blackjackScene.status(status);
  for (const table of TABLES) table.status(status);
});

// Leaving a table: its timeline snaps to the end and Delphine stops talking.
casinoScene.onSeat((from) => {
  voice.clear();
  if (from === "blackjack") blackjackScene.leave();
  else if (from) tableFor(from)?.leave();
});
