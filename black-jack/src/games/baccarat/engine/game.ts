// The baccarat game: the shoe, the bankroll, and one coup per deal. Nothing
// here is random at run time: each shoe's order comes from the game's seed,
// so the agent rebuilds any game from its log and tests can pin exact coups.
//
// The shoe: `decks` decks shuffled together. After each shuffle the first
// card is turned up and that many cards are burned (tens and pictures burn
// ten). The cut card sits `cutCardFromEnd` cards from the end; once it comes
// out, the coup finishes and the shoe is reshuffled before the next one.

import { type CardCode, rankOf, standardDeck } from "../../../shared/cards.ts";
import { seededRandom, shuffleInPlace } from "../../../shared/rng.ts";
import { type Coup, playCoup, type Winner } from "./coup.ts";
import type { BaccaratRules } from "./rules.ts";

export const BET_SPOTS = [
  "player",
  "banker",
  "tie",
  "playerPair",
  "bankerPair",
] as const;
export type BetSpot = (typeof BET_SPOTS)[number];
export type Bets = { [S in BetSpot]: number };

export function noBets(): Bets {
  return { player: 0, banker: 0, tie: 0, playerPair: 0, bankerPair: 0 };
}

export interface Shoe {
  index: number;
  cards: CardCode[];
  position: number;
  cutAt: number;
}

export interface SpotResult {
  spot: BetSpot;
  bet: number;
  outcome: "win" | "lose" | "push";
  /** What the bet won (0 on a push or a loss). */
  won: number;
  /** Won, or minus the bet on a loss. */
  net: number;
}

export interface CoupRecord {
  round: number;
  shoe: number;
  coup: Coup;
  bets: Bets;
  results: SpotResult[];
  net: number;
  bankrollAfter: number;
}

export interface BaccaratGame {
  seed: string;
  rules: BaccaratRules;
  shoe: Shoe;
  bankroll: number;
  round: number;
  phase: "betting" | "gameOver";
  /** Winners of every coup of the current shoe, in order (the bead road). */
  beads: Winner[];
  last: CoupRecord | null;
  lastBets: Bets;
  stats: { coups: number; player: number; banker: number; tie: number };
}

/** What happened during a deal, in order, for the dealer's callouts. */
export type BaccaratEvent =
  | { kind: "shuffle"; shoe: number }
  | { kind: "burn"; shown: CardCode; count: number }
  | { kind: "coup"; record: CoupRecord }
  | { kind: "gameOver" };

/** Ten for tens and pictures, face value otherwise: how many cards burn. */
function burnCount(card: CardCode): number {
  const rank = rankOf(card);
  if (rank === "A") return 1;
  if (rank === "T" || rank === "J" || rank === "Q" || rank === "K") return 10;
  return Number(rank);
}

/** A fresh shoe and the burn that opened it. */
export interface ShuffledShoe {
  shoe: Shoe;
  burn: { shown: CardCode; count: number };
}

/** Shoe number `index` of the game seeded with `seed`, burned and ready. */
export function buildShoe(
  seed: string,
  index: number,
  rules: BaccaratRules,
): ShuffledShoe {
  const cards: CardCode[] = [];
  for (let d = 0; d < rules.decks; d++) cards.push(...standardDeck());
  shuffleInPlace(cards, seededRandom(`${seed}#baccarat-shoe${index}`));
  const shown = cards[0] ?? "AS";
  const count = burnCount(shown);
  return {
    shoe: {
      index,
      cards,
      position: 1 + count,
      cutAt: Math.max(cards.length - rules.cutCardFromEnd, 1 + count),
    },
    burn: { shown, count },
  };
}

export function newGame(seed: string, rules: BaccaratRules): BaccaratGame {
  return {
    seed,
    rules,
    shoe: buildShoe(seed, 1, rules).shoe,
    bankroll: rules.startingBankroll,
    round: 0,
    phase: "betting",
    beads: [],
    last: null,
    lastBets: noBets(),
    stats: { coups: 0, player: 0, banker: 0, tie: 0 },
  };
}

