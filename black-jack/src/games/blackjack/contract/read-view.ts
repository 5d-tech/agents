// Readers for the agent's output, as the scene receives it: bj.state
// (TableView), bj.teach (TeachEvent) and bj.say (SayEvent). The host hands the
// scene plain JSON; each reader rebuilds the typed value field by field and
// returns undefined when anything required is missing or out of range, so the
// scene renders only states it understands. Lists of allowed values are built
// from `{ value: true }` records, which `satisfies` proves complete.

import {
  isRecord,
  type Json,
  type JsonRecord,
  readArray,
  readBoolean,
  readNumber,
  readOneOf,
  readString,
} from "../../../shared/json.ts";
import { readTeachOp } from "../teacher/ops.ts";
import {
  AID_KEYS,
  type Aids,
  ASK_KINDS,
  type AskView,
  BOARD_TEMPLATES,
  type BoardView,
  type ChatLine,
  MARK_STYLES,
  type MarkView,
  SHEET_IDS,
  type TeachEvent,
  type TeachView,
  TONES,
  TRACK_ITEMS,
} from "./teach.ts";
import {
  type CardFace,
  type Channel,
  type CheckKind,
  type CoachAssist,
  type CoachView,
  type Cue,
  type DealerView,
  EMOTIONS,
  GESTURES,
  type HandView,
  type Outcome,
  type Phase,
  type PlayerActionName,
  type ResultView,
  type RoundRecord,
  type SayEvent,
  type Stage,
  type StatsView,
  type TableView,
  type Tag,
} from "./view.ts";

/** The members of a union, from a record that lists each one. */
function members<K extends string>(record: Record<K, true>): readonly K[] {
  return Object.keys(record).filter((key): key is K =>
    Object.hasOwn(record, key),
  );
}

const PHASES = members({
  intro: true,
  betting: true,
  insurance: true,
  playerTurn: true,
  settled: true,
  gameOver: true,
} satisfies Record<Phase, true>);
const OUTCOMES = members({
  blackjack: true,
  win: true,
  push: true,
  lose: true,
  bust: true,
  surrender: true,
} satisfies Record<Outcome, true>);
const ACTIONS = members({
  hit: true,
  stand: true,
  double: true,
  split: true,
  surrender: true,
} satisfies Record<PlayerActionName, true>);
const CHANNELS = members({
  callout: true,
  coach: true,
  banter: true,
} satisfies Record<Channel, true>);
const ASSISTS = members({
  auto: true,
  more: true,
  less: true,
  off: true,
} satisfies Record<CoachAssist, true>);
const CHECK_KINDS = members({
  roundNet: true,
  running: true,
  true: true,
  betUnits: true,
} satisfies Record<CheckKind, true>);
const COACH_EFFECTS = members({
  stageUp: true,
  checkRight: true,
  checkWrong: true,
  countPulse: true,
  deviation: true,
} satisfies Record<Extract<Cue, { k: "coach" }>["effect"], true>);
const CHIP_DIRECTIONS = members({
  collect: true,
  pay: true,
  push: true,
} satisfies Record<Extract<Cue, { k: "chips" }>["dir"], true>);
const TAG_STYLES = members({
  hold: true,
  fade: true,
  flash: true,
  off: true,
} satisfies Record<CoachView["show"]["tags"], true>);
const STRATEGY_STYLES = members({
  full: true,
  subtle: true,
  off: true,
} satisfies Record<CoachView["show"]["strategy"], true>);
const SPEAKERS = members({
  learner: true,
  teacher: true,
} satisfies Record<ChatLine["from"], true>);
const VIAS = members({ chat: true, said: true } satisfies Record<
  ChatLine["via"],
  true
>);
const PACES = members({ normal: true, hold: true } satisfies Record<
  TeachView["pace"],
  true
>);
const STAGES: readonly Stage[] = [1, 2, 3, 4, 5];
const LEVELS: readonly CoachView["level"][] = [0, 1, 2, 3];
const TAGS: readonly Tag[] = [-1, 0, 1];

/** Thrown inside a reader when a required field does not fit. */
class Malformed extends Error {}

function text(value: Json | undefined): string {
  const found = readString(value);
  if (found === undefined) throw new Malformed("not a string");
  return found;
}

function num(value: Json | undefined): number {
  const found = readNumber(value);
  if (found === undefined) throw new Malformed("not a number");
  return found;
}

