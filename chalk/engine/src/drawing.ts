// What is on the board: every element by id, in drawing order, with its ink.
// A statement (svg.ts) changes it: a draw adds or replaces an element, an
// erase removes elements and their pieces, a clear wipes it. The change that
// comes back is what a board on screen has to do to match.

import { type Box, type GlyphInk, inkFor, type TexRenderer } from "./ink.ts";
import type { Op } from "./ops.ts";
import { SURFACES, type Surface } from "./surface.ts";
import type { Statement } from "./svg.ts";

export interface Item {
  id: string;
  /** The element as written. */
  line: string;
  ops: Op[];
  glyphs?: GlyphInk;
  /** Board pixels, as drawn (before any old-style move). */
  bbox: Box;
  /** Old sessions' moves: ink point p shows at k·p + (dx, dy), maybe recolored. */
  dx: number;
  dy: number;
  k: number;
  color?: string;
}

export type Change =
  | { t: "draw"; item: Item }
  | { t: "erase"; ids: string[]; line: string }
  | { t: "clear" };

export interface Result {
  change?: Change;
  /** Why the statement did nothing, or what it couldn't do. */
  note?: string;
}

/** Erasing `id` also erases its pieces (`id.*`). */
export const covers = (id: string, other: string) =>
  other === id || other.startsWith(`${id}.`);

export class Drawing {
  #items = new Map<string, Item>();
  /** What the ink is for: its colors depend on it. */
  surface: Surface = SURFACES.black;

  constructor(protected readonly tex?: TexRenderer) {}

  get size(): number {
    return this.#items.size;
  }

  has = (id: string): boolean => this.#items.has(id);

  get(id: string): Item | undefined {
    return this.#items.get(id);
  }

  items(): Item[] {
    return [...this.#items.values()];
  }

  /** The board as it was written: one element per line, drawing order. */
  listing(): string {
    return this.items()
      .map((i) => i.line)
      .join("\n");
  }

  /** Puts an item on top (map order is insertion order, like the ink). */
  set(item: Item): void {
    this.#items.delete(item.id);
    this.#items.set(item.id, item);
  }

  delete(id: string): void {
    this.#items.delete(id);
  }

  clear(): void {
    this.#items.clear();
  }

  /** Applies one statement; returns what changed. */
  apply(stmt: Statement): Result {
    if (stmt.t === "clear") {
      this.clear();
      return { change: { t: "clear" } };
    }
    if (stmt.t === "erase") {
      const ids = this.items()
        .map((i) => i.id)
        .filter((id) => stmt.ids.some((x) => covers(x, id)));
      const missing = stmt.ids.filter((x) => !ids.some((id) => covers(x, id)));
      for (const id of ids) this.delete(id);
      const note = missing.length
        ? `nothing to erase for ${missing.map((m) => `#${m}`).join(" ")}`
        : undefined;
      if (!ids.length) return { note };
      const line = `<erase id="${stmt.ids.join(" ")}"/>`;
      return { change: { t: "erase", ids, line }, note };
    }
    if (stmt.t !== "draw") return {};
    const el = stmt.el;
    const id = el.id;
    // Restating an element exactly as it is changes nothing: no redraw.
    if (this.get(id)?.line === el.source) return {};
    const ink = inkFor(el, this.tex, this.surface);
    if (
      !ink.glyphs &&
      !ink.ops.some((o) => o.op !== "color" && o.op !== "width")
    )
      return { note: `#${id}: ${ink.note ?? "nothing to draw"}` };
    const item: Item = {
      id,
      line: el.source,
      ops: ink.ops,
      glyphs: ink.glyphs,
      bbox: ink.bbox,
      dx: 0,
      dy: 0,
      k: 1,
    };
    this.set(item);
    return {
      change: { t: "draw", item },
      note: ink.note ? `#${id}: ${ink.note}` : undefined,
    };
  }
}
