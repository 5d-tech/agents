// The teaching contract: what the LLM teacher can put on the table, and what
// the scene sends back about it. Imported by BOTH sides (agent and scene),
// like view.ts. Types and string constants only.
//
// Agent -> scene
//   bj.teach  TeachEvent   one teach op the teacher just made, plus the whole
//                          teaching layer after it (`view`). Sent between turns
//                          by the teacher lane. TableView.teach carries the
//                          same layer after every command; the scene keeps
//                          whichever has the higher `seq`.
//
// Scene -> agent (custom commands; each is one instant turn, no model)
//   bj.ask       { text }                       the learner types to the teacher
//   bj.answer    { id, answer: number }         answer to the teacher's ask
//   bj.signal    { id, signal }                 "Got it" / "Explain that" on an element
//   bj.continue  {}                             go on playing while the teacher holds
//   bj.stopTeach {}                             stop what the teacher is doing now
//   bj.aids      { tags?, round?, running?, true? }   the learner's own display
//                                               choices (the teacher can't override them)

import type { Emotion, Gesture } from "./view.ts";

export const EVENT_TEACH = "bj.teach";

export const TEACH_CMD = {
  ask: "bj.ask",
  answer: "bj.answer",
  signal: "bj.signal",
  continue: "bj.continue",
  stop: "bj.stopTeach",
  aids: "bj.aids",
} as const;

/** What a mark or note can point at:
 *  `card:<cardId>` a card on the table · `hand:<n>` a player hand ·
 *  `dealer` the dealer's cards · `discard` the discard tray · `shoe` · `count` the count chip. */
export type TeachTarget = string;

export type MarkStyle = "glow" | "circle" | "pulse";
export type Tone = "info" | "good" | "warn";
/** How long an element stays: until the learner dismisses it (or the teacher
 * clears it), until the next game action, or until the next deal. */
export type Until = "dismissed" | "nextAction" | "nextRound";
export type BoardTemplate = "concept" | "steps";
export type AskKind = "number" | "choice";
export type Signal = "gotit" | "explain";

export const MARK_STYLES: readonly MarkStyle[] = ["glow", "circle", "pulse"];
export const TONES: readonly Tone[] = ["info", "good", "warn"];
export const UNTILS: readonly Until[] = [
  "dismissed",
  "nextAction",
  "nextRound",
];
export const BOARD_TEMPLATES: readonly BoardTemplate[] = ["concept", "steps"];
export const ASK_KINDS: readonly AskKind[] = ["number", "choice"];

/** What the table can show to help: Hi-Lo tags on the cards, and three
 * counts (this round's net, the running count, the true count). Each one is
 * on or off; the learner can flip any of them, and then it's theirs. */
export interface Aids {
  tags: boolean;
  round: boolean;
  running: boolean;
  true: boolean;
}
export const AID_KEYS: readonly (keyof Aids)[] = [
  "tags",
  "round",
  "running",
  "true",
];

/** What the learner can be asked to keep in their head across cards and
 * hands: this round's count, the running count, the true count. */
export type TrackItem = "round" | "running" | "true";
export const TRACK_ITEMS: readonly TrackItem[] = ["round", "running", "true"];
export const TRACK_LABELS = {
  round: "this round's count",
  running: "the running count",
  true: "the true count",
} satisfies Record<TrackItem, string>;

/** Cheat sheets, unlocked as the learner gets to each topic. Their content
 * is rendered from the engine (app/src/games/blackjack/CheatSheets.tsx), never typed. */
export const SHEET_IDS = [
  "basics",
  "tags",
  "running",
  "true",
  "betting",
  "strategy",
  "deviations",
] as const;
export type SheetId = (typeof SHEET_IDS)[number];
export const SHEETS = {
  basics: "How blackjack works",
  tags: "Card values (Hi-Lo)",
  running: "The running count",
  true: "True count",
  betting: "Betting with the count",
  strategy: "Basic strategy chart",
  deviations: "Index plays",
} as const satisfies Record<SheetId, string>;
/** Unlocked from the start of teaching. */
export const STARTER_SHEETS: readonly SheetId[] = ["basics", "tags"];

