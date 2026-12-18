// The table: one player's whole session state (game + coach + preferences)
// and the single function that applies a scene command to it. The same
// function runs live (with cues for the scene) and when the agent rebuilds
// the table from its log (without cues), so the two can never disagree.
//
// This module knows nothing about Portal: it is the separable core that a
// different transport (or a different platform) could drive as is.

import type { LineLibrary } from "../../dealer/lines.ts";
import {
  type Json,
  readBoolean,
  readNumber,
  readOneOf,
  readRecord,
  readString,
} from "../../shared/json.ts";
import {
  afterRound,
  answerCheck,
  applySettings,
  type CoachSettings,
  type CoachState,
  coachView,
  createCoach,
  gradeDecision,
  halfDeck,
  onNewRound,
  reveal,
} from "./coach/coach.ts";
import { AID_KEYS, type Aids, TEACH_CMD } from "./contract/teach.ts";
import {
  CMD,
  type CoachAssist,
  type Cue,
  type RoundRecord,
  type Stage,
} from "./contract/view.ts";
import {
  CueBuilder,
  directCheckAnswered,
  directCheckAsked,
  directCoachToggle,
  directDecision,
  directGame,
  directReveal,
} from "./dealer/director.ts";
import {
  applyAction,
  availableActions,
  decksRemaining,
  type GameAction,
  type GameState,
  newGame,
  openingEvents,
  trueCount,
} from "./engine/game.ts";
import { handValue } from "./engine/hand.ts";
import { type Rules, resolveRules } from "./engine/rules.ts";
import type { PlayerAction } from "./engine/strategy.ts";
import { indexCount, recommend } from "./engine/strategy.ts";
import {
  type AnswerOutcome,
  answerAsk,
  createTeach,
  deactivate,
  learnerAids,
  learnerSaid,
  onGameCommand,
  releaseHold,
  setThinking,
  signal,
  type TeachState,
} from "./teacher/state.ts";

export interface TableState {
  gameId: string | null;
  game: GameState | null;
  coach: CoachState;
  /** The LLM teacher's layer. When active, it replaces the scripted coach. */
  teach: TeachState;
  /** Every settled round of the current game, with its counts. */
  history: RoundRecord[];
  prefs: { voice: boolean; captions: boolean };
  /** Commands applied so far; the scene orders states by it. */
  seq: number;
}

export function createTable(): TableState {
  return {
    gameId: null,
    game: null,
    coach: createCoach(),
    teach: createTeach(),
    history: [],
    prefs: { voice: true, captions: true },
    seq: 0,
  };
}

/** What a reduction produced. */
export interface Applied {
  cues: Cue[];
  refused?: { command: string; reason: string };
  /** Something banter-worthy happened (for the optional model line). */
  moment?: Moment;
  /** What happened that the teacher may want to react to (teacher on only). */
  teach?: TeachTrigger[];
}

/** Input for the teacher lane: what the learner did or what the game did. */
export type TeachTrigger =
  | { kind: "said"; text: string }
  | { kind: "answered"; outcome: AnswerOutcome }
  | { kind: "signal"; signal: "gotit" | "explain"; id: string; element: string }
  | { kind: "continued" }
  | { kind: "stopped" }
  | { kind: "aids"; summary: string }
  | { kind: "dealt"; summary: string }
  | { kind: "decision"; summary: string; agreed: boolean }
  | { kind: "round"; summary: string };

export interface ReduceOptions {
  /** A teacher model is available: the scripted coach says nothing when
   * the learner switches teaching on (the teacher takes over). Cues only. */
  teacher?: boolean;
}

export interface Moment {
  kind: "round" | "streak" | "bigBet" | "badBeat" | "stageUp" | "gameOver";
  notable: boolean;
}

const ACTIONS: readonly PlayerAction[] = [
  "hit",
  "stand",
  "double",
  "split",
  "surrender",
];
const ASSISTS: readonly CoachAssist[] = ["auto", "more", "less", "off"];
const STAGES: readonly Stage[] = [1, 2, 3, 4, 5];

