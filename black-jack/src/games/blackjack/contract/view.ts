// The scene contract: everything the agent sends the scene and everything the
// scene sends back. This file is imported by BOTH sides (the agent in
// src/agent, the Vite app in app/src), so the two cannot drift. It holds
// types and string constants only, no runtime dependencies.
//
// Agent -> scene (custom output events)
//   bj.state  TableView   the complete public table after a transition, plus
//                         the cues (animation + speech) for that transition
//   bj.say    SayEvent    one extra dealer line (LLM banter), sent between
//                         turns; the scene plays it only if still relevant
//
// Scene -> agent (custom commands; each starts one short turn)
//   bj.enter     { coach?: boolean }            intro page -> table
//   bj.deal      { bet: number }                place bet and deal
//   bj.action    { action: PlayerAction }       hit/stand/double/split/surrender
//   bj.insurance { take: boolean }
//   bj.coach     { enabled?, assist?, stage? }  overlay settings, any time
//   bj.check     { id: string, answer: number } answer a count check
//   bj.reveal    {}                             peek at the count this round
//   bj.prefs     { voice?, captions? }          remembered across reloads
//   bj.newGame   { rules?: Partial<Rules> }     new game: back to the intro
//
// The scene renders ONLY from bj.state. It never reads the dealer's spoken
// text to decide anything: speech is a cue with structured fields.
//
// The LLM teacher's layer (bj.teach, TableView.teach) has its own contract
// in teach.ts.

import type { TeachView } from "./teach.ts";

export const EVENT_STATE = "bj.state";
export const EVENT_SAY = "bj.say";

export const CMD = {
  enter: "bj.enter",
  deal: "bj.deal",
  action: "bj.action",
  insurance: "bj.insurance",
  coach: "bj.coach",
  check: "bj.check",
  reveal: "bj.reveal",
  prefs: "bj.prefs",
  newGame: "bj.newGame",
} as const;

export type CommandName = (typeof CMD)[keyof typeof CMD];

export type Phase =
  | "intro"
  | "betting"
  | "insurance"
  | "playerTurn"
  | "settled"
  | "gameOver";
export type Outcome =
  | "blackjack"
  | "win"
  | "push"
  | "lose"
  | "bust"
  | "surrender";
export type PlayerActionName =
  | "hit"
  | "stand"
  | "double"
  | "split"
  | "surrender";
export type Tag = -1 | 0 | 1;

export interface CardFace {
  /** Stable id of this physical card ("shoe.position"). */
  id: string;
  /** Two-character code ("AS", "TH"), or null while face down. */
  code: string | null;
  /** Hi-Lo tag, present only when the coach shows tags. */
  tag?: Tag;
}

export interface HandView {
  cards: CardFace[];
  bet: number;
  total: number;
  soft: boolean;
  blackjack: boolean;
  bust: boolean;
  doubled: boolean;
  fromSplit: boolean;
  active: boolean;
  done: boolean;
  outcome?: Outcome;
  payout?: number;
}

export interface DealerView {
  cards: CardFace[];
  /** Total of the cards the player can see; null before the deal. */
  total: number | null;
  soft: boolean;
  holeHidden: boolean;
  blackjack: boolean;
  bust: boolean;
}

export interface ResultView {
  round: number;
  net: number;
  wagered: number;
  returned: number;
  dealerTotal: number;
  dealerBust: boolean;
  dealerBlackjack: boolean;
  hands: {
    hand: number;
    outcome: Outcome;
    bet: number;
    payout: number;
    total: number;
  }[];
  insurance?: { amount: number; won: boolean; payout: number };
}

export interface StatsView {
  rounds: number;
  handsWon: number;
  handsLost: number;
  handsPushed: number;
  blackjacks: number;
  streak: number;
  biggestWin: number;
  peakBankroll: number;
}

import type { Channel, Emotion, Gesture } from "../../../shared/delphine.ts";

export { EMOTIONS, GESTURES } from "../../../shared/delphine.ts";
export type { Channel, Emotion, Gesture };

/** One step of a transition, in order. The scene plays them as a timeline:
 * animation cues take time, `say` cues start speech and continue. */
export type Cue =
  | { k: "shuffle"; shoe: number }
  | { k: "burn" }
  | { k: "deal"; to: "dealer" | number; cardId: string; faceDown?: boolean }
  | { k: "flip"; cardId: string }
  | { k: "split"; hand: number }
  | {
      k: "chips";
      dir: "collect" | "pay" | "push";
      hand: number | "insurance";
      amount: number;
    }
  | {
      k: "say";
      id: string;
      text: string;
      emotion: Emotion;
      gesture: Gesture;
      channel: Channel;
      /** Cut off whatever is being said (a fact the player must hear). */
      interrupt?: boolean;
    }
  | { k: "gesture"; gesture: Gesture }
  | { k: "beat"; ms: number }
  | {
      k: "coach";
      effect:
        | "stageUp"
        | "checkRight"
        | "checkWrong"
        | "countPulse"
        | "deviation";
    };

