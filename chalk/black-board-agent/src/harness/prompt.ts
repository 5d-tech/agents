// What the model sees. Two kinds of request:
//
//   draw  the system prompt (SOUL.md + SYSTEM.md, inlined at build time), then
//         one message: a short log of recent requests (what each changed, not
//         its lines), the board as the SVG elements on it, and the request.
//   look  the same system prompt plus LOOK.md, then the request, the plan the
//         drawing pass wrote, the elements, and a picture of the board as it
//         now is (@agency/chalk/raster). The reply is fixes, or <done/>.
//   check after a look's fixes: pictures of the board before and after them.
//         The reply is <done/> (keep) or <undo/>.
//
// Past replies are summarised rather than replayed so the model never learns
// to copy its old lines: the board listing is the one full copy of the board.

import { BOARD_H, BOARD_W, formatControl } from "@agency/chalk/ops";
import type {
  AgentEvent,
  ContentBlock,
  JsonValue,
} from "@portal-protocol/core/v1";
import look from "../../LOOK.md" with { type: "text" };
import soul from "../../SOUL.md" with { type: "text" };
import system from "../../SYSTEM.md" with { type: "text" };
import {
  fields,
  readControls,
  readOps,
  readString,
  readStrings,
} from "../board/decode.ts";
import type { BoardState, Item, LogEvent } from "../board/state.ts";
import {
  CONTROL,
  DRAW,
  ERASE,
  LEGACY_OPS,
  LOOK,
  UPDATE,
} from "../board/wire.ts";
import type { ChatMessage, ContentPart } from "./model.ts";

export const SYSTEM_PROMPT = `${soul.trim()}\n\n${system.trim()}`;
/** Starts with SYSTEM_PROMPT, so a provider's prompt cache can share it. */
export const LOOK_PROMPT = `${SYSTEM_PROMPT}\n\n${look.trim()}`;

/** Earlier requests listed in the log; the board map covers the rest. */
const RECENT_EXCHANGES = 6;

interface Exchange {
  request: string;
  /** What was drawn or changed, in order, as short phrases ("drew #house"). */
  did: string[];
  /** Ids drawn or changed in this exchange. */
  touched: Set<string>;
  said: string[];
}

export function promptText(content: readonly ContentBlock[]): string {
  return content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("\n")
    .trim();
}

/** The object a piece belongs to: `cat` for `cat.tail`. */
const owner = (id: string) => id.split(".")[0] ?? id;

/** What one event did to the board, for the log of past requests. */
interface EventSummary {
  /** A short phrase: "drew #house", "erased #sun". */
  phrase?: string;
  /** The object it drew or changed. */
  id?: string;
}

/** What an event did, as a short phrase ("drew #house", "erased #sun"). */
function eventPhrase(
  name: string,
  data: JsonValue,
  seen: Set<string>,
): EventSummary {
  const d = fields(data);
  const id = readString(d.id);
  const summary: EventSummary = {};
  if (name === DRAW && id !== undefined) {
    const verb = seen.has(id) ? "redrew" : "drew";
    seen.add(id);
    summary.phrase = `${verb} #${owner(id)}`;
    summary.id = id;
  } else if (name === UPDATE && id !== undefined) {
    summary.phrase = `${d.color ? "recolored" : "moved"} #${owner(id)}`;
    summary.id = id;
  } else if (name === ERASE && Array.isArray(d.ids)) {
    const ids = readStrings(d.ids);
    for (const erased of ids) seen.delete(erased);
    summary.phrase = `erased ${[...new Set(ids.map((i) => `#${owner(i)}`))].join(" ")}`;
  } else if (name === CONTROL && Array.isArray(d.controls)) {
    const lines = readControls(d.controls).map(formatControl);
    if (lines.includes("clear")) seen.clear();
    summary.phrase = lines.join(", ");
  } else if (
    name === LEGACY_OPS &&
    readOps(d.ops).some((o) => o.op === "clear")
  ) {
    seen.clear();
    summary.phrase = "clear";
  }
  return summary;
}