/** How the teacher's digest names each aid. */
const AID_NAMES = {
  tags: "card tags",
  round: "this round's count",
  running: "the running count",
  true: "the true count",
} satisfies Record<keyof Aids, string>;

/** Starts a new game with a recorded seed. Coach progress carries over:
 * the player's skill does not reset with the chips. */
export function startGame(
  table: TableState,
  gameId: string,
  seed: string,
  rules: Rules,
  library?: LineLibrary,
): Applied {
  if (table.gameId === gameId) return { cues: [] };
  const first = table.game === null;
  table.gameId = gameId;
  table.game = newGame(seed, rules);
  table.history = [];
  table.coach.pending = null;
  table.coach.last = null;
  table.coach.lastDecision = null;
  table.coach.revealedRound = null;
  releaseHold(table.teach);
  onGameCommand(table.teach, "deal");
  table.seq += 1;
  if (!library) return { cues: [] };
  const cues = new CueBuilder(library, `${gameId}:${table.seq}`);
  directGame(cues, {
    before: table.game,
    after: table.game,
    events: openingEvents(table.game),
    coach: null,
  });
  if (!first) cues.say("newgame", "callout");
  return { cues: cues.cues };
}

export function parseRules(value: Json | undefined): Rules {
  return resolveRules(readRecord(value));
}

/**
 * Applies one scene command. `library` is given for live turns (cues are
 * built); omitted when rebuilding from the log. Mutates `table`.
 * `bj.newGame` is not handled here: it needs a fresh seed, which the brain
 * creates and records (see brain.ts), then calls `startGame`.
 */
