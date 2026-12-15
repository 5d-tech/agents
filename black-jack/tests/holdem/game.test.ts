// The hold'em game over many seeded hands, with the player choosing a
// random legal action each turn: chips are never made or lost (only
// opponents' rebuys add chips), every hand ends, the pots paid equal what
// went in, nobody bets more than they have, and the same seed and the same
// choices replay exactly. Side pots and odd chips are checked by hand.

import { describe, expect, test } from "bun:test";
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
} from "../../src/games/holdem/engine/game.ts";
import { awardPots, buildPots } from "../../src/games/holdem/engine/pots.ts";
import { DEFAULT_RULES } from "../../src/games/holdem/engine/rules.ts";
import { seededRandom } from "../../src/shared/rng.ts";

type Choice = "fold" | "check" | "call" | "raise" | "allin";

/** Plays `hands` hands with seeded random choices; checks invariants after
 * every step. Returns every event and the game. */
function play(seed: string, hands: number) {
  const game: HoldemGame = newGame(seed, DEFAULT_RULES);
  const choose = seededRandom(`${seed}#player`);
  const log: HoldemEvent[] = [];
  let bank = game.players.reduce((sum, p) => sum + p.stack, 0);
  const check = (where: string) => {
    const onTable = game.players.reduce((sum, p) => sum + p.stack, 0);
    const inPot = game.hand && !game.hand.result ? potTotal(game.hand) : 0;
    if (onTable + inPot !== bank)
      throw new Error(
        `chips changed at ${where} (seed ${seed}): ${onTable + inPot} vs ${bank}`,
      );
    for (const p of game.players)
      if (p.stack < 0) throw new Error(`negative stack (seed ${seed})`);
  };
  for (let h = 0; h < hands && game.phase !== "gameOver"; h++) {
    const events = startHand(game);
    for (const e of events) if (e.kind === "rebuy") bank += e.added;
    log.push(...events);
    check(`hand ${game.handNumber} start`);
    for (let guard = 0; game.phase === "playing"; guard++) {
      if (guard > 60)
        throw new Error(`hand ${game.handNumber} never ended (seed ${seed})`);
      const can = legal(game, YOU);
      if (!can)
        throw new Error(`no legal action on the player's turn (seed ${seed})`);
      const options: Choice[] = [];
      if (can.fold) options.push("fold");
      if (can.check) options.push("check");
      if (can.call) options.push("call", "call");
      if (can.raise) options.push("raise");
      if (choose() < 0.04) options.push("allin");
      const pick = options[Math.floor(choose() * options.length)] ?? "fold";
      const span = can.maxRaiseTo - can.minRaiseTo;
      const to = Math.min(
        can.maxRaiseTo,
        can.minRaiseTo + Math.floor((choose() * span) / 25) * 5,
      );
      expect(
        actionProblem(game, pick, pick === "raise" ? to : undefined),
      ).toBeUndefined();
      log.push(...playerAct(game, pick, pick === "raise" ? to : undefined));
      check(`hand ${game.handNumber} after ${pick}`);
    }
    const hand = game.hand;
    if (!hand?.result) throw new Error("hand without a result");
    const paid = hand.result.awards.reduce((sum, a) => sum + a.amount, 0);
    expect(paid).toBe(potTotal(hand));
    const made = hand.result.pots.reduce((sum, p) => sum + p.amount, 0);
    expect(made).toBe(potTotal(hand));
    expect(hand.board.length === 5 || hand.result.uncontested).toBe(true);
  }
  return { game, log };
}

describe("many hands", () => {
  test("chips are conserved and every hand ends, over 24 seeds", () => {
    let hands = 0;
    let showdowns = 0;
    let sidePots = 0;
    for (let i = 0; i < 24; i++) {
      const { game, log } = play(`holdem-${i}`, 20);
      hands += game.stats.hands;
      showdowns += log.filter((e) => e.kind === "showdown").length;
      sidePots += log.filter((e) => e.kind === "award" && e.pot > 0).length;
    }
    expect(hands).toBeGreaterThan(150);
    expect(showdowns).toBeGreaterThan(30);
    expect(sidePots).toBeGreaterThan(0);
  }, 60_000);

  test("the same seed and the same choices replay exactly", () => {
    const a = play("replay", 8);
    const b = play("replay", 8);
    expect(JSON.stringify(b.log)).toBe(JSON.stringify(a.log));
    expect(b.game.players.map((p) => p.stack)).toEqual(
      a.game.players.map((p) => p.stack),
    );
  });
});

describe("pots", () => {
  test("three all-ins make a main pot and two side pots", () => {
    // Seat 0 all in for 100, seat 1 for 300, seat 2 covers with 500, seat 3 folded after 50.
    const pots = buildPots([100, 300, 500, 50], [false, false, false, true]);
    expect(pots).toEqual([
      { amount: 350, eligible: [0, 1, 2] },
      { amount: 400, eligible: [1, 2] },
      { amount: 200, eligible: [2] },
    ]);
    // Seat 0 has the best hand, then seat 2.
    const awards = awardPots(pots, [9, 1, 5, undefined], 3);
    expect(awards).toEqual([
      { seat: 0, amount: 350, pot: 0 },
      { seat: 2, amount: 400, pot: 1 },
      { seat: 2, amount: 200, pot: 2 },
    ]);
  });

  test("a split pot gives the odd chip to the first winner left of the button", () => {
    const pots = buildPots([25, 25, 25], [false, false, false]);
    expect(awardPots([{ amount: 75, eligible: [0, 1] }], [7, 7, 1], 0)).toEqual(
      [
        { seat: 1, amount: 38, pot: 0 },
        { seat: 0, amount: 37, pot: 0 },
      ],
    );
    expect(pots).toEqual([{ amount: 75, eligible: [0, 1, 2] }]);
  });
});

describe("betting rules", () => {
  test("blinds go in, the player can't fold when checking is free, and a raise has a minimum", () => {
    for (let i = 0; i < 30; i++) {
      const game = newGame(`rules-${i}`, DEFAULT_RULES);
      startHand(game);
      const hand = game.hand;
      if (!hand) throw new Error("no hand");
      const blinds = hand.seats.reduce((sum, s) => sum + s.total, 0);
      expect(blinds).toBeGreaterThanOrEqual(15);
      const can = legal(game, YOU);
      if (!can) continue;
      if (can.check)
        expect(actionProblem(game, "fold", undefined)).toBe("check-instead");
      if (can.raise && can.minRaiseTo < can.maxRaiseTo) {
        expect(actionProblem(game, "raise", can.minRaiseTo - 5)).toBe(
          "raise-too-small",
        );
        expect(actionProblem(game, "raise", can.minRaiseTo)).toBeUndefined();
      }
    }
  });
});
