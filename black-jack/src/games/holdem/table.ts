// The hold'em table as a casino module: the state the log folds, each scene
// command applied through the engine, Delphine's cue timeline, and what the
// model is told. Nothing here decides a card or a bet: src/games/holdem/
// engine does. The model never sees an opponent's cards before a showdown.

import type { Applied, GameModule } from "../../casino/module.ts";
import { money } from "../../dealer/lines.ts";
import { LinePicker } from "../../dealer/say.ts";
import { rankName } from "../../shared/cards.ts";
import {
  type JsonRecord,
  readNumber,
  readOneOf,
  readRecord,
  toJson,
} from "../../shared/json.ts";
import type { TableCue } from "../../shared/table-cues.ts";
import {
  HOLDEM_CMD,
  HOLDEM_STATE,
  type HoldemSeatView,
  type HoldemView,
  PLAYER_ACTIONS,
} from "./contract.ts";
import { evaluate } from "./engine/evaluate.ts";
import {
  actionProblem,
  type HoldemEvent,
  type HoldemGame,
  legal,
  newGame,
  playerAct,
  potTotal,
  startHand,
  YOU,
} from "./engine/game.ts";
import { type HoldemRules, resolveRules } from "./engine/rules.ts";
import { holdemSheet } from "./sheet.ts";

export interface HoldemTable {
  gameId: string | null;
  game: HoldemGame | null;
  /** Commands applied so far; the scene orders states by it. */
  seq: number;
}

const POSITIONS = ["BTN", "SB", "BB", "UTG", "HJ", "CO"] as const;

function positionOf(game: HoldemGame, seat: number): string {
  const n = game.players.length;
  return POSITIONS[(seat - game.button + n) % n] ?? "";
}

function rulesSummary(rules: HoldemRules): string {
  return `No-limit · ${rules.seats} seats · Blinds ${rules.smallBlind}/${rules.bigBlind} · Buy-in ${rules.buyIn}`;
}

function nameOf(game: HoldemGame, seat: number): string {
  return seat === YOU ? "You" : (game.players[seat]?.name ?? `Seat ${seat}`);
}

const STREET_LINES = {
  flop: "flop",
  turn: "turn",
  river: "river",
  preflop: "flop",
} as const;

/** Hole cards in dealing order: two passes from the small blind. */
function holeDeals(game: HoldemGame): TableCue[] {
  const hand = game.hand;
  if (!hand) return [];
  const deals: TableCue[] = [];
  const n = game.players.length;
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < n; i++) {
      const seat = (hand.smallBlindSeat + i) % n;
      const id = hand.seats[seat]?.cardIds[pass];
      if (id)
        deals.push({
          k: "deal",
          to: `seat${seat}`,
          cardId: id,
          faceDown: seat !== YOU,
        });
    }
  return deals;
}