export function reduce(
  table: TableState,
  name: string,
  rawData: Json | undefined,
  library?: LineLibrary,
  options: ReduceOptions = {},
): Applied {
  const data = readRecord(rawData);
  const game = table.game;
  // runGame replaces table.game with the next state, never with null.
  const current = (): GameState => {
    if (!table.game) throw new Error("the table lost its game");
    return table.game;
  };
  const refuse = (reason: string): Applied => {
    const cues = library
      ? new CueBuilder(library, `${table.gameId}:${table.seq}:r`)
      : undefined;
    cues?.say("refused", "callout");
    return { cues: cues?.cues ?? [], refused: { command: name, reason } };
  };
  if (!game) return refuse("no-game");
  table.seq += 1;
  const cues = library
    ? new CueBuilder(library, `${table.gameId}:${table.seq}`)
    : undefined;
  const teach = table.teach;
  // The scripted coach runs only while the LLM teacher is not running.
  const coachOn = () => table.coach.enabled && !teach.active;
  const view = () => (coachOn() ? coachView(table.coach, current()) : null);
  const held = () => teach.active && teach.pace === "hold";

  const runGame = (
    action: GameAction,
    beforeApply?: () => void,
  ): Applied | GameState => {
    const before = current();
    const t = applyAction(before, action);
    if (t.error) return refuse(t.error);
    beforeApply?.();
    table.game = t.state;
    const settled = t.events.some((e) => e.t === "settle");
    if (settled) recordRound(table, t.state);
    const check = coachOn() ? afterRound(table.coach, t.state, settled) : null;
    if (cues) {
      directGame(cues, {
        before,
        after: t.state,
        events: t.events,
        coach: view(),
      });
      if (check) directCheckAsked(cues, check);
    }
    return before;
  };

  switch (name) {
    case CMD.enter: {
      const wantsCoach = readBoolean(data.coach);
      const result = runGame({ type: "enter" });
      if (!("phase" in result)) return result;
      if (wantsCoach !== undefined)
        applySettings(table.coach, { enabled: wantsCoach });
      cues?.say("welcome", "callout");
      if (cues && coachOn() && !options.teacher)
        directCoachToggle(cues, true, table.coach.stage);
      return { cues: cues?.cues ?? [] };
    }
    case CMD.deal: {
      const bet = readNumber(data.bet);
      if (bet === undefined) return refuse("invalid-bet");
      if (held()) return refuse("teacher-hold");
      const result = runGame({ type: "deal", bet }, () => {
        onNewRound(table.coach);
        onGameCommand(teach, "deal");
      });
      if (!("phase" in result)) return result;
      return {
        cues: cues?.cues ?? [],
        moment: momentFor(result, current()),
        ...teachAfterGame(table, result),
      };
    }
    case CMD.action: {
      const action = readOneOf(data.action, ACTIONS);
      if (action === undefined) return refuse("invalid-action");
      if (game.phase !== "playerTurn" || !availableActions(game)[action])
        return refuse("not-allowed");
      if (held()) return refuse("teacher-hold");
      const decision = coachOn()
        ? gradeDecision(table.coach, game, action)
        : null;
      const choice = teach.active ? decisionTrigger(game, action) : undefined;
      const result = runGame({ type: "play", action }, () =>
        onGameCommand(teach, "action"),
      );
      if (!("phase" in result)) return result;
      if (cues) directDecision(cues, decision, view());
      const after = teachAfterGame(table, result);
      if (choice) after.teach = [choice, ...(after.teach ?? [])];
      return {
        cues: cues?.cues ?? [],
        moment: momentFor(result, current()),
        ...after,
      };
    }
    case CMD.insurance: {
      if (held()) return refuse("teacher-hold");
      const result = runGame(
        { type: "insurance", take: data.take === true },
        () => onGameCommand(teach, "action"),
      );
      if (!("phase" in result)) return result;
      return {
        cues: cues?.cues ?? [],
        moment: momentFor(result, current()),
        ...teachAfterGame(table, result),
      };
    }
    case CMD.coach: {
      const settings: CoachSettings = {};
      const enabled = readBoolean(data.enabled);
      if (enabled !== undefined) settings.enabled = enabled;
      const assist = readOneOf(data.assist, ASSISTS);
      if (assist !== undefined) settings.assist = assist;
      const stage = readOneOf(data.stage, STAGES);
      if (stage !== undefined) settings.stage = stage;
      const changed = applySettings(table.coach, settings);
      // Switching teaching off ends the teacher's session at the table too.
      if (changed.toggled === false) deactivate(teach);
      if (
        cues &&
        !teach.active &&
        !(changed.toggled === true && options.teacher)
      ) {
        if (changed.toggled !== undefined)
          directCoachToggle(cues, changed.toggled, table.coach.stage);
        else if (changed.stage)
          cues.say(`stage.intro.${changed.stage}`, "coach");
        if (changed.assist === "more") cues.say("assist.more", "coach");
        if (changed.assist === "less" || changed.assist === "off")
          cues.say("assist.less", "coach");
      }
      return { cues: cues?.cues ?? [] };
    }
    case CMD.check: {
      const id = readString(data.id) ?? "";
      const answer = readNumber(data.answer) ?? Number.NaN;
      const outcome = answerCheck(table.coach, id, answer, game.round);
      if (!outcome) return refuse("no-such-check");
      if (cues) directCheckAnswered(cues, outcome, game, view());
      return {
        cues: cues?.cues ?? [],
        moment: outcome.stageUp
          ? { kind: "stageUp", notable: true }
          : undefined,
      };
    }
    case CMD.reveal: {
      if (!reveal(table.coach, game.round)) return refuse("nothing-to-reveal");
      if (cues) directReveal(cues, game);
      return { cues: cues?.cues ?? [] };
    }
    case TEACH_CMD.ask: {
      if (!teach.active) return refuse("teacher-off");
      const text = readString(data.text)?.trim().slice(0, 600) ?? "";
      if (!text) return refuse("empty");
      learnerSaid(teach, text);
      return { cues: [], teach: [{ kind: "said", text }] };
    }
    case TEACH_CMD.answer: {
      if (!teach.active) return refuse("teacher-off");
      const id = readString(data.id) ?? "";
      const answer = readNumber(data.answer) ?? Number.NaN;
      const outcome = answerAsk(teach, id, answer, game);
      if (!outcome) return refuse("no-such-ask");
      return { cues: [], teach: [{ kind: "answered", outcome }] };
    }
    case TEACH_CMD.signal: {
      if (!teach.active) return refuse("teacher-off");
      const id = readString(data.id) ?? "";
      const kind =
        data.signal === "explain"
          ? "explain"
          : data.signal === "gotit"
            ? "gotit"
            : undefined;
      if (!kind) return refuse("invalid-signal");
      const found = signal(teach, id, kind);
      if (!found) return refuse("no-such-element");
      return {
        cues: [],
        teach: [{ kind: "signal", signal: kind, id, element: found.element }],
      };
    }
    case TEACH_CMD.continue: {
      if (!teach.active || !releaseHold(teach)) return refuse("not-held");
      return { cues: [], teach: [{ kind: "continued" }] };
    }
    case TEACH_CMD.aids: {
      if (!teach.active) return refuse("teacher-off");
      const choice: Partial<Aids> = {};
      for (const key of AID_KEYS) {
        const value = readBoolean(data[key]);
        if (value !== undefined) choice[key] = value;
      }
      if (!Object.keys(choice).length) return refuse("invalid-aids");
      const changed = learnerAids(teach, choice);
      const parts = AID_KEYS.flatMap((key) => {
        const shown = changed[key];
        return shown === undefined
          ? []
          : [`${shown ? "showed" : "hid"} ${AID_NAMES[key]}`];
      });
      return {
        cues: [],
        teach: parts.length
          ? [
              {
                kind: "aids",
                summary: `The learner ${parts.join(" and ")} on their own${Object.values(changed).includes(false) ? " (they want to keep that in their head)" : ""}.`,
              },
            ]
          : [],
      };
    }
    case TEACH_CMD.stop: {
      if (!teach.active) return refuse("teacher-off");
      releaseHold(teach);
      setThinking(teach, false);
      return { cues: [], teach: [{ kind: "stopped" }] };
    }
    case CMD.prefs: {
      const voice = readBoolean(data.voice);
      if (voice !== undefined) table.prefs.voice = voice;
      const captions = readBoolean(data.captions);
      if (captions !== undefined) table.prefs.captions = captions;
      return { cues: [] };
    }
    default:
      return refuse("unknown-command");
  }
}

