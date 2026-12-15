// One chalk board for a page: SVG elements in, handwriting out, with the
// cursor. Its element (`host`) can move between the overlay and any element of
// the scene, or sit nowhere for a while: the drawing and the animation live in
// the board, not in the place it is shown.
//
// Its surface is a board (black, green, white) or clear. A clear one has no
// background, counts in the CSS pixels of its box, and can pin marks to the
// page's elements (`target`, anchor.ts): each frame it measures them and
// moves the marks with them, hides marks whose element is gone, and draws a
// mark whose element shows up later (after a reload, the replay comes before
// the app has rendered).

import { type Anchor, type AnchorBox, anchorOf, placeOn } from "../anchor.ts";
import { Animator, Board } from "../canvas/board.ts";
import { Player } from "../canvas/player.ts";
import { covers, Drawing } from "../drawing.ts";
import { type Control, clampPace, FASTER, SLOWER } from "../ops.ts";
import { SURFACES, type Surface, type SurfaceName } from "../surface.ts";
import { type Element, ElementStream, parseElement } from "../svg.ts";
import { BOARD_CSS, important } from "./styles.ts";

const HOST_STYLE = important({
  all: "initial",
  display: "block",
  position: "relative",
  width: "100%",
  height: "100%",
  "min-height": "120px",
  overflow: "hidden",
  contain: "content",
});

export interface BoardOptions {
  /** Drawing pace, 1 = Blackboard's normal speed (0.25-4). */
  pace?: number;
  /** What it draws on (default "black"). */
  surface?: SurfaceName;
}

interface PinResult {
  /** Something will be drawn or redrawn. */
  changed: boolean;
  note?: string;
}

/** A mark pinned to a page element. */
interface Pinned {
  el: Element;
  anchor: Anchor;
  /** Draw it without motion when its element shows up (it came in a replay). */
  instant: boolean;
  fix?: boolean;
  /** The box size it was inked for, once it is on the board. */
  inked?: { w: number; h: number };
  /** Where it is shown; null while its element is missing. */
  at?: { dx: number; dy: number } | null;
}

export interface DrawCall {
  /** Apply at once with no motion: replay, or a board shown already drawn. */
  instant?: boolean;
  /** A correction: drawn faster. */
  fix?: boolean;
  /** The turn it came from; a stop during one turn doesn't hold the next. */
  turnId?: string;
}

export interface DrawResult {
  /** Something on the board changed (a draw, an erase or a clear). */
  changed: boolean;
  /** What was skipped, and why: an unknown element, nothing to erase. */
  notes: string[];
}

/** A live control by name, as the person or the agent would say it. */
export type ControlName =
  | "faster"
  | "slower"
  | "normal"
  | "stop"
  | "resume"
  | "clear";

function controlNamed(
  name: ControlName,
  scope: "all" | "text" | "shapes",
): Control {
  if (name === "stop" || name === "resume" || name === "clear")
    return { action: name };
  if (name === "normal") return { action: "speed", scope, set: 1 };
  return {
    action: "speed",
    scope,
    factor: name === "faster" ? FASTER : SLOWER,
  };
}

export class ChalkBoard {
  /** The board's element. Put it anywhere; it fills its parent. */
  readonly host: HTMLElement;
  readonly #drawing = new Drawing();
  readonly #canvas: Board;
  readonly #animator: Animator;
  readonly #player: Player;
  readonly #stage: HTMLElement;
  #surface: Surface = SURFACES.black;
  readonly #pinned = new Map<string, Pinned>();
  #destroyed = false;

  constructor(options: BoardOptions = {}) {
    // A tag of its own and inline !important layout, so the page's CSS
    // (`div {…}`, `* {…}`) can't restyle or hide it.
    this.host = document.createElement("chalk-board");
    this.host.style.cssText = HOST_STYLE;
    const root = this.host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = BOARD_CSS;
    const stage = document.createElement("div");
    stage.className = "stage";
    const cursor = document.createElement("div");
    cursor.className = "cursor";
    cursor.setAttribute("aria-hidden", "true");
    cursor.innerHTML = '<div class="ring"></div><div class="tip"></div>';
    stage.append(cursor);
    root.append(style, stage);
    this.#stage = stage;
    this.#canvas = new Board(stage);
    this.#animator = new Animator(this.#canvas, cursor);
    this.#player = new Player(this.#animator);
    this.#animator.onFrame = () => this.#frame();
    if (options.pace !== undefined)
      this.#player.pen.pace = clampPace(options.pace);
    this.#applySurface(SURFACES[options.surface ?? "black"]);
  }

  get surface(): SurfaceName {
    return this.#surface.name;
  }

