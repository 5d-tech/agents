// How the horse's mind shapes the land it has not seen yet. When a new area
// is designed, the world model reads a short account of what the horse is
// thinking about (its questions and theories, the last pages of its diary,
// last night's dream, who it believes it is), and may let one place echo
// one of those thoughts. The hidden truth still decides what is real: the
// horse's mind only decides what it is shown. Code keeps the echoes rare and
// lets them grow stronger the further the horse is from home, and remembers
// which place echoes what, so that a close look at it hints at the link.

import { Type } from "typebox";
import type { Place } from "./map.ts";
import type { HorseState } from "./state.ts";

/** How strongly a new area may echo the horse's mind. */
export const STRENGTHS = ["none", "faint", "clear", "strong"] as const;
export type Strength = (typeof STRENGTHS)[number];

/** Whether a string is one of the strengths. */
export function isStrength(value: string): value is Strength {
  return STRENGTHS.some((s) => s === value);
}

/** Areas this close to home (or closer) never echo: the land near home is
 * ordinary countryside. */
const ORDINARY_WITHIN = 1;

/** At most one area in this many echoes the horse's mind. */
const ONE_IN = 3;

/** The echo a design may carry: which place, what it echoes, and the one
 * sentence that ties them together when the horse looks closely. */
export const EchoSchema = Type.Object({
  place: Type.String({ minLength: 1, maxLength: 48 }),
  of: Type.String({ minLength: 1, maxLength: 24 }),
  how: Type.String({ minLength: 1, maxLength: 240 }),
});

/** An echo as a place keeps it. */
export type Echo = { of: string; how: string };

/** The first sentence of a text, or as much of it as fits. */
function firstSentence(text: string): string {
  const end = text.search(/[.!?](\s|$)/);
  const sentence = end >= 0 ? text.slice(0, end + 1) : text;
  return sentence.length > 200 ? `${sentence.slice(0, 197)}…` : sentence;
}

/** What the horse is thinking about, kept short, for the world model. */
export function mindOf(state: HorseState) {
  return {
    questions: state.mysteries.slice(-6).map((m) => ({
      id: m.id,
      question: m.question,
      theory: m.theory,
    })),
    diary: state.diary.slice(-3).map((entry) => ({
      day: entry.day,
      title: entry.title,
      begins: firstSentence(entry.content),
    })),
    dream: state.dreams.at(-1)?.text ?? null,
    identity: state.identity.slice(-5),
  };
}

/** How many areas away from home already echo something. */
function echoed(state: HorseState): number {
  return Object.values(state.areas).filter((area) =>
    area.places.some((place) => place.echo),
  ).length;
}

/** How strongly a new area at `distance` from home may echo the horse's
 * mind: never near home, never more than one area in three, and stronger
 * the further out it is. */
export function echoStrength(state: HorseState, distance: number): Strength {
  if (distance <= ORDINARY_WITHIN) return "none";
  const mind = mindOf(state);
  const something =
    mind.questions.length + mind.diary.length + mind.identity.length > 0 ||
    mind.dream !== null;
  if (!something) return "none";
  // Counting the new area, and leaving home out.
  const areas = Object.keys(state.areas).length;
  if ((echoed(state) + 1) * ONE_IN > areas) return "none";
  if (distance <= 3) return "faint";
  if (distance <= 5) return "clear";
  return "strong";
}

/** Whether an echo names something the horse is actually thinking about. */
function echoesMind(state: HorseState, of: string): boolean {
  if (of === "diary") return state.diary.length > 0;
  if (of === "dream") return state.dreams.length > 0;
  if (of === "identity") return state.identity.length > 0;
  return state.mysteries.some((m) => m.id === of);
}

/** Hangs a design's echo on the place it names, if this area was allowed
 * one and it echoes something real. An echo it was not allowed is dropped.
 * Returns whether it was kept. */
export function placeEcho(
  state: HorseState,
  places: Place[],
  strength: Strength,
  echo: { place: string; of: string; how: string } | undefined,
): boolean {
  if (!echo || strength === "none" || !echoesMind(state, echo.of)) return false;
  const name = echo.place.trim().toLowerCase();
  const place = places.find((p) => p.name.trim().toLowerCase() === name);
  if (!place) return false;
  place.echo = { of: echo.of, how: echo.how };
  return true;
}

/** The world model's instructions for the horse's mind, in its system
 * prompt. */
export const ECHO_RULES = `You are also given the horse's mind: its questions (with any theory it has), the first lines of its last diary pages, last night's dream, and who it believes it is. The hidden truth (the hints) decides what is real; the horse's mind only decides what it is shown. New land may bring up what the horse keeps thinking about, or grant a plan from its diary in part or with a twist, but never answer a question, never prove a theory right because the horse wants it to be, and never state a hint: where a theory goes against the hints, the land may quietly disagree with it. \`echoStrength\` says how far to go. With "none", give no \`echo\` and keep the horse's mind out of this area. Otherwise give exactly one \`echo\`: \`place\` is the name of one of your places, \`of\` is what it echoes (a question's id, or "diary", "dream" or "identity"), and \`how\` is one sentence the horse notices when it looks closely that ties the place to that thought, without explaining it. "faint" is a coincidence it could miss; "clear" is unmistakable once seen; "strong" is the land plainly answering its thoughts back, uncanny but never cruel.`;
