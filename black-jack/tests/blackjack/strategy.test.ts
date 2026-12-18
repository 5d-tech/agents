import { describe, expect, test } from "bun:test";
import {
  DEFAULT_RULES,
  resolveRules,
} from "../../src/games/blackjack/engine/rules.ts";
import {
  type AvailableActions,
  basicStrategy,
  betUnitsFor,
  recommend,
  shouldInsure,
  suggestedBet,
} from "../../src/games/blackjack/engine/strategy.ts";
import { card } from "./helpers.ts";

const all: AvailableActions = {
  hit: true,
  stand: true,
  double: true,
  split: true,
  surrender: true,
};
const noSurrender = { ...all, surrender: false };
const bs = (cards: string[], up: string, can = all, rules = DEFAULT_RULES) =>
  basicStrategy(cards.map(card), card(up), can, rules);

describe("basic strategy (S17, DAS, late surrender, 6 decks)", () => {
  test("hard totals", () => {
    expect(bs(["TS", "6H"], "7C")).toBe("hit");
    expect(bs(["TS", "6H"], "6C")).toBe("stand");
    expect(bs(["TS", "6H"], "TC")).toBe("surrender");
    expect(bs(["TS", "6H"], "TC", noSurrender)).toBe("hit");
    expect(bs(["TS", "2H"], "3C")).toBe("hit");
    expect(bs(["TS", "2H"], "4C")).toBe("stand");
    expect(bs(["6S", "5H"], "TC")).toBe("double");
    expect(bs(["6S", "5H"], "AC")).toBe("hit");
    expect(bs(["5S", "4H"], "2C")).toBe("hit");
    expect(bs(["5S", "4H"], "3C")).toBe("double");
    expect(bs(["TS", "7H"], "AC")).toBe("stand");
  });
  test("soft totals", () => {
    expect(bs(["AS", "7H"], "2C")).toBe("stand");
    expect(bs(["AS", "7H"], "6C")).toBe("double");
    expect(bs(["AS", "7H"], "9C")).toBe("hit");
    expect(bs(["AS", "7H"], "6C", { ...all, double: false })).toBe("stand");
    expect(bs(["AS", "6H"], "3C")).toBe("double");
    expect(bs(["AS", "2H"], "4C")).toBe("hit");
  });
  test("pairs", () => {
    expect(bs(["AS", "AH"], "TC")).toBe("split");
    expect(bs(["8S", "8H"], "AC")).toBe("split");
    expect(bs(["TS", "KH"], "6C")).toBe("stand");
    expect(bs(["9S", "9H"], "7C")).toBe("stand");
    expect(bs(["9S", "9H"], "8C")).toBe("split");
    expect(bs(["5S", "5H"], "9C")).toBe("double");
    expect(bs(["2S", "2H"], "3C")).toBe("split");
    expect(
      bs(["2S", "2H"], "3C", all, resolveRules({ doubleAfterSplit: false })),
    ).toBe("hit");
    expect(bs(["8S", "8H"], "TC", { ...all, split: false })).toBe("surrender");
  });
  test("H17 changes", () => {
    const h17 = resolveRules({ dealerHitsSoft17: true });
    expect(bs(["6S", "5H"], "AC", all, h17)).toBe("double");
    expect(bs(["TS", "7H"], "AC", all, h17)).toBe("surrender");
    expect(bs(["AS", "8H"], "6C", all, h17)).toBe("double");
  });
});

describe("deviations", () => {
  const rec = (cards: string[], up: string, tc: number, can = all) =>
    recommend(cards.map(card), card(up), can, DEFAULT_RULES, tc, true);
  test("16 vs 10 stands at 0+ only when surrender is gone", () => {
    expect(rec(["TS", "6H"], "TC", 1).action).toBe("surrender");
    expect(rec(["TS", "3H", "3D"], "TC", 0.4, noSurrender).action).toBe(
      "stand",
    );
    expect(rec(["TS", "3H", "3D"], "TC", -0.4, noSurrender).action).toBe(
      "stand",
    );
    expect(rec(["TS", "3H", "3D"], "TC", -1.2, noSurrender).action).toBe("hit");
  });
  test("12 vs 3 stands at +2", () => {
    expect(rec(["TS", "2H"], "3C", 2.9).deviation?.id).toBe("12v3");
    expect(rec(["TS", "2H"], "3C", 1.9).action).toBe("hit");
  });
  test("tens split vs 6 at +4", () => {
    expect(rec(["TS", "KH"], "6C", 4.2).action).toBe("split");
    expect(rec(["TS", "KH"], "6C", 3.9).action).toBe("stand");
  });
  test("11 vs ace doubles at +1", () => {
    expect(rec(["6S", "5H"], "AC", 1).action).toBe("double");
    expect(rec(["6S", "5H"], "AC", 0.5).action).toBe("hit");
  });
  test("negative counts: 12 vs 4 hits below 0", () => {
    expect(rec(["TS", "2H"], "4C", -0.5).action).toBe("stand"); // truncates to 0
    expect(rec(["TS", "2H"], "4C", -1.1).action).toBe("hit");
  });
  test("no deviations when not asked", () => {
    expect(
      recommend(["TS", "2H"], "3C", all, DEFAULT_RULES, 5, false).action,
    ).toBe("hit");
  });
  test("insurance at +3", () => {
    expect(shouldInsure(2.99)).toBe(false);
    expect(shouldInsure(3)).toBe(true);
  });
});

describe("bet ramp", () => {
  test("units = TC − 1, 1..8", () => {
    expect(betUnitsFor(-3)).toBe(1);
    expect(betUnitsFor(1.8)).toBe(1);
    expect(betUnitsFor(3.2)).toBe(2);
    expect(betUnitsFor(12)).toBe(8);
  });
  test("amount respects the bankroll", () => {
    expect(suggestedBet(5, DEFAULT_RULES, 1000)).toEqual({
      units: 4,
      amount: 40,
    });
    expect(suggestedBet(5, DEFAULT_RULES, 25)).toEqual({
      units: 4,
      amount: 25,
    });
    expect(suggestedBet(5, DEFAULT_RULES, 5)).toEqual({ units: 4, amount: 0 });
  });
});
