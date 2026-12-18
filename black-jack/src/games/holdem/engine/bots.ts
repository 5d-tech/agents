// The engine's opponents. Each is a style: how many hands it plays
// (looseness), how often it bets and raises instead of calling
// (aggression), and how often it bets with nothing (bluff). A decision
// estimates the bot's chance to win against the players still in, by
// dealing out the unknown cards many times, then weighs it against the
// price to call. Every random draw comes from a seed (the game's seed, the
// hand and the action), so a replay makes the same decisions.
//
// The styles are the knobs for later work: smarter play, reads on the
// player, and personalities that talk.

import { type CardCode, standardDeck } from "../../../shared/cards.ts";
import { shuffleInPlace } from "../../../shared/rng.ts";
import { evaluate } from "./evaluate.ts";

export interface BotStyle {
  name: string;
  /** A short description of how they play ("Tight and patient"). */
  label: string;
  /** 0 plays only strong hands; 1 plays almost anything. */
  looseness: number;
  /** 0 calls; 1 bets and raises whenever it can. */
  aggression: number;
  /** Chance to bet or raise with a weak hand. */
  bluff: number;
}

/** The five regulars, seated clockwise from the player's left. */
export const REGULARS: readonly BotStyle[] = [
  {
    name: "Marlowe",
    label: "Tight and patient",
    looseness: 0.2,
    aggression: 0.35,
    bluff: 0.03,
  },
  {
    name: "Ines",
    label: "Sharp and aggressive",
    looseness: 0.45,
    aggression: 0.75,
    bluff: 0.12,
  },
  {
    name: "Gus",
    label: "Calls everything",
    looseness: 0.8,
    aggression: 0.15,
    bluff: 0.02,
  },
  {
    name: "Priya",
    label: "Solid and steady",
    looseness: 0.35,
    aggression: 0.55,
    bluff: 0.07,
  },
  { name: "Theo", label: "Wild", looseness: 0.85, aggression: 0.9, bluff: 0.3 },
];

/** What a bot sees when it acts: only public cards and its own. */
export interface Situation {
  hole: readonly CardCode[];
  board: readonly CardCode[];
  /** Players still in the hand besides this one. */
  opponents: number;
  pot: number;
  toCall: number;
  stack: number;
  currentBet: number;
  /** The smallest legal raise-to, or undefined when it can't raise. */
  minRaiseTo: number | undefined;
  /** This bot's bet this street. */
  bet: number;
  bigBlind: number;
  chipUnit: number;
  preflop: boolean;
  /** Bets and raises already made this street (each asks for more). */
  raises: number;
}

export type BotDecision =
  | { action: "fold" | "check" | "call" | "allin" }
  | { action: "raise"; to: number };

/** The chance to win (ties share) against `opponents` random hands. */
export function equity(
  hole: readonly CardCode[],
  board: readonly CardCode[],
  opponents: number,
  random: () => number,
  samples = 120,
): number {
  const known = new Set<string>([...hole, ...board]);
  const rest = standardDeck().filter((c) => !known.has(c));
  let won = 0;
  for (let i = 0; i < samples; i++) {
    const deck = shuffleInPlace([...rest], random);
    let at = 0;
    const draw = () => deck[at++] ?? "2C";
    const fullBoard = [...board];
    while (fullBoard.length < 5) fullBoard.push(draw());
    const mine = evaluate([...hole, ...fullBoard]).score;
    let tied = 0;
    let beaten = false;
    for (let o = 0; o < opponents; o++) {
      const theirs = evaluate([draw(), draw(), ...fullBoard]).score;
      if (theirs > mine) beaten = true;
      else if (theirs === mine) tied += 1;
    }
    if (!beaten) won += tied ? 1 / (tied + 1) : 1;
  }
  return won / samples;
}

function roundTo(value: number, unit: number): number {
  return Math.max(unit, Math.round(value / unit) * unit);
}

/** One decision for a bot in this situation. */
export function decide(
  style: BotStyle,
  s: Situation,
  random: () => number,
): BotDecision {
  const win = equity(s.hole, s.board, Math.max(1, s.opponents), random);
  // 1 is an average hand against this many players; 2 is twice as likely.
  const relative = win * (s.opponents + 1);
  const roll = random();
  const canRaise = s.minRaiseTo !== undefined;
  const raiseTo = (fraction: number): BotDecision => {
    if (!canRaise)
      return s.toCall > 0 ? { action: "call" } : { action: "check" };
    const target =
      s.currentBet + Math.max(s.bigBlind, (s.pot + s.toCall) * fraction);
    const to = Math.max(s.minRaiseTo ?? 0, roundTo(target, s.chipUnit));
    // Committing most of the stack anyway: go all in.
    if (to - s.bet >= s.stack * 0.7) return { action: "allin" };
    return { action: "raise", to };
  };
  const size = 0.5 + 0.45 * style.aggression * random();

  if (s.preflop) {
    // Each big blind it costs to stay in, and each raise, asks for more.
    const price = s.toCall / s.bigBlind;
    const stay =
      relative >
      1.3 -
        style.looseness * 0.65 +
        Math.max(0, price - 1) * 0.06 +
        s.raises * 0.15;
    // Opening an unraised pot asks less than re-raising one.
    const raiseBar = s.raises === 0 ? 1.65 : 2.2 + (s.raises - 1) * 0.45;
    const reraise = relative > raiseBar - style.aggression * 0.55;
    if (reraise && roll < 0.35 + style.aggression * 0.6) return raiseTo(0.9);
    if (s.toCall === 0)
      return roll < style.bluff ? raiseTo(0.7) : { action: "check" };
    if (stay) return { action: "call" };
    if (roll < style.bluff * 0.4 && s.raises < 2) return raiseTo(0.9);
    return { action: "fold" };
  }

  // Equity is measured against random hands, but a player who bets or
  // raises rarely holds a random hand: each bet this street discounts it.
  const facing = Math.min(1, s.toCall / Math.max(1, s.pot));
  const real = win * (1 - 0.22 * Math.min(3, s.raises) - 0.15 * facing);
  const potOdds = s.toCall / (s.pot + s.toCall);
  if (s.toCall === 0) {
    if (real > 0.6 - 0.15 * style.aggression || relative > 2.2)
      return roll < 0.4 + style.aggression * 0.5
        ? raiseTo(size)
        : { action: "check" };
    return roll < style.bluff ? raiseTo(0.5) : { action: "check" };
  }
  if (
    real > 0.74 - 0.1 * style.aggression + 0.08 * s.raises &&
    roll < 0.25 + style.aggression * 0.5
  )
    return raiseTo(size + 0.2);
  // Calling needs a margin over the price; loose players shave it.
  if (real >= potOdds + 0.1 - style.looseness * 0.12)
    return s.toCall >= s.stack ? { action: "allin" } : { action: "call" };
  if (roll < style.bluff * 0.3 && s.raises === 0) return raiseTo(0.75);
  return { action: "fold" };
}
