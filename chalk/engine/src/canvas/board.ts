// The board (ink canvas, kept as vectors so a resize redraws it sharply) and
// the animator (a queue of steps played by an always-visible cursor).
//
// Timing is progress-based with carried-over time. Each phase has a base
// duration and a progress 0..1; every frame advances it by the elapsed time
// times the live speed for its kind (text or shape). So a speed change or a
// pause acts on the stroke in progress, not just on the next one. When a phase
// ends between two frames, the leftover time flows into the next phase, so a
// burst of small strokes (handwriting) keeps its pace on a slow frame rate.

import { num } from "../num.ts";
import { BOARD_H, BOARD_W, clampPace, type SpeedScope } from "../ops.ts";
import type { Step, Stroke, StrokeClass } from "../strokes.ts";

/** One stroke on the canvas, with how much of it is drawn. */
export interface Rec {
  group: string;
  /** A filled glyph or rule, revealed left to right over [x0, x1]. */
  fill?: {
    path?: Path2D;
    m?: number[];
    rect?: number[];
    x0: number;
    x1: number;
    y0: number;
    y1: number;
  };
  color: string;
  width: number;
  pts: number[];
  /** Cumulative length at each point. */
  cum: number[];
  total: number;
  /** How much of it is on the canvas. */
  drawn: number;
}

function record(stroke: Stroke): Rec {
  const cum = [0];
  for (let i = 2; i < stroke.pts.length; i += 2) {
    const dx = num(stroke.pts, i) - num(stroke.pts, i - 2);
    const dy = num(stroke.pts, i + 1) - num(stroke.pts, i - 1);
    cum.push(num(cum, cum.length - 1) + Math.hypot(dx, dy));
  }
  const fill = stroke.fill && fillOf(stroke);
  return {
    group: stroke.group ?? "",
    fill,
    color: stroke.color,
    width: stroke.width,
    pts: stroke.pts,
    cum,
    total: num(cum, cum.length - 1),
    drawn: 0,
  };
}

const paths = new Map<string, Path2D>();

function fillOf(stroke: Stroke): Rec["fill"] {
  const f = stroke.fill;
  if (!f) return undefined;
  const xs = stroke.pts.filter((_, i) => i % 2 === 0);
  const ys = stroke.pts.filter((_, i) => i % 2 === 1);
  let path: Path2D | undefined;
  if (f.d) {
    path = paths.get(f.d);
    if (!path) {
      path = new Path2D(f.d);
      paths.set(f.d, path);
    }
  }
  return {
    path,
    m: f.m,
    rect: f.rect,
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys),
  };
}

/** A position on the board, in board px. */
interface BoardPoint {
  x: number;
  y: number;
}

/** A position along a stroke, and the index of the last point at or before it. */
interface StrokePoint extends BoardPoint {
  i: number;
}

/** Index of the last point at or before length `len`, and that point's position at `len`. */
function pointAt(rec: Rec, len: number): StrokePoint {
  const { cum, pts } = rec;
  if (len <= 0 || cum.length === 1)
    return { i: 0, x: num(pts, 0), y: num(pts, 1) };
  if (len >= rec.total) {
    const last = cum.length - 1;
    return {
      i: last,
      x: num(pts, last * 2),
      y: num(pts, last * 2 + 1),
    };
  }
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (num(cum, mid) <= len) lo = mid;
    else hi = mid;
  }
  const seg = num(cum, hi) - num(cum, lo) || 1;
  const t = (len - num(cum, lo)) / seg;
  return {
    i: lo,
    x: num(pts, lo * 2) + (num(pts, hi * 2) - num(pts, lo * 2)) * t,
    y: num(pts, lo * 2 + 1) + (num(pts, hi * 2 + 1) - num(pts, lo * 2 + 1)) * t,
  };
}

/** Where an object's ink shows: p -> k·p + (dx, dy), maybe recolored, or not at all. */
interface Placement {
  dx: number;
  dy: number;
  k: number;
  color?: string;
  hidden?: boolean;
}