function exchanges(history: readonly AgentEvent[]): Exchange[] {
  const out: Exchange[] = [];
  const seen = new Set<string>();
  for (const e of history) {
    const p = e.payload;
    if (p.type === "echoCommand" && p.command.type === "prompt") {
      if (p.command.turnId === "opening") continue;
      out.push({
        request: promptText(p.command.content),
        did: [],
        touched: new Set(),
        said: [],
      });
    } else if (p.type === "custom" && !e.commandId) {
      const ex = out.at(-1);
      if (p.name === LOOK) continue;
      const { phrase, id } = eventPhrase(p.name, p.data, seen);
      if (!ex) continue;
      if (phrase) ex.did.push(phrase);
      if (id) ex.touched.add(id);
    } else if (p.type === "messageEnd") {
      const text = promptText(p.content);
      if (text) out.at(-1)?.said.push(text);
    }
  }
  return out;
}

/** One past exchange as a phrase: "drew #house #roof · moved #sun · said: Done!". */
export function summarise(ex: Pick<Exchange, "did" | "said">): string {
  const parts: string[] = [];
  for (const phrase of ex.did) {
    // Runs of the same verb merge: "drew #a", "drew #b" -> "drew #a #b".
    const space = phrase.indexOf(" ");
    const verb = phrase.slice(0, space);
    const what = phrase.slice(space + 1);
    const prev = parts.at(-1);
    if (prev?.startsWith(`${verb} #`) && what.startsWith("#")) {
      const have = prev.split(" ");
      const extra = what.split(" ").filter((w) => !have.includes(w));
      if (extra.length) parts[parts.length - 1] = `${prev} ${extra.join(" ")}`;
    } else if (prev !== phrase) parts.push(phrase);
  }
  if (ex.said.length) parts.push(`said: ${ex.said.join(" ")}`);
  return parts.length ? parts.join(" · ") : "nothing drawn";
}

/** The board's own events in the log, oldest first. */
export function boardEvents(history: readonly AgentEvent[]): LogEvent[] {
  const out: LogEvent[] = [];
  for (const e of history)
    if (e.payload.type === "custom" && !e.commandId)
      out.push({ name: e.payload.name, data: e.payload.data });
  return out;
}

/** The request this turn answers: the last prompt in the log. */
export function currentRequest(history: readonly AgentEvent[]): string {
  return exchanges(history).at(-1)?.request ?? "";
}

const boardText = (board: BoardState) =>
  board.size
    ? `The board now (SVG, drawing order; it is already drawn):\n${board.listing()}\n\n${sceneOutline(board)}`
    : "The board is empty.";

type Extent = [number, number, number, number];

/** Each object's extent (x0, y0, x1, y1 in board px), its pieces together. */
function objectBoxes(items: Iterable<Item>): Map<string, Extent> {
  const boxes = new Map<string, Extent>();
  for (const item of items) {
    const [x0, y0, x1, y1] = item.bbox;
    if (x1 <= x0 && y1 <= y0) continue;
    const box: Extent = [
      item.k * x0 + item.dx,
      item.k * y0 + item.dy,
      item.k * x1 + item.dx,
      item.k * y1 + item.dy,
    ];
    const root = owner(item.id);
    const had = boxes.get(root);
    boxes.set(
      root,
      had
        ? [
            Math.min(had[0], box[0]),
            Math.min(had[1], box[1]),
            Math.max(had[2], box[2]),
            Math.max(had[3], box[3]),
          ]
        : box,
    );
  }
  return boxes;
}

/**
 * What a request did to the objects, in words: added, erased, moved (which
 * way), resized. For the look, so it keeps what was asked for instead of
 * judging "the other side" or "bigger" from the result alone.
 */