function flag(value: Json | undefined): boolean {
  const found = readBoolean(value);
  if (found === undefined) throw new Malformed("not a boolean");
  return found;
}

function one<T extends string | number>(
  value: Json | undefined,
  allowed: readonly T[],
): T {
  const found = readOneOf(value, allowed);
  if (found === undefined) throw new Malformed("not an allowed value");
  return found;
}

function obj(value: Json | undefined): JsonRecord {
  if (!isRecord(value)) throw new Malformed("not an object");
  return value;
}

function list<T>(value: Json | undefined, item: (value: Json) => T): T[] {
  const items = readArray(value);
  if (items === undefined) throw new Malformed("not an array");
  return items.map(item);
}

/** `read(value)` when the field is present, else undefined. */
function optional<T>(
  value: Json | undefined,
  read: (value: Json) => T,
): T | undefined {
  return value === undefined ? undefined : read(value);
}

/** null stays null; anything else goes through `read`. */
function nullable<T>(
  value: Json | undefined,
  read: (value: Json) => T,
): T | null {
  return value === null ? null : read(value ?? null);
}

/** Runs a reader, turning a malformed value into undefined. */
function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof Malformed) return undefined;
    throw error;
  }
}

// ---- bj.state --------------------------------------------------------------

/** A bj.state view, or undefined when it does not fit the contract. */
export function readTableView(data: Json | undefined): TableView | undefined {
  return attempt(() => tableView(obj(data)));
}

function tableView(v: JsonRecord): TableView {
  if (v.v !== 1) throw new Malformed("unknown view version");
  const can = obj(v.can);
  const rules = obj(v.rules);
  const shoe = obj(v.shoe);
  const prefs = obj(v.prefs);
  const view: TableView = {
    v: 1,
    seq: num(v.seq),
    gameId: text(v.gameId),
    phase: one(v.phase, PHASES),
    round: num(v.round),
    bankroll: num(v.bankroll),
    lastBet: num(v.lastBet),
    dealer: dealerView(obj(v.dealer)),
    hands: list(v.hands, (h) => handView(obj(h))),
    activeHand: num(v.activeHand),
    can: {
      hit: flag(can.hit),
      stand: flag(can.stand),
      double: flag(can.double),
      split: flag(can.split),
      surrender: flag(can.surrender),
      insurance: flag(can.insurance),
      deal: flag(can.deal),
    },
    betRange: nullable(v.betRange, (r) => {
      const range = obj(r);
      return { min: num(range.min), max: num(range.max) };
    }),
    insurance: nullable(v.insurance, (i) => {
      const insurance = obj(i);
      return {
        offered: flag(insurance.offered),
        taken: flag(insurance.taken),
        amount: num(insurance.amount),
        won: optional(insurance.won, flag),
      };
    }),
    result: nullable(v.result, (r) => resultView(obj(r))),
    rules: {
      summary: text(rules.summary),
      decks: num(rules.decks),
      minBet: num(rules.minBet),
      maxBet: num(rules.maxBet),
      betUnit: num(rules.betUnit),
      blackjackPays: num(rules.blackjackPays),
      lateSurrender: flag(rules.lateSurrender),
      hitsSoft17: flag(rules.hitsSoft17),
      doubleAfterSplit: flag(rules.doubleAfterSplit),
    },
    chips: list(v.chips, num),
    shoe: {
      index: num(shoe.index),
      cardsLeft: num(shoe.cardsLeft),
      total: num(shoe.total),
      decksLeftApprox: num(shoe.decksLeftApprox),
      dealtFraction: num(shoe.dealtFraction),
      cutFraction: num(shoe.cutFraction),
      cutReached: flag(shoe.cutReached),
    },
    stats: statsView(obj(v.stats)),
    prefs: { voice: flag(prefs.voice), captions: flag(prefs.captions) },
    coach: nullable(v.coach, (c) => coachView(obj(c))),
    teach: nullable(v.teach, (t) => teachView(obj(t))),
    history: list(v.history, (r) => roundRecord(obj(r))),
    cues: list(v.cues, (c) => cue(obj(c))),
  };
  if (v.refused !== undefined) {
    const refused = obj(v.refused);
    view.refused = {
      command: text(refused.command),
      reason: text(refused.reason),
    };
  }
  return view;
}

function cardFace(c: JsonRecord): CardFace {
  const face: CardFace = { id: text(c.id), code: nullable(c.code, text) };
  if (c.tag !== undefined) face.tag = one(c.tag, TAGS);
  return face;
}

