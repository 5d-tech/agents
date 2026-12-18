// The board's op language: one drawing command per line. The model writes it,
// the harness parses it line by line as the reply streams in, and the scene
// receives the parsed ops as JSON. Shared by the harness and the scene.
//
// Coordinates are on a fixed virtual board, BOARD_W x BOARD_H, origin top-left,
// y down. The scene scales the board to fit the screen.
//
//   color   <name|#rrggbb>                 pen color for what follows
//   width   <px>                           pen width for what follows (1-40)
//   pace    <x>                            drawing speed multiplier for what follows
//                                          (1 = normal, 0.5 = slower, 2 = faster; 0.25-4)
//   line    <x1> <y1> <x2> <y2>
//   arrow   <x1> <y1> <x2> <y2>            head at x2 y2
//   rect    <x> <y> <w> <h>                top-left corner, width, height
//   circle  <cx> <cy> <r>
//   ellipse <cx> <cy> <rx> <ry>
//   arc     <cx> <cy> <r> <from> <to>      degrees, 0 = right, 90 = down
//   curve   <x1> <y1> <cx> <cy> <x2> <y2>  quadratic curve through control cx cy
//   path    <x1> <y1> <x2> <y2> ...        open polyline
//   hatch   <x1> <y1> <x2> <y2> ...        a shading stroke: a polyline drawn quickly
//   polygon <x1> <y1> <x2> <y2> ...        closed polyline
//   dot     <x> <y>
//   text    <x> <y> <size> <words...>      left end of the baseline; size = capital height
//   label   <x> <y> <size> <words...>      centered on x y
//   move    <x> <y>                        move the cursor without drawing
//   clear                                  wipe the board
//   say     <words...>                     chat text for the user (not drawn)
//
// Live controls act at once on what is being drawn and what is queued (unlike
// `pace`, which is part of the drawing and applies in order):
//   speed   [all|text|shapes] <x|faster|slower|normal>
//   stop                                   pause the cursor where it is
//   resume                                 continue after stop

import { num } from "./num.ts";

export const BOARD_W = 1600;
export const BOARD_H = 900;

export const COLORS = {
  white: "#f2f2f2",
  yellow: "#ffd23f",
  orange: "#ff9f43",
  red: "#ff5c5c",
  pink: "#ff7eb6",
  purple: "#b48cff",
  blue: "#4fc3f7",
  green: "#7ed957",
  gray: "#9aa0a6",
  grey: "#9aa0a6",
} as const;

const PALETTE = new Map<string, string>(Object.entries(COLORS));

/** A chalk palette color by lowercase name, if it is one. */
export function paletteColor(name: string): string | undefined {
  return PALETTE.get(name);
}

const OP_NAMES = [
  "color",
  "width",
  "pace",
  "line",
  "arrow",
  "rect",
  "circle",
  "ellipse",
  "arc",
  "curve",
  "path",
  "hatch",
  "polygon",
  "dot",
  "text",
  "label",
  "move",
  "clear",
] as const;

export type OpName = (typeof OP_NAMES)[number];

/** The op a word names, if it names one. */
export function opNamed(word: string): OpName | undefined {
  return OP_NAMES.find((name) => name === word);
}

/** One parsed drawing op, as it travels to the scene. */
export type Op = {
  op: OpName;
  /** Numeric arguments. */
  a?: number[];
  /** Text (text, label) or a resolved #rrggbb color (color). */
  t?: string;
};

/** Which strokes a speed control applies to. */
export type SpeedScope = "all" | "text" | "shapes";

/** A live control: applied at once, not queued behind the drawing. */
export type Control =
  | { action: "speed"; scope: SpeedScope; set?: number; factor?: number }
  | { action: "stop" }
  | { action: "resume" }
  | { action: "clear" };

/** Relative speed steps for "faster" / "slower". */
export const FASTER = 1.6;
export const SLOWER = 1 / FASTER;

