// Blackjack's card values and the Hi-Lo tag of each rank. The card codes,
// the deck and the rank names are shared by every table (src/shared/cards.ts).

import { type CardCode, type Rank, rankOf } from "../../../shared/cards.ts";

export type { CardCode, Rank, Suit } from "../../../shared/cards.ts";
export {
  isCardCode,
  RANKS,
  rankName,
  rankOf,
  rankPlural,
  rankWithArticle,
  SUITS,
  standardDeck,
  suitOf,
} from "../../../shared/cards.ts";

/** Hi-Lo tag: 2–6 are +1, 7–9 are 0, tens and aces are −1. */
export type HiLoTag = -1 | 0 | 1;

/** Blackjack value of a rank, aces as 1 (soft handling lives in hand.ts). */
export function rankValue(rank: Rank): number {
  if (rank === "A") return 1;
  if (rank === "T" || rank === "J" || rank === "Q" || rank === "K") return 10;
  return Number(rank);
}

export function cardValue(card: CardCode): number {
  return rankValue(rankOf(card));
}

export function hiLoTag(card: CardCode): HiLoTag {
  const value = cardValue(card);
  if (value >= 2 && value <= 6) return 1;
  if (value >= 7 && value <= 9) return 0;
  return -1;
}