export function requestChanges(
  before: Iterable<Item>,
  now: BoardState,
): string[] {
  const was = objectBoxes(before);
  const is = objectBoxes(now.items());
  const r = Math.round;
  const at = (b: Extent) => `x ${r(b[0])}-${r(b[2])}, y ${r(b[1])}-${r(b[3])}`;
  const out: string[] = [];
  for (const [id, b] of is) {
    const a = was.get(id);
    if (!a) {
      out.push(`${id}: added at ${at(b)}`);
      continue;
    }
    const how: string[] = [];
    const dx = (b[0] + b[2]) / 2 - (a[0] + a[2]) / 2;
    const dy = (b[1] + b[3]) / 2 - (a[1] + a[3]) / 2;
    if (Math.abs(dx) > 20)
      how.push(`moved ${dx < 0 ? "left" : "right"} ${r(Math.abs(dx))}`);
    if (Math.abs(dy) > 20)
      how.push(`moved ${dy < 0 ? "up" : "down"} ${r(Math.abs(dy))}`);
    const k =
      ((b[2] - b[0]) * (b[3] - b[1])) /
      Math.max(1, (a[2] - a[0]) * (a[3] - a[1]));
    if (k > 1.3 || k < 0.75) how.push(k > 1 ? "bigger" : "smaller");
    if (how.length)
      out.push(`${id}: ${how.join(", ")} (was ${at(a)}, now ${at(b)})`);
  }
  for (const id of was.keys()) if (!is.has(id)) out.push(`${id}: erased`);
  return out;
}

/** The ninths of the board, row by row. */
const AREAS = [
  "top left",
  "top middle",
  "top right",
  "middle left",
  "centre",
  "middle right",
  "bottom left",
  "bottom middle",
  "bottom right",
];

/**
 * Where things are, for placing new ones: each object's box (its pieces
 * together) and which ninths of the board are still free.
 */
export function sceneOutline(board: BoardState): string {
  const boxes = objectBoxes(board.items());
  const r = Math.round;
  const objects = [...boxes].map(
    ([id, b]) =>
      `${id} ${r(b[0])},${r(b[1])},${r(b[2] - b[0])},${r(b[3] - b[1])}`,
  );
  const cw = BOARD_W / 3;
  const ch = BOARD_H / 3;
  const free: string[] = [];
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 3; col++) {
      let covered = 0;
      for (const b of boxes.values()) {
        const ix = Math.min(b[2], (col + 1) * cw) - Math.max(b[0], col * cw);
        const iy = Math.min(b[3], (row + 1) * ch) - Math.max(b[1], row * ch);
        if (ix > 0 && iy > 0) covered += ix * iy;
      }
      if (covered < 0.08 * cw * ch) free.push(AREAS[row * 3 + col] ?? "");
    }
  return `Objects (box x,y,width,height): ${objects.join(" · ") || "none"}\nFree areas (ninths of the board, ${r(cw)}x${r(ch)} each): ${free.join(", ") || "none: make room by drawing smaller, or overlap only where it's meant"}`;
}

const image = (png: Uint8Array): ContentPart => ({
  type: "image_url",
  image_url: {
    url: `data:image/png;base64,${Buffer.from(png).toString("base64")}`,
  },
});

/** A user message: text alone, or text and a picture of the board. */
const userMessage = (text: string, png?: Uint8Array): ChatMessage => ({
  role: "user",
  content: png ? [{ type: "text", text }, image(png)] : text,
});

const PICTURE =
  "The picture is the board right now (the grid, cell names and numbers are only on your copy, as a ruler).";

/**
 * The messages for one drawing request. `history` is the log up to and
 * including this turn's prompt echo, so the last exchange is the current request.
 * `png`: a picture of the board, for a drawing model that can see.
 */
