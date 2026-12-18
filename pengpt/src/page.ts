// The page: what the pen has put down, as the agent sends it to the scene
// (Portal `custom` events, kept in the log and replayed) and as a picture
// for a chat with no scene. Coordinates are integers, a thousandth of a
// model unit each (`UNITS` in pen/engine.ts).

import type { JsonValue } from "@portal-protocol/core/v1";
import type { Stroke } from "./pen/engine.ts";

/** Wipes the page. No data. */
export const CLEAR = "pen.clear";
/** One written word: `WordData`. */
export const WORD = "pen.word";
/** One stroke of a drawing: `StrokeData`. */
export const STROKE = "pen.stroke";

export interface WordData {
  /** The call that wrote it: words of one run flow as one paragraph. */
  run: string;
  /** The ink, #rrggbb. */
  ink: string;
  width: number;
  /** Strokes from x = 0, on the baseline y = 0. */
  strokes: Stroke[];
}

export interface StrokeData {
  /** The call that drew it: strokes of one run are one drawing. */
  run: string;
  /** Inside the square from -620 to 620. */
  points: Stroke;
}

/** A stroke read from untrusted data: an even run of whole numbers.
 * Anything else in it is dropped. */
export function readStroke(value: JsonValue | undefined): Stroke {
  if (!Array.isArray(value)) return [];
  const out: Stroke = [];
  for (const n of value)
    if (Number(n) === n && Number.isFinite(n)) out.push(Math.round(n));
  return out.length % 2 === 0 ? out : out.slice(0, -1);
}

/** The fields of a JSON object, or none. */
function fieldsOf(data: JsonValue | undefined): { [key: string]: JsonValue } {
  return data !== null &&
    data !== undefined &&
    !Array.isArray(data) &&
    Object.prototype.toString.call(data) === "[object Object]"
    ? Object.fromEntries(Object.entries(data))
    : {};
}

/** A `pen.word` event's data, read as untrusted JSON. */
export function readWord(data: JsonValue | undefined): WordData {
  const d = fieldsOf(data);
  const ink = String(d.ink) === d.ink && /^#[0-9a-f]{6}$/iu.test(d.ink);
  return {
    run: String(d.run) === d.run ? d.run : "",
    ink: ink ? String(d.ink) : "#1a237e",
    width: Number(d.width) === d.width ? Math.max(1, d.width) : 1,
    strokes: (Array.isArray(d.strokes) ? d.strokes : []).map(readStroke),
  };
}

/** A `pen.stroke` event's data, read as untrusted JSON. */
export function readStrokeData(data: JsonValue | undefined): StrokeData {
  const d = fieldsOf(data);
  return {
    run: String(d.run) === d.run ? d.run : "",
    points: readStroke(d.points),
  };
}

/** Handwriting as PenGPT's demo sets it: ascenders reach about 420 above
 * the baseline, lines are 550 apart, words 160. */
export const LINE = { top: 420, height: 550, space: 160, width: 8000 };
/** Half the side of a drawing's square. */
export const DRAWING = 620;

/** The six inks of PenGPT's demo; a hand writes in a blend of two. */
const INKS: readonly (readonly [number, number, number])[] = [
  [26, 35, 126],
  [15, 76, 92],
  [27, 67, 50],
  [95, 15, 64],
  [107, 45, 15],
  [43, 42, 39],
];

/** The ink a hand writes in, from a hash of its name. */
export function inkOf(hand: string): string {
  let h = 0;
  for (const c of hand) h = (h * 31 + (c.codePointAt(0) ?? 0)) % 9973;
  const t = (h / 9973) * INKS.length;
  const a = INKS[Math.floor(t) % INKS.length];
  const b = INKS[(Math.floor(t) + 1) % INKS.length];
  const mix = a.map((u, i) => Math.round(u + (b[i] - u) * (t % 1)));
  return `#${mix.map((u) => u.toString(16).padStart(2, "0")).join("")}`;
}

/** One thing the pen made: a paragraph or a drawing. */
export type Made =
  | {
      kind: "write";
      ink: string;
      words: { width: number; strokes: Stroke[] }[];
    }
  | { kind: "draw"; strokes: Stroke[] };

/** An SVG path through every `step`-th point of a stroke (and its last). */
function pathOf(stroke: Stroke, dx: number, dy: number, step: number): string {
  const parts: string[] = [];
  const n = stroke.length / 2;
  for (let i = 0; i < n; i++) {
    if (i % step !== 0 && i !== n - 1) continue;
    parts.push(`${stroke[2 * i] + dx} ${stroke[2 * i + 1] + dy}`);
  }
  // A dot is a stroke of one point: give it a length so it shows.
  if (parts.length === 1) return `M${parts[0]}l1 0`;
  return `M${parts.join("L")}`;
}

/** The SVG of one thing, its points thinned by `step`. */
function svgAt(made: Made, step: number): string {
  const paths: string[] = [];
  let box: string;
  let ink: string;
  let pen: number;
  if (made.kind === "draw") {
    for (const stroke of made.strokes) paths.push(pathOf(stroke, 0, 0, step));
    box = `${-DRAWING} ${-DRAWING} ${2 * DRAWING} ${2 * DRAWING}`;
    ink = "#111111";
    pen = 11;
  } else {
    let x = 0;
    let line = 0;
    for (const word of made.words) {
      if (!word.strokes.length) continue;
      if (x > 0 && x + word.width > LINE.width) {
        x = 0;
        line++;
      }
      for (const stroke of word.strokes)
        paths.push(pathOf(stroke, x, line * LINE.height, step));
      x += word.width + LINE.space;
    }
    const pad = 250;
    const height = LINE.top + line * LINE.height + 300;
    box = `${-pad} ${-LINE.top} ${LINE.width + 2 * pad} ${height}`;
    ink = made.ink;
    pen = 13.5;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" style="display:block;width:100%;background:#fbfaf6"><path d="${paths.join("")}" fill="none" stroke="${ink}" stroke-width="${pen}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/** The SVG of one thing, with points thinned until it fits `maxBytes`
 * (an HTML card holds 64 KiB). */
export function svgOf(made: Made, maxBytes = 60_000): string {
  let svg = svgAt(made, 1);
  for (let step = 2; svg.length > maxBytes && step <= 8; step++)
    svg = svgAt(made, step);
  return svg;
}
