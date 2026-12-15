import { describe, expect, test } from "bun:test";
import {
  hiLoTag,
  standardDeck,
} from "../../src/games/blackjack/engine/cards.ts";
import {
  applyAction,
  availableActions,
  buildShoe,
  cutCardReached,
  newGame,
} from "../../src/games/blackjack/engine/game.ts";
import {
  dealerShouldHit,
  handValue,
  isNatural,
  isPair,
} from "../../src/games/blackjack/engine/hand.ts";
import {
  DEFAULT_RULES,
  resolveRules,
} from "../../src/games/blackjack/engine/rules.ts";
import {
  card,
  deal,
  double,
  hit,
  run,
  split,
  stacked,
  stand,
  surrender,
} from "./helpers.ts";

describe("hand valuation", () => {
  test("hard totals", () => {
    expect(handValue(["TS", "7H"])).toEqual({
      total: 17,
      soft: false,
      bust: false,
    });
    expect(handValue(["KS", "QH", "2D"])).toEqual({
      total: 22,
      soft: false,
      bust: true,
    });
  });
  test("soft totals and aces", () => {
    expect(handValue(["AS", "6H"])).toEqual({
      total: 17,
      soft: true,
      bust: false,
    });
    expect(handValue(["AS", "6H", "TD"])).toEqual({
      total: 17,
      soft: false,
      bust: false,
    });
    expect(handValue(["AS", "AH"])).toEqual({
      total: 12,
      soft: true,
      bust: false,
    });
    expect(handValue(["AS", "AH", "9D"])).toEqual({
      total: 21,
      soft: true,
      bust: false,
    });
    expect(handValue(["AS", "AH", "AD", "AC"])).toEqual({
      total: 14,
      soft: true,
      bust: false,
    });
    expect(handValue(["AS", "5H", "5D", "TC"])).toEqual({
      total: 21,
      soft: false,
      bust: false,
    });
  });
  test("blackjack detection", () => {
    expect(isNatural(["AS", "KH"])).toBe(true);
    expect(isNatural(["TS", "AH"])).toBe(true);
    expect(isNatural(["7S", "7H", "7D"])).toBe(false);
    expect(isNatural(["AS", "9H"])).toBe(false);
  });
  test("pairs by value", () => {
    expect(isPair(["8S", "8H"])).toBe(true);
    expect(isPair(["KS", "TH"])).toBe(true);
    expect(isPair(["AS", "AH"])).toBe(true);
    expect(isPair(["9S", "8H"])).toBe(false);
  });
  test("dealer drawing rules", () => {
    expect(dealerShouldHit(["TS", "6H"], false)).toBe(true);
    expect(dealerShouldHit(["TS", "7H"], false)).toBe(false);
    expect(dealerShouldHit(["AS", "6H"], false)).toBe(false);
    expect(dealerShouldHit(["AS", "6H"], true)).toBe(true);
    expect(dealerShouldHit(["AS", "6H", "TD"], true)).toBe(false);
  });
});

describe("Hi-Lo tags", () => {
  test("each rank", () => {
    expect(["2S", "3S", "4S", "5S", "6S"].map((c) => hiLoTag(card(c)))).toEqual(
      [1, 1, 1, 1, 1],
    );
    expect(["7S", "8S", "9S"].map((c) => hiLoTag(card(c)))).toEqual([0, 0, 0]);
    expect(["TS", "JS", "QS", "KS", "AS"].map((c) => hiLoTag(card(c)))).toEqual(
      [-1, -1, -1, -1, -1],
    );
  });
  test("a full deck is balanced", () => {
    expect(standardDeck().reduce((sum, c) => sum + hiLoTag(c), 0)).toBe(0);
  });
});

