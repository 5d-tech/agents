// `{{bindings}}`: the only way a live number reaches teacher text. The
// teacher writes `{{count.running}}`; the harness fills it in from the engine
// when the op is applied. A binding that has no value right now (no hand on
// the table, say) leaves the op invalid, and the teacher is told so.

import { countWords, numberWords } from "../../../dealer/lines.ts";
import { halfDeck } from "../coach/coach.ts";
import { BINDINGS, type Binding } from "../contract/teach.ts";
import { decksRemaining, type GameState, trueCount } from "../engine/game.ts";
import { handValue } from "../engine/hand.ts";
import { indexCount } from "../engine/strategy.ts";

export const BINDING_PATTERN = /\{\{\s*([a-z.]+)\s*\}\}/g;

/** The bindings that reveal the count. They are refused while the learner
 * is answering a question (so the answer can't leak). */
export const COUNT_BINDINGS: ReadonlySet<Binding> = new Set([
  "count.running",
  "count.true",
  "round.net",
]);

export function isBinding(name: string): name is Binding {
  return BINDINGS.some((binding) => binding === name);
}

/** The engine's value for a binding, or undefined when there is none. */
export function bindingValue(
  name: Binding,
  game: GameState | null,
): number | undefined {
  if (!game) return undefined;
  switch (name) {
    case "count.running":
      return game.count.running;
    case "count.true":
      return indexCount(trueCount(game)) || 0;
    case "round.net":
      return game.count.roundNet;
    case "decks.left":
      return halfDeck(decksRemaining(game));
    case "hand.total": {
      const hand = game.hands[game.activeHand] ?? game.hands[0];
      return hand?.cards.length ? handValue(hand.cards).total : undefined;
    }
    case "dealer.total": {
      const visible = game.dealer.holeRevealed
        ? game.dealer.cards
        : game.dealer.cards.slice(0, 1);
      return visible.length ? handValue(visible).total : undefined;
    }
    case "cards.seen":
      return game.count.seen;
  }
}

/** Counts are signed (+3, −2); everything else is a plain number. */
function format(
  name: Binding,
  value: number,
  style: "digits" | "words",
): string {
  const signed =
    name === "count.running" || name === "count.true" || name === "round.net";
  if (style === "words") {
    if (signed) return countWords(value);
    return Number.isInteger(value)
      ? numberWords(value)
      : `${numberWords(Math.floor(value))} and a half`;
  }
  if (!signed) return String(value);
  return value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : "0";
}

export function bindingsIn(text: string): string[] {
  return [...text.matchAll(BINDING_PATTERN)].map((m) => m[1] ?? "");
}

/** Fills every binding. Spoken text uses words ("plus three"); text on
 * screen uses digits ("+3"). Returns errors instead when one can't be filled. */
export function resolveText(
  text: string,
  game: GameState | null,
  style: "digits" | "words",
): { text: string } | { errors: string[] } {
  const errors: string[] = [];
  const out = text.replace(BINDING_PATTERN, (_m, raw: string) => {
    if (!isBinding(raw)) {
      errors.push(
        `unknown binding {{${raw}}}; use one of ${BINDINGS.join(", ")}`,
      );
      return "";
    }
    const value = bindingValue(raw, game);
    if (value === undefined) {
      errors.push(`{{${raw}}} has no value right now`);
      return "";
    }
    return format(raw, value, style);
  });
  return errors.length ? { errors } : { text: out };
}
