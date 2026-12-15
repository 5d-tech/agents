// The board as a picture, for the model to look at (harness only). It is drawn
// from the very strokes the scene animates (planOp, the same pen state), so
// what the model sees is what the person sees once the chalk is done. A small
// rasterizer of our own: no browser, no native code, a few ms per board.
//
// `grid` adds faint lines every 100 px and names the cells like a chess board:
// columns A-P along the top, rows 1-9 down the left (F4 = x 500-600, y 300-400),
// with the pixel coordinates of the lines along the bottom and right. Models
// use it to point at places ("the eye in F4 is too high") and to turn what they
// see into numbers. The person's board never shows it.

import { deflateSync } from "node:zlib";
import type { Item } from "./drawing.ts";
import { num } from "./num.ts";
import { BOARD_H, BOARD_W } from "./ops.ts";
import { DEFAULT_PEN, type PenState, planOp, type Stroke } from "./strokes.ts";
import { flattenPath } from "./svgpath.ts";

const BACKGROUND = "#0b0b0c";
const GRID_LINE = "#232427";
const GRID_TEXT = "#7a7d83";

type RGB = [number, number, number];
const channel = (hex: string, i: number) =>
  Number.parseInt(hex.slice(i, i + 2), 16) || 0;
const rgb = (hex: string): RGB => [
  channel(hex, 1),
  channel(hex, 3),
  channel(hex, 5),
];

class Canvas {
  readonly px: Float32Array;

  constructor(
    readonly w: number,
    readonly h: number,
    bg: string,
  ) {
    this.px = new Float32Array(w * h * 3);
    const [r, g, b] = rgb(bg);
    for (let i = 0; i < w * h; i++) {
      this.px[i * 3] = r;
      this.px[i * 3 + 1] = g;
      this.px[i * 3 + 2] = b;
    }
  }

  #blend(i: number, c: RGB, a: number): void {
    const p = this.px;
    p[i] = num(p, i) + (c[0] - num(p, i)) * a;
    p[i + 1] = num(p, i + 1) + (c[1] - num(p, i + 1)) * a;
    p[i + 2] = num(p, i + 2) + (c[2] - num(p, i + 2)) * a;
  }

  /** A thick polyline with round joins (image px). */
  line(pts: number[], width: number, color: string): void {
    const c = rgb(color);
    const r = Math.max(0.7, width / 2);
    if (pts.length === 2)
      pts = [num(pts, 0), num(pts, 1), num(pts, 0), num(pts, 1)];
    for (let s = 0; s + 3 < pts.length; s += 2) {
      const [ax, ay, bx, by] = [
        num(pts, s),
        num(pts, s + 1),
        num(pts, s + 2),
        num(pts, s + 3),
      ];
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1));
      const x1 = Math.min(this.w - 1, Math.ceil(Math.max(ax, bx) + r + 1));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r - 1));
      const y1 = Math.min(this.h - 1, Math.ceil(Math.max(ay, by) + r + 1));
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const t = Math.max(
            0,
            Math.min(1, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / len2),
          );
          const d = Math.hypot(
            x + 0.5 - (ax + t * dx),
            y + 0.5 - (ay + t * dy),
          );
          const a = Math.min(1, r + 0.5 - d);
          if (a > 0) this.#blend((y * this.w + x) * 3, c, a);
        }
    }
  }

  /** Fills polygons together, even-odd (holes in glyphs), 4 samples down each pixel. */
  fill(polys: number[][], color: string): void {
    const c = rgb(color);
    let [ymin, ymax] = [Infinity, -Infinity];
    for (const p of polys)
      for (let i = 1; i < p.length; i += 2) {
        ymin = Math.min(ymin, num(p, i));
        ymax = Math.max(ymax, num(p, i));
      }
    if (!Number.isFinite(ymin)) return;
    const SUB = 4;
    for (
      let y = Math.max(0, Math.floor(ymin));
      y <= Math.min(this.h - 1, Math.ceil(ymax));
      y++
    ) {
      const cover = new Float32Array(this.w);
      for (let sub = 0; sub < SUB; sub++) {
        const sy = y + (sub + 0.5) / SUB;
        const xs: number[] = [];
        for (const p of polys) {
          const n = p.length / 2;
          for (let i = 0; i < n; i++) {
            const ax = num(p, i * 2);
            const ay = num(p, i * 2 + 1);
            const bx = num(p, ((i + 1) % n) * 2);
            const by = num(p, ((i + 1) % n) * 2 + 1);
            if (ay <= sy !== by <= sy)
              xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
          }
        }
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const a = Math.max(0, num(xs, i));
          const b = Math.min(this.w, num(xs, i + 1));
          for (let x = Math.floor(a); x < Math.ceil(b); x++) {
            const covered = Math.min(b, x + 1) - Math.max(a, x);
            if (covered > 0) cover[x] = num(cover, x) + covered / SUB;
          }
        }
      }
      for (let x = 0; x < this.w; x++)
        if (num(cover, x) > 0)
          this.#blend((y * this.w + x) * 3, c, Math.min(1, num(cover, x)));
    }
  }

  png(): Uint8Array {
    const { w, h } = this;
    const raw = new Uint8Array((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) {
      raw[y * (w * 3 + 1)] = 0;
      for (let i = 0; i < w * 3; i++)
        raw[y * (w * 3 + 1) + 1 + i] = Math.round(
          Math.max(0, Math.min(255, num(this.px, y * w * 3 + i))),
        );
    }
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w);
    dv.setUint32(4, h);
    ihdr.set([8, 2, 0, 0, 0], 8);
    return concat([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", new Uint8Array()),
    ]);
  }
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = num(CRC, (c ^ b) & 0xff) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export interface RenderOptions {
  /** Image pixels per board pixel (default 0.75: 1200 x 675). */
  scale?: number;
  /** Coordinate ruler for the model. */
  grid?: boolean;
}

