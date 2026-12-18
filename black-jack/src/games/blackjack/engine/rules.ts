// The table rules. Every rule the engine consults is here, with the defaults
// documented in docs/rules/blackjack.md. A game's rules are fixed when the game starts
// (bj.newGame may carry overrides); they never change mid-shoe.

import {
  type Json,
  type JsonRecord,
  readBoolean,
  readNumber,
  readOneOf,
} from "../../../shared/json.ts";

export interface Rules {
  /** Decks in the shoe, 1–8. */
  decks: number;
  /** Fraction of the shoe dealt before the cut card comes out, 0.5–0.9. */
  penetration: number;
  /** false = dealer stands on all 17s (S17); true = hits soft 17 (H17). */
  dealerHitsSoft17: boolean;
  /** Blackjack pays this many times the bet (1.5 = 3:2, 1.2 = 6:5). */
  blackjackPays: number;
  /** Which two-card totals may double: any, 9–11, or 10–11. */
  doubleOn: "any" | "9-11" | "10-11";
  /** Double after split. */
  doubleAfterSplit: boolean;
  /** Most hands one player box can become through splits (4 = resplit to 4). */
  maxHands: number;
  resplitAces: boolean;
  /** Split aces may take more than one card. */
  hitSplitAces: boolean;
  /** Late surrender (after the dealer checks for blackjack). */
  lateSurrender: boolean;
  insurance: boolean;
  /** US hole card: the dealer checks a ten or ace up for blackjack. */
  dealerPeek: boolean;
  /** Cards burned face down after each shuffle (unseen by the counter). */
  burnCards: number;
  minBet: number;
  maxBet: number;
  startingBankroll: number;
  /** Smallest chip; every bet is a multiple of it. */
  betUnit: number;
}

export const DEFAULT_RULES: Readonly<Rules> = Object.freeze({
  decks: 6,
  penetration: 0.75,
  dealerHitsSoft17: false,
  blackjackPays: 1.5,
  doubleOn: "any",
  doubleAfterSplit: true,
  maxHands: 4,
  resplitAces: false,
  hitSplitAces: false,
  lateSurrender: true,
  insurance: true,
  dealerPeek: true,
  burnCards: 1,
  minBet: 10,
  maxBet: 500,
  startingBankroll: 1000,
  betUnit: 5,
});

function clampNumber(
  value: Json | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  const number = readNumber(value);
  return number === undefined ? fallback : Math.min(max, Math.max(min, number));
}

function readFlag(value: Json | undefined, fallback: boolean): boolean {
  return readBoolean(value) ?? fallback;
}

const DOUBLE_ON: readonly Rules["doubleOn"][] = ["any", "9-11", "10-11"];
const BLACKJACK_PAYS: readonly number[] = [1.2, 1.5, 2];

/**
 * Builds a valid rule set from untrusted overrides (scene input or chat). Any
 * field that is missing or out of range keeps its default; nothing throws.
 */
export function resolveRules(overrides: JsonRecord | undefined): Rules {
  const o = overrides ?? {};
  const d = DEFAULT_RULES;
  const decks = Math.round(clampNumber(o.decks, 1, 8, d.decks));
  const minBet = Math.round(clampNumber(o.minBet, 1, 1000, d.minBet));
  const maxBet = Math.round(
    clampNumber(o.maxBet, minBet, 100_000, Math.max(minBet, d.maxBet)),
  );
  const doubleOn = readOneOf(o.doubleOn, DOUBLE_ON) ?? d.doubleOn;
  return {
    decks,
    penetration: clampNumber(o.penetration, 0.5, 0.9, d.penetration),
    dealerHitsSoft17: readFlag(o.dealerHitsSoft17, d.dealerHitsSoft17),
    blackjackPays:
      readOneOf(o.blackjackPays, BLACKJACK_PAYS) ?? d.blackjackPays,
    doubleOn,
    doubleAfterSplit: readFlag(o.doubleAfterSplit, d.doubleAfterSplit),
    maxHands: Math.round(clampNumber(o.maxHands, 1, 4, d.maxHands)),
    resplitAces: readFlag(o.resplitAces, d.resplitAces),
    hitSplitAces: readFlag(o.hitSplitAces, d.hitSplitAces),
    lateSurrender: readFlag(o.lateSurrender, d.lateSurrender),
    insurance: readFlag(o.insurance, d.insurance),
    dealerPeek: readFlag(o.dealerPeek, d.dealerPeek),
    burnCards: Math.round(clampNumber(o.burnCards, 0, 5, d.burnCards)),
    minBet,
    maxBet,
    startingBankroll: Math.round(
      clampNumber(o.startingBankroll, minBet, 1_000_000, d.startingBankroll),
    ),
    betUnit: Math.round(
      clampNumber(o.betUnit, 1, minBet, Math.min(d.betUnit, minBet)),
    ),
  };
}

/** "6 decks · S17 · 3:2 · DAS · late surrender" for the table placard. */
export function rulesSummary(rules: Rules): string {
  const pays =
    rules.blackjackPays === 1.5
      ? "3:2"
      : rules.blackjackPays === 1.2
        ? "6:5"
        : "2:1";
  const parts = [
    `${rules.decks} deck${rules.decks === 1 ? "" : "s"}`,
    rules.dealerHitsSoft17 ? "H17" : "S17",
    `BJ ${pays}`,
  ];
  if (rules.doubleAfterSplit) parts.push("DAS");
  if (rules.lateSurrender) parts.push("late surrender");
  return parts.join(" · ");
}