function dealerView(d: JsonRecord): DealerView {
  return {
    cards: list(d.cards, (c) => cardFace(obj(c))),
    total: nullable(d.total, num),
    soft: flag(d.soft),
    holeHidden: flag(d.holeHidden),
    blackjack: flag(d.blackjack),
    bust: flag(d.bust),
  };
}

function handView(h: JsonRecord): HandView {
  const hand: HandView = {
    cards: list(h.cards, (c) => cardFace(obj(c))),
    bet: num(h.bet),
    total: num(h.total),
    soft: flag(h.soft),
    blackjack: flag(h.blackjack),
    bust: flag(h.bust),
    doubled: flag(h.doubled),
    fromSplit: flag(h.fromSplit),
    active: flag(h.active),
    done: flag(h.done),
  };
  if (h.outcome !== undefined) hand.outcome = one(h.outcome, OUTCOMES);
  if (h.payout !== undefined) hand.payout = num(h.payout);
  return hand;
}

function resultView(r: JsonRecord): ResultView {
  const result: ResultView = {
    round: num(r.round),
    net: num(r.net),
    wagered: num(r.wagered),
    returned: num(r.returned),
    dealerTotal: num(r.dealerTotal),
    dealerBust: flag(r.dealerBust),
    dealerBlackjack: flag(r.dealerBlackjack),
    hands: list(r.hands, (raw) => {
      const h = obj(raw);
      return {
        hand: num(h.hand),
        outcome: one(h.outcome, OUTCOMES),
        bet: num(h.bet),
        payout: num(h.payout),
        total: num(h.total),
      };
    }),
  };
  if (r.insurance !== undefined) {
    const insurance = obj(r.insurance);
    result.insurance = {
      amount: num(insurance.amount),
      won: flag(insurance.won),
      payout: num(insurance.payout),
    };
  }
  return result;
}

function statsView(s: JsonRecord): StatsView {
  return {
    rounds: num(s.rounds),
    handsWon: num(s.handsWon),
    handsLost: num(s.handsLost),
    handsPushed: num(s.handsPushed),
    blackjacks: num(s.blackjacks),
    streak: num(s.streak),
    biggestWin: num(s.biggestWin),
    peakBankroll: num(s.peakBankroll),
  };
}

function coachView(c: JsonRecord): CoachView {
  const show = obj(c.show);
  const progress = obj(c.progress);
  const decisions = obj(progress.decisions);
  const view: CoachView = {
    stage: one(c.stage, STAGES),
    stageName: text(c.stageName),
    stageGoal: text(c.stageGoal),
    assist: one(c.assist, ASSISTS),
    level: one(c.level, LEVELS),
    show: {
      tags: one(show.tags, TAG_STYLES),
      roundNet: flag(show.roundNet),
      running: flag(show.running),
      trueCount: flag(show.trueCount),
      decks: flag(show.decks),
      strategy: one(show.strategy, STRATEGY_STYLES),
      bet: flag(show.bet),
    },
    revealed: flag(c.revealed),
    progress: {
      checks: num(progress.checks),
      correct: num(progress.correct),
      skipped: num(progress.skipped),
      streak: num(progress.streak),
      best: num(progress.best),
      recentAccuracy: nullable(progress.recentAccuracy, num),
      toNext: nullable(progress.toNext, (raw) => {
        const next = obj(raw);
        return {
          need: num(next.need),
          of: num(next.of),
          have: num(next.have),
        };
      }),
      peeks: num(progress.peeks),
      decisions: {
        agreed: num(decisions.agreed),
        total: num(decisions.total),
      },
    },
  };
  if (c.counts !== undefined) {
    const counts = obj(c.counts);
    view.counts = {
      running: num(counts.running),
      trueCount: num(counts.trueCount),
      trueIndex: num(counts.trueIndex),
      decksLeft: num(counts.decksLeft),
      roundNet: num(counts.roundNet),
    };
  }
  if (c.hint !== undefined) {
    const hint = obj(c.hint);
    view.hint = {
      action: one(hint.action, ACTIONS),
      basic: one(hint.basic, ACTIONS),
      situation: text(hint.situation),
    };
    if (hint.deviation !== undefined) {
      const deviation = obj(hint.deviation);
      view.hint.deviation = {
        id: text(deviation.id),
        label: text(deviation.label),
      };
    }
  }
  if (c.insuranceHint !== undefined) {
    const hint = obj(c.insuranceHint);
    view.insuranceHint = {
      take: flag(hint.take),
      trueIndex: num(hint.trueIndex),
    };
  }
  if (c.bet !== undefined) {
    const bet = obj(c.bet);
    view.bet = {
      units: num(bet.units),
      amount: num(bet.amount),
      trueIndex: num(bet.trueIndex),
    };
  }
  if (c.check !== undefined) {
    const check = obj(c.check);
    view.check = {
      id: text(check.id),
      kind: one(check.kind, CHECK_KINDS),
      prompt: text(check.prompt),
      help: text(check.help),
    };
  }
  if (c.lastCheck !== undefined) {
    const last = obj(c.lastCheck);
    view.lastCheck = {
      id: text(last.id),
      kind: one(last.kind, CHECK_KINDS),
      answer: num(last.answer),
      expected: num(last.expected),
      correct: flag(last.correct),
      explain: text(last.explain),
    };
  }
  if (c.lastDecision !== undefined) {
    const last = obj(c.lastDecision);
    view.lastDecision = {
      action: one(last.action, ACTIONS),
      recommended: one(last.recommended, ACTIONS),
      agreed: flag(last.agreed),
      situation: text(last.situation),
    };
    if (last.deviation !== undefined)
      view.lastDecision.deviation = text(last.deviation);
  }
  return view;
}

