// Scripted dealer lines. They live in prompts/blackjack/dealer-lines.md and
// prompts/blackjack/coach-lines.md so they can be edited without touching code. Format:
//
//   ## key {emotion=excited gesture=flourish}
//   - First variant with a {placeholder}.
//   - Second variant.
//
// Anything else in the file (titles, notes, blank lines) is ignored. A line
// is picked deterministically from a key, so replays and tests are stable.

import {
  EMOTIONS,
  type Emotion,
  GESTURES,
  type Gesture,
} from "../shared/delphine.ts";
import { pick } from "../shared/rng.ts";

export interface LineSet {
  emotion: Emotion;
  gesture: Gesture;
  variants: string[];
}

export type LineLibrary = Map<string, LineSet>;

export function parseLines(markdown: string): LineLibrary {
  const library: LineLibrary = new Map();
  let current: LineSet | undefined;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = /^##\s+([\w.-]+)\s*(?:\{([^}]*)\})?\s*$/.exec(line);
    if (heading) {
      const attrs = new Map<string, string>();
      for (const pair of (heading[2] ?? "").split(/\s+/)) {
        const [k, v] = pair.split("=");
        if (k && v) attrs.set(k, v);
      }
      const emotion = attrs.get("emotion");
      const gesture = attrs.get("gesture");
      current = {
        emotion: EMOTIONS.find((e) => e === emotion) ?? "neutral",
        gesture: GESTURES.find((g) => g === gesture) ?? "none",
        variants: [],
      };
      library.set(heading[1] ?? "", current);
      continue;
    }
    if (line.startsWith("#")) {
      current = undefined;
      continue;
    }
    if (current && line.startsWith("- "))
      current.variants.push(line.slice(2).trim());
  }
  return library;
}

export function mergeLibraries(...libraries: LineLibrary[]): LineLibrary {
  const merged: LineLibrary = new Map();
  for (const library of libraries)
    for (const [k, v] of library) merged.set(k, v);
  return merged;
}

export interface Line {
  key: string;
  text: string;
  emotion: Emotion;
  gesture: Gesture;
}

/** Fills `{name}` placeholders; an unknown placeholder drops the variant. */
function fill(
  template: string,
  vars: Record<string, string | number>,
): string | undefined {
  let missing = false;
  const text = template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    if (value === undefined) {
      missing = true;
      return "";
    }
    return String(value);
  });
  return missing ? undefined : text;
}

export function line(
  library: LineLibrary,
  key: string,
  seedKey: string,
  vars: Record<string, string | number> = {},
): Line | undefined {
  const set = library.get(key);
  if (!set) return undefined;
  const usable = set.variants
    .map((v) => fill(v, vars))
    .filter((v): v is string => v !== undefined && v.length > 0);
  const text = pick(usable, `${seedKey}|${key}`);
  return text === undefined
    ? undefined
    : { key, text, emotion: set.emotion, gesture: set.gesture };
}

// ---------------------------------------------------------------------------
// Words for speech
// ---------------------------------------------------------------------------

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];

/** 0–99 in words; larger numbers stay digits (TTS reads them fine). */
export function numberWords(n: number): string {
  const v = Math.abs(Math.trunc(n));
  let words: string;
  if (v < 20) words = ONES[v] ?? String(v);
  else if (v < 100)
    words = `${TENS[Math.floor(v / 10)]}${v % 10 ? `-${ONES[v % 10]}` : ""}`;
  else words = String(v);
  return n < 0 ? `minus ${words}` : words;
}

/** "plus three", "minus two", "zero" — how a counter says a count. */
export function countWords(n: number): string {
  if (n === 0) return "zero";
  return n > 0 ? `plus ${numberWords(n)}` : `minus ${numberWords(-n)}`;
}

/** Money for speech: 25 -> "25", 22.5 -> "22.50". */
export function money(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}
