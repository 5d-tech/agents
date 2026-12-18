// The house rules of the baccarat table (Punto Banco). The engine plays
// every coup by these; the model's rules sheet is generated from them
// (src/games/baccarat/sheet.ts), so the words and the play never disagree.
// `resolveRules` clamps every value, so bad input cannot break a game.

import { type JsonRecord, readNumber } from "../../../shared/json.ts";

export interface BaccaratRules {
  decks: number;
  /** Cards left behind the cut card when it comes out. */
  cutCardFromEnd: number;
  /** Banker wins pay 1 minus this (0.05: 19 to 20). */
  bankerCommission: number;
  /** Tie pays this to 1; Player and Banker bets push on a tie. */
  tiePays: number;
  /** Player Pair and Banker Pair pay this to 1. */
  pairPays: number;
  minBet: number;
  maxBet: number;
  betUnit: number;
  startingBankroll: number;
}

export const DEFAULT_RULES: BaccaratRules = {
  decks: 8,
  cutCardFromEnd: 16,
  bankerCommission: 0.05,
  tiePays: 8,
  pairPays: 11,
  minBet: 10,
  maxBet: 1000,
  betUnit: 5,
  startingBankroll: 1000,
};

function clamp(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** Rules from untrusted input; every field is clamped to a sane range. */
export function resolveRules(input: JsonRecord): BaccaratRules {
  const d = DEFAULT_RULES;
  const decks = Math.round(clamp(readNumber(input.decks), 1, 8, d.decks));
  const tiePays = readNumber(input.tiePays) === 9 ? 9 : d.tiePays;
  return {
    ...d,
    decks,
    tiePays,
    bankerCommission: clamp(
      readNumber(input.bankerCommission),
      0,
      0.05,
      d.bankerCommission,
    ),
  };
}
