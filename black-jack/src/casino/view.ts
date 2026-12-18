// What the scene gets from the casino: the floor's list of tables and the
// scene's first state (every table's view, so a reload shows each table as
// it was).

import type { TableView } from "../games/blackjack/contract/view.ts";
import type { TableState } from "../games/blackjack/table.ts";
import { tableView } from "../games/blackjack/view.ts";
import { type Json, toJson } from "../shared/json.ts";
import type { CasinoInit, CasinoState, TableSummary } from "./contract.ts";
import type { GameId } from "./module.ts";
import { allTables, type CasinoTables } from "./tables.ts";

/** The parts of a session the casino views read. */
export interface CasinoSession {
  table: TableState;
  tables: CasinoTables;
  current: GameId | null;
  switches: number;
}

export function tableSummaries(session: CasinoSession): TableSummary[] {
  const game = session.table.game;
  return [
    {
      id: "blackjack",
      label: "Blackjack",
      bankroll: game ? game.bankroll : null,
      started: game !== null && game.phase !== "intro",
    },
    ...allTables(session.tables).map((t) => ({
      id: t.id,
      label: t.label,
      bankroll: t.bankroll(),
      started: t.hasGame(),
    })),
  ];
}

export function casinoState(session: CasinoSession): CasinoState {
  return {
    v: 1,
    seq: session.switches,
    current: session.current,
    tables: tableSummaries(session),
  };
}

/** The scene's initial state. `cues` are blackjack's opening cues (a replay
 * shows them without motion). */
export function casinoInit(
  session: CasinoSession,
  cues: TableView["cues"] = [],
): Json {
  const views: CasinoInit["views"] = {
    blackjack: session.table.game
      ? toJson(tableView(session.table, cues))
      : null,
    holdem: null,
    baccarat: null,
  };
  for (const t of allTables(session.tables))
    views[t.id] = t.hasGame() ? t.view() : null;
  return toJson({ casino: casinoState(session), views } satisfies CasinoInit);
}
