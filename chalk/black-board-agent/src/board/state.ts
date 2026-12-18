// The board as this agent keeps it: the engine's drawing (@agency/chalk/drawing),
// read from and written to the session's log as board events (wire.ts). The
// harness rebuilds it from the log (`fold`) at the start of every turn, applies
// the model's statements as they stream in, and shows it to the model two ways:
// as the SVG it wrote (`listing`) and as a picture (@agency/chalk/raster).

import { Drawing, type Item } from "@agency/chalk/drawing";
import type { TexRenderer } from "@agency/chalk/ink";
import type { Statement } from "@agency/chalk/svg";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  fields,
  readControls,
  readDraw,
  readNumber,
  readOps,
  readString,
  readStrings,
} from "./decode.ts";
import {
  CONTROL,
  DRAW,
  type DrawData,
  ERASE,
  type EraseData,
  LEGACY_OPS,
  UNIT,
  UPDATE,
  type WireEvent,
} from "./wire.ts";

export type { Item };

export interface Applied {
  events: WireEvent[];
  /** The statement wiped the board (the caller sends the clear). */
  cleared?: boolean;
  /** Why the statement did nothing, or what it couldn't do. */
  note?: string;
}

/** One event from the session's log, as the harness reads it back. */
export type LogEvent = { name: string; data: JsonValue };

/** The board, read from and written to the session's log as board events. */
export class BoardState extends Drawing {
  #anon = 0;

  /** Rebuilds the board from its events, oldest first. */
  static fold(events: readonly LogEvent[], tex?: TexRenderer): BoardState {
    const state = new BoardState(tex);
    for (const e of events) state.#replay(e.name, e.data);
    return state;
  }

  #replay(name: string, data: JsonValue): void {
    const d = fields(data);
    const id = readString(d.id);
    const draw = name === DRAW ? readDraw(data) : undefined;
    if (draw) {
      const [x0, y0, x1, y1] = draw.bbox;
      this.set({
        id: draw.id,
        line: draw.line,
        ops: draw.ops,
        glyphs: draw.glyphs,
        bbox:
          draw.v === 2
            ? draw.bbox
            : [x0 * UNIT, y0 * UNIT, x1 * UNIT, y1 * UNIT],
        dx: 0,
        dy: 0,
        k: 1,
      });
    } else if (name === ERASE && Array.isArray(d.ids)) {
      for (const erased of readStrings(d.ids)) this.delete(erased);
    } else if (name === UPDATE && id !== undefined) {
      const item = this.get(id);
      if (item) {
        item.dx = readNumber(d.dx) ?? 0;
        item.dy = readNumber(d.dy) ?? 0;
        item.k = readNumber(d.k) ?? 1;
        const color = readString(d.color);
        if (color) item.color = color;
      }
    } else if (
      name === CONTROL &&
      readControls(d.controls).some((c) => c.action === "clear")
    ) {
      this.clear();
    } else if (name === LEGACY_OPS && Array.isArray(d.ops)) {
      const ops = readOps(d.ops);
      if (ops.some((o) => o.op === "clear")) this.clear();
      else
        this.set({
          id: `ink${++this.#anon}`,
          line: "(old ink)",
          ops,
          bbox: [0, 0, 0, 0],
          dx: 0,
          dy: 0,
          k: 1,
        });
    }
  }

  /** The board as it is now, to put back later (`restore`). */
  snapshot(): ReadonlyMap<string, Item> {
    return new Map(this.items().map((item) => [item.id, { ...item }]));
  }

  /**
   * Puts the board back as it was at `snap`: erases what was added since,
   * redraws what was changed or erased (its old ink, no recompiling).
   */
  restore(snap: ReadonlyMap<string, Item>): WireEvent[] {
    const events: WireEvent[] = [];
    const added = this.items()
      .map((i) => i.id)
      .filter((id) => !snap.has(id));
    if (added.length) {
      for (const id of added) this.delete(id);
      events.push({
        name: ERASE,
        data: { ids: added, line: `<erase id="${added.join(" ")}"/>` },
      });
    }
    for (const [id, old] of snap) {
      if (this.get(id)?.line === old.line) continue;
      this.set({ ...old });
      const data: DrawData = {
        v: 2,
        id,
        line: old.line,
        bbox: old.bbox,
        ops: old.ops,
      };
      if (old.glyphs) data.glyphs = old.glyphs;
      events.push({ name: DRAW, data });
    }
    return events;
  }

  /** Applies one statement; returns the events that carry it to the scene. */
  override apply(stmt: Statement): Applied {
    const { change, note } = super.apply(stmt);
    if (!change)
      return note === undefined ? { events: [] } : { events: [], note };
    if (change.t === "clear") return { events: [], cleared: true };
    if (change.t === "erase") {
      const data: EraseData = { ids: change.ids, line: change.line };
      return { events: [{ name: ERASE, data }], note };
    }
    const { item } = change;
    const data: DrawData = {
      v: 2,
      id: item.id,
      line: item.line,
      bbox: item.bbox,
      ops: item.ops,
    };
    if (item.glyphs) data.glyphs = item.glyphs;
    return { events: [{ name: DRAW, data }], note };
  }
}