/** The pen strokes of the board's items, in drawing order, as the scene plans them. */
export function boardStrokes(items: readonly Item[]): Stroke[] {
  const pen: PenState = { ...DEFAULT_PEN };
  const out: Stroke[] = [];
  for (const item of items) {
    const tf = (pts: number[]) =>
      pts.map((v, i) => item.k * v + (i % 2 ? item.dy : item.dx));
    for (const op of item.ops)
      for (const step of planOp(op, pen))
        if (step.kind === "stroke")
          out.push({
            ...step.stroke,
            pts: tf(step.stroke.pts),
            color: item.color ?? step.stroke.color,
            width: step.stroke.width * item.k,
          });
    const g = item.glyphs;
    if (!g) continue;
    // Typeset glyphs are filled outlines; `pts` is unused for them.
    for (const u of g.uses) {
      const d = g.defs[u.g];
      if (d)
        out.push({
          color: item.color ?? g.color,
          width: 0,
          pts: [],
          speed: 1,
          pace: 1,
          cls: "text",
          fill: {
            d,
            m: u.m.map((v, i) =>
              i >= 4 ? item.k * v + (i === 4 ? item.dx : item.dy) : item.k * v,
            ),
          },
        });
    }
    for (const r of g.rects)
      out.push({
        color: item.color ?? g.color,
        width: 0,
        pts: [],
        speed: 1,
        pace: 1,
        cls: "text",
        fill: {
          rect: [
            item.k * num(r, 0) + item.dx,
            item.k * num(r, 1) + item.dy,
            item.k * num(r, 2),
            item.k * num(r, 3),
          ],
        },
      });
  }
  return out;
}

/** About how long the chalk takes to draw these strokes, ms (pen-down time only). */
export function inkMs(strokes: readonly Stroke[]): number {
  let ms = 0;
  for (const s of strokes) {
    let len = 0;
    for (let i = 2; i + 1 < s.pts.length; i += 2)
      len += Math.hypot(
        num(s.pts, i) - num(s.pts, i - 2),
        num(s.pts, i + 1) - num(s.pts, i - 1),
      );
    // A typeset glyph is one quick sweep in the scene (~150 ms); its `speed` is a placeholder.
    if (s.fill?.d || s.fill?.rect) {
      ms += 150;
      continue;
    }
    ms += (len / Math.max(1, s.speed)) * 1000;
  }
  return Math.round(ms);
}

/** Renders the board's items as a PNG. */
export function renderBoard(
  items: readonly Item[],
  options: RenderOptions = {},
): Uint8Array {
  const s = options.scale ?? 0.75;
  const canvas = new Canvas(
    Math.round(BOARD_W * s),
    Math.round(BOARD_H * s),
    BACKGROUND,
  );
  if (options.grid) drawGrid(canvas, s);
  for (const st of boardStrokes(items)) {
    if (st.fill?.d && st.fill.m) {
      const m = st.fill.m;
      const polys = flattenPath(st.fill.d, 8).map((p) =>
        p.map(
          (v, i) =>
            (i % 2
              ? num(m, 1) * num(p, i - 1) + num(m, 3) * v + num(m, 5)
              : num(m, 0) * v + num(m, 2) * num(p, i + 1) + num(m, 4)) * s,
        ),
      );
      canvas.fill(polys, st.color);
    } else if (st.fill?.rect) {
      const rect = st.fill.rect;
      const [x, y, w, h] = [
        num(rect, 0) * s,
        num(rect, 1) * s,
        num(rect, 2) * s,
        num(rect, 3) * s,
      ];
      canvas.fill([[x, y, x + w, y, x + w, y + h, x, y + h]], st.color);
    } else if (st.pts.length >= 2)
      canvas.line(
        st.pts.map((v) => v * s),
        Math.max(1.2, st.width * s),
        st.color,
      );
  }
  return canvas.png();
}

/** The grid cell a board point is in ("F4"); cells are 100 px. */
export function cellAt(x: number, y: number): string {
  const col = Math.min(15, Math.max(0, Math.floor(x / 100)));
  const row = Math.min(8, Math.max(0, Math.floor(y / 100)));
  return `${String.fromCharCode(65 + col)}${row + 1}`;
}

