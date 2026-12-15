// Cards at every table. A card is a two-character code: rank then suit
// ("AS" = ace of spades, "TH" = ten of hearts). Codes are what a shoe or deck
// holds and what the scene receives; they are plain strings so they survive
// JSON without a schema. What a card is worth belongs to each game.

export const RANKS = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "T",
  "J",
  "Q",
  "K",
] as const;
export const SUITS = ["S", "H", "D", "C"] as const;

export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];
export type CardCode = `${Rank}${Suit}`;

const RANK_SET = new Set<string>(RANKS);
const SUIT_SET = new Set<string>(SUITS);

export function isCardCode(value: string): value is CardCode {
  return (
    value.length === 2 &&
    RANK_SET.has(value[0] ?? "") &&
    SUIT_SET.has(value[1] ?? "")
  );
}

export function rankOf(card: CardCode): Rank {
  const rank = RANKS.find((r) => r === card[0]);
  if (rank === undefined) throw new Error(`not a card code: ${card}`);
  return rank;
}

export function suitOf(card: CardCode): Suit {
  const suit = SUITS.find((s) => s === card[1]);
  if (suit === undefined) throw new Error(`not a card code: ${card}`);
  return suit;
}

/** One 52-card deck in a fixed order (the shuffle gives it its order). */
export function standardDeck(): CardCode[] {
  const deck: CardCode[] = [];
  for (const suit of SUITS)
    for (const rank of RANKS) deck.push(`${rank}${suit}`);
  return deck;
}

const RANK_NAMES = {
  A: "ace",
  "2": "two",
  "3": "three",
  "4": "four",
  "5": "five",
  "6": "six",
  "7": "seven",
  "8": "eight",
  "9": "nine",
  T: "ten",
  J: "jack",
  Q: "queen",
  K: "king",
} satisfies Record<Rank, string>;

export function rankName(rank: Rank): string {
  return RANK_NAMES[rank];
}

/** "an ace", "a seven", "an eight". */
export function rankWithArticle(rank: Rank): string {
  const name = rankName(rank);
  return /^[aeiou]/.test(name) ? `an ${name}` : `a ${name}`;
}

/** Plural for callouts: "aces", "eights", "sixes". */
export function rankPlural(rank: Rank): string {
  const name = rankName(rank);
  return name.endsWith("x") ? `${name}es` : `${name}s`;
}
