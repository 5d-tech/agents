// The counting coach: progress, checks, and what the overlay shows. All of it
// is derived from the engine's real shoe state; the coach never changes the
// game. Turning the coach on or off, or changing its settings, is allowed at
// any moment, including mid-hand, because it only changes what is shown.

import type {
  CheckKind,
  CoachAssist,
  CoachView,
  Stage,
} from "../contract/view.ts";
import { type CardCode, hiLoTag, rankOf } from "../engine/cards.ts";
import {
  availableActions,
  decksRemaining,
  type GameState,
  trueCount,
} from "../engine/game.ts";
import {
  betUnitsFor,
  indexCount,
  type PlayerAction,
  recommend,
  shouldInsure,
  suggestedBet,
} from "../engine/strategy.ts";
import {
  DECISIONS_TO_DEVIATIONS,
  effectiveLevel,
  STAGES,
  showFor,
} from "./curriculum.ts";

export interface PendingCheck {
  id: string;
  kind: CheckKind;
  round: number;
  expected: number;
  /** Every answer that counts as right (rounding conventions differ). */
  accept: number[];
  explain: string;
}

export interface CoachState {
  enabled: boolean;
  stage: Stage;
  assist: CoachAssist;
  /** Recent check results per stage, newest last (at most 10). */
  recent: Record<Stage, boolean[]>;
  checks: number;
  correct: number;
  skipped: number;
  streak: number;
  best: number;
  peeks: number;
  /** Recent decisions that matched the recommendation (at most 20). */
  decisions: boolean[];
  decisionsAgreed: number;
  decisionsTotal: number;
  pending: PendingCheck | null;
  last: (CoachView["lastCheck"] & { round: number }) | null;
  lastDecision: (CoachView["lastDecision"] & { round: number }) | null;
  revealedRound: number | null;
}

export function createCoach(): CoachState {
  return {
    enabled: false,
    stage: 1,
    assist: "auto",
    recent: { 1: [], 2: [], 3: [], 4: [], 5: [] },
    checks: 0,
    correct: 0,
    skipped: 0,
    streak: 0,
    best: 0,
    peeks: 0,
    decisions: [],
    decisionsAgreed: 0,
    decisionsTotal: 0,
    pending: null,
    last: null,
    lastDecision: null,
    revealedRound: null,
  };
}

export interface CoachSettings {
  enabled?: boolean;
  assist?: CoachAssist;
  stage?: Stage;
}

/** What a settings change changed, for the dealer's reaction. */
export interface SettingsChange {
  toggled?: boolean;
  stage?: Stage;
  assist?: CoachAssist;
}

/** Applies settings. Returns what changed, for the dealer's reaction. */
export function applySettings(
  coach: CoachState,
  settings: CoachSettings,
): SettingsChange {
  const changed: SettingsChange = {};
  if (settings.enabled !== undefined && settings.enabled !== coach.enabled) {
    coach.enabled = settings.enabled;
    changed.toggled = settings.enabled;
    // A check asked while the overlay was on has no meaning once it is off.
    if (!coach.enabled) coach.pending = null;
  }
  if (settings.assist && settings.assist !== coach.assist) {
    coach.assist = settings.assist;
    changed.assist = settings.assist;
  }
  if (settings.stage && settings.stage !== coach.stage) {
    coach.stage = settings.stage;
    coach.pending = null;
    changed.stage = settings.stage;
  }
  return changed;
}

function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return "0";
}

function fmt1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return r > 0 ? `+${r}` : r < 0 ? `−${Math.abs(r)}` : "0";
}

function rankLabel(card: CardCode): string {
  const r = rankOf(card);
  return r === "T" ? "10" : r;
}

/** Cards shown this round, in table order (hands then dealer). */
function roundCards(game: GameState): CardCode[] {
  return [...game.hands.flatMap((h) => h.cards), ...game.dealer.cards];
}

export function halfDeck(decks: number): number {
  return Math.max(0.5, Math.round(decks * 2) / 2);
}

function trueAccepts(running: number, decks: number): number[] {
  const exact = running / Math.max(decks, 0.25);
  const eyeballed = running / halfDeck(decks);
  return [
    ...new Set(
      [
        Math.trunc(exact),
        Math.round(exact),
        Math.floor(exact),
        Math.trunc(eyeballed),
        Math.round(eyeballed),
        Math.floor(eyeballed),
      ].map((n) => (Object.is(n, -0) ? 0 : n)),
    ),
  ];
}