  /** Changes what it draws on. Between boards the drawing is inked again in
   * the new colors; to or from clear, whose units are page pixels, it is
   * wiped. */
  setSurface(name: SurfaceName): void {
    const next = SURFACES[name];
    if (this.#destroyed || next === this.#surface) return;
    const wasClear = this.#surface.name === "clear";
    const listing = this.#drawing.listing();
    this.#applySurface(next);
    this.#pinned.clear();
    this.#drawing.clear();
    this.#player.clear(false);
    if (wasClear === (name === "clear") && listing)
      this.draw(listing, { instant: true });
  }

  #applySurface(surface: Surface): void {
    this.#surface = surface;
    this.#drawing.surface = surface;
    this.host.style.setProperty(
      "background",
      surface.background ?? "transparent",
      "important",
    );
    // A clear surface lies over the page: clicks go through to it.
    this.host.style.setProperty(
      "pointer-events",
      surface.name === "clear" ? "none" : "auto",
      "important",
    );
    this.#stage.classList.toggle("clear", surface.name === "clear");
    this.#canvas.setFit(surface.name === "clear" ? "page" : "board");
  }

  /** SVG elements, one or more per call. The same id replaces an element;
   * `<erase id>`, `<clear/>` and live controls (`<speed>`, `<stop/>`,
   * `<resume/>`) work as they do in Blackboard. */
  draw(svg: string, call: DrawCall = {}): DrawResult {
    if (this.#destroyed) return { changed: false, notes: [] };
    const instant = call.instant === true;
    const stream = new ElementStream();
    const statements = [...stream.push(svg), ...stream.end()].map((raw) =>
      parseElement(raw),
    );
    const notes: string[] = [];
    let changed = false;
    if (!instant && statements.some((s) => s.t !== "control"))
      this.#player.live(call.turnId);
    for (const stmt of statements) {
      if (stmt.t === "control") {
        this.#controls([stmt.control], instant, call.turnId);
        continue;
      }
      if (stmt.t === "skip") {
        if (stmt.reason) notes.push(stmt.reason);
        continue;
      }
      if (stmt.t === "clear") this.#pinned.clear();
      if (stmt.t === "erase")
        for (const id of this.#pinned.keys())
          if (stmt.ids.some((x) => covers(x, id))) this.#pinned.delete(id);
      if (stmt.t === "draw") {
        const anchor = anchorOf(stmt.el);
        if (anchor) {
          const pinned = this.#pin(stmt.el, anchor, call);
          if (pinned.note) notes.push(pinned.note);
          changed ||= pinned.changed;
          continue;
        }
        // The id is no longer pinned (its old ink, if any, is erased first).
        this.#pinned.delete(stmt.el.id);
        if (this.#canvas.hasAnchor(stmt.el.id))
          this.#canvas.anchor([[stmt.el.id, undefined]]);
      }
      const { change, note } = this.#drawing.apply(stmt);
      if (note) notes.push(note);
      if (!change) continue;
      changed = true;
      if (change.t === "clear") this.#player.clear(instant);
      else if (change.t === "erase") this.#player.erase(change.ids, instant);
      else
        this.#player.draw(change.item.id, change.item.ops, change.item.glyphs, {
          instant,
          fix: call.fix,
        });
    }
    return { changed, notes };
  }

  /** Pins an element to a page element. It is inked as soon as that element
   * is found on the page: now, or on a later frame. */
  #pin(el: Element, anchor: Anchor, call: DrawCall): PinResult {
    const no = (why: string) => ({ changed: false, note: `#${el.id}: ${why}` });
    if (this.#surface.name !== "clear")
      return no("target works on a clear surface only");
    try {
      document.querySelector(anchor.selector);
    } catch {
      return no(`target "${anchor.selector}" is not a CSS selector`);
    }
    const old = this.#pinned.get(el.id);
    if (old?.el.source === el.source) return { changed: false };
    // A pinned mark sent again replaces the old one, as any element does.
    this.#pinned.set(el.id, {
      el,
      anchor,
      instant: call.instant === true,
      fix: call.fix,
      at: old?.at,
    });
    this.track();
    return { changed: true };
  }

  /** Every frame: the pen's state for the cursor, and the pinned marks. */
  #frame(): void {
    this.#stage.classList.toggle("drawing", this.#animator.busy);
    this.track();
  }

  /** Measures the pinned marks' elements now, and inks, moves or hides the
   * marks. It runs every frame; call it when the board has just been shown,
   * so marks that waited for that start at once. */
  track(): void {
    if (!this.#pinned.size || !this.host.isConnected) return;
    // A closed overlay is display:none: nothing to measure against.
    if (!this.host.getClientRects().length) return;
    const base = this.host.getBoundingClientRect();
    const moves: [string, { dx: number; dy: number } | null][] = [];
    for (const [id, pin] of this.#pinned) {
      const box = locate(pin.anchor.selector, base);
      if (!box) {
        if (pin.at) moves.push([id, null]);
        pin.at = null;
        continue;
      }
      const placed = placeOn(pin.el, pin.anchor, box);
      const resized =
        pin.anchor.around &&
        pin.inked &&
        (Math.abs(pin.inked.w - box.w) > 1 ||
          Math.abs(pin.inked.h - box.h) > 1);
      if (!pin.inked || resized) {
        // A live mark on an element the person can't see (scrolled away, or
        // under a fixed bar) brings it into view first; the mark follows.
        if (!pin.inked && !pin.instant) reveal(pin.anchor.selector);
        // Moved before it is drawn, so its first stroke lands in place.
        this.#canvas.anchor([[id, { dx: placed.dx, dy: placed.dy }]]);
        pin.at = { dx: placed.dx, dy: placed.dy };
        // Restating the same line would be a no-op: drop the old ink first.
        this.#drawing.delete(id);
        const { change } = this.#drawing.apply({ t: "draw", el: placed.el });
        if (change?.t === "draw")
          this.#player.draw(id, change.item.ops, change.item.glyphs, {
            instant: pin.instant || !!pin.inked,
            fix: pin.fix,
          });
        pin.inked = { w: box.w, h: box.h };
        continue;
      }
      if (pin.at?.dx !== placed.dx || pin.at?.dy !== placed.dy) {
        pin.at = { dx: placed.dx, dy: placed.dy };
        moves.push([id, pin.at]);
      }
    }
    this.#canvas.anchor(moves);
  }

  /** Removes elements and their pieces (`house` takes `house.*`). */
  erase(ids: string[], call: DrawCall = {}): void {
    this.draw(`<erase id="${ids.join(" ")}"/>`, call);
  }

  clear(call: DrawCall = {}): void {
    this.draw("<clear/>", call);
  }

  /** A live control: acts at once, mid-stroke too. */
  control(
    name: ControlName,
    scope: "all" | "text" | "shapes" = "all",
    turnId?: string,
  ): void {
    this.#controls([controlNamed(name, scope)], false, turnId);
  }

  /** The drawing pace from now on, 1 = Blackboard's normal speed (0.25-4). */
  setPace(pace: number): void {
    this.#player.pen.pace = clampPace(pace);
  }

  /** Applies live controls already parsed (the instant commands). With
   * `instant` (replay) only the lasting ones act: speed and clear. */
  controls(controls: Control[], turnId?: string, instant = false): void {
    this.#controls(controls, instant, turnId);
  }

  /** Every live control goes through here. A clear also empties the drawing
   * and the pinned marks, or its listing and ids stay stale and the same
   * element drawn again is taken as unchanged. */
  #controls(controls: Control[], instant: boolean, turnId?: string): void {
    if (controls.some((c) => c.action === "clear")) {
      this.#drawing.clear();
      this.#pinned.clear();
    }
    this.#player.controls(controls, instant, turnId);
  }

  /** The cursor's thinking pose: on while the agent works, until it draws. */
  thinking(on: boolean): void {
    this.#animator.setThinking(on);
  }

  /** Everything still queued drawn at once. */
  finish(): void {
    this.#animator.finishAll();
  }

  get busy(): boolean {
    return this.#animator.busy;
  }

  get paused(): boolean {
    return this.#animator.paused;
  }

  /** Resolves when the chalk has nothing left to draw. */
  idle(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (this.#destroyed || !this.#animator.busy) resolve();
        else requestAnimationFrame(check);
      };
      check();
    });
  }

  /** The board as SVG: one element per line, in drawing order. */
  listing(): string {
    return this.#drawing.listing();
  }

  /** The ids on the board, in drawing order. */
  ids(): string[] {
    return this.#drawing.items().map((i) => i.id);
  }

  /** Stops the animation and removes the board's element. */
  destroy(): void {
    this.#destroyed = true;
    this.#animator.stop();
    this.host.remove();
  }
}

/** The box of the first element `selector` matches, relative to `base`;
 * undefined when there is none or it isn't rendered. */
function locate(selector: string, base: DOMRect): AnchorBox | undefined {
  let el: globalThis.Element | null;
  try {
    el = document.querySelector(selector);
  } catch {
    return undefined;
  }
  if (!el?.getClientRects().length) return undefined;
  const r = el.getBoundingClientRect();
  return {
    x: r.left - base.left,
    y: r.top - base.top,
    w: r.width,
    h: r.height,
  };
}

/** Scrolls the element into the middle of its scroller when its center is
 * off screen or covered by something else (a fixed footer, a sticky header).
 * The overlay takes no pointer events, so it is never what covers it. */
function reveal(selector: string): void {
  let el: globalThis.Element | null;
  try {
    el = document.querySelector(selector);
  } catch {
    return;
  }
  if (!el) return;
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const top =
    x >= 0 && y >= 0 && x < innerWidth && y < innerHeight
      ? document.elementFromPoint(x, y)
      : null;
  if (top && (el === top || el.contains(top))) return;
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
}