export class Board {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  #records: Rec[] = [];
  /** Per-object transform (p -> k·p + (dx, dy), board px) and recolor. */
  #groups = new Map<
    string,
    { dx: number; dy: number; k: number; color?: string }
  >();
  /** Where an object pinned to a page element sits now (anchor.ts), added to
   * its group's move; null while its element isn't on the page. Kept apart
   * from #groups because a redraw of the object erases its group first. */
  #anchors = new Map<string, { dx: number; dy: number } | null>();
  /** "board": the 1600 x 900 board scaled to fit. "page": one unit is one CSS
   * pixel of the root, from its top-left corner (a clear surface). */
  #fit: "board" | "page" = "board";
  /** The board region fitted on screen (board px). */
  #view: [number, number, number, number] = [0, 0, BOARD_W, BOARD_H];
  scale = 1;
  offX = 0;
  offY = 0;
  #dpr = 1;
  onFirstInk?: () => void;

  constructor(readonly root: HTMLElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.id = "ink";
    root.appendChild(this.canvas);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    this.ctx = ctx;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(root);
  }

  get isEmpty(): boolean {
    return this.#records.length === 0;
  }

  resize(): void {
    const w = this.root.clientWidth || window.innerWidth;
    const h = this.root.clientHeight || window.innerHeight;
    this.#dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(w * this.#dpr);
    this.canvas.height = Math.round(h * this.#dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    if (this.#fit === "page") {
      this.scale = 1;
      this.offX = 0;
      this.offY = 0;
      this.#redraw();
      return;
    }
    // Fit the view (the whole board unless something overflowed), centered.
    const [vx0, vy0, vx1, vy1] = this.#view;
    this.scale = Math.min(w / (vx1 - vx0), h / (vy1 - vy0)) * 0.96;
    this.offX = (w - (vx1 - vx0) * this.scale) / 2 - vx0 * this.scale;
    this.offY = (h - (vy1 - vy0) * this.scale) / 2 - vy0 * this.scale;
    this.#redraw();
  }

  setFit(fit: "board" | "page"): void {
    this.#fit = fit;
    this.resize();
  }

  /** Places pinned objects: an offset, null to hide one, undefined to unpin it. */
  anchor(
    changes: [string, { dx: number; dy: number } | null | undefined][],
  ): void {
    for (const [id, at] of changes)
      if (at === undefined) this.#anchors.delete(id);
      else this.#anchors.set(id, at);
    if (changes.length) this.#redraw();
  }

  hasAnchor(id: string): boolean {
    return this.#anchors.has(id);
  }

  /** Fits a board region on screen (undefined = the whole board). */
  setView(rect?: [number, number, number, number]): void {
    this.#view = rect ?? [0, 0, BOARD_W, BOARD_H];
    this.resize();
  }

  /** Removes the ink of these objects (exact ids). */
  erase(ids: string[]): void {
    const gone = new Set(ids);
    const before = this.#records.length;
    this.#records = this.#records.filter((r) => !gone.has(r.group));
    for (const id of ids) this.#groups.delete(id);
    if (this.#records.length !== before) this.#redraw();
  }

  /** Moves / scales (cumulative) and/or recolors an object. */
  update(id: string, dx: number, dy: number, color?: string, k = 1): void {
    const old = this.#groups.get(id);
    this.#groups.set(id, { dx, dy, k, color: color ?? old?.color });
    this.#redraw();
  }

  #offset(rec: Pick<Rec, "group">): Placement {
    const g = this.#groups.get(rec.group) ?? { dx: 0, dy: 0, k: 1 };
    const pin = this.#anchors.get(rec.group);
    if (pin === undefined) return g;
    if (pin === null) return { ...g, hidden: true };
    return { ...g, dx: g.dx + pin.dx, dy: g.dy + pin.dy };
  }

  /** Board coordinates → CSS pixels inside root. */
  toScreen(x: number, y: number): [number, number] {
    return [this.offX + x * this.scale, this.offY + y * this.scale];
  }

