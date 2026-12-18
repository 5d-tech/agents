// The baccarat scene contract: commands the scene sends, the state event the
// agent sends back, and the view the scene renders. Both sides import this
// file. The view holds only what the table shows: no shoe order, no seed.

import type { CardCode } from "../../shared/cards.ts";
import type { Refusal, TableCue } from "../../shared/table-cues.ts";
import type { BetSpot, Bets } from "./engine/game.ts";

export { BET_SPOTS } from "./engine/game.ts";
export type { BetSpot, Bets };

export const BACCARAT_STATE = "bc.state";
export const BACCARAT_CMD = {
  /** { bets: { player, banker, tie, playerPair, bankerPair } } */
  deal: "bc.deal",
  /** { rules?: { decks } } */
  newGame: "bc.newGame",
} as const;

export type Winner = "player" | "banker" | "tie";

export interface BaccaratCard {
  id: string;
  code: CardCode;
}

export interface BaccaratHand {
  cards: BaccaratCard[];
  total: number;
  pair: boolean;
}

export interface BaccaratCoupView {
  round: number;
  player: BaccaratHand;
  banker: BaccaratHand;
  natural: boolean;
  winner: Winner;
  results: {
    spot: BetSpot;
    bet: number;
    outcome: "win" | "lose" | "push";
    won: number;
    net: number;
  }[];
  net: number;
}

export interface BaccaratView {
  v: 1;
  game: "baccarat";
  seq: number;
  gameId: string;
  phase: "betting" | "gameOver";
  round: number;
  bankroll: number;
  lastBets: Bets;
  rules: {
    summary: string;
    decks: number;
    minBet: number;
    maxBet: number;
    betUnit: number;
    bankerCommission: number;
    tiePays: number;
    pairPays: number;
  };
  chips: number[];
  coup: BaccaratCoupView | null;
  shoe: {
    index: number;
    cardsLeft: number;
    total: number;
    cutReached: boolean;
  };
  /** Winners of the current shoe's coups, oldest first (the bead road). */
  beads: Winner[];
  stats: { coups: number; player: number; banker: number; tie: number };
  cues: TableCue[];
  refused?: Refusal;
}