/** The opening shuffle and burn, for the first deal's callouts. */
export function openingEvents(game: BaccaratGame): BaccaratEvent[] {
  const { burn } = buildShoe(game.seed, game.shoe.index, game.rules);
  return [
    { kind: "shuffle", shoe: game.shoe.index },
    { kind: "burn", ...burn },
  ];
}

export function cardsLeft(game: BaccaratGame): number {
  return game.shoe.cards.length - game.shoe.position;
}

export function totalBet(bets: Bets): number {
  return BET_SPOTS.reduce((sum, spot) => sum + bets[spot], 0);
}

/** Cents, so commission payouts stay exact in play chips. */
function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Why `bets` can't be dealt, or undefined when they can. */
export function betProblem(game: BaccaratGame, bets: Bets): string | undefined {
  const { rules } = game;
  if (game.phase === "gameOver") return "game-over";
  for (const spot of BET_SPOTS) {
    const bet = bets[spot];
    if (bet === 0) continue;
    if (!Number.isInteger(bet / rules.betUnit)) return "bet-unit";
    const min =
      spot === "playerPair" || spot === "bankerPair"
        ? rules.betUnit
        : rules.minBet;
    if (bet < min || bet > rules.maxBet) return "bet-range";
  }
  const total = totalBet(bets);
  if (total <= 0) return "no-bet";
  if (total > game.bankroll) return "over-bankroll";
  return undefined;
}

/** How each bet did on a coup, by the table's pay table. */
export function settle(
  coup: Coup,
  bets: Bets,
  rules: BaccaratRules,
): SpotResult[] {
  const results: SpotResult[] = [];
  for (const spot of BET_SPOTS) {
    const bet = bets[spot];
    if (bet === 0) continue;
    let outcome: SpotResult["outcome"];
    let won = 0;
    if (spot === "player" || spot === "banker") {
      if (coup.winner === "tie") outcome = "push";
      else if (coup.winner === spot) {
        outcome = "win";
        won =
          spot === "banker" ? cents(bet * (1 - rules.bankerCommission)) : bet;
      } else outcome = "lose";
    } else if (spot === "tie") {
      outcome = coup.winner === "tie" ? "win" : "lose";
      if (outcome === "win") won = bet * rules.tiePays;
    } else {
      const pair = spot === "playerPair" ? coup.playerPair : coup.bankerPair;
      outcome = pair ? "win" : "lose";
      if (pair) won = bet * rules.pairPays;
    }
    results.push({
      spot,
      bet,
      outcome,
      won,
      net: outcome === "lose" ? -bet : won,
    });
  }
  return results;
}

/** Deals one coup on `bets` (already checked with betProblem) and settles. */
export function deal(game: BaccaratGame, bets: Bets): BaccaratEvent[] {
  const events: BaccaratEvent[] = [];
  if (game.shoe.position >= game.shoe.cutAt) {
    const next = buildShoe(game.seed, game.shoe.index + 1, game.rules);
    game.shoe = next.shoe;
    game.beads = [];
    events.push({ kind: "shuffle", shoe: next.shoe.index });
    events.push({ kind: "burn", ...next.burn });
  }
  const shoe = game.shoe;
  const coup = playCoup(() => {
    const card = shoe.cards[shoe.position];
    if (card === undefined) throw new Error("the shoe ran out");
    const id = `${shoe.index}.${shoe.position}`;
    shoe.position += 1;
    return { card, id };
  });
  const results = settle(coup, bets, game.rules);
  const net = cents(results.reduce((sum, r) => sum + r.net, 0));
  game.bankroll = cents(game.bankroll + net);
  game.round += 1;
  game.beads.push(coup.winner);
  game.stats.coups += 1;
  game.stats[coup.winner] += 1;
  game.lastBets = { ...bets };
  const record: CoupRecord = {
    round: game.round,
    shoe: shoe.index,
    coup,
    bets: { ...bets },
    results,
    net,
    bankrollAfter: game.bankroll,
  };
  game.last = record;
  events.push({ kind: "coup", record });
  if (game.bankroll < game.rules.minBet) {
    game.phase = "gameOver";
    events.push({ kind: "gameOver" });
  }
  return events;
}
