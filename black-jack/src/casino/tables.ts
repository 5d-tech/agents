// The registry of casino tables beside blackjack. To add a game: give it a
// folder in src/games, implement GameModule, and list it here. Nothing else
// in the casino names a game.

import { type BaccaratTable, baccarat } from "../games/baccarat/table.ts";
import { type HoldemTable, holdem } from "../games/holdem/table.ts";
import { type BoundTable, bind, type ModuleId } from "./module.ts";

export interface CasinoTables {
  holdem: HoldemTable;
  baccarat: BaccaratTable;
}

export const MODULE_IDS: readonly ModuleId[] = ["holdem", "baccarat"];

export function createTables(): CasinoTables {
  return { holdem: holdem.create(), baccarat: baccarat.create() };
}

/** The table `id`, bound to this session's state. */
export function boundTable(tables: CasinoTables, id: ModuleId): BoundTable {
  switch (id) {
    case "holdem":
      return bind(holdem, tables.holdem);
    case "baccarat":
      return bind(baccarat, tables.baccarat);
  }
}

export function allTables(tables: CasinoTables): BoundTable[] {
  return MODULE_IDS.map((id) => boundTable(tables, id));
}

/** The table a scene command belongs to, by its prefix. */
export function tableForCommand(
  tables: CasinoTables,
  name: string,
): BoundTable | undefined {
  return allTables(tables).find((t) => name.startsWith(t.prefix));
}

/** The table a game notice belongs to. */
export function tableForNotice(
  tables: CasinoTables,
  kind: string,
): BoundTable | undefined {
  return allTables(tables).find((t) => t.notice === kind);
}