  #applyTransform(dx = 0, dy = 0, k = 1): void {
    const s = this.scale * this.#dpr;
    this.ctx.setTransform(
      s * k,
      0,
      0,
      s * k,
      (this.offX + dx * this.scale) * this.#dpr,
      (this.offY + dy * this.scale) * this.#dpr,
    );
    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";
  }

  #redraw(): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const rec of this.#records) {
      const drawn = rec.drawn;
      rec.drawn = 0;
      this.#paint(rec, drawn);
    }
  }

  add(stroke: Stroke): Rec {
    const rec = record(stroke);
    this.#records.push(rec);
    return rec;
  }

  clear(): void {
    this.#records = [];
    this.#groups.clear();
    this.#anchors.clear();
    this.#view = [0, 0, BOARD_W, BOARD_H];
    this.resize();
  }

  /** Extends the visible part of a stroke to length `len`. */
  drawTo(rec: Rec, len: number): void {
    if (len <= rec.drawn && !(rec.total === 0 && rec.drawn === 0 && len > 0))
      return;
    this.#paint(rec, len);
  }

  #paint(rec: Rec, len: number): void {
    const ctx = this.ctx;
    const g = this.#offset(rec);
    if (g.hidden) {
      // Its element is off the page: count it as drawn, show nothing.
      rec.drawn = rec.total ? Math.max(rec.drawn, Math.min(len, rec.total)) : 1;
      return;
    }
    this.#applyTransform(g.dx, g.dy, g.k);
    ctx.strokeStyle = g.color ?? rec.color;
    ctx.fillStyle = g.color ?? rec.color;
    // Chalk keeps its width when an object is scaled.
    ctx.lineWidth = rec.width / g.k;
    if (rec.fill) {
      // Reveal the slice of the glyph between what was drawn and `len`.
      const f = rec.fill;
      const to = Math.min(len, rec.total);
      const span = f.x1 - f.x0 || 1;
      const a = f.x0 + span * (rec.total ? rec.drawn / rec.total : 0);
      const b = f.x0 + span * (rec.total ? to / rec.total : 1);
      if (b <= a && rec.drawn > 0) return;
      ctx.save();
      ctx.beginPath();
      // A little bleed so slices join without seams; the outline stays inside.
      ctx.rect(a - 0.5, -1e5, b - a + 1, 2e5);
      ctx.clip();
      if (f.rect)
        ctx.fillRect(
          num(f.rect, 0),
          num(f.rect, 1),
          num(f.rect, 2),
          num(f.rect, 3),
        );
      else if (f.path && f.m) {
        ctx.transform(
          num(f.m, 0),
          num(f.m, 1),
          num(f.m, 2),
          num(f.m, 3),
          num(f.m, 4),
          num(f.m, 5),
        );
        ctx.fill(f.path);
      }
      ctx.restore();
      rec.drawn = rec.total ? to : 1;
      this.onFirstInk?.();
      return;
    }
    if (rec.total === 0) {
      // A dot.
      if (len <= 0) return;
      ctx.beginPath();
      ctx.arc(
        num(rec.pts, 0),
        num(rec.pts, 1),
        rec.width / 2 / g.k,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      rec.drawn = 1;
      this.onFirstInk?.();
      return;
    }
    const to = Math.min(len, rec.total);
    const a = pointAt(rec, rec.drawn);
    const b = pointAt(rec, to);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    for (let i = a.i + 1; i <= b.i; i++)
      ctx.lineTo(num(rec.pts, i * 2), num(rec.pts, i * 2 + 1));
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    rec.drawn = to;
    this.onFirstInk?.();
  }

  /** Where the pen tip is on a partly drawn stroke. */
  tip(rec: Rec, len: number): BoardPoint {
    const p = pointAt(rec, len);
    return this.placed(rec.group, p.x, p.y);
  }

  /** Where a point of an object's ink is on the board, after its moves and
   * the element it is pinned to. */
  placed(group: string, x: number, y: number): BoardPoint {
    const g = this.#offset({ group });
    return { x: x * g.k + g.dx, y: y * g.k + g.dy };
  }
}

/** What the animator draws on: the Board, or a stand-in in tests. */
export type Surface = Pick<
  Board,
  | "add"
  | "drawTo"
  | "tip"
  | "placed"
  | "erase"
  | "clear"
  | "update"
  | "setView"
  | "toScreen"
>;

/** What the animator moves: the cursor element, or a stand-in in tests. */
export interface Pen {
  readonly classList: Pick<DOMTokenList, "add" | "remove" | "toggle">;
  readonly style: Pick<CSSStyleDeclaration, "transform" | "setProperty">;
}

