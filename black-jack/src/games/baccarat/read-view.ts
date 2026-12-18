// The scene's reader for bc.state: every field read from JSON, never
// asserted. Returns null for anything that is not a baccarat view.

import type { Json } from "../../shared/json.ts";
import {
  readBoolean,
  readNumber,
  readOneOf,
  readRecord,
  readString,
} from "../../shared/json.ts";
import {
  readCard,
  readList,
  readRefusal,
  readTableCue,
} from "../../shared/read-table.ts";
import {
  type BaccaratCard,
  type BaccaratCoupView,
  type BaccaratHand,
  type BaccaratView,
  BET_SPOTS,
  type Bets,
} from "./contract.ts";

const WINNERS = ["player", "banker", "tie"] as const;
const OUTCOMES = ["win", "lose", "push"] as const;

const num = (value: Json | undefined) => readNumber(value) ?? 0;

function readBets(value: Json | undefined): Bets {
  const raw = readRecord(value);
  return {
    player: num(raw.player),
    banker: num(raw.banker),
    tie: num(raw.tie),
    playerPair: num(raw.playerPair),
    bankerPair: num(raw.bankerPair),
  };
}

function readCardView(value: Json): BaccaratCard | undefined {
  const raw = readRecord(value);
  const id = readString(raw.id);
  const code = readCard(raw.code);
  return id && code ? { id, code } : undefined;
}

function readHand(value: Json | undefined): BaccaratHand {
  const raw = readRecord(value);
  return {
    cards: readList(raw.cards, readCardView),
    total: num(raw.total),
    pair: readBoolean(raw.pair) ?? false,
  };
}

function readCoup(value: Json | undefined): BaccaratCoupView | null {
  const raw = readRecord(value);
  const winner = readOneOf(raw.winner, WINNERS);
  if (!winner) return null;
  return {
    round: num(raw.round),
    player: readHand(raw.player),
    banker: readHand(raw.banker),
    natural: readBoolean(raw.natural) ?? false,
    winner,
    results: readList(raw.results, (item) => {
      const r = readRecord(item);
      const spot = readOneOf(r.spot, BET_SPOTS);
      const outcome = readOneOf(r.outcome, OUTCOMES);
      if (!spot || !outcome) return undefined;
      return {
        spot,
        outcome,
        bet: num(r.bet),
        won: num(r.won),
        net: num(r.net),
      };
    }),
    net: num(raw.net),
  };
}

export function readBaccaratView(value: Json | undefined): BaccaratView | null {
  const raw = readRecord(value);
  const gameId = readString(raw.gameId);
  const seq = readNumber(raw.seq);
  const phase = readOneOf(raw.phase, ["betting", "gameOver"] as const);
  if (
    raw.v !== 1 ||
    raw.game !== "baccarat" ||
    !gameId ||
    seq === undefined ||
    !phase
  )
    return null;
  const rules = readRecord(raw.rules);
  const shoe = readRecord(raw.shoe);
  const stats = readRecord(raw.stats);
  return {
    v: 1,
    game: "baccarat",
    seq,
    gameId,
    phase,
    round: num(raw.round),
    bankroll: num(raw.bankroll),
    lastBets: readBets(raw.lastBets),
    rules: {
      summary: readString(rules.summary) ?? "",
      decks: num(rules.decks),
      minBet: num(rules.minBet),
      maxBet: num(rules.maxBet),
      betUnit: num(rules.betUnit),
      bankerCommission: num(rules.bankerCommission),
      tiePays: num(rules.tiePays),
      pairPays: num(rules.pairPays),
    },
    chips: readList(raw.chips, readNumber),
    coup: readCoup(raw.coup),
    shoe: {
      index: num(shoe.index),
      cardsLeft: num(shoe.cardsLeft),
      total: num(shoe.total),
      cutReached: readBoolean(shoe.cutReached) ?? false,
    },
    beads: readList(raw.beads, (item) => readOneOf(item, WINNERS)),
    stats: {
      coups: num(stats.coups),
      player: num(stats.player),
      banker: num(stats.banker),
      tie: num(stats.tie),
    },
    cues: readList(raw.cues, readTableCue),
    refused: readRefusal(raw.refused),
  };
}
