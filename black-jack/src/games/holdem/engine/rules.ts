// The house rules of the Texas Hold'em table: a no-limit ring game, six
// seats, the player and five engine opponents. The engine plays every hand
// by these; the model's rules sheet is printed from them
// (src/games/holdem/sheet.ts). `resolveRules` clamps every value.

import { type JsonRecord, readNumber } from "../../../shared/json.ts";

export interface HoldemRules {
  seats: number;
  smallBlind: number;
  bigBlind: number;
  /** Chips each player sits down with. */
  buyIn: number;
  /** An opponent who goes broke buys in again before the next hand. */
  opponentsRebuy: boolean;
  /** Bets and raises are in steps of this. */
  chipUnit: number;
}

export const DEFAULT_RULES: HoldemRules = {
  seats: 6,
  smallBlind: 5,
  bigBlind: 10,
  buyIn: 1000,
  opponentsRebuy: true,
  chipUnit: 5,
};

/** Rules from untrusted input. Blinds and buy-in may change; the table
 * always seats six. */
export function resolveRules(input: JsonRecord): HoldemRules {
  const d = DEFAULT_RULES;
  const bigBlind = readNumber(input.bigBlind) === 20 ? 20 : d.bigBlind;
  const buyIn = readNumber(input.buyIn);
  return {
    ...d,
    bigBlind,
    smallBlind: bigBlind / 2,
    buyIn:
      buyIn === undefined
        ? d.buyIn
        : Math.min(5000, Math.max(bigBlind * 20, Math.round(buyIn / 5) * 5)),
  };
}