function roundRecord(r: JsonRecord): RoundRecord {
  const dealer = obj(r.dealer);
  const record: RoundRecord = {
    round: num(r.round),
    shoe: num(r.shoe),
    newShoe: flag(r.newShoe),
    hands: list(r.hands, (raw) => {
      const h = obj(raw);
      return {
        cards: list(h.cards, text),
        total: num(h.total),
        soft: flag(h.soft),
        outcome: one(h.outcome, OUTCOMES),
        bet: num(h.bet),
        payout: num(h.payout),
        doubled: flag(h.doubled),
        fromSplit: flag(h.fromSplit),
      };
    }),
    dealer: {
      cards: list(dealer.cards, text),
      total: num(dealer.total),
      bust: flag(dealer.bust),
      blackjack: flag(dealer.blackjack),
    },
    net: num(r.net),
    bankroll: num(r.bankroll),
  };
  if (r.insurance !== undefined) {
    const insurance = obj(r.insurance);
    record.insurance = {
      amount: num(insurance.amount),
      won: flag(insurance.won),
    };
  }
  if (r.count !== undefined) {
    const count = obj(r.count);
    record.count = {
      before: num(count.before),
      net: num(count.net),
      after: num(count.after),
      trueAfter: num(count.trueAfter),
      decksLeft: num(count.decksLeft),
    };
  }
  return record;
}

function cue(c: JsonRecord): Cue {
  switch (text(c.k)) {
    case "shuffle":
      return { k: "shuffle", shoe: num(c.shoe) };
    case "burn":
      return { k: "burn" };
    case "deal": {
      const to = c.to === "dealer" ? "dealer" : num(c.to);
      const deal: Extract<Cue, { k: "deal" }> = {
        k: "deal",
        to,
        cardId: text(c.cardId),
      };
      if (c.faceDown !== undefined) deal.faceDown = flag(c.faceDown);
      return deal;
    }
    case "flip":
      return { k: "flip", cardId: text(c.cardId) };
    case "split":
      return { k: "split", hand: num(c.hand) };
    case "chips":
      return {
        k: "chips",
        dir: one(c.dir, CHIP_DIRECTIONS),
        hand: c.hand === "insurance" ? "insurance" : num(c.hand),
        amount: num(c.amount),
      };
    case "say": {
      const say: Extract<Cue, { k: "say" }> = {
        k: "say",
        id: text(c.id),
        text: text(c.text),
        emotion: one(c.emotion, EMOTIONS),
        gesture: one(c.gesture, GESTURES),
        channel: one(c.channel, CHANNELS),
      };
      if (c.interrupt !== undefined) say.interrupt = flag(c.interrupt);
      return say;
    }
    case "gesture":
      return { k: "gesture", gesture: one(c.gesture, GESTURES) };
    case "beat":
      return { k: "beat", ms: num(c.ms) };
    case "coach":
      return { k: "coach", effect: one(c.effect, COACH_EFFECTS) };
    default:
      throw new Malformed("unknown cue");
  }
}

