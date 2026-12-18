// The 7-card evaluator against an independent witness: a plain 5-card
// ranker written here from the rules, applied to all 21 five-card picks of
// each 7-card hand. Over thousands of seeded random pairs of hands, both
// must order the two hands the same way and name the same category.

import { describe, expect, test } from "bun:test";
import {
  CATEGORIES,
  evaluate,
} from "../../src/games/holdem/engine/evaluate.ts";
import {
  type CardCode,
  isCardCode,
  rankOf,
  standardDeck,
  suitOf,
} from "../../src/shared/cards.ts";
import { seededRandom, shuffleInPlace } from "../../src/shared/rng.ts";

const VALUE = "23456789TJQKA";
const v = (c: CardCode) => VALUE.indexOf(rankOf(c)) + 2;

/** [category index, tiebreak ranks...] for exactly five cards. */
function rank5(cards: CardCode[]): number[] {
  const ranks = cards.map(v).sort((a, b) => b - a);
  const flush = new Set(cards.map(suitOf)).size === 1;
  const distinct = [...new Set(ranks)];
  let straight = 0;
  if (distinct.length === 5) {
    if (ranks[0] === (ranks[4] ?? 0) + 4) straight = ranks[0] ?? 0;
    if (ranks.join() === "14,5,4,3,2") straight = 5;
  }
  const count = new Map<number, number>();
  for (const r of ranks) count.set(r, (count.get(r) ?? 0) + 1);
  const byCount = [...count.entries()].sort(
    (a, b) => b[1] - a[1] || b[0] - a[0],
  );
  const groupSizes = byCount.map(([, n]) => n).join("");
  const order = byCount.map(([r]) => r);
  if (straight && flush) return [8, straight];
  if (groupSizes === "41") return [7, ...order];
  if (groupSizes === "32") return [6, ...order];
  if (flush) return [5, ...ranks];
  if (straight) return [4, straight];
  if (groupSizes === "311") return [3, ...order];
  if (groupSizes === "221") return [2, ...order];
  if (groupSizes === "2111") return [1, ...order];
  return [0, ...ranks];
}

function compareLists(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

function best7(cards: CardCode[]): number[] {
  let best: number[] = [-1];
  for (let a = 0; a < 7; a++)
    for (let b = a + 1; b < 7; b++) {
      const five = cards.filter((_, i) => i !== a && i !== b);
      const r = rank5(five);
      if (compareLists(r, best) > 0) best = r;
    }
  return best;
}

describe("the 7-card evaluator", () => {
  // 5,000 pairs by default keeps CI quick; HOLDEM_EVAL_PAIRS=20000 for a deeper run.
  const pairs = Number(process.env.HOLDEM_EVAL_PAIRS ?? 5_000);
  test(`orders ${pairs} random pairs of hands like the brute-force witness`, () => {
    const seed = process.env.HOLDEM_EVAL_SEED ?? "evaluator";
    const random = seededRandom(seed);
    for (let i = 0; i < pairs; i++) {
      const deck = shuffleInPlace(standardDeck(), random);
      const a = deck.slice(0, 7);
      const b = deck.slice(7, 14);
      const wa = best7(a);
      const wb = best7(b);
      const ea = evaluate(a);
      const eb = evaluate(b);
      const want = compareLists(wa, wb);
      const got = Math.sign(ea.score - eb.score);
      if (got !== want || CATEGORIES[wa[0] ?? 0] !== ea.category)
        throw new Error(
          `mismatch at ${i} (HOLDEM_EVAL_SEED=${seed}): ${a.join(" ")} vs ${b.join(" ")}`,
        );
      expect(rank5(ea.best)).toEqual(wa);
    }
  }, 60_000);

  test("named hands", () => {
    const hand = (s: string) => s.split(" ").filter(isCardCode);
    expect(evaluate(hand("AS KS QS JS TS 2H 3D")).name).toBe("Royal flush");
    expect(evaluate(hand("AS 2D 3C 4H 5S KD KC")).name).toBe(
      "Straight, five high",
    );
    expect(evaluate(hand("5S 5D 5C 3H 3S 3D 2C")).name).toBe(
      "Full house, fives full of threes",
    );
    expect(evaluate(hand("KS KD 7C 7H 2S 2D AC")).name).toBe(
      "Two pair, kings and sevens",
    );
    expect(evaluate(hand("9S 9D 4C 7H JS 2D AC")).name).toBe("Pair of nines");
    expect(evaluate(hand("AH 9H 4H 7H JH 2D 2C")).name).toBe("Flush, ace high");
  });

  test("the board plays: equal hands score equal", () => {
    const board = "AS KD QC JH TS".split(" ").filter(isCardCode);
    const a = evaluate([...board, "2C", "3D"]);
    const b = evaluate([...board, "4C", "5D"]);
    expect(a.score).toBe(b.score);
  });
});