/** Delphine's timeline for what the engine did. */
function cuesFor(
  events: HoldemEvent[],
  picker: LinePicker,
  game: HoldemGame,
): TableCue[] {
  const cues: TableCue[] = [];
  let dealt = false;
  const say = (
    key: string,
    vars: Record<string, string | number> = {},
    interrupt = false,
  ) => {
    const cue = picker.say(key, vars, "callout", interrupt);
    if (cue) cues.push(cue);
  };
  for (const event of events) {
    switch (event.kind) {
      case "rebuy":
        say("rebuy", { player: nameOf(game, event.seat), amount: event.stack });
        break;
      case "handStart":
        cues.push({ k: "shuffle", shoe: event.number });
        say("newHand", {
          small: game.rules.smallBlind,
          big: game.rules.bigBlind,
        });
        break;
      case "blind":
        cues.push({
          k: "chips",
          dir: "bet",
          spot: `seat${event.seat}`,
          amount: event.amount,
        });
        break;
      case "hole":
        // The first hole event deals everyone: two passes from the small
        // blind, the player's cards face up.
        if (!dealt) {
          dealt = true;
          cues.push(...holeDeals(game));
        }
        break;
      case "act": {
        const r = event.record;
        cues.push({ k: "act", seat: r.seat, action: r.action, amount: r.to });
        if (r.added > 0)
          cues.push({
            k: "chips",
            dir: "bet",
            spot: `seat${r.seat}`,
            amount: r.added,
          });
        if (r.seat !== YOU) {
          const who = nameOf(game, r.seat);
          if (r.action === "raise")
            say("raises", { player: who, amount: r.to });
          else if (r.action === "bet")
            say("bets", { player: who, amount: r.to });
          else if (r.action === "allin") say("allin", { player: who }, true);
        }
        cues.push({ k: "beat", ms: r.seat === YOU ? 120 : 380 });
        break;
      }
      case "street":
        say(STREET_LINES[event.street]);
        for (const id of event.cardIds) {
          cues.push({ k: "deal", to: "board", cardId: id });
          cues.push({ k: "beat", ms: 160 });
        }
        break;
      case "collect":
        cues.push({
          k: "chips",
          dir: "collect",
          spot: "pot",
          amount: event.pot,
        });
        break;
      case "showdown":
        say("showdown");
        for (const shown of event.shown) {
          if (shown.seat === YOU) continue;
          const seat = game.hand?.seats[shown.seat];
          for (const id of seat?.cardIds ?? [])
            cues.push({ k: "flip", cardId: id });
          cues.push({ k: "beat", ms: 240 });
        }
        break;
      case "award": {
        cues.push({
          k: "chips",
          dir: "pay",
          spot: `seat${event.seat}`,
          amount: event.amount,
        });
        const who = nameOf(game, event.seat);
        if (event.seat === YOU)
          say(
            event.hand ? "youWinWith" : "youWin",
            {
              amount: money(event.amount),
              hand: event.hand?.toLowerCase() ?? "",
            },
            true,
          );
        else
          say(event.hand ? "winsWith" : "wins", {
            player: who,
            amount: money(event.amount),
            hand: event.hand?.toLowerCase() ?? "",
          });
        break;
      }
      case "yourTurn":
        break;
      case "gameOver":
        say("gameOver");
        break;
    }
  }
  return cues;
}

function viewOf(table: HoldemTable, applied?: Applied): HoldemView {
  const game = table.game;
  if (!game || !table.gameId) throw new Error("a hold'em view needs a game");
  const hand = game.hand;
  const result = hand?.result ?? null;
  const shownBy = new Map(
    (result?.shown ?? []).map((s) => [s.seat, s.value.name]),
  );
  const seats: HoldemSeatView[] = game.players.map((player, seat) => {
    const s = hand?.seats[seat];
    const reveal = seat === YOU || (hand?.showdown === true && !s?.folded);
    return {
      seat,
      name: player.name,
      label: player.bot ? player.bot.label : "You",
      you: seat === YOU,
      stack: player.stack,
      bet: s?.bet ?? 0,
      folded: s?.folded ?? false,
      allIn: s?.allIn ?? false,
      inHand: !!s,
      button: game.button === seat && game.handNumber > 0,
      position: game.handNumber > 0 ? positionOf(game, seat) : "",
      cards: (s?.cards ?? []).map((code, i) => ({
        id: s?.cardIds[i] ?? `${seat}.${i}`,
        code: reveal ? code : null,
      })),
      last: s?.last ?? null,
      shown: shownBy.get(seat) ?? null,
      won: (result?.awards ?? [])
        .filter((a) => a.seat === seat)
        .reduce((sum, a) => sum + a.amount, 0),
    };
  });
  const mine = hand?.seats[YOU];
  const best =
    mine && hand && hand.board.length >= 3
      ? evaluate([...mine.cards, ...hand.board]).name
      : null;
  return {
    v: 1,
    game: "holdem",
    seq: table.seq,
    gameId: table.gameId,
    phase: game.phase,
    handNumber: game.handNumber,
    street: hand ? hand.street : null,
    board: hand
      ? hand.board.map((code, i) => ({ id: hand.boardIds[i] ?? `b${i}`, code }))
      : [],
    pot: hand ? potTotal(hand) : 0,
    seats,
    toAct: hand?.toAct ?? null,
    you: { best, legal: game.phase === "playing" ? legal(game, YOU) : null },
    blinds: { small: game.rules.smallBlind, big: game.rules.bigBlind },
    rules: {
      summary: rulesSummary(game.rules),
      buyIn: game.rules.buyIn,
      chipUnit: game.rules.chipUnit,
    },
    result: result
      ? {
          awards: result.awards.map((a) => ({
            seat: a.seat,
            amount: a.amount,
            pot: a.pot,
            hand: shownBy.get(a.seat) ?? null,
          })),
          yourNet: result.yourNet,
          uncontested: result.uncontested,
        }
      : null,
    stats: { ...game.stats },
    cues: applied?.cues ?? [],
    refused: applied?.refused,
  };
}

