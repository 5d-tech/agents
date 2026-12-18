// The board's events: what the harness sends the scene (Portal `custom`
// events, durable and replayed). Each draw carries the element as the model
// wrote it and its ink, so the harness can rebuild the board from the log
// without recompiling. New turns send only draw, erase and control; update,
// view and ops still come from older sessions and are still drawn.

import type { Box, GlyphInk } from "@agency/chalk/ink";
import type { Op } from "@agency/chalk/ops";

export type { Box, GlyphInk };

export const DRAW = "board.draw";
export const ERASE = "board.erase";
export const UPDATE = "board.update";
export const VIEW = "board.view";
/** Old sessions: raw ops with no objects. Still drawn on replay. */
export const LEGACY_OPS = "board.ops";
export const CONTROL = "board.control";
/** A record of one look at the board: what the looker saw. No ink; the scene ignores it. */
export const LOOK = "board.look";

/** Board pixels per grid unit, in older sessions (a 32 x 18 grid). */
export const UNIT = 50;

/** Named points of an object, grid units. */
export type Anchors = Record<string, [number, number]>;

export type DrawData = {
  /** 2: an SVG element, bbox in board pixels. 1: the old board language, grid units. */
  v: 1 | 2;
  id: string;
  /** The element as the model wrote it (v1: a line of the old language). */
  line: string;
  bbox: Box;
  anchors?: Anchors;
  /** What to draw, in board pixels (@agency/chalk/ops), in drawing order. */
  ops: Op[];
  /** Typeset glyphs (tex): outlines by id, placed by `uses`. */
  glyphs?: GlyphInk;
  /** Made by a look at the board (a fix), not the first drawing. */
  fix?: true;
};

export type EraseData = {
  ids: string[];
  line: string;
  /** Made by a look at the board (a fix). */
  fix?: true;
};

export type UpdateData = {
  id: string;
  line: string;
  bbox: Box;
  anchors: Anchors;
  /**
   * Transform since the object was drawn (cumulative): each ink point p (board
   * pixels) is shown at k·p + (dx, dy). k is 1 when only moved.
   */
  dx: number;
  dy: number;
  k?: number;
  /** Recolor, #rrggbb. */
  color?: string;
};

export type ViewData = {
  /** The board region to fit on screen, grid units; omitted = the whole board. */
  rect?: Box;
};

export type LookData = {
  round: number;
  /** A look finds and fixes problems; a check compares the board before and
   * after a look's fixes and keeps or undoes them. */
  kind?: "look" | "check";
  /** The looker's critique ("fine", or the problems it saw). */
  critique: string;
  /** What the board measured and showed it. */
  measured: string[];
  /** How many board changes it made. */
  fixes: number;
  /** A check undid the look's fixes. */
  undone?: boolean;
  /** It failed (the drawing stays as it was). */
  error?: string;
};

export type WireEvent =
  | { name: typeof DRAW; data: DrawData }
  | { name: typeof ERASE; data: EraseData }
  | { name: typeof UPDATE; data: UpdateData }
  | { name: typeof VIEW; data: ViewData };
