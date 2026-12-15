// One SVG element → the ink the scene draws: low-level ops in board pixels
// (ops.ts), which the scene's stroke planner turns into human
// strokes, plus typeset glyphs for tex. Shared by the harness and the dev page.
//
// What's honored: geometry, transform, stroke (color), stroke-width,
// stroke-dasharray (dashed), fill (chalk hatching), marker-end / arrow (heads),
// font-size and text-anchor. Everything else is ignored.

import { num, numFromEnd, pointAt } from "./num.ts";
import { BOARD_H, BOARD_W, type Op } from "./ops.ts";
import { textWidth } from "./strokes.ts";
import { SURFACES, type Surface } from "./surface.ts";
import type { Element } from "./svg.ts";
import { flattenPath } from "./svgpath.ts";

/** [x0, y0, x1, y1] in board pixels. */
export type Box = [number, number, number, number];

export type GlyphInk = {
  /** Glyph outlines: SVG path data in font units. */
  defs: Record<string, string>;
  /** Each glyph: def id, transform [a, b, c, d, e, f] to board pixels, and its
   * box in board pixels (the reveal sweeps it left to right). */
  uses: { g: string; m: number[]; bb: number[] }[];
  /** Filled rectangles (fraction bars, roots): [x, y, w, h] board pixels. */
  rects: number[][];
  color: string;
};

/** Typesets LaTeX (harness only). Glyph ink is placed with its top-left at 0,0. */
export type TexRenderer = (
  latex: string,
  sizePx: number,
  color: string,
) => { ink: GlyphInk; w: number; h: number } | undefined;

export interface Ink {
  ops: Op[];
  glyphs?: GlyphInk;
  /** Board pixels. */
  bbox: Box;
}

export type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/** An SVG transform attribute as a matrix. */
export function parseTransform(t: string | undefined): Matrix {
  let m: Matrix = IDENTITY;
  if (!t) return m;
  for (const [, fn, args] of t.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = (args ?? "")
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (v.some((n) => !Number.isFinite(n))) continue;
    const rad = ((v[0] ?? 0) * Math.PI) / 180;
    if (fn === "translate") m = multiply(m, [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]);
    else if (fn === "scale")
      m = multiply(m, [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]);
    else if (fn === "rotate") {
      const [cx, cy] = [v[1] ?? 0, v[2] ?? 0];
      m = multiply(m, [1, 0, 0, 1, cx, cy]);
      m = multiply(m, [
        Math.cos(rad),
        Math.sin(rad),
        -Math.sin(rad),
        Math.cos(rad),
        0,
        0,
      ]);
      m = multiply(m, [1, 0, 0, 1, -cx, -cy]);
    } else if (fn === "skewX") m = multiply(m, [1, 0, Math.tan(rad), 1, 0, 0]);
    else if (fn === "skewY") m = multiply(m, [1, Math.tan(rad), 0, 1, 0, 0]);
    else if (fn === "matrix" && v.length === 6)
      m = multiply(m, [
        num(v, 0),
        num(v, 1),
        num(v, 2),
        num(v, 3),
        num(v, 4),
        num(v, 5),
      ]);
  }
  return m;
}

export const apply = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

function applyAll(m: Matrix, pts: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2)
    out.push(...apply(m, num(pts, i), num(pts, i + 1)));
  return out;
}

