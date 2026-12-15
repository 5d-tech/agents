// The teaching layer's state: what the teacher has put on the table, the
// question it is waiting on, the pace, the aids, and the conversation. It is
// part of the table (TableState.teach) and is rebuilt from the log like
// everything else: teach ops come from `bj.teach` events, learner input from
// the `bj.*` commands, both applied in log order.
//
// Ops arrive here already checked (see tools.ts). Applying one never throws:
// the same function runs live and when folding the log.

import { readNumber, readString } from "../../../shared/json.ts";
import { halfDeck } from "../coach/coach.ts";
import {
  type Aids,
  type AskKind,
  type AskView,
  type Binding,
  type BoardView,
  type ChatLine,
  type MarkView,
  type SheetId,
  STARTER_SHEETS,
  type TeachOp,
  type TeachView,
  type TrackItem,
  type Until,
} from "../contract/teach.ts";
import { type CardCode, hiLoTag, rankOf } from "../engine/cards.ts";
import {
  cardsRemaining,
  decksRemaining,
  type GameState,
  trueCount,
} from "../engine/game.ts";
import { handValue } from "../engine/hand.ts";
import { indexCount } from "../engine/strategy.ts";
import { bindingValue, isBinding, resolveText } from "./bindings.ts";

const MAX_CHAT = 40;

export interface PendingAsk {
  id: string;
  kind: AskKind;
  prompt: string;
  options?: string[];
  hint?: string;
  /** The right answer, computed by the engine when the ask was made. Never
   * sent to the scene. Undefined: the teacher judges the answer itself. */
  expected?: number;
  /** The engine value it asks about, so a wrong answer can show the working. */
  binding?: Binding;
}

export interface TeachState {
  /** The LLM teacher is running this table (instead of the scripted coach). */
  active: boolean;
  /** Increments on every change; the scene keeps the newest layer. */
  seq: number;
  thinking: boolean;
  /** Increments each time the teacher starts a run. */
  run: number;
  pace: "normal" | "hold";
  holdReason?: string;
  aids: Aids;
  /** Aids the learner set themselves; the teacher may not change these. */
  learnerAids: (keyof Aids)[];
  sheets: SheetId[];
  sheetOpen: SheetId | null;
  sheetOpenSeq: number;
  marks: (MarkView & { until: Until })[];
  board: (BoardView & { until: Until }) | null;
  ask: PendingAsk | null;
  lastAnswer: {
    id: string;
    answer: number;
    correct: boolean | null;
    expected?: number;
    working?: string;
  } | null;
  focus: string | null;
  next: string | null;
  track: TrackItem[];
  chat: ChatLine[];
  /** For ids of learner chat lines. */
  lines: number;
}

export function createTeach(): TeachState {
  return {
    active: false,
    seq: 0,
    thinking: false,
    run: 0,
    pace: "normal",
    aids: { tags: false, round: false, running: false, true: false },
    learnerAids: [],
    sheets: [...STARTER_SHEETS],
    sheetOpen: null,
    sheetOpenSeq: 0,
    marks: [],
    board: null,
    ask: null,
    lastAnswer: null,
    focus: null,
    next: null,
    track: [],
    chat: [],
    lines: 0,
  };
}

function pushChat(teach: TeachState, line: ChatLine): void {
  teach.chat.push(line);
  if (teach.chat.length > MAX_CHAT)
    teach.chat.splice(0, teach.chat.length - MAX_CHAT);
}

/** Resolves bindings; on the (checked-away) failure path, drops them. */
function fill(
  text: string,
  game: GameState | null,
  style: "digits" | "words",
): string {
  const r = resolveText(text, game, style);
  return "text" in r ? r.text : text.replace(/\{\{[^}]*\}\}/g, "");
}

/** Clears what the teacher showed for the learner to look at. */
function clearElements(teach: TeachState): void {
  teach.marks = [];
  teach.board = null;
  teach.ask = null;
  teach.focus = null;
  teach.next = null;
}

