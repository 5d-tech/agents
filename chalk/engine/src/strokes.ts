// Turns ops into pen strokes the way a person would draw them: where the pen
// goes down, which way it travels, where it lifts. Everything here is
// deterministic (no Math.random), so a replay draws exactly what the live
// session drew.

import fontData from "./font.json";
import { num } from "./num.ts";
import type { Op } from "./ops.ts";

/** One pen-down movement, in board coordinates. */
export interface Stroke {
  color: string;
  width: number;
  /** Flat polyline [x, y, x, y, ...]. One point = a dot. */
  pts: number[];
  /** Pen speed while drawing it, board px per second (pace included). */
  speed: number;
  /** The pace it was drawn at; pen-up travel to it is scaled by this too. */
  pace: number;
  /** Handwriting or a shape: live speed controls can target either. */
  cls: StrokeClass;
  /** The board object it belongs to ("" for old, object-less ink). */
  group?: string;
  /** A filled shape revealed left to right as the pen sweeps `pts` (typeset
   * glyphs: outline `d` placed by matrix `m`; or a rule `rect` [x, y, w, h]). */
  fill?: { d?: string; m?: number[]; rect?: number[] };
}

export type StrokeClass = "text" | "shape";

/** A queued step for the animator. */
export type Step =
  | { kind: "stroke"; stroke: Stroke }
  | { kind: "move"; x: number; y: number; pace: number }
  | { kind: "clear" }
  /** Remove objects' ink (exact ids). */
  | { kind: "erase"; ids: string[] }
  /** Move / scale (cumulative: p -> k·p + (dx, dy), board px) and/or recolor an object. */
  | {
      kind: "update";
      id: string;
      dx: number;
      dy: number;
      k?: number;
      color?: string;
    }
  /** Fit this board region (board px) on screen; undefined = the whole board. */
  | { kind: "view"; rect?: [number, number, number, number] };

export interface PenState {
  color: string;
  width: number;
  /** Speed multiplier: 1 = normal. */
  pace: number;
}

export const DEFAULT_PEN: PenState = { color: "#f2f2f2", width: 4, pace: 1 };

/** How fast figures (everything but handwriting) are drawn: a circle of radius 150 takes about a second. */
const FIGURE_SPEED = 950;
/** Shading strokes go this much faster than outlines. */
const HATCH_SPEEDUP = 3;
/** Writing speed scales with letter size. */
const TEXT_SPEED_PER_SIZE = 13;

/** One handwriting glyph: its advance width and its strokes (flat polylines), font units. */
type Glyph = readonly [advance: number, strokes: number[][]];

/** The handwriting font from font.json, by character. */
const GLYPHS = new Map<string, Glyph>();
for (const [char, [advance, strokes]] of Object.entries(fontData.glyphs))
  if (
    advance !== undefined &&
    !Array.isArray(advance) &&
    Array.isArray(strokes)
  )
    GLYPHS.set(char, [advance, strokes]);
/** Capital height in font units: `size` in the op language is this many board px. */
const CAP_HEIGHT = 630;
/** The font's baseline sits slightly above y = 0. */
const BASELINE_OFFSET = 22;

/** A small deterministic hash of numbers → [0, 1). */
function seeded(...values: number[]): number {
  let h = 2166136261;
  for (const v of values) {
    h ^= Math.round(v * 10);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Most points one curve gets. A curve far larger than the board still draws
 * in a bounded time instead of allocating a point per few pixels. */
const MAX_SAMPLES = 1000;

/** Points for a curve that wants `want` of them: at least 8, at most
 * MAX_SAMPLES, and 8 when `want` is not a finite number. */
function samples(want: number): number {
  if (!Number.isFinite(want)) return want > 0 ? MAX_SAMPLES : 8;
  return Math.min(MAX_SAMPLES, Math.max(8, Math.ceil(want)));
}

/** Points along an ellipse from angle a0 to a1 (radians), with a slight
 * hand wobble on the radius. */
function ellipsePoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  wobble: number,
): number[] {
  const arcLen = Math.abs(a1 - a0) * Math.max(rx, ry);
  const n = samples(arcLen / 4);
  const phase = seeded(cx, cy, rx, ry) * Math.PI * 2;
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const w =
      1 +
      wobble * Math.sin(a * 2 + phase) +
      wobble * 0.5 * Math.sin(a * 3 + phase * 1.7);
    pts.push(cx + Math.cos(a) * rx * w, cy + Math.sin(a) * ry * w);
  }
  return pts;
}

function quadPoints(
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
): number[] {
  const len = Math.hypot(cx - x1, cy - y1) + Math.hypot(x2 - cx, y2 - cy);
  const n = samples(len / 6);
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    pts.push(
      u * u * x1 + 2 * u * t * cx + t * t * x2,
      u * u * y1 + 2 * u * t * cy + t * t * y2,
    );
  }
  return pts;
}

/** Width of a string in board px at a given size. */
export function textWidth(text: string, size: number): number {
  const scale = size / CAP_HEIGHT;
  let w = 0;
  for (const ch of text)
    w += (GLYPHS.get(ch)?.[0] ?? GLYPHS.get(" ")?.[0] ?? 378) * scale;
  return w;
}