/** Values the teacher may write as `{{name}}` in any text; the harness fills
 * them from the engine. The teacher never types a live number itself. */
export const BINDINGS = [
  "count.running",
  "count.true",
  "round.net",
  "decks.left",
  "hand.total",
  "dealer.total",
  "cards.seen",
] as const;
export type Binding = (typeof BINDINGS)[number];

/** One teach op as recorded in the log. Text may hold `{{bindings}}`; they
 * are resolved when the op is applied, against the table at that moment, so
 * replaying the log reproduces the same words. */
export type TeachOp =
  | { type: "activate" }
  | { type: "thinking"; on: boolean }
  | {
      type: "say";
      id: string;
      text: string;
      emotion: Emotion;
      gesture: Gesture;
    }
  | { type: "reply"; id: string; text: string }
  | {
      type: "mark";
      id: string;
      targets: TeachTarget[];
      style: MarkStyle;
      tone: Tone;
      label?: string;
      until: Until;
    }
  | {
      type: "board";
      id: string;
      template: BoardTemplate;
      title: string;
      body?: string;
      steps?: string[];
      until: Until;
    }
  | {
      type: "ask";
      id: string;
      kind: AskKind;
      prompt: string;
      options?: string[];
      expect?: Binding | number;
      hint?: string;
    }
  | { type: "pace"; mode: "normal" | "hold"; reason?: string }
  | {
      type: "aids";
      tags?: boolean;
      round?: boolean;
      running?: boolean;
      true?: boolean;
    }
  | { type: "sheet"; unlock?: SheetId[]; open?: SheetId }
  | { type: "focus"; text: string | null }
  | { type: "next"; text: string | null }
  | { type: "track"; items: TrackItem[] }
  | {
      type: "clear";
      ids?: string[];
      scope?: "marks" | "board" | "ask" | "all";
    };

export interface MarkView {
  id: string;
  targets: TeachTarget[];
  style: MarkStyle;
  tone: Tone;
  label?: string;
}

export interface BoardView {
  id: string;
  template: BoardTemplate;
  title: string;
  body?: string;
  steps?: string[];
}

export interface AskView {
  id: string;
  kind: AskKind;
  prompt: string;
  options?: string[];
  hint?: string;
}

export interface ChatLine {
  id: string;
  from: "learner" | "teacher";
  /** `said` is spoken aloud at the table; `reply` is typed in the chat. */
  via: "chat" | "said";
  text: string;
  /** The teacher's run that produced it (teacher lines only): her messages
   * from one run belong together. */
  run?: number;
}

/** The teaching layer the scene renders. Never holds an answer. */
export interface TeachView {
  seq: number;
  thinking: boolean;
  /** Counts the teacher's runs; increments each time she starts thinking. */
  run: number;
  pace: "normal" | "hold";
  holdReason?: string;
  aids: Aids;
  /** The aids the learner set themselves. */
  learnerAids: (keyof Aids)[];
  /** Only the counts whose aid is on, and none while a question waits. */
  counts?: {
    roundNet?: number;
    running?: number;
    trueIndex?: number;
    decksLeft?: number;
  };
  /** Cheat sheets unlocked so far; `open` is the one the teacher last
   * brought up (`openSeq` changes each time, so the scene can react). */
  sheets: { unlocked: SheetId[]; open: SheetId | null; openSeq: number };
  marks: MarkView[];
  board: BoardView | null;
  ask: AskView | null;
  lastAnswer: {
    id: string;
    answer: number;
    correct: boolean | null;
    expected?: number;
    working?: string;
  } | null;
  focus: string | null;
  /** What the learner should do right now, in a few words (the teacher's;
   * the scene falls back to the game's own next step). */
  next: string | null;
  /** What the learner has been asked to keep in their head right now. */
  track: TrackItem[];
  chat: ChatLine[];
}

export interface TeachEvent {
  seq: number;
  op: TeachOp;
  view: TeachView;
}