export function applyTeachOp(
  teach: TeachState,
  op: TeachOp,
  game: GameState | null,
): void {
  teach.seq += 1;
  switch (op.type) {
    case "activate":
      teach.active = true;
      break;
    case "thinking":
      if (op.on && !teach.thinking) teach.run += 1;
      teach.thinking = op.on;
      break;
    case "say":
      pushChat(teach, {
        id: op.id,
        from: "teacher",
        via: "said",
        text: fill(op.text, game, "digits"),
        run: teach.run,
      });
      break;
    case "reply":
      pushChat(teach, {
        id: op.id,
        from: "teacher",
        via: "chat",
        text: fill(op.text, game, "digits"),
        run: teach.run,
      });
      break;
    case "mark": {
      teach.marks = teach.marks.filter((m) => m.id !== op.id);
      const mark: TeachState["marks"][number] = {
        id: op.id,
        targets: [...op.targets],
        style: op.style,
        tone: op.tone,
        until: op.until,
      };
      if (op.label) mark.label = fill(op.label, game, "digits");
      teach.marks.push(mark);
      break;
    }
    case "board": {
      const board: NonNullable<TeachState["board"]> = {
        id: op.id,
        template: op.template,
        title: fill(op.title, game, "digits"),
        until: op.until,
      };
      if (op.body) board.body = fill(op.body, game, "digits");
      if (op.steps) board.steps = op.steps.map((s) => fill(s, game, "digits"));
      teach.board = board;
      break;
    }
    case "ask": {
      let expected: number | undefined;
      let binding: Binding | undefined;
      // A number is the answer itself; a binding is a live engine value.
      // Neither: the teacher judges the answer itself.
      const name = readString(op.expect);
      if (name !== undefined && isBinding(name)) {
        binding = name;
        expected = bindingValue(name, game);
      } else expected = readNumber(op.expect);
      const ask: PendingAsk = {
        id: op.id,
        kind: op.kind,
        prompt: fill(op.prompt, game, "digits"),
      };
      if (op.options)
        ask.options = op.options.map((o) => fill(o, game, "digits"));
      if (op.hint) ask.hint = fill(op.hint, game, "digits");
      if (expected !== undefined) ask.expected = expected;
      if (binding) ask.binding = binding;
      teach.ask = ask;
      teach.lastAnswer = null;
      break;
    }
    case "pace":
      teach.pace = op.mode;
      if (op.mode === "hold" && op.reason)
        teach.holdReason = fill(op.reason, game, "digits");
      else delete teach.holdReason;
      break;
    case "aids":
      for (const key of ["tags", "round", "running", "true"] as const) {
        const value = op[key];
        if (value !== undefined && !teach.learnerAids.includes(key))
          teach.aids[key] = value;
      }
      break;
    case "sheet":
      for (const id of op.unlock ?? [])
        if (!teach.sheets.includes(id)) teach.sheets.push(id);
      if (op.open) {
        if (!teach.sheets.includes(op.open)) teach.sheets.push(op.open);
        teach.sheetOpen = op.open;
        teach.sheetOpenSeq += 1;
      }
      break;
    case "focus":
      teach.focus = op.text === null ? null : fill(op.text, game, "digits");
      break;
    case "next":
      teach.next = op.text === null ? null : fill(op.text, game, "digits");
      break;
    case "track":
      teach.track = [...new Set(op.items)];
      break;
    case "clear": {
      const scope = op.scope;
      if (scope === "all") clearElements(teach);
      if (scope === "marks") teach.marks = [];
      if (scope === "board") teach.board = null;
      if (scope === "ask") teach.ask = null;
      if (op.ids?.length) removeIds(teach, op.ids);
      break;
    }
  }
}

function removeIds(teach: TeachState, ids: readonly string[]): void {
  const gone = new Set(ids);
  teach.marks = teach.marks.filter((m) => !gone.has(m.id));
  if (teach.board && gone.has(teach.board.id)) teach.board = null;
  if (teach.ask && gone.has(teach.ask.id)) teach.ask = null;
}

/** Turns the teacher off (the learner switched teaching off). The
 * conversation is kept; everything on the table goes. */
export function deactivate(teach: TeachState): void {
  if (!teach.active) return;
  teach.seq += 1;
  teach.active = false;
  teach.thinking = false;
  teach.pace = "normal";
  delete teach.holdReason;
  teach.aids = { tags: false, round: false, running: false, true: false };
  teach.learnerAids = [];
  teach.track = [];
  clearElements(teach);
  teach.lastAnswer = null;
}

/** Element lifetimes, run before a game command is applied. A deal ends the
 * round's elements and skips an unanswered ask. */