/** Builds the check for the round that just settled. */
function makeCheck(game: GameState, stage: Stage): PendingCheck {
  const kind = STAGES[stage].checkFor(game.round);
  const id = `s${game.shoe.index}-r${game.round}-${kind}`;
  const running = game.count.running;
  const decks = decksRemaining(game);
  const tc = trueCount(game);
  switch (kind) {
    case "roundNet": {
      const cards = roundCards(game);
      const parts = cards
        .map((c) => `${rankLabel(c)} ${signed(hiLoTag(c))}`)
        .join(", ");
      return {
        id,
        kind,
        round: game.round,
        expected: game.count.roundNet,
        accept: [game.count.roundNet],
        explain: `${parts} → ${signed(game.count.roundNet)}`,
      };
    }
    case "running": {
      const before = running - game.count.roundNet;
      return {
        id,
        kind,
        round: game.round,
        expected: running,
        accept: [running],
        explain: `${signed(before)} before this round, ${signed(game.count.roundNet)} this round → ${signed(running)}`,
      };
    }
    case "true": {
      const accept = trueAccepts(running, decks);
      const expected = indexCount(tc);
      return {
        id,
        kind,
        round: game.round,
        expected,
        accept,
        explain: `${signed(running)} ÷ ${halfDeck(decks)} decks left ≈ ${fmt1(running / halfDeck(decks))} → true ${signed(expected)}`,
      };
    }
    case "betUnits": {
      const accept = [
        ...new Set(trueAccepts(running, decks).map((t) => betUnitsFor(t))),
      ];
      const expected = betUnitsFor(tc);
      return {
        id,
        kind,
        round: game.round,
        expected,
        accept,
        explain: `true ${signed(indexCount(tc))} − 1 → ${expected} unit${expected === 1 ? "" : "s"} (${expected * game.rules.minBet})`,
      };
    }
  }
}

/** What a check asks, and the hint under it. */
interface CheckPrompt {
  prompt: string;
  help: string;
}

const CHECK_PROMPTS = {
  roundNet: {
    prompt: "Net tag of this round?",
    help: "Add the tags: 2–6 +1, 7–9 0, 10–A −1.",
  },
  running: {
    prompt: "What's the running count?",
    help: "Your total of every tag since the shuffle.",
  },
  true: {
    prompt: "What's the true count?",
    help: "Running count ÷ decks left. Round toward zero.",
  },
  betUnits: {
    prompt: "How many units next hand?",
    help: "Units = true count − 1 (at least 1, at most 8).",
  },
} satisfies Record<CheckKind, CheckPrompt>;

/** Called after every game transition. Asks a check when a round settles. */
export function afterRound(
  coach: CoachState,
  game: GameState,
  settled: boolean,
): PendingCheck | null {
  if (!coach.enabled || !settled) return null;
  coach.pending = makeCheck(game, coach.stage);
  return coach.pending;
}

/** Called when a new round is dealt: an unanswered check is skipped. */
export function onNewRound(coach: CoachState): boolean {
  const skipped = coach.pending !== null;
  if (skipped) {
    coach.skipped += 1;
    coach.pending = null;
  }
  coach.last = null;
  coach.lastDecision = null;
  coach.revealedRound = null;
  return skipped;
}

export interface CheckOutcome {
  correct: boolean;
  expected: number;
  kind: CheckKind;
  stageUp?: { from: Stage; to: Stage };
  streak: number;
}

/** Grades an answer. Returns null when the id is not the pending check. */
export function answerCheck(
  coach: CoachState,
  id: string,
  answer: number,
  round: number,
): CheckOutcome | null {
  const pending = coach.pending;
  if (!pending || pending.id !== id || !Number.isFinite(answer)) return null;
  const correct = pending.accept.includes(Math.round(answer));
  coach.pending = null;
  coach.checks += 1;
  if (correct) coach.correct += 1;
  coach.streak = correct ? coach.streak + 1 : 0;
  coach.best = Math.max(coach.best, coach.streak);
  const recent = coach.recent[coach.stage];
  recent.push(correct);
  if (recent.length > 10) recent.shift();
  coach.last = {
    id,
    kind: pending.kind,
    answer: Math.round(answer),
    expected: pending.expected,
    correct,
    explain: pending.explain,
    round,
  };
  const outcome: CheckOutcome = {
    correct,
    expected: pending.expected,
    kind: pending.kind,
    streak: coach.streak,
  };
  const next = promotion(coach);
  if (next) {
    outcome.stageUp = { from: coach.stage, to: next };
    coach.stage = next;
  }
  return outcome;
}

const STAGE_ORDER: readonly Stage[] = [1, 2, 3, 4, 5];

function promotion(coach: CoachState): Stage | null {
  const spec = STAGES[coach.stage];
  if (!spec.promote) return null;
  const recent = coach.recent[coach.stage];
  if (recent.length < spec.promote.of) return null;
  const right = recent.slice(-spec.promote.of).filter(Boolean).length;
  if (right < spec.promote.need) return null;
  if (coach.stage === 4) {
    const last = coach.decisions.slice(-DECISIONS_TO_DEVIATIONS.of);
    if (last.length < DECISIONS_TO_DEVIATIONS.of) return null;
    if (last.filter(Boolean).length < DECISIONS_TO_DEVIATIONS.need) return null;
  }
  return STAGE_ORDER.find((stage) => stage === coach.stage + 1) ?? null;
}

