// The baccarat table as a casino module: the state the log folds, each
// scene command applied through the engine, the dealer's cue timeline, and
// what the model is told. Nothing here decides a card: src/games/baccarat/
// engine does.

import type { Applied, GameModule } from "../../casino/module.ts";
import { money } from "../../dealer/lines.ts";
import { LinePicker } from "../../dealer/say.ts";
import {
  type Json,
  type JsonRecord,
  readNumber,
  readRecord,
  toJson,
} from "../../shared/json.ts";
import type { TableCue } from "../../shared/table-cues.ts";
import {
  BACCARAT_CMD,
  BACCARAT_STATE,
  type BaccaratHand,
  type BaccaratView,
} from "./contract.ts";
import { type Coup, handTotal } from "./engine/coup.ts";
import {
  type BaccaratEvent,
  type BaccaratGame,
  BET_SPOTS,
  type Bets,
  betProblem,
  cardsLeft,
  deal,
  newGame,
  noBets,
  openingEvents,
} from "./engine/game.ts";
import { type BaccaratRules, resolveRules } from "./engine/rules.ts";
import { baccaratSheet } from "./sheet.ts";

export interface BaccaratTable {
  gameId: string | null;
  game: BaccaratGame | null;
  /** Commands applied so far; the scene orders states by it. */
  seq: number;
}

const SIDE_NAMES = { player: "Player", banker: "Banker" } as const;

function rulesSummary(rules: BaccaratRules): string {
  const commission =
    rules.bankerCommission === 0
      ? "Banker 1:1"
      : `Banker pays 0.95:1 (${Math.round(rules.bankerCommission * 100)}% commission)`;
  return `${rules.decks} decks · ${commission} · Tie ${rules.tiePays}:1 · Pairs ${rules.pairPays}:1 · Bets ${rules.minBet}–${rules.maxBet}`;
}

function readBets(data: Json | undefined): Bets {
  const raw = readRecord(readRecord(data).bets);
  const bets = noBets();
  for (const spot of BET_SPOTS) bets[spot] = readNumber(raw[spot]) ?? 0;
  return bets;
}

/** The dealer's timeline for what the engine did. */
function cuesFor(
  events: BaccaratEvent[],
  picker: LinePicker,
  game: BaccaratGame,
): TableCue[] {
  const cues: TableCue[] = [];
  const say = (key: string, vars: Record<string, string | number> = {}) => {
    const cue = picker.say(key, vars);
    if (cue) cues.push(cue);
  };
  for (const event of events) {
    if (event.kind === "shuffle") {
      cues.push({ k: "shuffle", shoe: event.shoe });
      say("shuffle", { decks: game.rules.decks });
    } else if (event.kind === "burn") {
      cues.push({ k: "burn", count: event.count });
      say("burn", { count: event.count });
    } else if (event.kind === "gameOver") {
      say("gameOver");
    } else {
      coupCues(event.record.coup, cues, say);
      const record = event.record;
      for (const r of record.results) {
        const dir =
          r.outcome === "win"
            ? "pay"
            : r.outcome === "push"
              ? "push"
              : "collect";
        cues.push({
          k: "chips",
          dir,
          spot: r.spot,
          amount: r.outcome === "win" ? r.won : r.bet,
        });
      }
      if (record.net > 0) say("youWin", { amount: money(record.net) });
      else if (record.net < 0) say("youLose", { amount: money(-record.net) });
      else if (record.results.length) say("youPush");
    }
  }
  return cues;
}

function coupCues(
  coup: Coup,
  cues: TableCue[],
  say: (key: string, vars?: Record<string, string | number>) => void,
): void {
  const [p1, b1, p2, b2, ...thirds] = coup.dealt;
  for (const card of [p1, b1, p2, b2]) {
    if (!card) continue;
    cues.push({ k: "deal", to: card.side, cardId: card.id });
    cues.push({ k: "beat", ms: 260 });
  }
  const two = (side: "player" | "banker") =>
    (side === "player" ? coup.player : coup.banker).slice(0, 2);
  const p = handTotal(two("player"));
  const b = handTotal(two("banker"));
  if (coup.natural) {
    const side = p >= b ? "player" : "banker";
    say("natural", { side: SIDE_NAMES[side], total: Math.max(p, b) });
  } else say("shows", { player: p, banker: b });
  for (const card of thirds) {
    say(card.side === "player" ? "playerDraws" : "bankerDraws");
    cues.push({ k: "deal", to: card.side, cardId: card.id });
    cues.push({ k: "beat", ms: 420 });
  }
  if (!coup.natural && thirds.every((c) => c.side !== "banker"))
    say("bankerStands", { total: b });
  cues.push({ k: "beat", ms: 300 });
  if (coup.winner === "tie") say("tie", { total: coup.playerTotal });
  else
    say(coup.winner === "player" ? "playerWins" : "bankerWins", {
      high: Math.max(coup.playerTotal, coup.bankerTotal),
      low: Math.min(coup.playerTotal, coup.bankerTotal),
    });
  if (coup.playerPair) say("pair", { side: "Player" });
  if (coup.bankerPair) say("pair", { side: "Banker" });
}

