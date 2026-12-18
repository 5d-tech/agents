// Reads a teach op back out of the event log. The teacher lane writes each op
// it applies as a `bj.teach` event; a rebuilt session folds them again. A log
// can come from anywhere (a fork, a hydration), so every op is read field by
// field here, and an op that does not fit is skipped.

import {
  isRecord,
  type Json,
  type JsonRecord,
  readArray,
  readBoolean,
  readNumber,
  readOneOf,
  readString,
} from "../../../shared/json.ts";
import {
  AID_KEYS,
  ASK_KINDS,
  BINDINGS,
  BOARD_TEMPLATES,
  MARK_STYLES,
  SHEET_IDS,
  type TeachOp,
  TONES,
  TRACK_ITEMS,
  UNTILS,
} from "../contract/teach.ts";
import { EMOTIONS, GESTURES } from "../contract/view.ts";

const PACES = ["normal", "hold"] as const;
const CLEAR_SCOPES = ["marks", "board", "ask", "all"] as const;

/** The strings in an array, or undefined when it is not one. */
function readStrings(value: Json | undefined): string[] | undefined {
  return readArray(value)?.flatMap((item) => {
    const text = readString(item);
    return text === undefined ? [] : [text];
  });
}

/** Each item of `value` that is one of `allowed`, or undefined. */
function readAllOf<T extends string>(
  value: Json | undefined,
  allowed: readonly T[],
): T[] | undefined {
  return readArray(value)?.flatMap((item) => {
    const found = readOneOf(item, allowed);
    return found === undefined ? [] : [found];
  });
}

/** A string, or null; undefined when it is neither. */
function readNullableText(value: Json | undefined): string | null | undefined {
  return value === null ? null : readString(value);
}

/** The teach op in a `bj.teach` event's data, or undefined. */
export function readTeachEventOp(data: Json | undefined): TeachOp | undefined {
  return isRecord(data) ? readTeachOp(data.op) : undefined;
}

/** One teach op, or undefined when `value` is not a well-formed op. */
export function readTeachOp(value: Json | undefined): TeachOp | undefined {
  if (!isRecord(value)) return undefined;
  switch (readString(value.type)) {
    case "activate":
      return { type: "activate" };
    case "thinking": {
      const on = readBoolean(value.on);
      return on === undefined ? undefined : { type: "thinking", on };
    }
    case "say":
      return readSay(value);
    case "reply": {
      const id = readString(value.id);
      const text = readString(value.text);
      return id === undefined || text === undefined
        ? undefined
        : { type: "reply", id, text };
    }
    case "mark":
      return readMark(value);
    case "board":
      return readBoard(value);
    case "ask":
      return readAsk(value);
    case "pace": {
      const mode = readOneOf(value.mode, PACES);
      if (mode === undefined) return undefined;
      const op: Extract<TeachOp, { type: "pace" }> = { type: "pace", mode };
      const reason = readString(value.reason);
      if (reason !== undefined) op.reason = reason;
      return op;
    }
    case "aids": {
      const op: Extract<TeachOp, { type: "aids" }> = { type: "aids" };
      for (const key of AID_KEYS) {
        const on = readBoolean(value[key]);
        if (on !== undefined) op[key] = on;
      }
      return op;
    }
    case "sheet": {
      const op: Extract<TeachOp, { type: "sheet" }> = { type: "sheet" };
      const unlock = readAllOf(value.unlock, SHEET_IDS);
      if (unlock !== undefined) op.unlock = unlock;
      const open = readOneOf(value.open, SHEET_IDS);
      if (open !== undefined) op.open = open;
      return op;
    }
    case "focus": {
      const text = readNullableText(value.text);
      return text === undefined ? undefined : { type: "focus", text };
    }
    case "next": {
      const text = readNullableText(value.text);
      return text === undefined ? undefined : { type: "next", text };
    }
    case "track": {
      const items = readAllOf(value.items, TRACK_ITEMS);
      return items === undefined ? undefined : { type: "track", items };
    }
    case "clear": {
      const op: Extract<TeachOp, { type: "clear" }> = { type: "clear" };
      const ids = readStrings(value.ids);
      if (ids !== undefined) op.ids = ids;
      const scope = readOneOf(value.scope, CLEAR_SCOPES);
      if (scope !== undefined) op.scope = scope;
      return op;
    }
    default:
      return undefined;
  }
}

function readSay(value: JsonRecord): TeachOp | undefined {
  const id = readString(value.id);
  const text = readString(value.text);
  if (id === undefined || text === undefined) return undefined;
  return {
    type: "say",
    id,
    text,
    emotion: readOneOf(value.emotion, EMOTIONS) ?? "confident",
    gesture: readOneOf(value.gesture, GESTURES) ?? "none",
  };
}

function readMark(value: JsonRecord): TeachOp | undefined {
  const id = readString(value.id);
  const targets = readStrings(value.targets);
  const style = readOneOf(value.style, MARK_STYLES);
  const tone = readOneOf(value.tone, TONES);
  const until = readOneOf(value.until, UNTILS);
  if (
    id === undefined ||
    targets === undefined ||
    style === undefined ||
    tone === undefined ||
    until === undefined
  )
    return undefined;
  const op: Extract<TeachOp, { type: "mark" }> = {
    type: "mark",
    id,
    targets,
    style,
    tone,
    until,
  };
  const label = readString(value.label);
  if (label !== undefined) op.label = label;
  return op;
}

function readBoard(value: JsonRecord): TeachOp | undefined {
  const id = readString(value.id);
  const template = readOneOf(value.template, BOARD_TEMPLATES);
  const title = readString(value.title);
  const until = readOneOf(value.until, UNTILS);
  if (
    id === undefined ||
    template === undefined ||
    title === undefined ||
    until === undefined
  )
    return undefined;
  const op: Extract<TeachOp, { type: "board" }> = {
    type: "board",
    id,
    template,
    title,
    until,
  };
  const body = readString(value.body);
  if (body !== undefined) op.body = body;
  const steps = readStrings(value.steps);
  if (steps !== undefined) op.steps = steps;
  return op;
}

function readAsk(value: JsonRecord): TeachOp | undefined {
  const id = readString(value.id);
  const kind = readOneOf(value.kind, ASK_KINDS);
  const prompt = readString(value.prompt);
  if (id === undefined || kind === undefined || prompt === undefined)
    return undefined;
  const op: Extract<TeachOp, { type: "ask" }> = {
    type: "ask",
    id,
    kind,
    prompt,
  };
  const options = readStrings(value.options);
  if (options !== undefined) op.options = options;
  const expect = readOneOf(value.expect, BINDINGS) ?? readNumber(value.expect);
  if (expect !== undefined) op.expect = expect;
  const hint = readString(value.hint);
  if (hint !== undefined) op.hint = hint;
  return op;
}
