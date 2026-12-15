import type { TextByNumber } from "./lookup";

export type ActualValue = number | readonly number[];

export interface CardSuit {
  name: string;
  symbol: string;
  color: string;
}

export interface PlayingCard {
  id: string;
  visualValue: string | number;
  actualValue: ActualValue;
  suit?: CardSuit;
  rankName?: string;
  accessibleName?: string;
  symbol?: string;
  color?: string;
  faceUp?: boolean;
}

const SUITS: readonly CardSuit[] = [
  { name: "Spades", symbol: "♠", color: "#20252b" },
  { name: "Hearts", symbol: "♥", color: "#bc2539" },
  { name: "Clubs", symbol: "♣", color: "#20252b" },
  { name: "Diamonds", symbol: "♦", color: "#bc2539" },
];

const FACE_LETTERS: TextByNumber = { 1: "A", 11: "J", 12: "Q", 13: "K" };
const FACE_NAMES: TextByNumber = {
  1: "Ace",
  11: "Jack",
  12: "Queen",
  13: "King",
};

export function createStandardDeck(): PlayingCard[] {
  return SUITS.flatMap((suit) =>
    Array.from({ length: 13 }, (_, index) => {
      const rank = index + 1;
      const visualValue = FACE_LETTERS[rank] ?? String(rank);
      const rankName = FACE_NAMES[rank] ?? String(rank);
      return {
        id: `${suit.name.toLowerCase()}-${visualValue.toLowerCase()}`,
        suit,
        visualValue,
        rankName,
        actualValue: rank === 1 ? [1, 11] : Math.min(rank, 10),
        faceUp: true,
      };
    }),
  );
}
