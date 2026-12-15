// The Hi-Lo curriculum: five stages, what each one shows, what each one asks,
// and what it takes to move on. Edit the numbers here to make the course
// faster or stricter; the words the dealer says live in prompts/blackjack/coach-lines.md.

import type { CheckKind, CoachView, Stage } from "../contract/view.ts";

export interface StageSpec {
  stage: Stage;
  name: string;
  goal: string;
  /** Which check to ask after a round, by round number. */
  checkFor(round: number): CheckKind;
  /** Checks needed at this stage before promotion: `need` right of the last `of`. */
  promote: { need: number; of: number } | null;
}

const STAGE_5_CHECKS: readonly CheckKind[] = ["true", "betUnits", "running"];

export const STAGES = {
  1: {
    stage: 1,
    name: "Card values",
    goal: "Tag every card: 2–6 are +1, 7–9 are 0, tens and aces are −1.",
    checkFor: () => "roundNet",
    promote: { need: 4, of: 5 },
  },
  2: {
    stage: 2,
    name: "Running count",
    goal: "Keep one running total of the tags across every hand in the shoe.",
    checkFor: () => "running",
    promote: { need: 4, of: 5 },
  },
  3: {
    stage: 3,
    name: "True count",
    goal: "Divide the running count by the decks left in the shoe.",
    checkFor: (round) => (round % 3 === 0 ? "running" : "true"),
    promote: { need: 4, of: 5 },
  },
  4: {
    stage: 4,
    name: "Strategy & betting",
    goal: "Play basic strategy and size your bet from the true count.",
    checkFor: (round) => (round % 2 === 0 ? "betUnits" : "true"),
    promote: { need: 4, of: 5 },
  },
  5: {
    stage: 5,
    name: "Deviations",
    goal: "Bend basic strategy when the count says so (the Illustrious 18).",
    checkFor: (round) => STAGE_5_CHECKS[round % 3] ?? "true",
    promote: null,
  },
} satisfies Record<Stage, StageSpec>;

/** Stage 4 also needs good decisions before deviations: this share of the
 * last ten decisions must match basic strategy. */
export const DECISIONS_TO_DEVIATIONS = { need: 8, of: 10 };

/** Scaffolding level from the user's dial and recent accuracy. */
export function effectiveLevel(
  assist: "auto" | "more" | "less" | "off",
  recent: readonly boolean[],
): 0 | 1 | 2 | 3 {
  if (assist === "more") return 3;
  if (assist === "less") return 1;
  if (assist === "off") return 0;
  const window = recent.slice(-5);
  if (window.length < 3) return 3;
  const accuracy = window.filter(Boolean).length / window.length;
  if (accuracy >= 0.8) return 1;
  if (accuracy >= 0.6) return 2;
  return 3;
}

/** What the overlay shows at this stage and scaffolding level. */
export function showFor(stage: Stage, level: 0 | 1 | 2 | 3): CoachView["show"] {
  const tags: CoachView["show"]["tags"] =
    stage === 1
      ? (["off", "flash", "fade", "hold"] as const)[level]
      : stage === 2
        ? level >= 3
          ? "fade"
          : level === 2
            ? "flash"
            : "off"
        : level >= 3
          ? "flash"
          : "off";
  return {
    tags,
    roundNet: stage === 1 && level >= 2,
    running: stage === 2 ? level >= 3 : stage >= 3 && level >= 2,
    trueCount: stage === 3 ? level >= 3 : stage >= 4 && level >= 2,
    decks: stage >= 3 && level >= 1,
    strategy:
      stage >= 4
        ? level >= 2
          ? "full"
          : level === 1
            ? "subtle"
            : "off"
        : "off",
    bet: stage >= 4 && level >= 1,
  };
}
