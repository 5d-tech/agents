// Readers for the board's events as they come back from the event log:
// untrusted JSON in, wire types out. The harness folds the log with them and
// the scene draws with them. Anything malformed is dropped, never drawn.

import {
  fields,
  isRecord,
  readArray,
  readNumber,
  readNumbers,
  readString,
  readStrings,
} from "@agency/chalk/json";
import { num } from "@agency/chalk/num";
import { type Control, type Op, opNamed } from "@agency/chalk/ops";
import type { JsonValue } from "@portal-protocol/core/v1";
import type { Box, DrawData, GlyphInk, LookData } from "./wire.ts";

export {
  fields,
  isRecord,
  readArray,
  readNumber,
  readNumbers,
  readString,
  readStrings,
};

/** One op, or undefined when it is malformed. */
export function readOp(value: JsonValue): Op | undefined {
  if (!isRecord(value)) return undefined;
  const op = opNamed(readString(value.op) ?? "");
  if (op === undefined) return undefined;
  const a = value.a === undefined ? undefined : readNumbers(value.a);
  if (value.a !== undefined && a === undefined) return undefined;
  const t = value.t === undefined ? undefined : readString(value.t);
  if (value.t !== undefined && t === undefined) return undefined;
  // Absent fields stay absent: a key holding undefined is not JSON.
  const out: Op = { op };
  if (a !== undefined) out.a = a;
  if (t !== undefined) out.t = t;
  return out;
}

/** The well-formed ops in an array. */
export function readOps(value: JsonValue | undefined): Op[] {
  return readArray(value).flatMap((item) => {
    const op = readOp(item);
    return op ? [op] : [];
  });
}

/** A positive finite number, or undefined. */
function readPositive(value: JsonValue | undefined): number | undefined {
  const n = readNumber(value);
  return n !== undefined && n > 0 ? n : undefined;
}

/** One live control, or undefined when it is malformed. */
export function readControl(value: JsonValue): Control | undefined {
  if (!isRecord(value)) return undefined;
  const action = value.action;
  if (action === "stop" || action === "resume" || action === "clear")
    return { action };
  if (action !== "speed") return undefined;
  const scope =
    value.scope === "text" || value.scope === "shapes" ? value.scope : "all";
  const set = readPositive(value.set);
  const factor = readPositive(value.factor);
  return set !== undefined || factor !== undefined
    ? { action: "speed", scope, set, factor }
    : undefined;
}

/** The well-formed controls in an array. */
export function readControls(value: JsonValue | undefined): Control[] {
  return readArray(value).flatMap((item) => {
    const control = readControl(item);
    return control ? [control] : [];
  });
}

/** Typeset glyphs: each placed glyph and rule that is well formed. */
export function readGlyphs(value: JsonValue | undefined): GlyphInk | undefined {
  if (!isRecord(value)) return undefined;
  const defs: GlyphInk["defs"] = {};
  for (const [id, d] of Object.entries(fields(value.defs))) {
    const outline = readString(d);
    if (outline !== undefined) defs[id] = outline;
  }
  const uses: GlyphInk["uses"] = readArray(value.uses).flatMap((item) => {
    const use = fields(item);
    const g = readString(use.g);
    const m = readNumbers(use.m, 6);
    const bb = readNumbers(use.bb, 4);
    return g !== undefined && m && bb ? [{ g, m, bb }] : [];
  });
  const rects = readArray(value.rects).flatMap((item) => {
    const rect = readNumbers(item, 4);
    return rect ? [rect] : [];
  });
  return { defs, uses, rects, color: readString(value.color) ?? "" };
}

/** A box [x0, y0, x1, y1], or an empty one when it is malformed. */
export function readBox(value: JsonValue | undefined): Box {
  const b = readNumbers(value);
  return b ? [num(b, 0), num(b, 1), num(b, 2), num(b, 3)] : [0, 0, 0, 0];
}

/** A board.draw event's data, or undefined without an id. */
export function readDraw(value: JsonValue | undefined): DrawData | undefined {
  const d = fields(value);
  const id = readString(d.id);
  if (id === undefined) return undefined;
  const draw: DrawData = {
    v: d.v === 2 ? 2 : 1,
    id,
    line: readString(d.line) ?? "",
    bbox: readBox(d.bbox),
    ops: readOps(d.ops),
  };
  const glyphs = readGlyphs(d.glyphs);
  if (glyphs) draw.glyphs = glyphs;
  if (d.fix === true) draw.fix = true;
  return draw;
}

/** A board.look record; missing fields read as empty. */
export function readLook(value: JsonValue | undefined): LookData {
  const d = fields(value);
  const look: LookData = {
    round: readNumber(d.round) ?? 0,
    critique: readString(d.critique) ?? "",
    measured: readStrings(d.measured),
    fixes: readNumber(d.fixes) ?? 0,
  };
  if (d.kind === "look" || d.kind === "check") look.kind = d.kind;
  if (d.undone === true) look.undone = true;
  const error = readString(d.error);
  if (error !== undefined) look.error = error;
  return look;
}