describe("shoe", () => {
  test("is deterministic per seed and shoe index", () => {
    const a = buildShoe("abc", 1, DEFAULT_RULES);
    const b = buildShoe("abc", 1, DEFAULT_RULES);
    const c = buildShoe("abc", 2, DEFAULT_RULES);
    expect(a.cards).toEqual(b.cards);
    expect(a.cards).not.toEqual(c.cards);
  });
  test("holds every card of every deck once", () => {
    const shoe = buildShoe("x", 1, DEFAULT_RULES);
    expect(shoe.cards.length).toBe(312);
    const counts = new Map<string, number>();
    for (const c of shoe.cards) counts.set(c, (counts.get(c) ?? 0) + 1);
    expect(counts.size).toBe(52);
    for (const n of counts.values()) expect(n).toBe(6);
  });
  test("cut card at the penetration", () => {
    expect(buildShoe("x", 1, DEFAULT_RULES).cutAt).toBe(234);
    expect(
      buildShoe("x", 1, resolveRules({ decks: 2, penetration: 0.5 })).cutAt,
    ).toBe(52);
  });
  test("reshuffles at the next round after the cut card", () => {
    let state = newGame("cut", DEFAULT_RULES);
    state = applyAction(state, { type: "enter" }).state;
    let shuffles = 0;
    let rounds = 0;
    while (shuffles === 0 && rounds < 200) {
      const before = state;
      const t = applyAction(state, { type: "deal", bet: 10 });
      shuffles += t.events.filter((e) => e.t === "shuffle").length;
      if (shuffles > 0) {
        // The shuffle happens only when the previous round ended past the cut.
        expect(cutCardReached(before)).toBe(true);
        expect(t.state.shoe.index).toBe(2);
        expect(t.state.count.running).toBe(t.state.count.roundNet);
        break;
      }
      state = t.state;
      while (state.phase === "playerTurn" || state.phase === "insurance") {
        state = applyAction(
          state,
          state.phase === "insurance"
            ? { type: "insurance", take: false }
            : { type: "play", action: "stand" },
        ).state;
      }
      rounds += 1;
    }
    expect(shuffles).toBe(1);
  });
});