/** `dur` is the base duration (ms at live speed 1); `p` is progress 0..1. */
type Phase = { p: number; dur: number; cls: StrokeClass } & (
  | { kind: "travel"; fromX: number; fromY: number; toX: number; toY: number }
  | { kind: "draw"; rec: Rec }
  | { kind: "rest" }
);

/** Longest frame gap we advance by; after a hidden tab the drawing resumes
 * rather than jumping to the end. */
const MAX_FRAME_MS = 250;

const easeInOut = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t);

/** The thinking circle: radius (board px), one turn's time, and how long it takes to ease in or out. */
const CIRCLE_R = 16;
const CIRCLE_PERIOD_MS = 1100;
const CIRCLE_EASE_MS = 350;
/** Pen speed through a stroke: a little slower at both ends, never stopped. */
const strokeWarp = (t: number) =>
  t - (0.3 * Math.sin(2 * Math.PI * t)) / (2 * Math.PI);

/** The steps of one object's draw, queued together. */
interface Block {
  id: string;
  /** The pen has begun it: it can no longer be swapped out unseen. */
  started: boolean;
}

export class Animator {
  #queue: Step[] = [];
  /** Which block each queued step belongs to (same order as #queue). */
  #owners: (Block | undefined)[] = [];
  #phase: Phase | undefined;
  /** A stroke the cursor is travelling to; drawn next. */
  #pending: Stroke | undefined;
  /** Where the cursor rests (board coords). */
  #x = BOARD_W / 2;
  #y = BOARD_H * 0.55;
  /** Where it is drawn this frame, drift included. */
  #shownX = this.#x;
  #shownY = this.#y;
  #idleSince = 0;
  #color = "#f2f2f2";
  #penDown = false;
  #thinking = false;
  /** 0..1: how far the idle cursor has eased into its thinking circle. */
  #circling = 0;
  /** Where on the circle it is (radians). */
  #circleAngle = -Math.PI / 2;
  #paused = false;
  /** Live speed multipliers, set by controls ("faster", "text slower"). */
  #speed = new Map<StrokeClass, number>([
    ["text", 1],
    ["shape", 1],
  ]);
  #lastFrame = 0;
  /** Called when the queue drains. */
  onIdle?: () => void;
  /** Called after every frame. */
  onFrame?: () => void;

  #stopped = false;

  constructor(
    readonly board: Surface,
    readonly cursor: Pen,
  ) {
    const loop = (now: number) => {
      if (this.#stopped) return;
      this.#tick(now);
      this.onFrame?.();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** Ends the frame loop for good (the board is being removed). */
  stop(): void {
    this.#stopped = true;
  }

  get busy(): boolean {
    return this.#phase !== undefined || this.#hasWork();
  }

  get paused(): boolean {
    return this.#paused;
  }

  /** Live speed: `set` replaces it, `factor` multiplies it; clamped 0.25-4. */
  setSpeed(scope: SpeedScope, change: { set?: number; factor?: number }): void {
    for (const cls of scope === "all"
      ? (["text", "shape"] as const)
      : ([scope === "text" ? "text" : "shape"] as const)) {
      const now = this.#speed.get(cls) ?? 1;
      this.#speed.set(cls, clampPace(change.set ?? now * (change.factor ?? 1)));
    }
  }

  /** The cursor stops where it is (mid-stroke too) until resume. */
  pause(): void {
    this.#paused = true;
    this.cursor.classList.add("paused");
  }

  resume(): void {
    this.#paused = false;
    this.cursor.classList.remove("paused");
  }

  /** Wipes the board and drops everything not yet drawn. */
  clearAll(): void {
    this.#phase = undefined;
    this.#pending = undefined;
    this.#queue = [];
    this.#owners = [];
    this.board.clear();
  }

  setThinking(on: boolean): void {
    this.#thinking = on;
    this.cursor.classList.toggle("thinking", on && !this.busy);
  }

  /** Plays steps with the cursor. With `id`, they are that object's draw: a
   * later draw or erase of the object replaces them while the pen hasn't
   * started them (see `dropQueued`). */
  enqueue(steps: Step[], id?: string): void {
    const block = id ? { id, started: false } : undefined;
    this.#queue.push(...steps);
    this.#owners.push(...steps.map(() => block));
  }

  /** Removes queued draws of these objects that the pen hasn't started, so a
   * fix to something not drawn yet is drawn once, not drawn and then redrawn.
   * Returns how many draws it removed. */
  dropQueued(ids: readonly string[]): number {
    const gone = new Set<Block>();
    for (const b of this.#owners)
      if (b && !b.started && ids.includes(b.id)) gone.add(b);
    if (!gone.size) return 0;
    const keep = this.#owners.map((b) => !(b && gone.has(b)));
    this.#queue = this.#queue.filter((_, i) => keep[i]);
    this.#owners = this.#owners.filter((_, i) => keep[i]);
    return gone.size;
  }

  /** Applies steps at once, with no motion (replay). Anything still queued is
   * flushed first, so order is kept. */
  applyInstantly(steps: Step[]): void {
    this.finishAll();
    for (const step of steps) this.#applyNow(step);
  }

  /** Completes everything queued, at once. */
  finishAll(): void {
    if (this.#phase?.kind === "draw") {
      this.board.drawTo(this.#phase.rec, Infinity);
      const end = this.board.tip(this.#phase.rec, Infinity);
      this.#x = end.x;
      this.#y = end.y;
    } else if (this.#phase?.kind === "travel") {
      this.#x = this.#phase.toX;
      this.#y = this.#phase.toY;
    }
    this.#phase = undefined;
    if (this.#pending) {
      this.#applyNow({ kind: "stroke", stroke: this.#pending });
      this.#pending = undefined;
    }
    const rest = this.#queue;
    this.#queue = [];
    this.#owners = [];
    for (const step of rest) this.#applyNow(step);
  }

  #applyNow(step: Step): void {
    if (step.kind === "clear") this.board.clear();
    else if (step.kind === "erase") this.board.erase(step.ids);
    else if (step.kind === "update")
      this.board.update(step.id, step.dx, step.dy, step.color, step.k);
    else if (step.kind === "view") this.board.setView(step.rect);
    else if (step.kind === "move") {
      this.#x = step.x;
      this.#y = step.y;
    } else {
      const rec = this.board.add(step.stroke);
      this.board.drawTo(rec, Infinity);
      const end = this.board.tip(rec, Infinity);
      this.#x = end.x;
      this.#y = end.y;
      this.#color = step.stroke.color;
    }
    this.#shownX = this.#x;
    this.#shownY = this.#y;
  }

  /** Starts the next phase: the draw of a stroke the cursor just travelled
   * to, or the next queued step. */
  #begin(): void {
    const pending = this.#pending;
    if (pending) {
      this.#pending = undefined;
      const rec = this.board.add(pending);
      const dur =
        rec.total === 0
          ? 60 / pending.pace
          : Math.max(60 / pending.pace, (rec.total / pending.speed) * 1000);
      this.#phase = { kind: "draw", rec, p: 0, dur, cls: pending.cls };
      return;
    }
    const step = this.#queue.shift();
    const owner = this.#owners.shift();
    if (owner) owner.started = true;
    if (!step) {
      this.#phase = undefined;
      return;
    }
    if (
      step.kind === "clear" ||
      step.kind === "erase" ||
      step.kind === "update" ||
      step.kind === "view"
    ) {
      // Board changes that need no pen: applied when their turn comes, with a
      // short beat so a redraw reads as a separate action.
      this.#applyNow(step);
      this.#phase = {
        kind: "rest",
        p: 0,
        dur: step.kind === "view" ? 0 : 120,
        cls: "shape",
      };
      return;
    }
    let tx: number;
    let ty: number;
    const pace = step.kind === "stroke" ? step.stroke.pace : step.pace;
    if (step.kind === "stroke") {
      this.#color = step.stroke.color;
      this.#pending = step.stroke;
      // Travel to where the stroke will start on the board: a pinned or moved
      // object's points are relative to its element or its move.
      const start = this.board.placed(
        step.stroke.group ?? "",
        num(step.stroke.pts, 0),
        num(step.stroke.pts, 1),
      );
      tx = start.x;
      ty = start.y;
    } else {
      tx = step.x;
      ty = step.y;
    }
    // Pen-up travel: quick for the hop to the next letter, slower across the board.
    const dist = Math.hypot(tx - this.#shownX, ty - this.#shownY);
    const dur = dist < 1 ? 0 : Math.min(300, 40 + dist / 3) / pace;
    const cls = step.kind === "stroke" ? step.stroke.cls : "shape";
    this.#phase = {
      kind: "travel",
      fromX: this.#shownX,
      fromY: this.#shownY,
      toX: tx,
      toY: ty,
      p: 0,
      dur,
      cls,
    };
  }

  #hasWork(): boolean {
    return this.#pending !== undefined || this.#queue.length > 0;
  }

  #tick(now: number): void {
    let dt = this.#lastFrame
      ? Math.min(MAX_FRAME_MS, now - this.#lastFrame)
      : 0;
    this.#lastFrame = now;
    // The whole frame's time, for idle motion (the phase loop below uses up dt).
    const frameMs = dt;
    if (this.#paused) dt = 0;
    // Advance through every phase that ends within this frame, carrying time over.
    for (let guard = 0; guard < 1000; guard++) {
      const phase = this.#phase;
      if (!phase) {
        if (this.#paused || !this.#hasWork()) break;
        this.#begin();
        continue;
      }
      const rate =
        phase.kind === "rest" ? 1 : (this.#speed.get(phase.cls) ?? 1);
      const left = phase.dur > 0 ? ((1 - phase.p) * phase.dur) / rate : 0;
      if (dt < left) {
        phase.p += (dt * rate) / phase.dur;
        break;
      }
      dt -= left;
      if (phase.kind === "draw") {
        this.board.drawTo(phase.rec, Infinity);
        const tip = this.board.tip(phase.rec, Infinity);
        this.#x = tip.x;
        this.#y = tip.y;
      } else if (phase.kind === "travel") {
        this.#x = phase.toX;
        this.#y = phase.toY;
      }
      this.#shownX = this.#x;
      this.#shownY = this.#y;
      if (!this.#hasWork()) {
        this.#phase = undefined;
        this.#idleSince = now;
        this.onIdle?.();
        break;
      }
      this.#begin();
    }

    // Render the active phase.
    const phase = this.#phase;
    this.#penDown = false;
    if (phase?.kind === "travel") {
      const t = phase.dur ? easeInOut(Math.min(1, phase.p)) : 1;
      this.#shownX = phase.fromX + (phase.toX - phase.fromX) * t;
      this.#shownY = phase.fromY + (phase.toY - phase.fromY) * t;
    } else if (phase?.kind === "draw") {
      const len = phase.rec.total * strokeWarp(Math.min(1, phase.p));
      this.board.drawTo(phase.rec, phase.rec.total === 0 ? 1 : len);
      const tip = this.board.tip(phase.rec, len);
      this.#shownX = tip.x;
      this.#shownY = tip.y;
      this.#penDown = true;
    } else if (!phase) {
      // Idle: hover in place with a slow, small drift that eases in. While the
      // model is thinking it eases into small circles instead, and back out.
      const since = this.#idleSince ? now - this.#idleSince : 1000;
      const ramp = Math.min(1, since / 900);
      const s = now / 1000;
      const driftX = ramp * (Math.sin(s * 0.9) * 5 + Math.sin(s * 2.3) * 1.5);
      const driftY = ramp * (Math.cos(s * 0.7) * 4 + Math.sin(s * 1.9) * 1.5);
      const target = this.#thinking && !this.#paused ? 1 : 0;
      const step = frameMs / CIRCLE_EASE_MS;
      this.#circling =
        target > this.#circling
          ? Math.min(1, this.#circling + step)
          : Math.max(0, this.#circling - step);
      if (!this.#paused)
        this.#circleAngle += (frameMs / CIRCLE_PERIOD_MS) * 2 * Math.PI;
      const w = easeInOut(this.#circling);
      this.#shownX =
        this.#x + driftX * (1 - w) + w * CIRCLE_R * Math.cos(this.#circleAngle);
      this.#shownY =
        this.#y + driftY * (1 - w) + w * CIRCLE_R * Math.sin(this.#circleAngle);
    } else this.#circling = 0;

    const [cx, cy] = this.board.toScreen(this.#shownX, this.#shownY);
    this.cursor.style.transform = `translate3d(${cx}px, ${cy}px, 0)`;
    this.cursor.style.setProperty("--pen", this.#color);
    this.cursor.classList.toggle("down", this.#penDown);
    this.cursor.classList.toggle("thinking", this.#thinking && !this.busy);
  }
}
