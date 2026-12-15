// The best five-card poker hand out of five to seven cards, as a score that
// orders hands (higher wins, equal splits) and a name for people. Ranks
// count 2 to 14 (ace high; the wheel A-2-3-4-5 is the lowest straight).
// Suits never break ties.

import { type CardCode, rankOf, suitOf } from "../../../shared/cards.ts";

export const CATEGORIES = [
  "High card",
  "Pair",
  "Two pair",
  "Three of a kind",
  "Straight",
  "Flush",
  "Full house",
  "Four of a kind",
  "Straight flush",
] as const;
export type Category = (typeof CATEGORIES)[number];

export interface HandValue {
  /** Higher wins; equal scores split the pot. */
  score: number;
  category: Category;
  /** The five cards that make the hand, most important first. */
  best: CardCode[];
  /** "Two pair, kings and sevens". */
  name: string;
}

const RANK_VALUE = {
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  T: 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
} as const;

const NAMES = [
  "",
  "",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "jack",
  "queen",
  "king",
  "ace",
];
const PLURALS = [
  "",
  "",
  "twos",
  "threes",
  "fours",
  "fives",
  "sixes",
  "sevens",
  "eights",
  "nines",
  "tens",
  "jacks",
  "queens",
  "kings",
  "aces",
];

export function rankNumber(card: CardCode): number {
  return RANK_VALUE[rankOf(card)];
}

/** The high card of a straight in these ranks (distinct, any order), or 0. */
function straightHigh(ranks: readonly number[]): number {
  const have = new Set(ranks);
  if (have.has(14)) have.add(1);
  for (let high = 14; high >= 5; high--) {
    let run = true;
    for (let r = high; r > high - 5; r--) if (!have.has(r)) run = false;
    if (run) return high;
  }
  return 0;
}

/** The score from a category and up to five tiebreak ranks. */
function scoreOf(category: number, ranks: readonly number[]): number {
  let score = category;
  for (let i = 0; i < 5; i++) score = score * 15 + (ranks[i] ?? 0);
  return score;
}

/** The cards of `cards` with these ranks, in order, each card used once. */
function pickByRanks(
  cards: readonly CardCode[],
  ranks: readonly number[],
): CardCode[] {
  const left = [...cards];
  const out: CardCode[] = [];
  for (const r of ranks) {
    const i = left.findIndex(
      (c) => rankNumber(c) === r || (r === 1 && rankNumber(c) === 14),
    );
    const card = left[i];
    if (i >= 0 && card !== undefined) {
      out.push(card);
      left.splice(i, 1);
    }
  }
  return out;
}

function straightRanks(high: number): number[] {
  return [high, high - 1, high - 2, high - 3, high - 4];
}

export function evaluate(cards: readonly CardCode[]): HandValue {
  if (cards.length < 5 || cards.length > 7)
    throw new Error(`evaluate needs 5 to 7 cards, got ${cards.length}`);
  const counts = new Map<number, number>();
  const bySuit = new Map<string, CardCode[]>();
  for (const card of cards) {
    const r = rankNumber(card);
    counts.set(r, (counts.get(r) ?? 0) + 1);
    const s = suitOf(card);
    bySuit.set(s, [...(bySuit.get(s) ?? []), card]);
  }
  const flushCards = [...bySuit.values()].find((list) => list.length >= 5);
  // Straight flush.
  if (flushCards) {
    const high = straightHigh(flushCards.map(rankNumber));
    if (high) {
      const best = pickByRanks(flushCards, straightRanks(high));
      return {
        score: scoreOf(8, [high]),
        category: "Straight flush",
        best,
        name:
          high === 14 ? "Royal flush" : `Straight flush, ${NAMES[high]} high`,
      };
    }
  }
  // Ranks grouped by how many of each, biggest group then highest rank.
  const groups = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || b[0] - a[0],
  );
  const [first, second] = groups;
  const singles = (exclude: number[], n: number) =>
    [...counts.keys()]
      .filter((r) => !exclude.includes(r))
      .sort((a, b) => b - a)
      .slice(0, n);
  if (first && first[1] === 4) {
    const kicker = singles([first[0]], 1);
    return {
      score: scoreOf(7, [first[0], ...kicker]),
      category: "Four of a kind",
      best: pickByRanks(cards, [
        first[0],
        first[0],
        first[0],
        first[0],
        ...kicker,
      ]),
      name: `Four of a kind, ${PLURALS[first[0]]}`,
    };
  }
  if (first && first[1] === 3 && second && second[1] >= 2) {
    // The best pair for a full house may be a second set of trips.
    const pair =
      groups
        .filter(([r, n]) => r !== first[0] && n >= 2)
        .map(([r]) => r)
        .sort((a, b) => b - a)[0] ?? second[0];
    return {
      score: scoreOf(6, [first[0], pair]),
      category: "Full house",
      best: pickByRanks(cards, [first[0], first[0], first[0], pair, pair]),
      name: `Full house, ${PLURALS[first[0]]} full of ${PLURALS[pair]}`,
    };
  }
  if (flushCards) {
    const top = flushCards
      .map(rankNumber)
      .sort((a, b) => b - a)
      .slice(0, 5);
    return {
      score: scoreOf(5, top),
      category: "Flush",
      best: pickByRanks(flushCards, top),
      name: `Flush, ${NAMES[top[0] ?? 0]} high`,
    };
  }
  const high = straightHigh([...counts.keys()]);
  if (high) {
    return {
      score: scoreOf(4, [high]),
      category: "Straight",
      best: pickByRanks(cards, straightRanks(high)),
      name: `Straight, ${NAMES[high]} high`,
    };
  }
  if (first && first[1] === 3) {
    const kickers = singles([first[0]], 2);
    return {
      score: scoreOf(3, [first[0], ...kickers]),
      category: "Three of a kind",
      best: pickByRanks(cards, [first[0], first[0], first[0], ...kickers]),
      name: `Three of a kind, ${PLURALS[first[0]]}`,
    };
  }
  if (first && first[1] === 2 && second && second[1] === 2) {
    const kicker = singles([first[0], second[0]], 1);
    return {
      score: scoreOf(2, [first[0], second[0], ...kicker]),
      category: "Two pair",
      best: pickByRanks(cards, [
        first[0],
        first[0],
        second[0],
        second[0],
        ...kicker,
      ]),
      name: `Two pair, ${PLURALS[first[0]]} and ${PLURALS[second[0]]}`,
    };
  }
  if (first && first[1] === 2) {
    const kickers = singles([first[0]], 3);
    return {
      score: scoreOf(1, [first[0], ...kickers]),
      category: "Pair",
      best: pickByRanks(cards, [first[0], first[0], ...kickers]),
      name: `Pair of ${PLURALS[first[0]]}`,
    };
  }
  const top = singles([], 5);
  return {
    score: scoreOf(0, top),
    category: "High card",
    best: pickByRanks(cards, top),
    name: `High card, ${NAMES[top[0] ?? 0]}`,
  };
}