describe("rounds and payouts", () => {
  test("player blackjack pays 3:2 and settles at once", () => {
    const { state, events } = run(stacked(["AS", "9H", "KD", "7C"]), deal(10));
    expect(state.phase).toBe("settled");
    expect(state.result?.hands[0]?.outcome).toBe("blackjack");
    expect(state.result?.net).toBe(15);
    expect(state.bankroll).toBe(1015);
    expect(events.some((e) => e.t === "reveal")).toBe(true);
  });
  test("blackjack vs dealer blackjack pushes", () => {
    // Dealer shows a ten (no insurance) and has an ace in the hole.
    const { state } = run(stacked(["AS", "KH", "QD", "AC"]), deal(10));
    expect(state.result?.hands[0]?.outcome).toBe("push");
    expect(state.bankroll).toBe(1000);
  });
  test("dealer blackjack on a ten up: peek ends the round, player loses only the bet", () => {
    const { state, events } = run(stacked(["9S", "KH", "9D", "AC"]), deal(20));
    expect(events.find((e) => e.t === "peek")).toEqual({
      t: "peek",
      dealerBlackjack: true,
    });
    expect(state.result?.hands[0]?.outcome).toBe("lose");
    expect(state.bankroll).toBe(980);
  });
  test("stand and win; push; lose", () => {
    expect(
      run(stacked(["TS", "9H", "TD", "8C"]), deal(10), stand).state.bankroll,
    ).toBe(1010);
    expect(
      run(stacked(["TS", "9H", "8D", "TC"]), deal(10), stand).state.bankroll,
    ).toBe(990);
    expect(
      run(stacked(["TS", "9H", "9D", "TC"]), deal(10), stand).state.result
        ?.hands[0]?.outcome,
    ).toBe("push");
  });
  test("bust loses even if the dealer busts later; dealer does not draw", () => {
    const { state, events } = run(
      stacked(["TS", "6H", "6D", "TC", "KD"]),
      deal(10),
      hit,
    );
    expect(state.result?.hands[0]?.outcome).toBe("bust");
    expect(events.find((e) => e.t === "dealerDone")).toMatchObject({
      drew: 0,
      total: 16,
    });
    expect(state.bankroll).toBe(990);
  });
  test("dealer draws to 17 and busts", () => {
    const { state } = run(
      stacked(["TS", "6H", "8D", "TC", "6D"]),
      deal(10),
      stand,
    );
    expect(state.dealer.cards).toEqual(["6H", "TC", "6D"]);
    expect(state.result?.dealerBust).toBe(true);
    expect(state.bankroll).toBe(1010);
  });
  test("dealer stands on soft 17 (S17) and hits it under H17", () => {
    const s17 = run(
      stacked(["TS", "6C", "8D", "AH", "4D"]),
      deal(10),
      stand,
    ).state;
    expect(s17.dealer.cards.length).toBe(2);
    expect(s17.result?.hands[0]?.outcome).toBe("win");
    const h17 = run(
      stacked(["TS", "6C", "8D", "AH", "4D"], { dealerHitsSoft17: true }),
      deal(10),
      stand,
    ).state;
    expect(h17.dealer.cards).toEqual(["6C", "AH", "4D"]);
    expect(h17.result?.hands[0]?.outcome).toBe("lose");
  });
  test("double: one card, double stake", () => {
    const { state } = run(
      stacked(["6S", "9H", "5D", "TC", "TD", "8S"]),
      deal(10),
      double,
    );
    expect(state.hands[0]?.cards).toEqual(["6S", "5D", "TD"]);
    expect(state.hands[0]?.bet).toBe(20);
    // Dealer 19 vs player 21: win 20.
    expect(state.bankroll).toBe(1020);
  });
  test("double not allowed after three cards", () => {
    const t = run(stacked(["2S", "9H", "3D", "TC", "4D"]), deal(10), hit);
    expect(availableActions(t.state).double).toBe(false);
    expect(applyAction(t.state, { type: "play", action: "double" }).error).toBe(
      "not-allowed",
    );
  });
  test("split: two hands, each played, double after split", () => {
    // P 8, D 6, P 8, D T | hand0 gets 3 -> 11, double gets T -> 21 | hand1 gets 2 -> 10, stand | dealer 16 draws 9 -> 25 bust
    const { state, events } = run(
      stacked(["8S", "6H", "8D", "TC", "3D", "TS", "2C", "9H"]),
      deal(10),
      split,
      double,
      stand,
    );
    expect(state.hands.length).toBe(2);
    expect(state.hands[0]?.cards).toEqual(["8S", "3D", "TS"]);
    expect(state.hands[0]?.bet).toBe(20);
    expect(state.hands[1]?.cards).toEqual(["8D", "2C"]);
    expect(events.filter((e) => e.t === "split").length).toBe(1);
    expect(state.result?.dealerBust).toBe(true);
    expect(state.result?.net).toBe(30);
    expect(state.bankroll).toBe(1030);
  });
  test("split aces get one card each; 21 after split is not blackjack", () => {
    const { state } = run(
      stacked(["AS", "7H", "AD", "TC", "KD", "9S"]),
      deal(10),
      split,
    );
    expect(state.phase).toBe("settled");
    expect(state.hands.map((h) => h.cards)).toEqual([
      ["AS", "KD"],
      ["AD", "9S"],
    ]);
    expect(state.result?.hands.map((h) => h.outcome)).toEqual(["win", "win"]);
    expect(state.result?.net).toBe(20);
  });
  test("resplit up to four hands, never more", () => {
    const t = run(
      stacked(["8S", "6H", "8D", "TC", "8H", "8C", "8C"]),
      deal(10),
      split,
      split,
      split,
    );
    expect(t.state.hands.length).toBe(4);
    expect(availableActions(t.state).split).toBe(false);
  });
  test("late surrender returns half", () => {
    const { state } = run(
      stacked(["TS", "9H", "6D", "TC"]),
      deal(20),
      surrender,
    );
    expect(state.result?.hands[0]?.outcome).toBe("surrender");
    expect(state.bankroll).toBe(990);
  });
  test("insurance: offered on ace, pays 2:1 on dealer blackjack", () => {
    const t1 = run(stacked(["TS", "AH", "9D", "KC"]), deal(20));
    expect(t1.state.phase).toBe("insurance");
    const t2 = applyAction(t1.state, { type: "insurance", take: true });
    expect(t2.state.result?.dealerBlackjack).toBe(true);
    expect(t2.state.result?.insurance).toEqual({
      amount: 10,
      won: true,
      payout: 30,
    });
    expect(t2.state.bankroll).toBe(1000);
  });
  test("insurance lost, play continues", () => {
    const t1 = run(stacked(["TS", "AH", "9D", "7C"]), deal(20));
    const t2 = applyAction(t1.state, { type: "insurance", take: true });
    expect(t2.state.phase).toBe("playerTurn");
    const t3 = applyAction(t2.state, { type: "play", action: "stand" });
    expect(t3.state.result?.insurance?.won).toBe(false);
    expect(t3.state.result?.net).toBe(10); // 19 vs 18: +20, insurance -10
  });
  test("invalid bets are refused without changing state", () => {
    const state = stacked([]);
    expect(applyAction(state, { type: "deal", bet: 7 }).error).toBe(
      "invalid-bet",
    );
    expect(applyAction(state, { type: "deal", bet: 5 }).error).toBe(
      "invalid-bet",
    );
    expect(applyAction(state, { type: "deal", bet: 2000 }).error).toBe(
      "invalid-bet",
    );
    expect(applyAction(state, { type: "play", action: "hit" }).error).toBe(
      "wrong-phase",
    );
  });
  test("game over when the bankroll is below the minimum", () => {
    const { state } = run(
      stacked(["TS", "9H", "6D", "TC"], { startingBankroll: 15 }),
      deal(15),
      stand,
    );
    expect(state.phase).toBe("gameOver");
  });
});