/** A parsed line: an op, a live control, chat text, or nothing usable. */
export type Parsed =
  | { kind: "op"; op: Op }
  | { kind: "control"; control: Control }
  | { kind: "say"; text: string }
  | { kind: "skip"; reason?: string };

/** How many numbers each fixed-arity op takes. */
const ARITY = new Map<OpName, number>([
  ["line", 4],
  ["arrow", 4],
  ["rect", 4],
  ["circle", 3],
  ["ellipse", 4],
  ["arc", 5],
  ["curve", 6],
  ["dot", 2],
  ["move", 2],
  ["width", 1],
  ["pace", 1],
]);

/** Ops with free text after `size`. */
const TEXT_OPS = new Set<OpName>(["text", "label"]);

/** Pace multipliers outside this range are clamped. */
export function clampPace(x: number): number {
  return Math.min(4, Math.max(0.25, x));
}

const MAX_POINTS = 200;
const COORD_LIMIT = 4000;
const MAX_TEXT = 200;

function numbers(tokens: string[]): number[] | undefined {
  const out: number[] = [];
  for (const token of tokens) {
    const n = Number(token);
    if (!Number.isFinite(n) || Math.abs(n) > COORD_LIMIT) return undefined;
    out.push(Math.round(n * 10) / 10);
  }
  return out;
}