function momentFor(before: GameState, after: GameState): Moment | undefined {
  const result = after.result;
  const settledNow =
    before.phase !== "settled" &&
    (after.phase === "settled" || after.phase === "gameOver");
  const dealtNow = after.round > before.round;
  if (after.phase === "gameOver") return { kind: "gameOver", notable: true };
  const bet = after.hands.reduce((sum, h) => sum + h.bet, 0);
  if (dealtNow && bet >= after.rules.minBet * 10)
    return { kind: "bigBet", notable: true };
  if (!result || !(settledNow || (dealtNow && after.phase === "settled")))
    return undefined;
  const streak = after.stats.streak;
  if (Math.abs(streak) >= 3) return { kind: "streak", notable: true };
  const lost =
    result.hands.length === 1 &&
    result.hands[0]?.outcome === "lose" &&
    (result.hands[0]?.total ?? 0) >= 19;
  if (lost) return { kind: "badBeat", notable: true };
  return {
    kind: "round",
    notable:
      result.net >= after.rules.minBet * 4 ||
      result.net <= -after.rules.minBet * 4,
  };
}

function cardList(cards: readonly string[]): string {
  return cards.join(" ");
}

/** Teacher input after a game transition: a new deal, or a settled round. */
/** What a game transition gives the teacher, if anything. */
interface TeachAfter {
  teach?: TeachTrigger[];
}

