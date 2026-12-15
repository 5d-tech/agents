// Hand valuation. One ace may count as 11 when that does not bust the hand;
// such a hand is "soft". A blackjack is exactly two cards worth 21 that did
// not come from a split.

import { type CardCode, cardValue, rankOf, rankValue } from "./cards.ts";

export interface HandValue {
  /** Best total: 11 for one ace when it fits, otherwise every ace as 1. */
  total: number;
  /** True when an ace is being counted as 11. */
  soft: boolean;
  bust: boolean;
}

export function handValue(cards: readonly CardCode[]): HandValue {
  let hard = 0;
  let aces = 0;
  for (const card of cards) {
    const value = cardValue(card);
    hard += value;
    if (value === 1) aces += 1;
  }
  const soft = aces > 0 && hard + 10 <= 21;
  const total = soft ? hard + 10 : hard;
  return { total, soft, bust: total > 21 };
}

/** Two cards worth 21. The caller decides whether a split hand may count. */
export function isNatural(cards: readonly CardCode[]): boolean {
  return cards.length === 2 && handValue(cards).total === 21;
}

/** Two cards of the same blackjack value (any two ten-value cards pair). */
export function isPair(cards: readonly CardCode[]): boolean {
  if (cards.length !== 2) return false;
  const [a, b] = cards;
  if (a === undefined || b === undefined) return false;
  return rankValue(rankOf(a)) === rankValue(rankOf(b));
}

/** Dealer drawing rule: hit below 17, and on soft 17 when the rule says so. */
export function dealerShouldHit(
  cards: readonly CardCode[],
  hitsSoft17: boolean,
): boolean {
  const { total, soft } = handValue(cards);
  if (total < 17) return true;
  return total === 17 && soft && hitsSoft17;
}