export type CoachAssist = "auto" | "more" | "less" | "off";
export type CheckKind = "roundNet" | "running" | "true" | "betUnits";
export type Stage = 1 | 2 | 3 | 4 | 5;

export interface CoachView {
  stage: Stage;
  stageName: string;
  stageGoal: string;
  assist: CoachAssist;
  /** Effective scaffolding, 3 = most help, 0 = none. */
  level: 0 | 1 | 2 | 3;
  show: {
    /** How card tags appear: stay on, fade after a moment, flash, or off. */
    tags: "hold" | "fade" | "flash" | "off";
    roundNet: boolean;
    running: boolean;
    trueCount: boolean;
    decks: boolean;
    strategy: "full" | "subtle" | "off";
    bet: boolean;
  };
  /** Engine-computed counts. Present only when something above shows them,
   * after a peek, or after a check is answered; absent while a check waits. */
  counts?: {
    running: number;
    trueCount: number;
    trueIndex: number;
    decksLeft: number;
    roundNet: number;
  };
  revealed: boolean;
  /** The play the engine recommends now (stage 4+). */
  hint?: {
    action: PlayerActionName;
    basic: PlayerActionName;
    situation: string;
    deviation?: { id: string; label: string };
  };
  insuranceHint?: { take: boolean; trueIndex: number };
  bet?: { units: number; amount: number; trueIndex: number };
  /** A count check waiting for an answer (never includes the answer). */
  check?: { id: string; kind: CheckKind; prompt: string; help: string };
  lastCheck?: {
    id: string;
    kind: CheckKind;
    answer: number;
    expected: number;
    correct: boolean;
    explain: string;
  };
  lastDecision?: {
    action: PlayerActionName;
    recommended: PlayerActionName;
    agreed: boolean;
    situation: string;
    deviation?: string;
  };
  progress: {
    checks: number;
    correct: number;
    skipped: number;
    streak: number;
    best: number;
    /** Share correct of the recent checks at this stage, 0–1, null if none. */
    recentAccuracy: number | null;
    /** What it takes to reach the next stage; null at the top. */
    toNext: { need: number; of: number; have: number } | null;
    peeks: number;
    decisions: { agreed: number; total: number };
  };
}

/** One settled round, kept for the whole game so the player can look back. */
export interface RoundRecord {
  round: number;
  shoe: number;
  /** The first round dealt from a fresh shoe (the count restarted at 0). */
  newShoe: boolean;
  hands: {
    cards: string[];
    total: number;
    soft: boolean;
    outcome: Outcome;
    bet: number;
    payout: number;
    doubled: boolean;
    fromSplit: boolean;
  }[];
  dealer: { cards: string[]; total: number; bust: boolean; blackjack: boolean };
  net: number;
  bankroll: number;
  insurance?: { amount: number; won: boolean };
  /** Hi-Lo counts for the round. Only while teaching (plain mode carries
   * no counting data), and hidden on the newest round while a question
   * about it is waiting. */
  count?: {
    before: number;
    net: number;
    after: number;
    trueAfter: number;
    decksLeft: number;
  };
}

export interface TableView {
  v: 1;
  /** Increments with every applied command; the scene ignores older states. */
  seq: number;
  gameId: string;
  phase: Phase;
  round: number;
  bankroll: number;
  lastBet: number;
  dealer: DealerView;
  hands: HandView[];
  activeHand: number;
  can: {
    hit: boolean;
    stand: boolean;
    double: boolean;
    split: boolean;
    surrender: boolean;
    insurance: boolean;
    deal: boolean;
  };
  betRange: { min: number; max: number } | null;
  insurance: {
    offered: boolean;
    taken: boolean;
    amount: number;
    won?: boolean;
  } | null;
  result: ResultView | null;
  rules: {
    summary: string;
    decks: number;
    minBet: number;
    maxBet: number;
    betUnit: number;
    blackjackPays: number;
    lateSurrender: boolean;
    hitsSoft17: boolean;
    doubleAfterSplit: boolean;
  };
  chips: number[];
  shoe: {
    index: number;
    cardsLeft: number;
    total: number;
    /** Decks left, to the nearest half deck (what the discard tray shows). */
    decksLeftApprox: number;
    dealtFraction: number;
    cutFraction: number;
    cutReached: boolean;
  };
  stats: StatsView;
  prefs: { voice: boolean; captions: boolean };
  /** null when the overlay is off: plain mode carries no teaching data. */
  coach: CoachView | null;
  /** The LLM teacher's layer; null when the teacher isn't running. */
  teach: TeachView | null;
  /** Every settled round of this game, oldest first. */
  history: RoundRecord[];
  cues: Cue[];
  /** The last command was refused (the state is unchanged). */
  refused?: { command: string; reason: string };
}

export interface SayEvent {
  gameId: string;
  round: number;
  /** The state seq this line reacts to; stale lines are dropped. */
  seq: number;
  id: string;
  text: string;
  emotion: Emotion;
  gesture: Gesture;
  channel: Channel;
}
