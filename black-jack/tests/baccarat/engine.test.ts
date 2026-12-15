// The baccarat engine against an independent witness: the printed Punto
// Banco tableau, typed in here by hand, and a replay of every coup of many
// seeded shoes checked card by card. Also the pay table, chip conservation,
// bet checks, reshuffles at the cut card, and determinism by seed.

import { describe, expect, test } from "bun:test";
import {
  baccaratValue,
  bankerDraws,
  handTotal,
  playCoup,
} from "../../src/games/baccarat/engine/coup.ts";
import {
  type Bets,
  betProblem,
  deal,
  newGame,
  noBets,
  settle,
} from "../../src/games/baccarat/engine/game.ts";
import { DEFAULT_RULES } from "../../src/games/baccarat/engine/rules.ts";
import type { CardCode } from "../../src/shared/cards.ts";

/** The printed tableau: row = Banker total 0–7, column = Player's third card
 * value 0–9. D draws, S stands. */
const TABLEAU = [
  "DDDDDDDDDD",
  "DDDDDDDDDD",
  "DDDDDDDDDD",
  "DDDDDDDDSD",
  "SSDDDDDDSS",
  "SSSSDDDDSS",
  "SSSSSSDDSS",
  "SSSSSSSSSS",
];

const SEEDS = Array.from({ length: 40 }, (_, i) => `witness-${i}`);

describe("the tableau", () => {
  test("every Banker total against every Player third card", () => {
    for (let banker = 0; banker <= 7; banker++)
      for (let third = 0; third <= 9; third++)
        expect({ banker, third, draws: bankerDraws(banker, third) }).toEqual({
          banker,
          third,
          draws: TABLEAU[banker]?.[third] === "D",
        });
  });
  test("when the Player stands, the Banker draws on 0-5 only", () => {
    for (let banker = 0; banker <= 7; banker++)
      expect(bankerDraws(banker, undefined)).toBe(banker <= 5);
  });
});

/** Checks one coup against the rules, from its cards alone. */
function witness(
  dealt: { card: CardCode; side: string }[],
): string | undefined {
  const order = dealt
    .slice(0, 4)
    .map((d) => d.side)
    .join(",");
  if (order !== "player,banker,player,banker") return `order ${order}`;
  const player = dealt.filter((d) => d.side === "player").map((d) => d.card);
  const banker = dealt.filter((d) => d.side === "banker").map((d) => d.card);
  const sum = (cards: CardCode[]) =>
    cards.reduce((s, c) => s + baccaratValue(c), 0) % 10;
  const p2 = sum(player.slice(0, 2));
  const b2 = sum(banker.slice(0, 2));
  const natural = p2 >= 8 || b2 >= 8;
  if (natural) return dealt.length === 4 ? undefined : "drew after a natural";
  const playerDrew = player.length === 3;
  if (playerDrew !== p2 <= 5) return `player ${p2} drew=${playerDrew}`;
  const third = player[2];
  const bankerShould = playerDrew
    ? TABLEAU[b2]?.[baccaratValue(third ?? "TS")] === "D"
    : b2 <= 5;
  if ((banker.length === 3) !== bankerShould) return `banker ${b2} wrong`;
  return undefined;
}