function drawGrid(canvas: Canvas, s: number): void {
  for (let x = 100; x < BOARD_W; x += 100)
    canvas.line([x * s, 0, x * s, BOARD_H * s], 1, GRID_LINE);
  for (let y = 100; y < BOARD_H; y += 100)
    canvas.line([0, y * s, BOARD_W * s, y * s], 1, GRID_LINE);
  const pen: PenState = { ...DEFAULT_PEN, color: GRID_TEXT, width: 2 };
  const label = (x: number, y: number, text: string, size = 16) => {
    for (const step of planOp({ op: "text", a: [x, y, size], t: text }, pen))
      if (step.kind === "stroke")
        canvas.line(
          step.stroke.pts.map((v) => v * s),
          1.2,
          GRID_TEXT,
        );
  };
  // Cell names: letters across the top, numbers down the left.
  for (let c = 0; c < 16; c++)
    label(c * 100 + 44, 22, String.fromCharCode(65 + c), 18);
  for (let r = 0; r < 9; r++) label(6, r * 100 + 58, String(r + 1), 18);
  // Line coordinates: along the bottom and the right.
  for (let x = 100; x < BOARD_W; x += 100)
    label(x + 4, BOARD_H - 8, String(x), 14);
  for (let y = 100; y < BOARD_H; y += 100)
    label(BOARD_W - 42, y - 5, String(y), 14);
}

/** The object an id belongs to: `house` for `house.door`. */
const ownerOf = (id: string) => id.split(".")[0] ?? id;
const isWriting = (item: Item) => /^<(text|tex)\b/.test(item.line);

/**
 * What the ink says about the board, for the looker: things of different
 * objects whose chalk crosses, writing that something crosses, and things
 * running off the edge. Measured on a coarse grid of the real strokes, so a
 * roof meeting its walls (one object) never counts, and touching barely does.
 * Some overlaps are meant (a person in front of a house); the looker decides.
 */
export function inkProblems(items: readonly Item[], max = 8): string[] {
  const CELL = 10;
  const cols = Math.ceil(BOARD_W / CELL);
  const rows = Math.ceil(BOARD_H / CELL);
  // Each item's cells; strokes are sampled every few px.
  const cells: Set<number>[] = items.map((item) => {
    const own = new Set<number>();
    for (const st of boardStrokes([item])) {
      const pts = st.fill?.d || st.fill?.rect ? [] : st.pts;
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const [ax, ay] = [num(pts, i), num(pts, i + 1)];
        const [bx, by] =
          i + 3 < pts.length ? [num(pts, i + 2), num(pts, i + 3)] : [ax, ay];
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 4));
        for (let s = 0; s <= steps; s++) {
          const x = Math.floor((ax + ((bx - ax) * s) / steps) / CELL);
          const y = Math.floor((ay + ((by - ay) * s) / steps) / CELL);
          if (x >= 0 && y >= 0 && x < cols && y < rows) own.add(y * cols + x);
        }
      }
    }
    // Writing counts its whole box: a line through a word's gaps still crosses it.
    if (isWriting(item)) {
      const [x0, y0, x1, y1] = item.bbox;
      for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++)
        for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++)
          if (x >= 0 && y >= 0 && x < cols && y < rows) own.add(y * cols + x);
    }
    return own;
  });
  // Pairs of items whose ink shares cells, and how many cells.
  const shared = new Map<string, { a: Item; b: Item; n: number }>();
  const byCell = new Map<number, number[]>();
  cells.forEach((own, i) => {
    for (const c of own) {
      const list = byCell.get(c) ?? [];
      for (const j of list) {
        const a = items[j];
        const b = items[i];
        if (!a || !b || ownerOf(a.id) === ownerOf(b.id)) continue;
        const key = `${j} ${i}`;
        const pair = shared.get(key);
        if (pair) pair.n++;
        else shared.set(key, { a, b, n: 1 });
      }
      list.push(i);
      byCell.set(c, list);
    }
  });
  const found: { text: string; weight: number }[] = [];
  for (const { a, b, n } of shared.values()) {
    const writing = isWriting(a) ? a : isWriting(b) ? b : undefined;
    if (writing) {
      const other = writing === a ? b : a;
      if (n >= 2)
        found.push({
          text: `writing #${writing.id} is crossed by #${other.id}`,
          weight: 1000 + n,
        });
    } else if (n >= 4)
      found.push({
        text: `#${a.id} and #${b.id} cross or overlap (${n * CELL} px of chalk)`,
        weight: n,
      });
  }
  for (const item of items) {
    const [x0, y0, x1, y1] = item.bbox;
    const sides = [
      x0 < 0 && "left",
      x1 > BOARD_W && "right",
      y0 < 0 && "top",
      y1 > BOARD_H && "bottom",
    ].filter(Boolean);
    if (sides.length)
      found.push({
        text: `#${item.id} runs off the ${sides.join(" and ")} edge`,
        weight: 2000,
      });
  }
  return found
    .sort((p, q) => q.weight - p.weight)
    .slice(0, max)
    .map((f) => f.text);
}
