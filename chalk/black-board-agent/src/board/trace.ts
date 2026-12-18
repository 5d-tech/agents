// A picture becomes pen strokes. A hidden reference (light lines on a dark
// ground, or dark on light) is decoded, thresholded, thinned to centerlines,
// linked into strokes, simplified, and ordered the way a hand would draw it:
// long outlines first, then the details nearest the pen. The ink is fitted into
// a box on the board. Deterministic and fast (tens of ms); no model involved.

import { inflateSync } from "node:zlib";
import { num } from "@agency/chalk/num";
import type { Op } from "@agency/chalk/ops";
import type { Box } from "./wire.ts";

export interface Gray {
  w: number;
  h: number;
  /** 0 (black) .. 255 (white), row by row. */
  px: Uint8Array;
}

/** Decodes an 8-bit, non-interlaced PNG to grey (alpha composited onto black). */
export function decodePng(bytes: Uint8Array): Gray {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x89504e47) throw new Error("not a PNG");
  let w = 0;
  let h = 0;
  let depth = 0;
  let type = 0;
  let palette: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= bytes.length; ) {
    const len = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + len);
    if (name === "IHDR") {
      const b = new DataView(body.buffer, body.byteOffset, body.byteLength);
      w = b.getUint32(0);
      h = b.getUint32(4);
      depth = num(body, 8);
      type = num(body, 9);
      if (body[12] !== 0) throw new Error("interlaced PNG");
    } else if (name === "PLTE") palette = body;
    else if (name === "IDAT") idat.push(body);
    else if (name === "IEND") break;
    at += 12 + len;
  }
  if (depth !== 8) throw new Error(`PNG bit depth ${depth}`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channels) throw new Error(`PNG color type ${type}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const out = new Uint8Array(w * h);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const filter = num(raw, y * (stride + 1));
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? num(cur, i - channels) : 0;
      const b = num(prev, i);
      const c = i >= channels ? num(prev, i - channels) : 0;
      const x = num(line, i);
      let v = x;
      if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + ((a + b) >> 1);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = x * channels;
      let lum: number;
      let alpha = 255;
      if (type === 3) {
        const p = num(cur, o) * 3;
        lum = palette
          ? 0.299 * num(palette, p) +
            0.587 * num(palette, p + 1) +
            0.114 * num(palette, p + 2)
          : 0;
      } else if (channels >= 3)
        lum =
          0.299 * num(cur, o) +
          0.587 * num(cur, o + 1) +
          0.114 * num(cur, o + 2);
      else lum = num(cur, o);
      if (type === 4) alpha = num(cur, o + 1);
      if (type === 6) alpha = num(cur, o + 3);
      out[y * w + x] = Math.round((lum * alpha) / 255);
    }
    prev = cur;
  }
  return { w, h, px: out };
}

/** Area-average downscale so the longer side is at most `max`. */
function shrink(g: Gray, max: number): Gray {
  const f = Math.max(g.w, g.h) / max;
  if (f <= 1) return g;
  const w = Math.max(1, Math.round(g.w / f));
  const h = Math.max(1, Math.round(g.h / f));
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * f);
      const y0 = Math.floor(y * f);
      const x1 = Math.min(g.w, Math.floor((x + 1) * f));
      const y1 = Math.min(g.h, Math.floor((y + 1) * f));
      let sum = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          sum += num(g.px, yy * g.w + xx);
          n++;
        }
      px[y * w + x] = n ? Math.round(sum / n) : 0;
    }
  return { w, h, px };
}

/** Otsu's threshold over a grey histogram. */
function otsu(px: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of px) hist[v] = num(hist, v) + 1;
  const total = px.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * num(hist, i);
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let at = 128;
  for (let t = 0; t < 256; t++) {
    wB += num(hist, t);
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * num(hist, t);
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      at = t;
    }
  }
  return at;
}

const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];

/** Ink pixels: the minority side of the threshold (lines are thin). */
function inkMask(g: Gray): Uint8Array {
  const t = otsu(g.px);
  let bright = 0;
  for (const v of g.px) if (v > t) bright++;
  const lightLines = bright <= g.px.length / 2;
  const m = new Uint8Array(g.w * g.h);
  for (let i = 0; i < m.length; i++)
    m[i] = (lightLines ? num(g.px, i) > t : num(g.px, i) <= t) ? 1 : 0;
  return m;
}

/** Drops specks: 8-connected components smaller than `min` pixels. */
function despeckle(m: Uint8Array, w: number, h: number, min: number): void {
  const seen = new Uint8Array(m.length);
  const stack: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue;
    const comp: number[] = [];
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop();
      if (p === undefined) break;
      comp.push(p);
      const x = p % w;
      const y = (p - x) / w;
      for (let k = 0; k < 8; k++) {
        const nx = x + num(DX, k);
        const ny = y + num(DY, k);
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (m[q] && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (comp.length < min) for (const p of comp) m[p] = 0;
  }
}

/** Zhang-Suen thinning, in place: lines become one pixel wide. */
function thin(m: Uint8Array, w: number, h: number): void {
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= w || y >= h ? 0 : num(m, y * w + x);
  for (let changed = true; changed; ) {
    changed = false;
    for (const pass of [0, 1]) {
      const drop: number[] = [];
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          if (!m[y * w + x]) continue;
          // P2..P9 clockwise from north.
          const p = [
            at(x, y - 1),
            at(x + 1, y - 1),
            at(x + 1, y),
            at(x + 1, y + 1),
            at(x, y + 1),
            at(x - 1, y + 1),
            at(x - 1, y),
            at(x - 1, y - 1),
          ];
          const b = p.reduce((s, v) => s + v, 0);
          if (b < 2 || b > 6) continue;
          let a = 0;
          for (let i = 0; i < 8; i++) if (!p[i] && p[(i + 1) % 8]) a++;
          if (a !== 1) continue;
          const [p2, p4, p6, p8] = [num(p, 0), num(p, 2), num(p, 4), num(p, 6)];
          if (
            pass === 0
              ? p2 * p4 * p6 || p4 * p6 * p8
              : p2 * p4 * p8 || p2 * p6 * p8
          )
            continue;
          drop.push(y * w + x);
        }
      for (const i of drop) m[i] = 0;
      if (drop.length) changed = true;
    }
  }
}

/**
 * Removes the extra pixel thinning leaves at each stair-step corner: one whose
 * neighbours stay connected without it. Otherwise it reads as a junction and
 * every step on a curve would break the stroke.
 */
function unstair(m: Uint8Array, w: number, h: number): void {
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      if (!m[y * w + x]) continue;
      const on: number[] = [];
      for (let k = 0; k < 8; k++)
        if (m[(y + num(DY, k)) * w + x + num(DX, k)]) on.push(k);
      if (on.length < 2) continue;
      // Are the neighbours one 8-connected group by themselves?
      const group = new Set([num(on, 0)]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const k of on)
          if (!group.has(k))
            for (const g of group)
              if (
                Math.abs(num(DX, k) - num(DX, g)) <= 1 &&
                Math.abs(num(DY, k) - num(DY, g)) <= 1
              ) {
                group.add(k);
                grew = true;
                break;
              }
      }
      if (group.size === on.length) m[y * w + x] = 0;
    }
}

type Pt = [number, number];

/** The point at `i`, or a NaN point past the end (callers stay in bounds). */
const ptAt = (p: readonly Pt[], i: number): Pt =>
  p[i] ?? [Number.NaN, Number.NaN];

/** Skeleton pixels linked into polylines: walks between endpoints and junctions, then loops. */
function linkSkeleton(m: Uint8Array, w: number, h: number): Pt[][] {
  const nbrs = (p: number): number[] => {
    const x = p % w;
    const y = (p - x) / w;
    const out: number[] = [];
    for (let k = 0; k < 8; k++) {
      const nx = x + num(DX, k);
      const ny = y + num(DY, k);
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && m[ny * w + nx])
        out.push(ny * w + nx);
    }
    return out;
  };
  const deg = new Uint8Array(m.length);
  for (let p = 0; p < m.length; p++) if (m[p]) deg[p] = nbrs(p).length;
  const used = new Uint8Array(m.length);
  const pt = (p: number): Pt => [p % w, Math.floor(p / w)];
  const paths: Pt[][] = [];
  const walk = (start: number, first: number) => {
    const path = [start, first];
    let prev = start;
    let cur = first;
    if (deg[cur] === 2) used[cur] = 1;
    while (deg[cur] === 2) {
      const next = nbrs(cur).find(
        (q) => q !== prev && !(deg[q] === 2 && used[q]) && q !== start,
      );
      if (next === undefined) {
        // A loop closing back on its node.
        if (nbrs(cur).includes(start) && path.length > 3) path.push(start);
        break;
      }
      path.push(next);
      if (deg[next] === 2) used[next] = 1;
      prev = cur;
      cur = next;
    }
    // A short branch from a junction to a dead end is a thinning spur, not a line.
    const spur =
      path.length <= 5 &&
      (num(deg, start) >= 3
        ? deg[cur] === 1
        : deg[start] === 1 && num(deg, cur) >= 3);
    if (!spur) paths.push(path.map(pt));
  };
  const joined = new Set<string>();
  for (let p = 0; p < m.length; p++) {
    if (!m[p] || deg[p] === 2) continue;
    for (const q of nbrs(p)) {
      if (deg[q] === 2) {
        if (!used[q]) walk(p, q);
      } else {
        const key = p < q ? `${p}-${q}` : `${q}-${p}`;
        if (!joined.has(key)) {
          joined.add(key);
          paths.push([pt(p), pt(q)]);
        }
      }
    }
  }
  // Closed loops have no endpoints or junctions.
  for (let p = 0; p < m.length; p++) {
    if (!m[p] || deg[p] !== 2 || used[p]) continue;
    used[p] = 1;
    const next = nbrs(p).find((q) => !used[q]);
    if (next !== undefined) {
      walk(p, next);
      paths.at(-1)?.push(pt(p));
    }
  }
  return paths;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Joins strokes that meet end to end and carry on in the same direction
 * (through a junction or a small gap). One pass: candidate pairs of ends are
 * found through a grid, best first; each end joins at most once, and no chain
 * closes on itself.
 */
function joinStrokes(paths: Pt[][], gap: number): Pt[][] {
  const live = paths.filter((p) => p.length >= 2);
  // Direction leaving a stroke at an end, averaged over a few points.
  const outDir = (p: Pt[], atEnd: boolean): Pt => {
    const n = Math.min(p.length - 1, 5);
    const a = atEnd ? ptAt(p, p.length - 1) : ptAt(p, 0);
    const b = atEnd ? ptAt(p, p.length - 1 - n) : ptAt(p, n);
    const l = dist(a, b) || 1;
    return [(a[0] - b[0]) / l, (a[1] - b[1]) / l];
  };
  // End k of path i: k = 2i (start) or 2i + 1 (end).
  const ends = live.flatMap((p) => [
    { at: ptAt(p, 0), dir: outDir(p, false) },
    { at: ptAt(p, p.length - 1), dir: outDir(p, true) },
  ]);
  const cell = (q: Pt) => `${Math.floor(q[0] / gap)},${Math.floor(q[1] / gap)}`;
  const grid = new Map<string, number[]>();
  for (const [k, e] of ends.entries()) {
    const key = cell(e.at);
    const list = grid.get(key);
    if (list) list.push(k);
    else grid.set(key, [k]);
  }
  const pairs: { a: number; b: number; score: number }[] = [];
  for (const [k, e] of ends.entries()) {
    const cx = Math.floor(e.at[0] / gap);
    const cy = Math.floor(e.at[1] / gap);
    for (let gx = cx - 1; gx <= cx + 1; gx++)
      for (let gy = cy - 1; gy <= cy + 1; gy++)
        for (const j of grid.get(`${gx},${gy}`) ?? []) {
          if (j <= k || j >> 1 === k >> 1) continue;
          const f = ends[j];
          if (!f) continue;
          const d = dist(e.at, f.at);
          if (d > gap) continue;
          // Continuing straight on: one leaves the way the other comes in.
          const along = -(e.dir[0] * f.dir[0] + e.dir[1] * f.dir[1]);
          if (along >= 0.75)
            pairs.push({ a: k, b: j, score: along - d / (gap * 4) });
        }
  }
  pairs.sort((x, y) => y.score - x.score);
  const link = new Int32Array(ends.length).fill(-1);
  const root = live.map((_, i) => i);
  const find = (i: number): number => {
    while (root[i] !== i) {
      const up = num(root, num(root, i));
      root[i] = up;
      i = up;
    }
    return i;
  };
  for (const { a, b } of pairs) {
    if (link[a] !== -1 || link[b] !== -1) continue;
    const ra = find(a >> 1);
    const rb = find(b >> 1);
    if (ra === rb) continue;
    link[a] = b;
    link[b] = a;
    root[ra] = rb;
  }
  // Walk each chain from a free end.
  const done = new Uint8Array(live.length);
  const out: Pt[][] = [];
  for (let i = 0; i < live.length; i++) {
    if (done[i]) continue;
    let k =
      link[2 * i] === -1 ? 2 * i : link[2 * i + 1] === -1 ? 2 * i + 1 : -1;
    if (k === -1) continue;
    const chain: Pt[] = [];
    while (k !== -1) {
      const p = k >> 1;
      done[p] = 1;
      const path = live[p] ?? [];
      // Enter at end k, leave at the other end.
      chain.push(...(k % 2 === 0 ? path : [...path].reverse()));
      const exit = k ^ 1;
      k = num(link, exit);
    }
    out.push(chain);
  }
  return out;
}

/** Ramer-Douglas-Peucker. */
function simplify(p: Pt[], eps: number): Pt[] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = 1;
  keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const span = stack.pop();
    if (!span) break;
    const [s, e] = span;
    const a = ptAt(p, s);
    const b = ptAt(p, e);
    const len = dist(a, b);
    let far = -1;
    let at = -1;
    for (let i = s + 1; i < e; i++) {
      const q = ptAt(p, i);
      const d = len
        ? Math.abs(
            (b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1]),
          ) / len
        : dist(a, q);
      if (d > far) {
        far = d;
        at = i;
      }
    }
    if (far > eps) {
      keep[at] = 1;
      stack.push([s, at], [at, e]);
    }
  }
  return p.filter((_, i) => keep[i]);
}

/** One round of Chaikin corner cutting; ends stay put. */
function smooth(p: Pt[]): Pt[] {
  if (p.length < 3) return p;
  const out: Pt[] = [ptAt(p, 0)];
  for (let i = 0; i < p.length - 1; i++) {
    const a = ptAt(p, i);
    const b = ptAt(p, i + 1);
    out.push(
      [0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]],
      [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]],
    );
  }
  out.push(ptAt(p, p.length - 1));
  return out;
}

const lengthOf = (p: Pt[]) =>
  p.reduce((s, q, i) => (i ? s + dist(ptAt(p, i - 1), q) : 0), 0);

/**
 * Drops strokes that mostly retrace ink already kept: side branches thinning
 * leaves along a stair-stepped edge, and the twin of a doubled line. Longest
 * first; a stroke goes when 80% of it lies within `r` px of kept ink.
 */
function dropRedundant(paths: Pt[][], w: number, h: number, r: number): Pt[][] {
  const covered = new Uint8Array(w * h);
  const along = (p: Pt[], visit: (x: number, y: number) => void) => {
    for (let i = 1; i < p.length; i++) {
      const a = ptAt(p, i - 1);
      const b = ptAt(p, i);
      const n = Math.max(1, Math.ceil(dist(a, b)));
      for (let t = 0; t <= n; t++)
        visit(a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n);
    }
    if (p.length === 1) visit(ptAt(p, 0)[0], ptAt(p, 0)[1]);
  };
  const kept: Pt[][] = [];
  for (const p of [...paths].sort((a, b) => lengthOf(b) - lengthOf(a))) {
    let n = 0;
    let hit = 0;
    along(p, (x, y) => {
      n++;
      const xi = Math.round(x);
      const yi = Math.round(y);
      if (xi >= 0 && yi >= 0 && xi < w && yi < h && covered[yi * w + xi]) hit++;
    });
    if (n && hit / n >= 0.8) continue;
    kept.push(p);
    const rr = Math.ceil(r);
    along(p, (x, y) => {
      for (let dy = -rr; dy <= rr; dy++)
        for (let dx = -rr; dx <= rr; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const xi = Math.round(x) + dx;
          const yi = Math.round(y) + dy;
          if (xi >= 0 && yi >= 0 && xi < w && yi < h) covered[yi * w + xi] = 1;
        }
    });
  }
  return kept;
}

/** Drawing order: long outlines first (top first), then the rest, each nearest the pen; a stroke may run backwards. */
function order(paths: Pt[][]): Pt[][] {
  const lens = paths.map(lengthOf);
  const longest = Math.max(0, ...lens);
  const tiers = [
    paths.filter((_, i) => num(lens, i) >= longest * 0.3),
    paths.filter((_, i) => num(lens, i) < longest * 0.3),
  ];
  const out: Pt[][] = [];
  let pen: Pt | undefined;
  for (const tier of tiers) {
    const left = [...tier];
    if (!pen && left.length) {
      // Start at the top.
      const top = left.reduce(
        (bi, p, i) =>
          Math.min(...p.map((q) => q[1])) <
          Math.min(...(left[bi] ?? []).map((q) => q[1]))
            ? i
            : bi,
        0,
      );
      pen = ptAt(left[top] ?? [], 0);
    }
    while (left.length) {
      let bi = 0;
      let rev = false;
      let bd = Number.POSITIVE_INFINITY;
      for (const [i, p] of left.entries()) {
        const from = pen ?? ptAt(p, 0);
        const ds = dist(from, ptAt(p, 0));
        const de = dist(from, ptAt(p, p.length - 1));
        if (ds < bd) [bi, rev, bd] = [i, false, ds];
        if (de < bd) [bi, rev, bd] = [i, true, de];
      }
      const p = left.splice(bi, 1)[0] ?? [];
      const s = rev ? [...p].reverse() : p;
      out.push(s);
      pen = ptAt(s, s.length - 1);
    }
  }
  return out;
}

export interface TraceOptions {
  /** Ink color (#rrggbb) and chalk width in board px. */
  color?: string;
  width?: number;
  /** Working resolution: the longer side, in pixels. */
  detail?: number;
  /** At most this many strokes (the longest are kept). */
  maxStrokes?: number;
}

export interface Traced {
  ops: Op[];
  /** Board px, where the ink landed: [x0, y0, x1, y1]. */
  bbox: Box;
  strokes: number;
}

/** Traces a picture's lines into chalk strokes fitted (centred, aspect kept) into `box` (board px). */
export function traceImage(
  img: Gray,
  box: Box,
  options: TraceOptions = {},
): Traced {
  const g = shrink(img, options.detail ?? 360);
  const { w, h } = g;
  const m = inkMask(g);
  despeckle(m, w, h, Math.max(6, Math.round((w * h) / 20000)));
  thin(m, w, h);
  unstair(m, w, h);
  let paths = dropRedundant(joinStrokes(linkSkeleton(m, w, h), 3), w, h, 2);
  paths = paths
    .map((p) => smooth(simplify(p, 0.9)))
    .filter((p) => lengthOf(p) >= 4);
  if (options.maxStrokes && paths.length > options.maxStrokes)
    paths = paths
      .sort((a, b) => lengthOf(b) - lengthOf(a))
      .slice(0, options.maxStrokes);
  paths = order(paths);
  // Fit the ink's own extent into the box.
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const p of paths)
    for (const [x, y] of p) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  const ops: Op[] = [
    { op: "color", t: options.color ?? "#f2f2f2" },
    { op: "width", a: [options.width ?? 3] },
  ];
  if (!paths.length)
    return { ops, bbox: [box[0], box[1], box[0], box[1]], strokes: 0 };
  const s = Math.min(
    box[2] / Math.max(1, x1 - x0),
    box[3] / Math.max(1, y1 - y0),
  );
  const ox = box[0] + (box[2] - (x1 - x0) * s) / 2;
  const oy = box[1] + (box[3] - (y1 - y0) * s) / 2;
  const r = (v: number) => Math.round(v * 10) / 10;
  for (const p of paths)
    ops.push({
      op: "path",
      a: p.flatMap(([x, y]) => [r(ox + (x - x0) * s), r(oy + (y - y0) * s)]),
    });
  return {
    ops,
    bbox: [r(ox), r(oy), r(ox + (x1 - x0) * s), r(oy + (y1 - y0) * s)],
    strokes: paths.length,
  };
}
