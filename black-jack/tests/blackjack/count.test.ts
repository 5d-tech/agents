// The card count is the overlay's whole promise, so it is checked against the
// real shoe, independently of the engine's own bookkeeping: this test keeps
// its own list of every card the player has been shown (face-up deals and the
// hole-card reveal, read from the engine's events), recomputes the Hi-Lo
// running count from that list, and compares at every step of thousands of
// rounds with random legal play across many shoes.

import { describe, expect, test } from "bun:test";
import {
  type CardCode,
  hiLoTag,
} from "../../src/games/blackjack/engine/cards.ts";
import {
  applyAction,
  availableActions,
  canTakeInsurance,
  decksRemaining,
  type GameAction,
  type GameEvent,
  type GameState,
  newGame,
  trueCount,
} from "../../src/games/blackjack/engine/game.ts";
import {
  DEFAULT_RULES,
  resolveRules,
} from "../../src/games/blackjack/engine/rules.ts";
import type { PlayerAction } from "../../src/games/blackjack/engine/strategy.ts";
import type { JsonRecord } from "../../src/shared/json.ts";
import { seededRandom } from "../../src/shared/rng.ts";

const PLAYER_ACTIONS: readonly PlayerAction[] = [
  "hit",
  "stand",
  "double",
  "split",
  "surrender",
];

interface Witness {
  shoe: number;
  visible: CardCode[];
}

function observe(
  witness: Witness,
  events: GameEvent[],
  state: GameState,
): void {
  for (const event of events) {
    if (event.t === "shuffle") {
      witness.shoe = event.shoe;
      witness.visible = [];
    }
    if (
      (event.t === "deal" && !(event.to === "dealer" && event.faceDown)) ||
      event.t === "reveal"
    ) {
      // The card the engine says it showed is the card at that shoe position.
      const [shoeIndex, position] = event.id.split(".").map(Number);
      if (shoeIndex === undefined || position === undefined)
        throw new Error(`bad card id ${event.id}`);
      // A card dealt before its shoe ran dry mid-round belongs to the old shoe.
      if (shoeIndex !== witness.shoe) continue;
      if (shoeIndex === state.shoe.index)
        expect(state.shoe.cards[position]).toBe(event.card);
      witness.visible.push(event.card);
    }
  }
}

function check(witness: Witness, state: GameState): void {
  const running = witness.visible.reduce((sum, card) => sum + hiLoTag(card), 0);
  expect(state.count.running).toBe(running);
  expect(state.count.seen).toBe(witness.visible.length);
  const undealt = state.shoe.cards.length - state.shoe.position;
  expect(decksRemaining(state)).toBeCloseTo(undealt / 52, 10);
  expect(trueCount(state)).toBeCloseTo(
    running / Math.max(undealt / 52, 0.25),
    10,
  );
  // The hole card is never counted before it is shown.
  if (state.dealer.cards.length >= 2 && !state.dealer.holeRevealed) {
    const holeId = state.dealer.ids[1];
    expect(witness.visible.length).toBe(state.count.seen);
    expect(holeId).toBeDefined();
  }
}

function randomPlay(
  state: GameState,
  random: () => number,
  greedy = false,
): GameAction {
  if (greedy && state.phase === "playerTurn") {
    const can = availableActions(state);
    return {
      type: "play",
      action: can.split ? "split" : can.hit ? "hit" : "stand",
    };
  }
  if (state.phase === "insurance")
    return {
      type: "insurance",
      take: canTakeInsurance(state) && random() < 0.5,
    };
  const can = availableActions(state);
  const options = PLAYER_ACTIONS.filter((a) => can[a]);
  return {
    type: "play",
    action: options[Math.floor(random() * options.length)] ?? "stand",
  };
}

/** What a simulated session went through. */
interface Simulated {
  shoes: number;
  checks: number;
  exhausted: number;
}

function simulate(
  seed: string,
  rounds: number,
  rulesOverride: JsonRecord = {},
  greedy = false,
): Simulated {
  const rules = resolveRules({
    ...rulesOverride,
    startingBankroll: 1_000_000,
    maxBet: 100_000,
  });
  const random = seededRandom(`${seed}-play`);
  let state = newGame(seed, rules);
  const witness: Witness = { shoe: 1, visible: [] };
  state = applyAction(state, { type: "enter" }).state;
  let checks = 0;
  let exhausted = 0;
  for (let round = 0; round < rounds; round++) {
    const bet = rules.minBet * (1 + Math.floor(random() * 5));
    let t = applyAction(state, { type: "deal", bet });
    expect(t.error).toBeUndefined();
    observe(witness, t.events, t.state);
    state = t.state;
    check(witness, state);
    checks += 1;
    while (state.phase === "insurance" || state.phase === "playerTurn") {
      t = applyAction(state, randomPlay(state, random, greedy));
      exhausted += t.events.filter(
        (e) => e.t === "shuffle" && e.reason === "exhausted",
      ).length;
      expect(t.error).toBeUndefined();
      observe(witness, t.events, t.state);
      state = t.state;
      check(witness, state);
      checks += 1;
    }
    // Every round ends with the hole card shown, so the round is fully counted.
    expect(state.dealer.holeRevealed).toBe(true);
  }
  return { shoes: state.shoe.index, checks, exhausted };
}

/** Time allowed for one simulation. Each runs in well under a second alone,
 * but CI runs every workspace's tests at once on one runner, where the 3000
 * rounds took nearly 4s and sometimes passed Bun's 5s default. */
const SIMULATION_MS = 30_000;

describe("running and true count match the real shoe", () => {
  test(
    "6 decks, 3000 rounds of random play",
    () => {
      const { shoes, checks } = simulate("verify-6", 3000);
      expect(shoes).toBeGreaterThan(30);
      expect(checks).toBeGreaterThan(6000);
    },
    SIMULATION_MS,
  );
  test(
    "1 deck, deep penetration",
    () => {
      const { shoes } = simulate("verify-1", 1500, {
        decks: 1,
        penetration: 0.9,
      });
      expect(shoes).toBeGreaterThan(100);
    },
    SIMULATION_MS,
  );
  test(
    "shoes that run dry mid-round (greedy hitting and splitting)",
    () => {
      const { exhausted } = simulate(
        "verify-dry",
        1500,
        { decks: 1, penetration: 0.9 },
        true,
      );
      expect(exhausted).toBeGreaterThan(5);
    },
    SIMULATION_MS,
  );
  test(
    "8 decks, H17, no surrender",
    () => {
      simulate("verify-8", 800, {
        decks: 8,
        dealerHitsSoft17: true,
        lateSurrender: false,
      });
    },
    SIMULATION_MS,
  );
  test("a fully dealt shoe counts back to zero", () => {
    const state = newGame("zero", DEFAULT_RULES);
    expect(state.shoe.cards.reduce((sum, c) => sum + hiLoTag(c), 0)).toBe(0);
  });
});