export function onGameCommand(
  teach: TeachState,
  kind: "deal" | "action",
): void {
  if (!teach.active) return;
  const ends = (u: Until) =>
    u === "nextAction" || (kind === "deal" && u === "nextRound");
  const marks = teach.marks.filter((m) => !ends(m.until));
  const board = teach.board && ends(teach.board.until) ? null : teach.board;
  const ask = kind === "deal" ? null : teach.ask;
  // "Deal a hand" is done once the hand is dealt.
  const next = kind === "deal" ? null : teach.next;
  if (
    marks.length !== teach.marks.length ||
    board !== teach.board ||
    ask !== teach.ask ||
    next !== teach.next
  ) {
    teach.seq += 1;
    teach.marks = marks;
    teach.board = board;
    teach.ask = ask;
    teach.next = next;
  }
}

/** The learner typed to the teacher. */
export function learnerSaid(teach: TeachState, text: string): ChatLine {
  teach.seq += 1;
  teach.lines += 1;
  const line: ChatLine = {
    id: `l${teach.lines}`,
    from: "learner",
    via: "chat",
    text,
  };
  pushChat(teach, line);
  return line;
}

export interface AnswerOutcome {
  id: string;
  prompt: string;
  kind: AskKind;
  answer: number;
  /** null: no right answer was set; the teacher judges. */
  correct: boolean | null;
  expected?: number;
  options?: string[];
  /** The working already shown to the learner (wrong answers). */
  working?: string;
}

/** Grades an answer to the pending ask. Null when the id isn't pending. */
export function answerAsk(
  teach: TeachState,
  id: string,
  answer: number,
  game: GameState | null,
): AnswerOutcome | null {
  const ask = teach.ask;
  if (!ask || ask.id !== id || !Number.isFinite(answer)) return null;
  const given = Math.round(answer);
  const correct = ask.expected === undefined ? null : given === ask.expected;
  // A wrong answer to an engine question shows the working right away, so
  // the learner never waits on the model to see what the answer was.
  const working =
    correct === false && ask.binding
      ? workingFor(ask.binding, game)
      : undefined;
  teach.seq += 1;
  teach.ask = null;
  const lastAnswer: NonNullable<TeachState["lastAnswer"]> = {
    id,
    answer: given,
    correct,
  };
  const outcome: AnswerOutcome = {
    id,
    prompt: ask.prompt,
    kind: ask.kind,
    answer: given,
    correct,
  };
  if (ask.expected !== undefined) {
    lastAnswer.expected = ask.expected;
    outcome.expected = ask.expected;
  }
  if (ask.options) outcome.options = ask.options;
  if (working) {
    lastAnswer.working = working;
    outcome.working = working;
  }
  teach.lastAnswer = lastAnswer;
  return outcome;
}

function signedText(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
}

function cardText(card: CardCode): string {
  const r = rankOf(card);
  return r === "T" ? "10" : r;
}

/** How the engine got the answer, in one line. */
export function workingFor(
  binding: Binding,
  game: GameState | null,
): string | undefined {
  if (!game) return undefined;
  const roundCards = [
    ...game.hands.flatMap((h) => h.cards),
    ...(game.dealer.holeRevealed
      ? game.dealer.cards
      : game.dealer.cards.slice(0, 1)),
  ];
  const tagged = roundCards
    .map((c) => `${cardText(c)} (${signedText(hiLoTag(c))})`)
    .join(", ");
  const running = game.count.running;
  const net = game.count.roundNet;
  switch (binding) {
    case "round.net":
      return roundCards.length ? `${tagged} → ${signedText(net)}` : undefined;
    case "count.running":
      return `${signedText(running - net)} before this round, ${signedText(net)} this round → ${signedText(running)}`;
    case "count.true": {
      const decks = halfDeck(decksRemaining(game));
      const exact = Math.round((running / decks) * 10) / 10;
      return `running ${signedText(running)} ÷ ${decks} decks left ≈ ${signedText(exact)} → ${signedText(indexCount(trueCount(game)) || 0)} (rounded toward zero)`;
    }
    case "decks.left":
      return `${cardsRemaining(game)} cards left ÷ 52, to the nearest half deck → ${halfDeck(decksRemaining(game))}`;
    case "hand.total": {
      const hand = game.hands[game.activeHand] ?? game.hands[0];
      if (!hand?.cards.length) return undefined;
      const v = handValue(hand.cards);
      return `${hand.cards.map(cardText).join(" + ")} → ${v.soft ? "soft " : ""}${v.total}`;
    }
    case "dealer.total": {
      const cards = game.dealer.holeRevealed
        ? game.dealer.cards
        : game.dealer.cards.slice(0, 1);
      if (!cards.length) return undefined;
      return `${cards.map(cardText).join(" + ")} → ${handValue(cards).total}`;
    }
    case "cards.seen":
      return `${game.count.seen} cards seen since the shuffle`;
  }
}