/** A color name or hex as #rrggbb, if it is one, as `surface` shows it. */
function hexOf(
  name: string | undefined,
  surface: Surface = SURFACES.black,
): string | undefined {
  const n = name?.trim().toLowerCase();
  if (!n) return undefined;
  if (Object.hasOwn(surface.palette, n)) return surface.palette[n];
  const named = NAMED.get(n) ?? n;
  if (Object.hasOwn(surface.palette, named)) return surface.palette[named];
  if (/^#[0-9a-f]{6}$/.test(named)) return named;
  if (/^#[0-9a-f]{3}$/.test(named))
    return `#${[...named.slice(1)].map((c) => c + c).join("")}`;
  return undefined;
}

function luminance(hex: string): number {
  const channel = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16) / 255;
  const [r, g, b] = [channel(1), channel(3), channel(5)];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Too dark (on a dark board) or too light (on a white one) to see. */
function hidden(hex: string, surface: Surface): boolean {
  if (surface.hides === "dark") return luminance(hex) < 0.28;
  if (surface.hides === "light") return luminance(hex) > 0.75;
  return false;
}

/** Pen color: a palette name or hex; a color the surface can't show becomes
 * its default ink (white chalk on a dark board, black on a white one). */
export function resolveColor(
  name: string | undefined,
  surface: Surface = SURFACES.black,
): string {
  const hex = hexOf(name, surface);
  return hex && !hidden(hex, surface) ? hex : surface.ink;
}

/** Common CSS names models use, mapped onto the palette (or a hex). */
const NAMED = new Map<string, string>([
  ["grey", "gray"],
  ["gold", "yellow"],
  ["tan", "#d8b48a"],
  ["cyan", "blue"],
  ["skyblue", "blue"],
  ["lightblue", "blue"],
  ["navy", "blue"],
  ["violet", "purple"],
  ["magenta", "pink"],
  ["lime", "green"],
  ["darkgreen", "green"],
  ["silver", "gray"],
  ["lightgray", "gray"],
  ["darkgray", "gray"],
  ["black", "#000000"],
]);

const isNone = (v: string | undefined) =>
  !v || v === "none" || v === "transparent";

/** A fill that shows on the surface: on a dark board, dark fills (SVG's
 * default black) are no fill. */
function fillShows(v: string | undefined, surface: Surface): boolean {
  const hex = isNone(v) ? undefined : hexOf(v, surface);
  return !!hex && !hidden(hex, surface);
}

/** Splits a polyline (px) into dashes. */
function dashify(pts: number[], on = 16, off = 11): number[][] {
  const out: number[][] = [];
  let cur: number[] = [num(pts, 0), num(pts, 1)];
  let drawing = true;
  let left = on;
  for (let i = 2; i < pts.length; i += 2) {
    let x0 = num(pts, i - 2);
    let y0 = num(pts, i - 1);
    const x1 = num(pts, i);
    const y1 = num(pts, i + 1);
    let seg = Math.hypot(x1 - x0, y1 - y0);
    while (seg > 0) {
      const step = Math.min(seg, left);
      const t = step / seg;
      x0 += (x1 - x0) * t;
      y0 += (y1 - y0) * t;
      seg -= step;
      left -= step;
      if (drawing) cur.push(x0, y0);
      if (left <= 1e-6) {
        if (drawing && cur.length >= 4) out.push(cur);
        drawing = !drawing;
        left = drawing ? on : off;
        cur = drawing ? [x0, y0] : [];
      }
    }
  }
  if (drawing && cur.length >= 4) out.push(cur);
  return out;
}

/** Most hatch lines one shape gets. */
const MAX_HATCH_LINES = 400;

/**
 * Hatching: the chalk way of filling a closed shape. Parallel strokes `gap` px
 * apart at `angle` degrees (45 = running down-right), alternating direction
 * like a hand going back and forth.
 */
export function hatch(poly: number[], gap = 22, angle = 45): number[][] {
  const n = poly.length / 2;
  if (n < 3) return [];
  // Turn the shape so the hatching is horizontal, then turn back.
  const t = (angle * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const rot = (x: number, y: number): [number, number] => [
    x * c + y * s,
    y * c - x * s,
  ];
  const back = (u: number, v: number): [number, number] => [
    u * c - v * s,
    u * s + v * c,
  ];
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++)
    pts.push(rot(num(poly, i * 2), num(poly, i * 2 + 1)));
  const vs = pts.map((p) => p[1]);
  const [lo, hi] = [Math.min(...vs), Math.max(...vs)];
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  // A shape far larger than the board gets wider gaps, not millions of lines.
  const step = Math.max(gap, (hi - lo) / MAX_HATCH_LINES);
  const out: number[][] = [];
  let flip = false;
  // The first line half a step in, or in the middle of a shape thinner than
  // that, so a thin shape still gets one.
  for (let v = lo + Math.min(step, hi - lo) / 2; v < hi; v += step) {
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const [ax, ay] = pointAt(pts, i);
      const [bx, by] = pointAt(pts, (i + 1) % n);
      if (ay <= v !== by <= v) xs.push(ax + ((v - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const a = back(num(xs, i), v);
      const b = back(num(xs, i + 1), v);
      out.push(flip ? [...b, ...a] : [...a, ...b]);
      flip = !flip;
    }
  }
  return out;
}

/** A color at `strength` (0-1) on the surface: lighter chalk pressure. On a
 * board it fades toward the board's color; on a clear surface it is see-through
 * (#rrggbbaa). */
export function tone(
  hex: string,
  strength: number,
  surface: Surface = SURFACES.black,
): string {
  const k = Math.min(1, Math.max(0.15, strength));
  if (k >= 0.999) return hex;
  const bg = surface.fadeTo;
  if (!bg)
    return `${hex}${Math.round(k * 255)
      .toString(16)
      .padStart(2, "0")}`;
  return `#${[1, 3, 5]
    .map((i, j) =>
      Math.round(
        num(bg, j) +
          (Number.parseInt(hex.slice(i, i + 2), 16) - num(bg, j)) * k,
      ),
    )
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** An arrowhead at the end of a polyline, along its last stretch. */
function headAt(pts: number[]): Op | undefined {
  const n = pts.length;
  if (n < 4) return undefined;
  const x2 = num(pts, n - 2);
  const y2 = num(pts, n - 1);
  // Walk back far enough for a steady direction.
  for (let i = n - 4; i >= 0; i -= 2) {
    const x1 = num(pts, i);
    const y1 = num(pts, i + 1);
    const d = Math.hypot(x2 - x1, y2 - y1);
    if (d >= 18 || i === 0)
      return d > 0.5
        ? {
            op: "arrow",
            a: r1([
              x2 - ((x2 - x1) / d) * 24,
              y2 - ((y2 - y1) / d) * 24,
              x2,
              y2,
            ]),
          }
        : undefined;
  }
  return undefined;
}

const reversed = (pts: number[]) => {
  const out: number[] = [];
  for (let i = pts.length - 2; i >= 0; i -= 2)
    out.push(num(pts, i), num(pts, i + 1));
  return out;
};

const r1 = (a: number[]) => a.map((v) => Math.round(v * 2) / 2);

/** Points on an ellipse, starting near the top and going counter-clockwise, like a hand. */
function ring(cx: number, cy: number, rx: number, ry: number): number[] {
  const pts: number[] = [];
  const steps = Math.max(24, Math.min(96, Math.round((rx + ry) / 3)));
  const start = (-80 * Math.PI) / 180;
  for (let i = 0; i <= steps; i++) {
    const a = start - (i / steps) * Math.PI * 2;
    pts.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
  }
  return pts;
}

function roundedRect(
  x: number,
  y: number,
  w: number,
  h: number,
  rx: number,
  ry: number,
): number[] {
  if (rx <= 0 || ry <= 0) return [x, y, x + w, y, x + w, y + h, x, y + h, x, y];
  const pts: number[] = [];
  const corner = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * (Math.PI / 2);
      pts.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
    }
  };
  corner(x + w - rx, y + ry, -Math.PI / 2);
  corner(x + w - rx, y + h - ry, 0);
  corner(x + rx, y + h - ry, Math.PI / 2);
  corner(x + rx, y + ry, Math.PI);
  pts.push(num(pts, 0), num(pts, 1));
  return pts;
}

const numbers = (s: string | undefined) =>
  (s?.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

/** Every x, y of a set of ops and glyphs (board px), for the box. */
function extent(ops: Op[], glyphs?: GlyphInk): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const op of ops) {
    const a = op.a ?? [];
    if (op.op === "circle" || op.op === "ellipse") {
      const [cx, cy, rx] = [num(a, 0), num(a, 1), num(a, 2)];
      const ry = op.op === "ellipse" ? num(a, 3) : rx;
      add(cx - rx, cy - ry);
      add(cx + rx, cy + ry);
    } else if (op.op === "text") {
      const [x, y, size] = [num(a, 0), num(a, 1), num(a, 2)];
      add(x, y - size);
      add(x + textWidth(op.t ?? "", size), y + size * 0.3);
    } else if (
      op.op === "path" ||
      op.op === "hatch" ||
      op.op === "arrow" ||
      op.op === "line" ||
      op.op === "dot"
    ) {
      for (let i = 0; i + 1 < a.length; i += 2) add(num(a, i), num(a, i + 1));
    }
  }
  for (const u of glyphs?.uses ?? []) {
    add(num(u.bb, 0), num(u.bb, 1));
    add(num(u.bb, 2), num(u.bb, 3));
  }
  for (const r of glyphs?.rects ?? []) {
    add(num(r, 0), num(r, 1));
    add(num(r, 0) + num(r, 2), num(r, 1) + num(r, 3));
  }
  return Number.isFinite(x0)
    ? [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)]
    : [0, 0, 0, 0];
}

/** Coordinates beyond this are nonsense (and would make huge strokes). */
const LIMIT = 4 * Math.max(BOARD_W, BOARD_H);
const sane = (pts: number[]) =>
  pts.length >= 2 &&
  pts.every((v) => Number.isFinite(v) && Math.abs(v) < LIMIT);

/** Maths names written without a backslash; left as they are. */
const MATH_WORDS = new Set([
  "sin",
  "cos",
  "tan",
  "cot",
  "sec",
  "csc",
  "log",
  "ln",
  "exp",
  "lim",
  "max",
  "min",
  "det",
  "sup",
  "inf",
  "arg",
  "deg",
  "dim",
  "gcd",
  "ker",
  "mod",
  "sinh",
  "cosh",
  "tanh",
  "arcsin",
  "arccos",
  "arctan",
]);
/** Commands whose braced argument is a name or text, never maths to scan. */
const NAME_ARG =
  /^\\(?:text\w*|math(?:rm|bf|it|sf|tt|bb|cal|frak|scr)|operatorname\*?|mbox|hbox|boldsymbol|bm|color|textcolor|colorbox|begin|end|label|ref|tag|hspace|vspace)$/;

/**
 * Prose inside LaTeX becomes \text{...}. In maths mode "where m is mass"
 * would be set as italic letters with the spaces dropped ("wheremismass").
 * A run of letters counts as prose when it has a word of 3+ letters that
 * isn't a maths name and is either several words or one word of 4+ letters;
 * so variables (m, dx, nRT) and functions (sin, log) are left alone.
 */
export function proseToText(latex: string): string {
  let out = "";
  let i = 0;
  while (i < latex.length) {
    const rest = latex.slice(i);
    if (rest[0] === "\\") {
      const cmd = /^\\(?:[A-Za-z]+\*?|.)/.exec(rest)?.[0] ?? "\\";
      out += cmd;
      i += cmd.length;
      if (NAME_ARG.test(cmd)) {
        // Copy its braced argument as it is.
        while (latex[i] === " ") out += latex[i++];
        if (latex[i] === "{") {
          let depth = 0;
          do {
            const c = latex[i++] ?? "";
            if (c === "{") depth++;
            else if (c === "}") depth--;
            out += c;
          } while (depth > 0 && i < latex.length);
        }
      }
      continue;
    }
    const run = /^[A-Za-z]+(?: +[A-Za-z]+)*/.exec(rest)?.[0];
    if (run && !/[A-Za-z]/.test(latex[i - 1] ?? "")) {
      const words = run.split(/ +/);
      // Single letters at either end are variables: "A and y" -> A \text{ and } y.
      let [a, b] = [0, words.length];
      while (a < b && (words[a] ?? "").length === 1) a++;
      while (b > a && (words[b - 1] ?? "").length === 1) b--;
      const middle = words.slice(a, b);
      const long = middle.filter((w) => w.length >= 3 && !MATH_WORDS.has(w));
      if (long.length && (words.length > 1 || (middle[0] ?? "").length >= 4)) {
        const head = words.slice(0, a).join(" ");
        const tail = words.slice(b).join(" ");
        // Maths mode drops the source's spaces, so the text carries its own
        // (none against a brace: \frac{distance}{time}).
        const prev = (out + head).trimEnd().at(-1);
        const next = (tail || latex.slice(i + run.length)).trimStart()[0];
        out += `${head}\\text{${prev && prev !== "{" ? " " : ""}${middle.join(" ")}${next && next !== "}" ? " " : ""}}${tail}`;
      } else out += run;
      i += run.length;
      continue;
    }
    out += rest[0];
    i++;
  }
  return out;
}

/** The ink for one element; `note` says why something was left out. */
export function inkFor(
  el: Element,
  tex?: TexRenderer,
  surface: Surface = SURFACES.black,
): Ink & { note?: string } {
  const a = el.attrs;
  const n = (k: string, d = 0) => {
    const v = Number.parseFloat(a[k] ?? "");
    return Number.isFinite(v) ? v : d;
  };
  const m = parseTransform(a.transform);
  // How much the transform scales lengths (for radii, sizes).
  const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const turned =
    Math.abs(m[1]) > 1e-6 ||
    Math.abs(m[2]) > 1e-6 ||
    Math.abs(Math.abs(m[0]) - Math.abs(m[3])) > 1e-6;
  const isText = el.tag === "text" || el.tag === "tex";
  const fillAttr = a.fill ?? a.style?.match(/fill\s*:\s*([^;]+)/)?.[1]?.trim();
  const strokeAttr =
    a.stroke ?? a.style?.match(/stroke\s*:\s*([^;]+)/)?.[1]?.trim();
  const filled = !isText && fillShows(fillAttr, surface);
  const styleNum = (key: string) =>
    Number.parseFloat(
      a[key] ??
        a.style?.match(new RegExp(`${key}\\s*:\\s*([\\d.]+)`))?.[1] ??
        "",
    );
  const opacity = Number.isFinite(styleNum("opacity"))
    ? styleNum("opacity")
    : 1;
  const strokeOpacity =
    (Number.isFinite(styleNum("stroke-opacity"))
      ? styleNum("stroke-opacity")
      : 1) * opacity;
  const fillGiven = Number.isFinite(styleNum("fill-opacity"));
  const fillOpacity = (fillGiven ? styleNum("fill-opacity") : 1) * opacity;
  // How dark shading is: fill-opacity when given; a plain fill is medium shading.
  const density = fillGiven ? fillOpacity : 0.55 * opacity;
  const lineless = !isText && isNone(strokeAttr) && filled;
  const color = tone(
    resolveColor(
      isText
        ? isNone(fillAttr)
          ? strokeAttr
          : fillAttr
        : isNone(strokeAttr)
          ? filled
            ? fillAttr
            : undefined
          : strokeAttr,
      surface,
    ),
    isText ? fillOpacity : lineless ? fillOpacity : strokeOpacity,
    surface,
  );
  const width = Math.min(14, Math.max(1, n("stroke-width", 4) * k));
  /**
   * Shading for a filled shape: hatching in the fill's color. fill-opacity is
   * how dark: denser and stronger strokes toward 1, cross-hatched from 0.75
   * (or hatch="cross"); hatch-angle turns it.
   */
  const shade = (outline: number[]): Op[] => {
    // Small shapes (an iris, a nostril) get finer strokes so they read as filled.
    const xs = outline.filter((_, i) => i % 2 === 0);
    const ys = outline.filter((_, i) => i % 2 === 1);
    const small = Math.min(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    );
    const gap = Math.max(3, Math.min(32 - 24 * density, small / 5, 32));
    const givenAngle = Number.parseFloat(a["hatch-angle"] ?? "");
    const angle = Number.isFinite(givenAngle) ? givenAngle : 45;
    const out: Op[] = [
      {
        op: "color",
        t: tone(
          resolveColor(fillAttr, surface),
          Math.max(0.45, fillGiven ? fillOpacity : opacity),
          surface,
        ),
      },
      {
        op: "width",
        a: [Math.min(width, density < 0.5 || small < 60 ? 2 : 3)],
      },
    ];
    const lines = hatch(outline, gap, angle);
    if (a.hatch === "cross" || density >= 0.75)
      lines.push(...hatch(outline, gap * 1.3, angle + 90));
    for (const h of lines) out.push({ op: "hatch", a: r1(h) });
    return out;
  };
  const ops: Op[] = [
    { op: "color", t: color },
    { op: "width", a: [Math.round(width * 2) / 2] },
  ];
  const dashed = !isNone(a["stroke-dasharray"]) && !!a["stroke-dasharray"];
  const arrowEnd =
    !!a["marker-end"] ||
    a.arrow === "end" ||
    a.arrow === "both" ||
    a.arrow === "true";
  const arrowStart =
    !!a["marker-start"] || a.arrow === "start" || a.arrow === "both";

  // Text and maths.
  if (isText) {
    const fontSize = Math.min(300, Math.max(10, n("font-size", 40) * k));
    const [x, y] = apply(m, n("x"), n("y"));
    const anchor = a["text-anchor"] ?? "start";
    const content = el.text ?? "";
    if (!content) return { ops: [], bbox: [0, 0, 0, 0], note: "empty text" };
    // A capital letter is about 0.7 of the font size.
    const cap = fontSize * 0.7;
    if (el.tag === "tex" && tex) {
      const t = tex(proseToText(content), cap, color);
      if (t) {
        const ox =
          anchor === "middle" ? x - t.w / 2 : anchor === "end" ? x - t.w : x;
        // y is the baseline, roughly three quarters of the way down the box.
        const oy = y - t.h * 0.75;
        const glyphs: GlyphInk = {
          ...t.ink,
          uses: t.ink.uses.map((u) => ({
            ...u,
            m: [
              num(u.m, 0),
              num(u.m, 1),
              num(u.m, 2),
              num(u.m, 3),
              num(u.m, 4) + ox,
              num(u.m, 5) + oy,
            ],
            bb: [
              num(u.bb, 0) + ox,
              num(u.bb, 1) + oy,
              num(u.bb, 2) + ox,
              num(u.bb, 3) + oy,
            ],
          })),
          rects: t.ink.rects.map((r) => [
            num(r, 0) + ox,
            num(r, 1) + oy,
            num(r, 2),
            num(r, 3),
          ]),
        };
        return { ops: ops.slice(0, 1), glyphs, bbox: extent([], glyphs) };
      }
    }
    const w = textWidth(content, cap);
    const left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
    const textOps: Op[] = [
      ...ops,
      { op: "text", a: r1([left, y, cap]), t: content.slice(0, 200) },
    ];
    const shown: Ink & { note?: string } = {
      ops: textOps,
      bbox: extent(textOps),
    };
    if (el.tag === "tex" && !tex)
      shown.note = "tex shown as text (no typesetter)";
    return shown;
  }

  // Shapes: polylines in the element's own coordinates, then transformed.
  let polys: number[][] = [];
  let closed = false;
  switch (el.tag) {
    case "circle":
    case "ellipse": {
      const rx = el.tag === "circle" ? n("r") : n("rx", n("r"));
      const ry = el.tag === "circle" ? n("r") : n("ry", n("r"));
      if (rx <= 0 || ry <= 0)
        return { ops: [], bbox: [0, 0, 0, 0], note: "a circle needs r" };
      const [cx, cy] = apply(m, n("cx"), n("cy"));
      closed = true;
      if (!turned && !dashed) {
        // The scene's own circle stroke (a hand's start point and overshoot).
        const outline: Op =
          rx === ry
            ? { op: "circle", a: r1([cx, cy, rx * k]) }
            : {
                op: "ellipse",
                a: r1([cx, cy, rx * Math.abs(m[0]), ry * Math.abs(m[3])]),
              };
        const out = [...ops, outline];
        if (filled)
          out.push(
            ...shade(ring(cx, cy, rx * Math.abs(m[0]), ry * Math.abs(m[3]))),
          );
        // A fill with no stroke is shading only: no outline.
        const ink = lineless
          ? [
              ...ops,
              ...shade(ring(cx, cy, rx * Math.abs(m[0]), ry * Math.abs(m[3]))),
            ]
          : out;
        return { ops: ink, bbox: extent(ink) };
      }
      polys = [ring(n("cx"), n("cy"), rx, ry)];
      break;
    }
    case "rect": {
      const w = n("width");
      const h = n("height");
      if (w <= 0 || h <= 0)
        return {
          ops: [],
          bbox: [0, 0, 0, 0],
          note: "a rect needs width and height",
        };
      const rx = Math.min(w / 2, n("rx", n("ry")));
      const ry = Math.min(h / 2, n("ry", n("rx")));
      polys = [roundedRect(n("x"), n("y"), w, h, rx, ry)];
      closed = true;
      break;
    }
    case "line":
      polys = [[n("x1"), n("y1"), n("x2"), n("y2")]];
      break;
    case "polyline":
    case "polygon": {
      const p = numbers(a.points);
      if (p.length % 2) p.pop();
      if (p.length < 4)
        return { ops: [], bbox: [0, 0, 0, 0], note: `${el.tag} needs points` };
      closed = el.tag === "polygon";
      polys = [closed ? [...p, num(p, 0), num(p, 1)] : p];
      break;
    }
    case "path": {
      polys = flattenPath(a.d ?? "", 0.8);
      if (!polys.length)
        return {
          ops: [],
          bbox: [0, 0, 0, 0],
          note: "path has no drawable data",
        };
      const first = polys[0] ?? [];
      closed =
        /z\s*$/i.test(a.d ?? "") ||
        Math.hypot(
          num(first, 0) - numFromEnd(first, -2),
          num(first, 1) - numFromEnd(first, -1),
        ) < 2;
      break;
    }
  }
  polys = polys.map((p) => applyAll(m, p)).filter(sane);
  if (!polys.length)
    return { ops: [], bbox: [0, 0, 0, 0], note: "nothing drawable" };
  // A fill with no stroke is shading only: no outline.
  if (!lineless)
    for (const p of polys) {
      if (dashed)
        for (const d of dashify(p)) ops.push({ op: "path", a: r1(d) });
      else ops.push({ op: "path", a: r1(p) });
    }
  const last = polys.at(-1) ?? [];
  if (arrowEnd && !closed) {
    const head = headAt(last);
    if (head) ops.push(head);
  }
  if (arrowStart && !closed) {
    const head = headAt(reversed(polys[0] ?? []));
    if (head) ops.push(head);
  }
  // Every closed subpath is shaded (a path can be several patches of shadow).
  if (filled)
    for (const p of polys) if (closed || p.length >= 6) ops.push(...shade(p));
  return { ops, bbox: extent(ops) };
}