function teachAfterGame(table: TableState, before: GameState): TeachAfter {
  const game = table.game;
  if (!table.teach.active || !game) return {};
  const triggers: TeachTrigger[] = [];
  const up = game.dealer.cards[0];
  if (game.round > before.round && up) {
    const hands = game.hands
      .map(
        (h) =>
          `${cardList(h.cards)} (${handValue(h.cards).soft ? "soft " : ""}${handValue(h.cards).total})`,
      )
      .join("; ");
    triggers.push({
      kind: "dealt",
      summary: `Round ${game.round} dealt. Bet ${game.hands[0]?.bet ?? 0}. Learner: ${hands}. Dealer shows ${up}.`,
    });
  }
  const settledNow =
    game.result &&
    game.result.round === game.round &&
    before.result?.round !== game.round;
  if (settledNow && game.result) {
    const r = game.result;
    const hands = r.hands.map((h) => `${h.total} ${h.outcome}`).join(", ");
    const dealer = r.dealerBlackjack
      ? "blackjack"
      : r.dealerBust
        ? `bust (${r.dealerTotal})`
        : String(r.dealerTotal);
    const seen = [...game.hands.flatMap((h) => h.cards), ...game.dealer.cards];
    triggers.push({
      kind: "round",
      summary: `Round ${game.round} settled: learner ${hands}; dealer ${dealer}; net ${r.net}. Cards seen this round, learner's then dealer's: ${cardList(seen)}.`,
    });
  }
  return triggers.length ? { teach: triggers } : {};
}

/** How a play compares with basic strategy (the teacher decides whether it matters). */
function decisionTrigger(
  game: GameState,
  action: PlayerAction,
): TeachTrigger | undefined {
  const hand = game.hands[game.activeHand];
  const up = game.dealer.cards[0];
  if (!hand || !up) return undefined;
  const rec = recommend(
    hand.cards,
    up,
    availableActions(game),
    game.rules,
    0,
    false,
  );
  const agreed = rec.action === action;
  return {
    kind: "decision",
    agreed,
    summary: `Learner chose ${action} with ${rec.situation}; basic strategy says ${rec.basic}${agreed ? " (matches)" : ""}.`,
  };
}

const MAX_HISTORY = 300;

/** Logs a settled round: the cards, the outcome, and the count before and
 * after it, so the player can always look back at what happened. */
function recordRound(table: TableState, game: GameState): void {
  const result = game.result;
  if (!result) return;
  const previous = table.history[table.history.length - 1];
  const after = game.count.running;
  const record: RoundRecord = {
    round: result.round,
    shoe: game.shoe.index,
    newShoe: !previous || previous.shoe !== game.shoe.index,
    hands: result.hands.map((h) => {
      const hand = game.hands[h.hand];
      const cards = hand?.cards ?? [];
      return {
        cards: [...cards],
        total: h.total,
        soft: handValue(cards).soft,
        outcome: h.outcome,
        bet: h.bet,
        payout: h.payout,
        doubled: hand?.doubled ?? false,
        fromSplit: hand?.fromSplit ?? false,
      };
    }),
    dealer: {
      cards: [...game.dealer.cards],
      total: result.dealerTotal,
      bust: result.dealerBust,
      blackjack: result.dealerBlackjack,
    },
    net: result.net,
    bankroll: game.bankroll,
    count: {
      before: after - game.count.roundNet,
      net: game.count.roundNet,
      after,
      trueAfter: indexCount(trueCount(game)) || 0,
      decksLeft: halfDeck(decksRemaining(game)),
    },
  };
  if (result.insurance)
    record.insurance = {
      amount: result.insurance.amount,
      won: result.insurance.won,
    };
  table.history.push(record);
  if (table.history.length > MAX_HISTORY)
    table.history.splice(0, table.history.length - MAX_HISTORY);
}
