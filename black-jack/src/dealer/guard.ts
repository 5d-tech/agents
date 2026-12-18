// The fact guard. A model line is spoken only if every number in it is a
// number the engine gave the model. A line that invents a total, a count, or
// an amount is dropped (the scripted callout already covered the facts).

import { isRecord, type Json } from "../shared/json.ts";

/** Number words and their values. */
interface WordNumbers {
  readonly [word: string]: number | undefined;
}

const WORD_NUMBERS: WordNumbers = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
};

/** Numbers any line may use: "one more", "two cards", "twenty-one". */
const ALWAYS_ALLOWED = new Set([0, 1, 2, 21]);

/** Every number in a JSON value, with absolute values too. */
export function factNumbers(
  facts: Json | undefined,
  into = new Set<number>(),
): Set<number> {
  if (Number(facts) === facts && Number.isFinite(facts)) {
    into.add(facts);
    into.add(Math.abs(facts));
    into.add(Math.round(facts));
    into.add(Math.abs(Math.round(facts)));
  } else if (Array.isArray(facts)) {
    for (const item of facts) factNumbers(item, into);
  } else if (isRecord(facts)) {
    for (const value of Object.values(facts)) factNumbers(value, into);
  }
  return into;
}

/** Numbers a line states, from digits ("19", "22.5") and words ("nineteen",
 * "twenty-one", "forty five"). */
export function statedNumbers(text: string): number[] {
  const found: number[] = [];
  for (const match of text.matchAll(/\d+(?:\.\d+)?/g))
    found.push(Number(match[0]));
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s-]/g, " ")
    .split(/[\s]+/);
  for (const raw of words) {
    const parts = raw.split("-").filter(Boolean);
    let total = 0;
    let any = false;
    for (const part of parts) {
      const value = WORD_NUMBERS[part];
      if (value === undefined) continue;
      total = value === 100 ? (total || 1) * 100 : total + value;
      any = true;
    }
    if (any) found.push(total);
  }
  // "twenty one" as two words: join adjacent tens + ones.
  for (let i = 0; i + 1 < words.length; i++) {
    const tens = WORD_NUMBERS[words[i] ?? ""];
    const ones = WORD_NUMBERS[words[i + 1] ?? ""];
    if (
      tens !== undefined &&
      ones !== undefined &&
      tens >= 20 &&
      tens % 10 === 0 &&
      ones < 10
    )
      found.push(tens + ones);
  }
  return found;
}

/** Cleans a model line for speech: no emoji, markdown, quotes or stage
 * directions; one line; at most `max` characters, cut at a sentence end. */
export function cleanLine(text: string, max = 150): string {
  let line = text
    .replace(/\p{Extended_Pictographic}|\u200D|\uFE0F/gu, "")
    .replace(/\*[^*]*\*/g, "")
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim();
  if (line.length > max) {
    const cut = line.slice(0, max);
    const end = Math.max(
      cut.lastIndexOf(". "),
      cut.lastIndexOf("! "),
      cut.lastIndexOf("? "),
    );
    line =
      end > 20
        ? cut.slice(0, end + 1)
        : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
  }
  return line;
}

/** The cleaned line, or undefined when it states a number not in `facts`. */
export function guardLine(
  text: string,
  facts: Json | undefined,
): string | undefined {
  const line = cleanLine(text);
  if (line.length < 2) return undefined;
  const allowed = factNumbers(facts);
  for (const n of ALWAYS_ALLOWED) allowed.add(n);
  for (const n of statedNumbers(line)) if (!allowed.has(n)) return undefined;
  return line;
}
