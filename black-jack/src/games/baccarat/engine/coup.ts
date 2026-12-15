// One coup of Punto Banco, with no choices: the tableau decides every draw.
// Card values: aces 1, two to nine at face value, tens and pictures 0; a
// hand's total is the sum mod 10. This file is the whole of the drawing
// rules, and the rules sheet the model reads is printed from it.

import { type CardCode, rankOf } from "../../../shared/cards.ts";

export type Side = "player" | "banker";
export type Winner = "player" | "banker" | "tie";

/** A card's baccarat value: A = 1, 2–9 face, T J Q K = 0. */
export function baccaratValue(card: CardCode): number {
  const rank = rankOf(card);
  if (rank === "A") return 1;
  if (rank === "T" || rank === "J" || rank === "Q" || rank === "K") return 0;
  return Number(rank);
}

/** A hand's total: the last digit of the sum of its cards. */
export function handTotal(cards: readonly CardCode[]): number {
  return cards.reduce((sum, card) => sum + baccaratValue(card), 0) % 10;
}

/** The Player hand draws a third card on 0–5 and stands on 6–7 (no natural). */
export function playerDraws(playerTotal: number): boolean {
  return playerTotal <= 5;
}

/**
 * Whether the Banker draws. When the Player stood, the Banker plays like the
 * Player (draw on 0–5). When the Player drew, the Banker's total and the
 * value of the Player's third card decide it (the tableau):
 *
 *   Banker 0–2  draws
 *   Banker 3    draws unless the Player's third card is 8
 *   Banker 4    draws when it is 2–7
 *   Banker 5    draws when it is 4–7
 *   Banker 6    draws when it is 6–7
 *   Banker 7    stands
 */
export function bankerDraws(
  bankerTotal: number,
  playerThird: number | undefined,
): boolean {
  if (playerThird === undefined) return bankerTotal <= 5;
  if (bankerTotal <= 2) return true;
  if (bankerTotal === 3) return playerThird !== 8;
  if (bankerTotal === 4) return playerThird >= 2 && playerThird <= 7;
  if (bankerTotal === 5) return playerThird >= 4 && playerThird <= 7;
  if (bankerTotal === 6) return playerThird === 6 || playerThird === 7;
  return false;
}

/** One dealt card and where it went, in dealing order. */
export interface DealtCard {
  card: CardCode;
  id: string;
  side: Side;
}

export interface Coup {
  /** Every card in dealing order: P, B, P, B, then any third cards. */
  dealt: DealtCard[];
  player: CardCode[];
  banker: CardCode[];
  playerTotal: number;
  bankerTotal: number;
  /** Either side had 8 or 9 on two cards: both stand. */
  natural: boolean;
  winner: Winner;
  /** The side's first two cards are the same rank. */
  playerPair: boolean;
  bankerPair: boolean;
}

/** Deals a full coup from `draw` (which returns the next card and its id). */
export function playCoup(draw: () => { card: CardCode; id: string }): Coup {
  const dealt: DealtCard[] = [];
  const player: CardCode[] = [];
  const banker: CardCode[] = [];
  const give = (side: Side) => {
    const next = draw();
    dealt.push({ ...next, side });
    (side === "player" ? player : banker).push(next.card);
  };
  give("player");
  give("banker");
  give("player");
  give("banker");
  const natural = handTotal(player) >= 8 || handTotal(banker) >= 8;
  if (!natural) {
    let playerThird: number | undefined;
    if (playerDraws(handTotal(player))) {
      give("player");
      const third = player[2];
      playerThird = third === undefined ? undefined : baccaratValue(third);
    }
    if (bankerDraws(handTotal(banker), playerThird)) give("banker");
  }
  const playerTotal = handTotal(player);
  const bankerTotal = handTotal(banker);
  const winner: Winner =
    playerTotal > bankerTotal
      ? "player"
      : bankerTotal > playerTotal
        ? "banker"
        : "tie";
  const samePair = (cards: CardCode[]) => {
    const [a, b] = cards;
    return a !== undefined && b !== undefined && rankOf(a) === rankOf(b);
  };
  return {
    dealt,
    player,
    banker,
    playerTotal,
    bankerTotal,
    natural,
    winner,
    playerPair: samePair(player),
    bankerPair: samePair(banker),
  };
}