/** "the ace of spades" style words for the player's cards, for the model. */
function cardWords(code: string): string {
  const rank = code[0];
  const suit =
    { S: "spades", H: "hearts", D: "diamonds", C: "clubs" }[code[1] ?? "S"] ??
    "";
  const found = (
    ["A", "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K"] as const
  ).find((r) => r === rank);
  return found ? `${rankName(found)} of ${suit}` : code;
}

export const holdem: GameModule<HoldemTable> = {
  id: "holdem",
  label: "Texas Hold'em",
  prefix: "ph.",
  newGameCommand: HOLDEM_CMD.newGame,
  stateEvent: HOLDEM_STATE,
  notice: "holdem.game",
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
    const cue = picker.say(first ? "opening" : "newgame");
    return { cues: cue ? [cue] : [] };
  },

  reduce(table, name, data, lines) {
    const game = table.game;
    if (!game)
      return { cues: [], refused: { command: name, reason: "no-game" } };
    let events: HoldemEvent[];
    if (name === HOLDEM_CMD.deal) {
      if (game.phase !== "waiting")
        return {
          cues: [],
          refused: {
            command: name,
            reason: game.phase === "gameOver" ? "game-over" : "hand-running",
          },
        };
      events = startHand(game);
    } else if (name === HOLDEM_CMD.act) {
      const raw = readRecord(data);
      const action = readOneOf(raw.action, PLAYER_ACTIONS);
      const to = readNumber(raw.to);
      const problem = action
        ? actionProblem(game, action, to)
        : "unknown-action";
      if (problem || !action)
        return {
          cues: [],
          refused: { command: name, reason: problem ?? "unknown-action" },
        };
      events = playerAct(game, action, to);
    } else
      return {
        cues: [],
        refused: { command: name, reason: "unknown-command" },
      };
    table.seq += 1;
    const result = game.hand?.result;
    const notable =
      !!result &&
      (Math.abs(result.yourNet) >= game.rules.bigBlind * 20 ||
        result.shown.length > 2);
    if (!lines) return { cues: [], notable };
    const picker = new LinePicker(lines, `${table.gameId}:${table.seq}`);
    return { cues: cuesFor(events, picker, game), notable };
  },

  view: (table, applied) => toJson(viewOf(table, applied)),

  facts(table): JsonRecord {
    const game = table.game;
    if (!game) return { table: "holdem", started: false };
    const view = viewOf(table);
    const hand = game.hand;
    const you = view.seats[YOU];
    const facts: JsonRecord = {
      table: "holdem",
      phase: game.phase,
      hand: game.handNumber,
      yourChips: you?.stack ?? 0,
      yourPosition: you?.position ?? "",
      blinds: `${game.rules.smallBlind}/${game.rules.bigBlind}`,
    };
    if (hand) {
      facts.street = hand.street;
      facts.yourCards = (hand.seats[YOU]?.cards ?? []).map(cardWords);
      facts.board = hand.board.map(cardWords);
      facts.yourBestHand = view.you.best;
      facts.pot = view.pot;
      facts.whoseTurn = hand.toAct === null ? null : nameOf(game, hand.toAct);
      if (view.you.legal) facts.yourOptions = toJson(view.you.legal);
      facts.players = view.seats.map((s) => ({
        name: s.name,
        position: s.position,
        chips: s.stack,
        inHand: s.inHand && !s.folded,
        betThisRound: s.bet,
        allIn: s.allIn,
        style: s.label,
        shownHand: s.shown,
      }));
      facts.actionThisHand = hand.log.map(
        (r) =>
          `${r.street}: ${nameOf(game, r.seat)} ${r.action}${r.added ? ` (${r.to})` : ""}`,
      );
      if (view.result)
        facts.lastHandResult = {
          winners: view.result.awards.map(
            (a) =>
              `${nameOf(game, a.seat)} won ${a.amount}${a.hand ? ` with ${a.hand}` : ""}`,
          ),
          yourNet: view.result.yourNet,
        };
    }
    return facts;
  },

  sheet: (table) => holdemSheet(table.game?.rules ?? resolveRules({})),

  summary(table) {
    const game = table.game;
    if (!game) return "Texas Hold'em: not started.";
    return `Texas Hold'em: ${money(game.players[YOU]?.stack ?? 0)} chips after ${game.handNumber} hands.`;
  },

  bankroll: (table) => table.game?.players[YOU]?.stack ?? null,
};
