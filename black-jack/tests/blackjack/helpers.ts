// Test helpers: a game with a stacked shoe, so a test can say exactly which
// cards come out and in what order.

import {
  type CardCode,
  isCardCode,
} from "../../src/games/blackjack/engine/cards.ts";
import {
  applyAction,
  type GameAction,
  type GameState,
  newGame,
  type Transition,
} from "../../src/games/blackjack/engine/game.ts";
import {
  DEFAULT_RULES,
  type Rules,
} from "../../src/games/blackjack/engine/rules.ts";

/** A game in the betting phase whose next cards are `cards` (after the burn).
 * Deal order is player, dealer up, player, dealer hole. */
export function stacked(
  cards: CardCode[],
  rules: Partial<Rules> = {},
): GameState {
  const state = newGame("test-seed", { ...DEFAULT_RULES, ...rules });
  const filler = state.shoe.cards.slice();
  state.shoe.cards = [
    ...filler.slice(0, state.shoe.position),
    ...cards,
    ...filler,
  ];
  state.phase = "betting";
  return state;
}

export function run(state: GameState, ...actions: GameAction[]): Transition {
  let current: Transition = { state, events: [] };
  const all = [];
  for (const action of actions) {
    current = applyAction(current.state, action);
    if (current.error)
      throw new Error(
        `action ${JSON.stringify(action)} failed: ${current.error}`,
      );
    all.push(...current.events);
  }
  return { state: current.state, events: all };
}

export const deal = (bet = 10): GameAction => ({ type: "deal", bet });
export const hit: GameAction = { type: "play", action: "hit" };
export const stand: GameAction = { type: "play", action: "stand" };
export const double: GameAction = { type: "play", action: "double" };
export const split: GameAction = { type: "play", action: "split" };
export const surrender: GameAction = { type: "play", action: "surrender" };

/** A card code written in a test ("AS", "TH"); a typo fails the test. */
export function card(code: string): CardCode {
  if (!isCardCode(code)) throw new Error(`not a card code: ${code}`);
  return code;
}
