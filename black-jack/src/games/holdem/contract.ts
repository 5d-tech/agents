// The hold'em scene contract: commands the scene sends, the state event the
// agent sends back, and the view the scene renders. Both sides import this
// file. Opponents' cards are in the view only once shown at a showdown.

import type { CardCode } from "../../shared/cards.ts";
import type { Refusal, TableCue } from "../../shared/table-cues.ts";

export const HOLDEM_STATE = "ph.state";
export const HOLDEM_CMD = {
  /** Deal the next hand. */
  deal: "ph.deal",
  /** { action: "fold" | "check" | "call" | "raise" | "allin", to?: number } */
  act: "ph.act",
  /** { rules?: { bigBlind, buyIn } } */
  newGame: "ph.newGame",
} as const;

export const PLAYER_ACTIONS = [
  "fold",
  "check",
  "call",
  "raise",
  "allin",
] as const;
export type PlayerAction = (typeof PLAYER_ACTIONS)[number];
export const SEAT_ACTIONS = [
  "fold",
  "check",
  "call",
  "bet",
  "raise",
  "allin",
  "blind",
] as const;
export type SeatAction = (typeof SEAT_ACTIONS)[number];
export const STREET_NAMES = ["preflop", "flop", "turn", "river"] as const;
export type StreetName = (typeof STREET_NAMES)[number];

export interface HoldemCard {
  id: string;
  /** null while face down. */
  code: CardCode | null;
}

export interface HoldemSeatView {
  seat: number;
  name: string;
  /** "You", or how this opponent plays. */
  label: string;
  you: boolean;
  stack: number;
  /** Chips in front of the seat this street. */
  bet: number;
  folded: boolean;
  allIn: boolean;
  /** Dealt into the current (or last) hand. */
  inHand: boolean;
  button: boolean;
  /** "BTN", "SB", "BB", "UTG", "HJ", "CO". */
  position: string;
  cards: HoldemCard[];
  last: { action: SeatAction; to: number } | null;
  /** The hand shown at showdown ("Two pair, kings and sevens"). */
  shown: string | null;
  /** Chips won in the last hand. */
  won: number;
}

export interface HoldemLegal {
  fold: boolean;
  check: boolean;
  call: boolean;
  callAmount: number;
  raise: boolean;
  minRaiseTo: number;
  maxRaiseTo: number;
}

export interface HoldemView {
  v: 1;
  game: "holdem";
  seq: number;
  gameId: string;
  phase: "waiting" | "playing" | "gameOver";
  handNumber: number;
  street: StreetName | null;
  board: HoldemCard[];
  /** Every chip in the middle and in front of the players. */
  pot: number;
  seats: HoldemSeatView[];
  toAct: number | null;
  you: {
    /** Your best hand with the board so far, from the flop on. */
    best: string | null;
    legal: HoldemLegal | null;
  };
  blinds: { small: number; big: number };
  rules: { summary: string; buyIn: number; chipUnit: number };
  result: {
    awards: {
      seat: number;
      amount: number;
      pot: number;
      hand: string | null;
    }[];
    yourNet: number;
    uncontested: boolean;
  } | null;
  stats: { hands: number; won: number; biggestPot: number };
  cues: TableCue[];
  refused?: Refusal;
}