/** "Got it" dismisses the element; "Explain that" leaves it for the teacher. */
export function signal(
  teach: TeachState,
  id: string,
  kind: "gotit" | "explain",
): { element: string } | null {
  const element =
    teach.board?.id === id
      ? `board "${teach.board.title}"`
      : teach.marks.find((m) => m.id === id)
        ? `mark ${id}`
        : null;
  if (!element) return null;
  if (kind === "gotit") {
    teach.seq += 1;
    removeIds(teach, [id]);
  }
  return { element };
}

export function releaseHold(teach: TeachState): boolean {
  if (teach.pace !== "hold") return false;
  teach.seq += 1;
  teach.pace = "normal";
  delete teach.holdReason;
  return true;
}

/** The learner's own display choices. They stick: the teacher can't flip
 * them back. Returns what changed, for the teacher's digest. */
export function learnerAids(
  teach: TeachState,
  choice: Partial<Aids>,
): Partial<Aids> {
  const changed: Partial<Aids> = {};
  for (const key of ["tags", "round", "running", "true"] as const) {
    const value = choice[key];
    if (value === undefined) continue;
    if (!teach.learnerAids.includes(key)) teach.learnerAids.push(key);
    if (teach.aids[key] !== value) {
      teach.aids[key] = value;
      changed[key] = value;
    }
  }
  teach.seq += 1;
  return changed;
}

export function setThinking(teach: TeachState, on: boolean): void {
  if (teach.thinking === on) return;
  teach.seq += 1;
  teach.thinking = on;
}

/** The layer the scene renders, or null when the teacher isn't running. */
export function teachView(
  teach: TeachState,
  game: GameState | null,
): TeachView | null {
  if (!teach.active) return null;
  const view: TeachView = {
    seq: teach.seq,
    thinking: teach.thinking,
    run: teach.run,
    pace: teach.pace,
    aids: { ...teach.aids },
    learnerAids: [...teach.learnerAids],
    sheets: {
      unlocked: [...teach.sheets],
      open: teach.sheetOpen,
      openSeq: teach.sheetOpenSeq,
    },
    marks: teach.marks.map(({ until: _u, ...m }) => ({
      ...m,
      targets: [...m.targets],
    })),
    board: teach.board ? boardView(teach.board) : null,
    ask: teach.ask ? askView(teach.ask) : null,
    lastAnswer: teach.lastAnswer ? { ...teach.lastAnswer } : null,
    focus: teach.focus,
    next: teach.next,
    track: [...teach.track],
    chat: teach.chat.map((c) => ({ ...c })),
  };
  if (teach.holdReason) view.holdReason = teach.holdReason;
  // Only what the learner has chosen to see, and nothing while a question waits.
  const { round, running, true: tc } = teach.aids;
  if (game && (round || running || tc) && !teach.ask) {
    const counts: NonNullable<TeachView["counts"]> = {};
    if (round) counts.roundNet = game.count.roundNet;
    if (running) counts.running = game.count.running;
    if (tc) {
      counts.trueIndex = indexCount(trueCount(game)) || 0;
      counts.decksLeft = halfDeck(decksRemaining(game));
    }
    view.counts = counts;
  }
  return view;
}

/** The board as the scene sees it (without when it goes away). */
function boardView(board: NonNullable<TeachState["board"]>): BoardView {
  const { until: _u, ...view } = board;
  if (board.steps) view.steps = [...board.steps];
  return view;
}

/** The pending ask as the scene sees it: never the answer. */
function askView(ask: PendingAsk): AskView {
  const view: AskView = { id: ask.id, kind: ask.kind, prompt: ask.prompt };
  if (ask.options) view.options = [...ask.options];
  if (ask.hint) view.hint = ask.hint;
  return view;
}