export interface Decision {
  action: PlayerAction;
  recommended: PlayerAction;
  agreed: boolean;
  situation: string;
  deviation?: string;
}

/** Grades a play against the recommendation, before the engine applies it. */
export function gradeDecision(
  coach: CoachState,
  game: GameState,
  action: PlayerAction,
): Decision | null {
  if (!coach.enabled || game.phase !== "playerTurn") return null;
  const hand = game.hands[game.activeHand];
  const up = game.dealer.cards[0];
  if (!hand || !up) return null;
  const rec = recommend(
    hand.cards,
    up,
    availableActions(game),
    game.rules,
    trueCount(game),
    coach.stage >= 5,
  );
  const agreed = rec.action === action;
  const decision: Decision = {
    action,
    recommended: rec.action,
    agreed,
    situation: rec.situation,
    deviation: rec.deviation?.label,
  };
  // Decisions count toward the course from stage 4, where strategy is taught.
  if (coach.stage >= 4) {
    coach.decisions.push(agreed);
    if (coach.decisions.length > 20) coach.decisions.shift();
    coach.decisionsTotal += 1;
    if (agreed) coach.decisionsAgreed += 1;
  }
  coach.lastDecision = { ...decision, round: game.round };
  return decision;
}

export function reveal(coach: CoachState, round: number): boolean {
  if (!coach.enabled || coach.revealedRound === round) return false;
  coach.revealedRound = round;
  coach.peeks += 1;
  return true;
}

/** The overlay's view, or null when the overlay is off (plain mode). */
export function coachView(
  coach: CoachState,
  game: GameState,
): CoachView | null {
  if (!coach.enabled) return null;
  const spec = STAGES[coach.stage];
  const recent = coach.recent[coach.stage];
  const level = effectiveLevel(coach.assist, recent);
  const show = showFor(coach.stage, level);
  const decks = decksRemaining(game);
  const tc = trueCount(game);
  const revealed = coach.revealedRound === game.round && game.round > 0;
  const answeredThisRound =
    coach.last !== null && coach.last.round === game.round;
  const visible =
    show.roundNet ||
    show.running ||
    show.trueCount ||
    revealed ||
    answeredThisRound;
  const view: CoachView = {
    stage: coach.stage,
    stageName: spec.name,
    stageGoal: spec.goal,
    assist: coach.assist,
    level,
    show,
    revealed,
    progress: {
      checks: coach.checks,
      correct: coach.correct,
      skipped: coach.skipped,
      streak: coach.streak,
      best: coach.best,
      recentAccuracy: recent.length
        ? recent.filter(Boolean).length / recent.length
        : null,
      toNext: spec.promote
        ? {
            need: spec.promote.need,
            of: spec.promote.of,
            have: recent.slice(-spec.promote.of).filter(Boolean).length,
          }
        : null,
      peeks: coach.peeks,
      decisions: { agreed: coach.decisionsAgreed, total: coach.decisionsTotal },
    },
  };
  if (visible && !coach.pending) {
    view.counts = {
      running: game.count.running,
      trueCount: Math.round(tc * 10) / 10,
      trueIndex: indexCount(tc),
      decksLeft: halfDeck(decks),
      roundNet: game.count.roundNet,
    };
  }
  if (coach.pending) {
    const words = CHECK_PROMPTS[coach.pending.kind];
    view.check = {
      id: coach.pending.id,
      kind: coach.pending.kind,
      prompt: words.prompt,
      help: words.help,
    };
  }
  if (coach.last && coach.last.round === game.round) {
    const { round: _r, ...last } = coach.last;
    view.lastCheck = last;
  }
  if (coach.lastDecision && coach.lastDecision.round === game.round) {
    const { round: _r, ...decision } = coach.lastDecision;
    view.lastDecision = decision;
  }
  if (
    coach.stage >= 4 &&
    show.strategy !== "off" &&
    game.phase === "playerTurn"
  ) {
    const hand = game.hands[game.activeHand];
    const up = game.dealer.cards[0];
    if (hand && up) {
      const rec = recommend(
        hand.cards,
        up,
        availableActions(game),
        game.rules,
        tc,
        coach.stage >= 5,
      );
      view.hint = {
        action: rec.action,
        basic: rec.basic,
        situation: rec.situation,
        deviation: rec.deviation
          ? { id: rec.deviation.id, label: rec.deviation.label }
          : undefined,
      };
    }
  }
  if (
    coach.stage >= 4 &&
    show.strategy !== "off" &&
    game.phase === "insurance"
  ) {
    view.insuranceHint = {
      take: coach.stage >= 5 && shouldInsure(tc),
      trueIndex: indexCount(tc),
    };
  }
  if (
    show.bet &&
    !coach.pending &&
    (game.phase === "betting" || game.phase === "settled")
  ) {
    const bet = suggestedBet(tc, game.rules, game.bankroll);
    view.bet = {
      units: bet.units,
      amount: bet.amount,
      trueIndex: indexCount(tc),
    };
  }
  return view;
}
