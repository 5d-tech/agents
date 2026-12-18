// The house rules of this hold'em table, printed for the model from the
// rules in play and from the engine's own lists. It is always in the
// model's context while the player sits here, so it answers from this
// table's rules, never from what it remembers about poker elsewhere.

import { REGULARS } from "./engine/bots.ts";
import { CATEGORIES } from "./engine/evaluate.ts";
import type { HoldemRules } from "./engine/rules.ts";

export function holdemSheet(rules: HoldemRules): string {
  const ranking = [...CATEGORIES].reverse().join(" > ");
  return [
    `Game: No-limit Texas Hold'em ring game, ${rules.seats} seats: the player (seat "You", bottom right) and ${rules.seats - 1} engine opponents. Play money. The engine deals, runs the betting and settles every hand; the opponents' decisions are engine code, never the model.`,
    `Blinds: ${rules.smallBlind} and ${rules.bigBlind}. No antes. The button moves one seat clockwise each hand; the small blind is left of the button, the big blind left of that.`,
    `Buy-in: ${rules.buyIn}. Opponents who drop below the big blind top up to ${rules.buyIn} before the next hand. If the player's chips reach 0 the game is over; a new game resets every stack.`,
    "Deal: two hole cards each, one at a time from the small blind. Then the flop (three cards), the turn and the river, one card burned before each.",
    "Betting order: before the flop, the seat left of the big blind acts first and the big blind last (it may raise when everyone just called). After the flop, the first seat still in left of the button acts first.",
    `No-limit: a bet or raise can be any amount up to the player's whole stack. The smallest bet is the big blind (${rules.bigBlind}). A raise must be at least the size of the previous bet or raise in that round. Amounts are in steps of ${rules.chipUnit}, except all-in.`,
    "All-in: a player who can't match a bet can go all in for less. An all-in raise smaller than a full raise does not reopen the betting for players who already acted; they may only call or fold.",
    "Side pots: a player can win from each other player at most what they put in. Each all-in level makes a side pot that only the players who covered it can win.",
    "Showdown: when the betting ends on the river with two or more players, every hand still in is turned face up here. If everyone else folds, the last player wins without showing.",
    `Hand ranking, best first: ${ranking}. The best five of the seven cards play. Aces are high or low (A-2-3-4-5 is the lowest straight). Suits never break ties; kickers do. Equal hands split the pot; an odd chip goes to the first winner left of the button.`,
    `The regulars (how they tend to play): ${REGULARS.map((b) => `${b.name}, ${b.label.toLowerCase()}`).join("; ")}.`,
  ].join("\n");
}