/** Strokes for a line of text, left end of the baseline at x, y. */
function textStrokes(
  x: number,
  y: number,
  size: number,
  text: string,
  pen: PenState,
): Stroke[] {
  const scale = size / CAP_HEIGHT;
  const speed = Math.max(250, size * TEXT_SPEED_PER_SIZE);
  // Thin letters look wrong with a fat pen; keep handwriting proportional.
  const width = Math.min(pen.width, Math.max(2, size / 11));
  const out: Stroke[] = [];
  let cursor = x;
  for (const ch of text) {
    const glyph = GLYPHS.get(ch) ?? GLYPHS.get("?");
    if (!glyph) continue;
    const [adv, strokes] = glyph;
    for (const s of strokes) {
      const pts: number[] = [];
      for (let i = 0; i < s.length; i += 2)
        pts.push(
          cursor + num(s, i) * scale,
          y + (num(s, i + 1) + BASELINE_OFFSET) * scale,
        );
      out.push({
        color: pen.color,
        width,
        pts,
        speed: speed * pen.pace,
        pace: pen.pace,
        cls: "text",
      });
    }
    cursor += adv * scale;
  }
  return out;
}

/** Turns one op into animator steps, updating the pen state in place. */
export function planOp(op: Op, pen: PenState): Step[] {
  const a = op.a ?? [];
  const n = (i: number) => num(a, i);
  const stroke = (pts: number[], speed = FIGURE_SPEED): Step => ({
    kind: "stroke",
    stroke: {
      color: pen.color,
      width: pen.width,
      pts,
      speed: speed * pen.pace,
      pace: pen.pace,
      cls: "shape",
    },
  });

  switch (op.op) {
    case "color":
      if (op.t) pen.color = op.t;
      return [];
    case "width":
      pen.width = n(0);
      return [];
    case "pace":
      pen.pace = n(0);
      return [];
    case "clear":
      return [{ kind: "clear" }];
    case "move":
      return [{ kind: "move", x: n(0), y: n(1), pace: pen.pace }];
    case "line":
      return [stroke([n(0), n(1), n(2), n(3)])];
    case "arrow": {
      const [x1, y1, x2, y2] = [n(0), n(1), n(2), n(3)];
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const head = Math.min(26, Math.max(10, len * 0.25));
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const spread = rad(28);
      const hx = (s: number) => x2 - head * Math.cos(ang + s);
      const hy = (s: number) => y2 - head * Math.sin(ang + s);
      // The shaft, then the head as one "V" motion through the tip.
      return [
        stroke([x1, y1, x2, y2]),
        stroke([hx(spread), hy(spread), x2, y2, hx(-spread), hy(-spread)]),
      ];
    }
    case "rect": {
      const [x, y, w, h] = [n(0), n(1), n(2), n(3)];
      return [stroke([x, y, x + w, y, x + w, y + h, x, y + h, x, y])];
    }
    case "circle": {
      // A right-handed person starts near the top and goes counter-clockwise,
      // overshooting the start a little.
      const start = rad(-80);
      return [
        stroke(
          ellipsePoints(n(0), n(1), n(2), n(2), start, start - rad(368), 0.012),
        ),
      ];
    }
    case "ellipse": {
      const start = rad(-80);
      return [
        stroke(
          ellipsePoints(n(0), n(1), n(2), n(3), start, start - rad(368), 0.012),
        ),
      ];
    }
    case "arc":
      return [
        stroke(
          ellipsePoints(n(0), n(1), n(2), n(2), rad(n(3)), rad(n(4)), 0.008),
        ),
      ];
    case "curve":
      return [stroke(quadPoints(n(0), n(1), n(2), n(3), n(4), n(5)))];
    case "path":
      return [stroke([...a])];
    case "hatch":
      // Shading goes down fast and loose, the way a hand shades.
      return [stroke([...a], FIGURE_SPEED * HATCH_SPEEDUP)];
    case "polygon":
      return [stroke([...a, n(0), n(1)])];
    case "dot":
      return [
        {
          kind: "stroke",
          stroke: {
            color: pen.color,
            width: pen.width * 2.2,
            pts: [n(0), n(1)],
            speed: FIGURE_SPEED * pen.pace,
            pace: pen.pace,
            cls: "shape",
          },
        },
      ];
    case "text":
    case "label": {
      const size = Math.min(400, Math.max(8, n(2)));
      const text = op.t ?? "";
      const x = op.op === "label" ? n(0) - textWidth(text, size) / 2 : n(0);
      const y = op.op === "label" ? n(1) + size / 2 : n(1);
      return textStrokes(x, y, size, text, pen).map(
        (s): Step => ({ kind: "stroke", stroke: s }),
      );
    }
  }
  return [];
}

/**
 * How much faster a correction is drawn (a look's fix or an undo): the drawing
 * is already there, so a fix should be a quick touch-up, not a second
 * performance. Live speed controls still multiply on top.
 */
export const FIX_SPEEDUP = 3;

/** Steps drawn `k` times faster: the strokes and the pen's travel between them. */
export function hurried(steps: Step[], k: number): Step[] {
  return steps.map((s) =>
    s.kind === "stroke"
      ? {
          ...s,
          stroke: {
            ...s.stroke,
            speed: s.stroke.speed * k,
            pace: s.stroke.pace * k,
          },
        }
      : s.kind === "move"
        ? { ...s, pace: s.pace * k }
        : s,
  );
}
