// Board changes as the person sees them: a draw, an erase or a live control
// becomes steps for the animator. Live, the cursor plays them; on replay they
// apply at once with no motion. Shared by every board on screen, so they all
// draw the same way.

import type { GlyphInk } from "../ink.ts";
import { num } from "../num.ts";
import type { Control, Op } from "../ops.ts";
import {
  DEFAULT_PEN,
  FIX_SPEEDUP,
  hurried,
  type PenState,
  planOp,
  type Step,
  type Stroke,
} from "../strokes.ts";
import type { Animator } from "./board.ts";

export interface DrawOptions {
  /** Apply at once with no motion (replay). */
  instant?: boolean;
  /** A correction: drawn faster (FIX_SPEEDUP). */
  fix?: boolean;
}

export class Player {
  /** The pen state planning carries from one op to the next. */
  readonly pen: PenState = { ...DEFAULT_PEN };
  /** Called after each batch of steps is queued or applied. */
  onPlay?: (steps: Step[]) => void;
  /** The turn whose drawing was playing when the person said stop. */
  #pausedTurn: string | undefined;
  /** The turn of the latest live drawing. */
  #lastDrawTurn: string | undefined;

  constructor(readonly animator: Animator) {}

  /** Plays steps: animated when live, at once on replay. */
  play(steps: Step[], instant: boolean, id?: string): void {
    if (instant) this.animator.applyInstantly(steps);
    else this.animator.enqueue(steps, id);
    this.onPlay?.(steps);
  }

  /** A live drawing event arrived: the cursor stops thinking, and a new
   * request's drawing resumes a board stopped during an earlier one. */
  live(turnId?: string): void {
    this.animator.setThinking(false);
    if (this.animator.paused && turnId !== this.#pausedTurn)
      this.animator.resume();
    this.#lastDrawTurn = turnId;
  }

  /** Ink for ops, tagged with the object it belongs to. */
  plan(ops: Op[], group: string): Step[] {
    return ops
      .flatMap((op) => planOp(op, this.pen))
      .map((s) =>
        s.kind === "stroke" ? { ...s, stroke: { ...s.stroke, group } } : s,
      );
  }

  /** Typeset maths: every glyph and rule, left to right, each swept by the pen. */
  glyphSteps(g: GlyphInk | undefined, group: string): Step[] {
    if (!g) return [];
    const pen = this.pen;
    const color = /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : pen.color;
    const items: { x: number; stroke: Step }[] = [];
    const sweep = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      fill: Stroke["fill"],
    ) => {
      const mid = (y0 + y1) / 2;
      // Writing speed scales with the glyph's height, like handwriting.
      const speed = Math.max(220, (y1 - y0) * 9) * pen.pace;
      items.push({
        x: x0,
        stroke: {
          kind: "stroke",
          stroke: {
            color,
            width: 0,
            pts: [x0, mid, Math.max(x1, x0 + 1), mid],
            speed,
            pace: pen.pace,
            cls: "text",
            group,
            fill,
          },
        },
      });
    };
    for (const use of g.uses) {
      const d = g.defs[use.g];
      const { m, bb } = use;
      if (d !== undefined)
        sweep(num(bb, 0), num(bb, 1), num(bb, 2), num(bb, 3), { d, m });
    }
    for (const rect of g.rects)
      sweep(
        num(rect, 0),
        num(rect, 1),
        num(rect, 0) + num(rect, 2),
        num(rect, 1) + num(rect, 3),
        { rect },
      );
    return items.sort((a, b) => a.x - b.x).map((i) => i.stroke);
  }

  /** Draws an object. Restating one replaces it: the old ink goes, the new is
   * drawn, and if the pen hasn't reached the old version yet it never is. */
  draw(
    id: string,
    ops: Op[],
    glyphs: GlyphInk | undefined,
    options: DrawOptions = {},
  ): void {
    const instant = options.instant === true;
    const steps: Step[] = [
      { kind: "erase", ids: [id] },
      ...this.plan(ops, id),
      ...this.glyphSteps(glyphs, id),
    ];
    if (!instant) this.animator.dropQueued([id]);
    this.play(options.fix ? hurried(steps, FIX_SPEEDUP) : steps, instant, id);
  }

  /** Removes objects (exact ids), and any queued draw of them. */
  erase(ids: string[], instant: boolean): void {
    if (!instant) this.animator.dropQueued(ids);
    this.play([{ kind: "erase", ids }], instant);
  }

  /** Wipes the board: at once, or after what is already queued on replay. */
  clear(instant: boolean): void {
    if (instant) this.play([{ kind: "clear" }], true);
    else this.animator.clearAll();
  }

  /** Applies live controls. On replay only the lasting ones (speed, clear). */
  controls(controls: Control[], instant: boolean, turnId?: string): void {
    for (const c of controls) {
      if (c.action === "speed") this.animator.setSpeed(c.scope, c);
      else if (c.action === "clear") this.clear(instant);
      else if (instant) continue;
      else if (c.action === "stop") {
        this.#pausedTurn = turnId ?? this.#lastDrawTurn;
        this.animator.pause();
      } else this.animator.resume();
    }
  }
}