// ---- bj.teach --------------------------------------------------------------

/** A bj.teach event, or undefined when it does not fit the contract. */
export function readTeachEvent(data: Json | undefined): TeachEvent | undefined {
  return attempt(() => {
    const event = obj(data);
    const op = readTeachOp(event.op);
    if (!op) throw new Malformed("unknown teach op");
    return { seq: num(event.seq), op, view: teachView(obj(event.view)) };
  });
}

function aids(a: JsonRecord): Aids {
  return {
    tags: flag(a.tags),
    round: flag(a.round),
    running: flag(a.running),
    true: flag(a.true),
  };
}

function teachView(t: JsonRecord): TeachView {
  const sheets = obj(t.sheets);
  const view: TeachView = {
    seq: num(t.seq),
    thinking: flag(t.thinking),
    run: num(t.run),
    pace: one(t.pace, PACES),
    aids: aids(obj(t.aids)),
    learnerAids: list(t.learnerAids, (k) => one(k, AID_KEYS)),
    sheets: {
      unlocked: list(sheets.unlocked, (s) => one(s, SHEET_IDS)),
      open: nullable(sheets.open, (s) => one(s, SHEET_IDS)),
      openSeq: num(sheets.openSeq),
    },
    marks: list(t.marks, (m) => markView(obj(m))),
    board: nullable(t.board, (b) => boardView(obj(b))),
    ask: nullable(t.ask, (a) => askView(obj(a))),
    lastAnswer: nullable(t.lastAnswer, (raw) => {
      const last = obj(raw);
      const answer: NonNullable<TeachView["lastAnswer"]> = {
        id: text(last.id),
        answer: num(last.answer),
        correct: nullable(last.correct, flag),
      };
      if (last.expected !== undefined) answer.expected = num(last.expected);
      if (last.working !== undefined) answer.working = text(last.working);
      return answer;
    }),
    focus: nullable(t.focus, text),
    next: nullable(t.next, text),
    track: list(t.track, (i) => one(i, TRACK_ITEMS)),
    chat: list(t.chat, (c) => chatLine(obj(c))),
  };
  if (t.holdReason !== undefined) view.holdReason = text(t.holdReason);
  if (t.counts !== undefined) {
    const counts = obj(t.counts);
    view.counts = {
      roundNet: optional(counts.roundNet, num),
      running: optional(counts.running, num),
      trueIndex: optional(counts.trueIndex, num),
      decksLeft: optional(counts.decksLeft, num),
    };
  }
  return view;
}

function markView(m: JsonRecord): MarkView {
  const mark: MarkView = {
    id: text(m.id),
    targets: list(m.targets, text),
    style: one(m.style, MARK_STYLES),
    tone: one(m.tone, TONES),
  };
  if (m.label !== undefined) mark.label = text(m.label);
  return mark;
}

function boardView(b: JsonRecord): BoardView {
  const board: BoardView = {
    id: text(b.id),
    template: one(b.template, BOARD_TEMPLATES),
    title: text(b.title),
  };
  if (b.body !== undefined) board.body = text(b.body);
  if (b.steps !== undefined) board.steps = list(b.steps, text);
  return board;
}

function askView(a: JsonRecord): AskView {
  const ask: AskView = {
    id: text(a.id),
    kind: one(a.kind, ASK_KINDS),
    prompt: text(a.prompt),
  };
  if (a.options !== undefined) ask.options = list(a.options, text);
  if (a.hint !== undefined) ask.hint = text(a.hint);
  return ask;
}

function chatLine(c: JsonRecord): ChatLine {
  const line: ChatLine = {
    id: text(c.id),
    from: one(c.from, SPEAKERS),
    via: one(c.via, VIAS),
    text: text(c.text),
  };
  if (c.run !== undefined) line.run = num(c.run);
  return line;
}

// ---- bj.say ----------------------------------------------------------------

/** A bj.say event, or undefined when it does not fit the contract. */
export function readSayEvent(data: Json | undefined): SayEvent | undefined {
  return attempt(() => {
    const say = obj(data);
    return {
      gameId: text(say.gameId),
      round: num(say.round),
      seq: num(say.seq),
      id: text(say.id),
      text: text(say.text),
      emotion: one(say.emotion, EMOTIONS),
      gesture: one(say.gesture, GESTURES),
      channel: one(say.channel, CHANNELS),
    };
  });
}