function handView(coup: Coup, side: "player" | "banker"): BaccaratHand {
  const cards = coup.dealt
    .filter((d) => d.side === side)
    .map((d) => ({ id: d.id, code: d.card }));
  return {
    cards,
    total: side === "player" ? coup.playerTotal : coup.bankerTotal,
    pair: side === "player" ? coup.playerPair : coup.bankerPair,
  };
}

function viewOf(table: BaccaratTable, applied?: Applied): BaccaratView {
  const game = table.game;
  if (!game || !table.gameId) throw new Error("a baccarat view needs a game");
  const last = game.last;
  return {
    v: 1,
    game: "baccarat",
    seq: table.seq,
    gameId: table.gameId,
    phase: game.phase,
    round: game.round,
    bankroll: game.bankroll,
    lastBets: game.lastBets,
    rules: {
      summary: rulesSummary(game.rules),
      decks: game.rules.decks,
      minBet: game.rules.minBet,
      maxBet: game.rules.maxBet,
      betUnit: game.rules.betUnit,
      bankerCommission: game.rules.bankerCommission,
      tiePays: game.rules.tiePays,
      pairPays: game.rules.pairPays,
    },
    chips: [5, 25, 100, 500],
    coup: last
      ? {
          round: last.round,
          player: handView(last.coup, "player"),
          banker: handView(last.coup, "banker"),
          natural: last.coup.natural,
          winner: last.coup.winner,
          results: last.results,
          net: last.net,
        }
      : null,
    shoe: {
      index: game.shoe.index,
      cardsLeft: cardsLeft(game),
      total: game.shoe.cards.length,
      cutReached: game.shoe.position >= game.shoe.cutAt,
    },
    beads: [...game.beads],
    stats: { ...game.stats },
    cues: applied?.cues ?? [],
    refused: applied?.refused,
  };
}

export const baccarat: GameModule<BaccaratTable> = {
  id: "baccarat",
  label: "Baccarat",
  prefix: "bc.",
  newGameCommand: BACCARAT_CMD.newGame,
  stateEvent: BACCARAT_STATE,
  notice: "baccarat.game",
  create: () => ({ gameId: null, game: null, seq: 0 }),
  hasGame: (table) => table.game !== null,
  resolveRules: (rules) => toJson(resolveRules(readRecord(rules))),

  start(table, gameId, seed, rules, lines) {
    if (table.gameId === gameId) return { cues: [] };
    const first = table.game === null;
    table.gameId = gameId;
    table.game = newGame(seed, resolveRules(readRecord(rules)));
    table.seq += 1;
    if (!lines) return { cues: [] };
    const picker = new LinePicker(lines, `${gameId}:${table.seq}`);
    const cues = cuesFor(openingEvents(table.game), picker, table.game);
    const greet = picker.say(first ? "opening" : "newgame");
    if (greet) cues.push(greet);
    return { cues };
  },

  reduce(table, name, data, lines) {
    const game = table.game;
    if (!game)
      return { cues: [], refused: { command: name, reason: "no-game" } };
    if (name !== BACCARAT_CMD.deal)
      return {
        cues: [],
        refused: { command: name, reason: "unknown-command" },
      };
    const bets = readBets(data);
    const problem = betProblem(game, bets);
    if (problem)
      return { cues: [], refused: { command: name, reason: problem } };
    const events = deal(game, bets);
    table.seq += 1;
    const record = game.last;
    const notable =
      !!record &&
      (record.results.some(
        (r) =>
          r.outcome === "win" && r.spot !== "player" && r.spot !== "banker",
      ) ||
        Math.abs(record.net) >= game.rules.minBet * 20);
    if (!lines) return { cues: [], notable };
    const picker = new LinePicker(lines, `${table.gameId}:${table.seq}`);
    return { cues: cuesFor(events, picker, game), notable };
  },

  view: (table, applied) => toJson(viewOf(table, applied)),

  facts(table): JsonRecord {
    const game = table.game;
    if (!game) return { table: "baccarat", started: false };
    const view = viewOf(table);
    const recent = game.beads
      .slice(-12)
      .map((w) => (w === "player" ? "P" : w === "banker" ? "B" : "T"));
    return {
      table: "baccarat",
      bankroll: game.bankroll,
      coupsPlayed: game.round,
      phase: game.phase,
      lastCoup: view.coup ? toJson(view.coup) : null,
      shoe: { number: game.shoe.index, cardsLeft: cardsLeft(game) },
      thisShoe: {
        coups: game.beads.length,
        player: game.beads.filter((w) => w === "player").length,
        banker: game.beads.filter((w) => w === "banker").length,
        tie: game.beads.filter((w) => w === "tie").length,
        lastTwelve: recent.join(" "),
      },
    };
  },

  sheet: (table) => baccaratSheet(table.game?.rules ?? resolveRules({})),

  summary(table) {
    const game = table.game;
    if (!game) return "Baccarat: not started.";
    return `Baccarat: ${money(game.bankroll)} chips after ${game.round} coups.`;
  },

  bankroll: (table) => table.game?.bankroll ?? null,
};