function resolveColor(name: string): string | undefined {
  const lower = name.toLowerCase();
  const named = paletteColor(lower);
  if (named) return named;
  if (/^#[0-9a-f]{6}$/i.test(name)) return lower;
  if (/^#[0-9a-f]{3}$/i.test(name))
    return `#${[...lower.slice(1)].map((c) => c + c).join("")}`;
  return undefined;
}

function unquote(text: string): string {
  const trimmed = text.trim();
  const first = trimmed[0];
  if (
    trimmed.length >= 2 &&
    (first === '"' || first === "'") &&
    trimmed.endsWith(first)
  )
    return trimmed.slice(1, -1);
  return trimmed;
}

/** Parses one line of the op language. Forgiving: commas, a leading list
 * dash, fences and blank lines are tolerated; anything else unknown is skipped. */
export function parseLine(raw: string): Parsed {
  const line = raw.trim().replace(/^[-*]\s+/, "");
  if (
    !line ||
    line.startsWith("```") ||
    line.startsWith("#") ||
    line.startsWith("//")
  )
    return { kind: "skip" };
  const space = line.search(/\s/);
  const head = (space === -1 ? line : line.slice(0, space))
    .toLowerCase()
    .replace(/:$/, "");
  const rest = space === -1 ? "" : line.slice(space + 1).trim();

  if (head === "say")
    return rest ? { kind: "say", text: unquote(rest) } : { kind: "skip" };
  if (head === "stop" || head === "resume")
    return { kind: "control", control: { action: head } };
  if (head === "speed") {
    const words = rest.toLowerCase().split(/\s+/).filter(Boolean);
    const first = words[0];
    const scope: SpeedScope =
      first === "text" || first === "shapes" || first === "all" ? first : "all";
    if (scope === first) words.shift();
    const value = words[0] ?? "";
    if (value === "faster")
      return {
        kind: "control",
        control: { action: "speed", scope, factor: FASTER },
      };
    if (value === "slower")
      return {
        kind: "control",
        control: { action: "speed", scope, factor: SLOWER },
      };
    if (value === "normal")
      return { kind: "control", control: { action: "speed", scope, set: 1 } };
    const x = Number(value);
    return Number.isFinite(x) && x > 0
      ? {
          kind: "control",
          control: { action: "speed", scope, set: clampPace(x) },
        }
      : { kind: "skip", reason: `bad speed ${rest}` };
  }
  if (head === "clear") return { kind: "op", op: { op: "clear" } };
  if (head === "color") {
    const t = resolveColor(rest.split(/\s+/)[0] ?? "");
    return t
      ? { kind: "op", op: { op: "color", t } }
      : { kind: "skip", reason: `unknown color ${rest}` };
  }

  const tokens = rest.split(/[\s,()]+/).filter(Boolean);
  const name = opNamed(head);
  if (name !== undefined && TEXT_OPS.has(name)) {
    const nums = numbers(tokens.slice(0, 3));
    const words = rest.replace(/^\s*[^\s,]+[\s,]+[^\s,]+[\s,]+[^\s,]+\s*/, "");
    const text = unquote(words).slice(0, MAX_TEXT);
    if (!nums || nums.length !== 3 || !text)
      return { kind: "skip", reason: `bad ${head}` };
    return { kind: "op", op: { op: name, a: nums, t: text } };
  }

  const nums = numbers(tokens);
  if (!nums) return { kind: "skip", reason: `bad numbers in ${head}` };
  if (head === "path" || head === "polygon") {
    const min = head === "path" ? 4 : 6;
    if (
      nums.length < min ||
      nums.length % 2 !== 0 ||
      nums.length > MAX_POINTS * 2
    )
      return { kind: "skip", reason: `bad ${head}` };
    return { kind: "op", op: { op: head, a: nums } };
  }
  const arity = name === undefined ? undefined : ARITY.get(name);
  if (name === undefined || arity === undefined)
    return { kind: "skip", reason: `unknown op ${head}` };
  if (nums.length < arity)
    return { kind: "skip", reason: `${head} needs ${arity} numbers` };
  const a = nums.slice(0, arity);
  if (name === "width") a[0] = Math.min(40, Math.max(1, num(a, 0)));
  if (name === "pace") a[0] = clampPace(num(a, 0));
  return { kind: "op", op: { op: name, a } };
}

/**
 * Parses a streamed reply as it arrives. `push` takes the next chunk of text
 * and returns every line it completed; `end` returns the last, unterminated
 * line. An op is usable the moment its newline arrives.
 */
export class LineStream {
  #buffer = "";

  push(chunk: string): Parsed[] {
    this.#buffer += chunk;
    const out: Parsed[] = [];
    let newline = this.#buffer.indexOf("\n");
    while (newline !== -1) {
      out.push(parseLine(this.#buffer.slice(0, newline)));
      this.#buffer = this.#buffer.slice(newline + 1);
      newline = this.#buffer.indexOf("\n");
    }
    return out;
  }

  end(): Parsed[] {
    const rest = this.#buffer;
    this.#buffer = "";
    return rest.trim() ? [parseLine(rest)] : [];
  }
}

/** A whole block of op text, sorted by kind. */
export interface ParsedBlock {
  ops: Op[];
  controls: Control[];
  say: string[];
  skipped: string[];
}

/** Parses a whole block of op text. */
export function parseOps(text: string): ParsedBlock {
  const stream = new LineStream();
  const parsed = [...stream.push(text), ...stream.end()];
  const ops: Op[] = [];
  const controls: Control[] = [];
  const say: string[] = [];
  const skipped: string[] = [];
  for (const p of parsed) {
    if (p.kind === "op") ops.push(p.op);
    else if (p.kind === "control") controls.push(p.control);
    else if (p.kind === "say") say.push(p.text);
    else if (p.reason) skipped.push(p.reason);
  }
  return { ops, controls, say, skipped };
}

/** A control back as a line of the language. */
export function formatControl(c: Control): string {
  if (c.action !== "speed") return c.action;
  const value =
    c.set !== undefined
      ? c.set === 1
        ? "normal"
        : String(c.set)
      : (c.factor ?? 1) > 1
        ? "faster"
        : "slower";
  return c.scope === "all" ? `speed ${value}` : `speed ${c.scope} ${value}`;
}

/** The op back as a line of the language (for the model's view of the board). */
export function formatOp(op: Op): string {
  if (op.op === "clear") return "clear";
  if (op.op === "color") {
    const name = Object.entries(COLORS).find(([, hex]) => hex === op.t)?.[0];
    return `color ${name ?? op.t}`;
  }
  const nums = (op.a ?? []).join(" ");
  return op.t !== undefined ? `${op.op} ${nums} ${op.t}` : `${op.op} ${nums}`;
}