describe("coups from real shoes", () => {
  test("every coup of 40 shoes follows the rules and totals add up", () => {
    let coups = 0;
    for (const seed of SEEDS) {
      const game = newGame(seed, DEFAULT_RULES);
      const startShoe = game.shoe.index;
      while (game.shoe.index === startShoe && game.phase === "betting") {
        const bankroll = game.bankroll;
        game.bankroll = 1_000_000;
        deal(game, { ...noBets(), player: 10 });
        game.bankroll = bankroll;
        const record = game.last;
        if (!record) throw new Error("no coup recorded");
        if (record.shoe !== startShoe) break;
        const { coup } = record;
        expect(witness(coup.dealt)).toBeUndefined();
        expect(coup.playerTotal).toBe(handTotal(coup.player));
        expect(coup.bankerTotal).toBe(handTotal(coup.banker));
        const expected =
          coup.playerTotal === coup.bankerTotal
            ? "tie"
            : coup.playerTotal > coup.bankerTotal
              ? "player"
              : "banker";
        expect(coup.winner).toBe(expected);
        coups += 1;
      }
    }
    expect(coups).toBeGreaterThan(2000);
  });

  test("the same seed deals the same coups", () => {
    const run = () => {
      const game = newGame("same", DEFAULT_RULES);
      const out: string[] = [];
      for (let i = 0; i < 30; i++) {
        deal(game, { ...noBets(), banker: 10 });
        out.push(game.last?.coup.dealt.map((d) => d.card).join("") ?? "");
      }
      return out;
    };
    expect(run()).toEqual(run());
  });

  test("the shoe reshuffles after the cut card, and the bead road resets", () => {
    const game = newGame("cut", DEFAULT_RULES);
    game.bankroll = 1_000_000;
    let reshuffled = false;
    for (let i = 0; i < 120 && !reshuffled; i++) {
      const before = game.shoe;
      const cutPassed = before.position >= before.cutAt;
      const events = deal(game, { ...noBets(), player: 10 });
      if (cutPassed) {
        expect(events[0]).toEqual({ kind: "shuffle", shoe: before.index + 1 });
        expect(game.beads.length).toBe(1);
        reshuffled = true;
      } else expect(events.some((e) => e.kind === "shuffle")).toBe(false);
    }
    expect(reshuffled).toBe(true);
  });
});

describe("pay table and chips", () => {
  const coup = (player: CardCode[], banker: CardCode[]) => {
    const cards = [
      player[0],
      banker[0],
      player[1],
      banker[1],
      ...player.slice(2),
      ...banker.slice(2),
    ];
    let i = 0;
    return playCoup(() => {
      const card = cards[i] ?? "TS";
      i += 1;
      return { card, id: String(i) };
    });
  };
  const all: Bets = {
    player: 10,
    banker: 20,
    tie: 10,
    playerPair: 5,
    bankerPair: 5,
  };

  test("Banker win pays 0.95 and loses the rest", () => {
    const c = coup(["2S", "3H"], ["9S", "TH"]); // natural 9 for Banker
    expect(c.winner).toBe("banker");
    const nets = settle(c, all, DEFAULT_RULES).map((r) => [r.spot, r.net]);
    expect(nets).toEqual([
      ["player", -10],
      ["banker", 19],
      ["tie", -10],
      ["playerPair", -5],
      ["bankerPair", -5],
    ]);
  });

  test("a tie pays 8:1 and pushes Player and Banker; pairs pay 11:1", () => {
    const c = coup(["4S", "4H"], ["8S", "TH"]); // 8 v 8, Player pair
    expect(c.winner).toBe("tie");
    const nets = settle(c, all, DEFAULT_RULES).map((r) => [
      r.spot,
      r.outcome,
      r.net,
    ]);
    expect(nets).toEqual([
      ["player", "push", 0],
      ["banker", "push", 0],
      ["tie", "win", 80],
      ["playerPair", "win", 55],
      ["bankerPair", "lose", -5],
    ]);
  });

  test("the bankroll moves by exactly the coup's net, every coup", () => {
    const game = newGame("chips", DEFAULT_RULES);
    for (let i = 0; i < 300 && game.phase === "betting"; i++) {
      const before = game.bankroll;
      const bets = { ...noBets(), banker: 10, tie: i % 7 === 0 ? 10 : 0 };
      if (betProblem(game, bets)) break;
      deal(game, bets);
      const record = game.last;
      expect(record?.net).toBe(
        Math.round(
          (record?.results.reduce((s, r) => s + r.net, 0) ?? 0) * 100,
        ) / 100,
      );
      expect(game.bankroll).toBeCloseTo(before + (record?.net ?? 0), 6);
    }
  });

  test("bets the table refuses", () => {
    const game = newGame("bets", DEFAULT_RULES);
    expect(betProblem(game, noBets())).toBe("no-bet");
    expect(betProblem(game, { ...noBets(), player: 5 })).toBe("bet-range");
    expect(betProblem(game, { ...noBets(), player: 12 })).toBe("bet-unit");
    expect(betProblem(game, { ...noBets(), player: 600, banker: 600 })).toBe(
      "over-bankroll",
    );
    expect(betProblem(game, { ...noBets(), playerPair: 5 })).toBeUndefined();
    expect(betProblem(game, { ...noBets(), banker: -10 })).toBe("bet-range");
    expect(betProblem(game, { ...noBets(), player: 20, banker: -10 })).toBe(
      "bet-range",
    );
  });
});
