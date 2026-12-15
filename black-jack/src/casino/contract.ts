// The casino's scene contract: which table the player sits at, and the
// floor's list of tables. Both sides import this file. Each game's own
// state travels in its own event (bj.state, bc.state, ph.state).

import {
  type Json,
  type JsonRecord,
  readArray,
  readBoolean,
  readNumber,
  readOneOf,
  readRecord,
  readString,
} from "../shared/json.ts";
import { GAME_IDS, type GameId } from "./module.ts";

export { GAME_IDS, type GameId };

/** { game: "blackjack" | "holdem" | "baccarat" | null } — null is the floor. */
export const SWITCH_COMMAND = "casino.switch";
export const CASINO_STATE = "casino.state";

export interface TableSummary {
  id: GameId;
  label: string;
  /** The player's chips at this table, or null before its first game. */
  bankroll: number | null;
  started: boolean;
}

export interface CasinoState {
  v: 1;
  /** Increments with every switch; the scene ignores older states. */
  seq: number;
  /** The table the player sits at, or null on the floor. */
  current: GameId | null;
  tables: TableSummary[];
}

/** The scene's initial state: the casino, and each table's current view
 * (null for a table not started). */
export interface CasinoInit {
  casino: CasinoState;
  views: { [G in GameId]: Json };
}

/** The game in a switch command or a state, or null for the floor. */
export function readGame(value: Json | undefined): GameId | null {
  return readOneOf(value, GAME_IDS) ?? null;
}

export function readCasinoState(value: Json | undefined): CasinoState | null {
  const raw = readRecord(value);
  const seq = readNumber(raw.seq);
  if (raw.v !== 1 || seq === undefined) return null;
  const tables: TableSummary[] = [];
  for (const item of readArray(raw.tables) ?? []) {
    const t = readRecord(item);
    const id = readOneOf(t.id, GAME_IDS);
    const label = readString(t.label);
    if (!id || !label) continue;
    tables.push({
      id,
      label,
      bankroll: readNumber(t.bankroll) ?? null,
      started: readBoolean(t.started) ?? false,
    });
  }
  return { v: 1, seq, current: readGame(raw.current), tables };
}

export function readCasinoInit(value: Json | undefined): CasinoInit | null {
  const raw = readRecord(value);
  const casino = readCasinoState(raw.casino);
  if (!casino) return null;
  const views: JsonRecord = readRecord(raw.views);
  return {
    casino,
    views: {
      blackjack: views.blackjack ?? null,
      holdem: views.holdem ?? null,
      baccarat: views.baccarat ?? null,
    },
  };
}
