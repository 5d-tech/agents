import { describe, expect, test } from "bun:test";
import {
  afterRound,
  answerCheck,
  applySettings,
  coachView,
  createCoach,
  gradeDecision,
  onNewRound,
  reveal,
} from "../../src/games/blackjack/coach/coach.ts";
import {
  effectiveLevel,
  showFor,
} from "../../src/games/blackjack/coach/curriculum.ts";
import { trueCount } from "../../src/games/blackjack/engine/game.ts";
import { indexCount } from "../../src/games/blackjack/engine/strategy.ts";
import { deal, run, stacked, stand } from "./helpers.ts";

function settledGame() {
  return run(stacked(["5S", "9H", "6D", "KC", "2D"]), deal(10), stand).state;
}

describe("coach", () => {
  test("off means no view at all", () => {
    const coach = createCoach();
    expect(coachView(coach, settledGame())).toBeNull();
  });
  test("a check after a round never exposes its answer, and grading uses the real count", () => {
    const game = settledGame();
    const coach = createCoach();
    applySettings(coach, { enabled: true });
    const check = afterRound(coach, game, true);
    expect(check?.kind).toBe("roundNet");
    const view = coachView(coach, game);
    expect(view?.check?.id).toBe(check?.id);
    expect(JSON.stringify(view)).not.toContain('"expected"');
    expect(view?.counts).toBeUndefined();
    // 5 +1, 6 +1, 9 0, K -1 (dealer stands on 19) => +1
    expect(game.count.roundNet).toBe(1);
    const wrong = answerCheck(coach, check?.id ?? "", 3, game.round);
    expect(wrong?.correct).toBe(false);
    expect(coachView(coach, game)?.lastCheck?.expected).toBe(1);
    expect(coachView(coach, game)?.counts).toBeDefined();
  });
  test("five right of the last five promote to the next stage, which starts with full help", () => {
    const coach = createCoach();
    applySettings(coach, { enabled: true });
    const game = settledGame();
    for (let i = 0; i < 5; i++) {
      const check = afterRound(coach, game, true);
      const out = answerCheck(
        coach,
        check?.id ?? "",
        game.count.roundNet,
        game.round,
      );
      if (i < 3) expect(out?.stageUp).toBeUndefined();
    }
    expect(coach.stage).toBe(2);
    expect(coachView(coach, game)?.level).toBe(3);
  });
  test("true count check accepts both rounding conventions", () => {
    const coach = createCoach();
    applySettings(coach, { enabled: true, stage: 3 });
    const game = settledGame();
    game.round = 1; // stage 3 asks "true" on rounds not divisible by 3
    game.count.running = 7;
    const check = afterRound(coach, game, true);
    expect(check?.kind).toBe("true");
    const tc = trueCount(game);
    expect(check?.accept).toContain(indexCount(tc));
    expect(check?.accept).toContain(Math.round(tc));
  });
  test("dealing past a check counts it as skipped", () => {
    const coach = createCoach();
    applySettings(coach, { enabled: true });
    afterRound(coach, settledGame(), true);
    expect(onNewRound(coach)).toBe(true);
    expect(coach.skipped).toBe(1);
  });
  test("decisions are graded against the engine's recommendation from stage 4", () => {
    const coach = createCoach();
    applySettings(coach, { enabled: true, stage: 4 });
    const game = run(stacked(["TS", "9H", "6D", "TC"]), deal(10)).state; // hard 16 vs 9
    const d = gradeDecision(coach, game, "stand");
    expect(d?.recommended).toBe("surrender");
    expect(d?.agreed).toBe(false);
    expect(coach.decisionsTotal).toBe(1);
  });
  test("peek reveals the count once per round", () => {
    const coach = createCoach();
    applySettings(coach, { enabled: true, stage: 2, assist: "less" });
    const game = settledGame();
    expect(coachView(coach, game)?.counts).toBeUndefined();
    expect(reveal(coach, game.round)).toBe(true);
    expect(reveal(coach, game.round)).toBe(false);
    expect(coachView(coach, game)?.counts?.running).toBe(game.count.running);
  });
  test("scaffolding fades with accuracy and follows the dial", () => {
    expect(effectiveLevel("auto", [])).toBe(3);
    expect(effectiveLevel("auto", [true, true, true, true, true])).toBe(1);
    expect(effectiveLevel("auto", [true, false, true, false, true])).toBe(2);
    expect(effectiveLevel("more", [true, true, true])).toBe(3);
    expect(effectiveLevel("off", [])).toBe(0);
    expect(showFor(1, 3).tags).toBe("hold");
    expect(showFor(1, 1).tags).toBe("flash");
    expect(showFor(3, 1).running).toBe(false);
    expect(showFor(4, 2).strategy).toBe("full");
    expect(showFor(5, 0)).toMatchObject({
      tags: "off",
      running: false,
      trueCount: false,
      strategy: "off",
      bet: false,
    });
  });
});
