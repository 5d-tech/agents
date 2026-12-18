// Converts the engine's card codes ("AS", "TH") into the draft card
// component's PlayingCard shape.

import type { CardSuit, PlayingCard } from "./card-model";
import type { TextByCode } from "./lookup";

/** Each suit letter's name, symbol and ink. */
interface SuitFaces {
  readonly [letter: string]: CardSuit | undefined;
}

const SPADES: CardSuit = { name: "Spades", symbol: "♠", color: "#20252b" };

const SUITS: SuitFaces = {
  S: SPADES,
  H: { name: "Hearts", symbol: "♥", color: "#bc2539" },
  C: { name: "Clubs", symbol: "♣", color: "#20252b" },
  D: { name: "Diamonds", symbol: "♦", color: "#bc2539" },
};

const RANK_NAMES: TextByCode = {
  A: "Ace",
  J: "Jack",
  Q: "Queen",
  K: "King",
  T: "10",
};

export function playingCard(
  id: string,
  code: string | null,
  faceUp: boolean,
): PlayingCard {
  if (!code || !faceUp)
    return { id, visualValue: "", actualValue: 0, faceUp: false };
  const rank = code[0] ?? "A";
  const suit = SUITS[code[1] ?? "S"] ?? SPADES;
  const visual = rank === "T" ? "10" : rank;
  const value =
    rank === "A"
      ? [1, 11]
      : ["T", "J", "Q", "K"].includes(rank)
        ? 10
        : Number(rank);
  return {
    id,
    visualValue: visual,
    actualValue: value,
    suit,
    rankName: RANK_NAMES[rank] ?? visual,
    faceUp: true,
  };
}

export function tagLabel(tag: number): string {
  return tag > 0 ? "+1" : tag < 0 ? "−1" : "0";
}

export function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
}

/** Splits an amount into casino chips, largest first. */
export function chipStack(amount: number, chips = [500, 100, 25, 5]): number[] {
  const out: number[] = [];
  let left = Math.round(amount);
  for (const c of chips)
    while (left >= c && out.length < 12) {
      out.push(c);
      left -= c;
    }
  if (left > 0 && out.length < 12) out.push(left);
  return out;
}

export function money(n: number): string {
  return Number.isInteger(n)
    ? n.toLocaleString("en-US")
    : n.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
}