export function buildMessages(
  history: readonly AgentEvent[],
  board: BoardState,
  png?: Uint8Array,
): ChatMessage[] {
  const all = exchanges(history);
  const current = all.pop();
  const past = all.slice(-RECENT_EXCHANGES);
  const log = past.length
    ? `Earlier requests (oldest first):\n${past.map((ex) => `- "${ex.request}" -> ${summarise(ex)}`).join("\n")}\n\n`
    : "";
  const picture = png ? `\n\n${PICTURE}` : "";
  return [
    { role: "system", content: SYSTEM_PROMPT },
    userMessage(
      `${log}${boardText(board)}${picture}\n\nRequest: ${current?.request ?? ""}`,
      png,
    ),
  ];
}

export interface LookInput {
  request: string;
  board: BoardState;
  png: Uint8Array;
  /** The drawing pass's own checklist (<!-- plan: ... -->), if it wrote one. */
  plan?: string;
  /** Changes already made this turn after a look, as short phrases. */
  fixed: string[];
  /** Problems the board measured in the ink (raster.ts inkProblems). */
  measured: string[];
  /** The board when the request came in, if it wasn't empty: edits like "the
   * other side" or "bigger" are judged against it. */
  start?: Uint8Array;
  /** What the request changed (requestChanges), alongside `start`. */
  changes?: string[];
}

/** The messages for one look at the board. */
export function buildLookMessages(input: LookInput): ChatMessage[] {
  const lines = [`Request: ${input.request}`];
  if (input.plan) lines.push(`Plan written while drawing: ${input.plan}`);
  if (input.fixed.length)
    lines.push(`Changed after earlier looks: ${input.fixed.join(" · ")}`);
  lines.push("", boardText(input.board), "");
  if (input.measured.length)
    lines.push(
      `Measured on the board (some may be meant):\n${input.measured.map((m) => `- ${m}`).join("\n")}`,
      "",
    );
  if (!input.start) {
    lines.push(
      `${PICTURE} Critique it, then reply with the fixes, or <done/> if nothing is wrong.`,
    );
    return [
      { role: "system", content: LOOK_PROMPT },
      userMessage(lines.join("\n"), input.png),
    ];
  }
  if (input.changes?.length)
    lines.push(
      `What this request changed (this IS what the person asked for: keep it, never move it back or undo it; fix only how it's drawn):\n${input.changes.map((c) => `- ${c}`).join("\n")}`,
      "",
    );
  lines.push(
    'The first picture is the board BEFORE this request; the second is the board now (the grid is only on your copy). The request was carried out between them: judge "the other side", "bigger", "move it" by comparing the two, and never undo what the request asked for. Critique the board now, then reply with the fixes, or <done/> if nothing is wrong.',
  );
  return [
    { role: "system", content: LOOK_PROMPT },
    {
      role: "user",
      content: [
        { type: "text", text: lines.join("\n") },
        image(input.start),
        image(input.png),
      ],
    },
  ];
}

export interface CheckInput {
  request: string;
  /** What the look saw, and the changes it made. */
  critique?: string;
  fixed: string[];
  before: Uint8Array;
  after: Uint8Array;
}

/** The messages for checking a look's fixes: keep them, or undo them. */
export function buildCheckMessages(input: CheckInput): ChatMessage[] {
  const lines = [`Request: ${input.request}`, ""];
  if (input.critique)
    lines.push(`You looked at the board and saw: ${input.critique}`);
  lines.push(
    `You changed: ${input.fixed.join(" · ")}`,
    "",
    "NOW YOU ARE CHECKING THAT FIX. The first picture is the board before it, the second after it (the grid is only on your copy).",
    "Did the fix make the drawing better? Reply with a one-line comment, then <done/> to keep it, or <undo/> to put the board back as it was before.",
    "Undo only if the second picture is clearly worse (something broken, lost or messier); a fix that helped a little is kept. No other elements.",
  );
  return [
    { role: "system", content: LOOK_PROMPT },
    {
      role: "user",
      content: [
        { type: "text", text: lines.join("\n") },
        image(input.before),
        image(input.after),
      ],
    },
  ];
}
