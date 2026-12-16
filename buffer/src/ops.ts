// What a script's operations do to the buffers. Each operation checks its
// arguments against its schema first: a script is code the model wrote, so
// its arguments are input like any other. Positions are offsets in the
// buffer's text as it is when the operation runs.

import { mismatch } from "@5d-tech/scene-loop";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { type Static, type TObject, Type } from "typebox";
import {
  addSpan,
  type BufferRecord,
  edit,
  JsonData,
  lineAt,
  newBuffer,
  Props,
  region,
  setRegion,
  spanAt,
  toJson,
} from "./buffers.ts";
import { SCRIPT } from "./doc.ts";

const Pos = Type.Integer({ minimum: 0 });
const Name = Type.String({ minLength: 1, maxLength: 80 });

const ARGS = {
  text: Type.Object({}),
  line: Type.Object({ pos: Pos }),
  find: Type.Object({ text: Type.String({ minLength: 1 }) }),
  insert: Type.Object({
    at: Type.Union([Pos, Type.Literal("end"), Type.Literal("start")]),
    text: Type.String(),
    props: Type.Optional(Props),
  }),
  replace: Type.Object({
    from: Pos,
    to: Pos,
    text: Type.String(),
    props: Type.Optional(Props),
  }),
  set: Type.Object({ text: Type.String(), props: Type.Optional(Props) }),
  region: Type.Object({ name: Name }),
  setRegion: Type.Object({
    name: Name,
    text: Type.String({ minLength: 1 }),
    props: Type.Optional(Props),
  }),
  removeRegion: Type.Object({ name: Name }),
  spans: Type.Object({}),
  spanAt: Type.Object({ pos: Pos }),
  addSpan: Type.Object({ from: Pos, to: Pos, props: Props }),
  key: Type.Object({ key: Name, command: Name }),
  meta: Type.Object({
    title: Type.Optional(Type.String({ maxLength: 80 })),
    readOnly: Type.Optional(Type.Boolean()),
  }),
  get: Type.Object({ key: Name }),
  put: Type.Object({ key: Name, value: JsonData }),
  open: Type.Object({
    title: Type.Optional(Type.String({ maxLength: 80 })),
    syntax: Type.Optional(
      Type.Union([Type.Literal("markdown"), Type.Literal("plain")]),
    ),
    readOnly: Type.Optional(Type.Boolean()),
  }),
  buffers: Type.Object({}),
} satisfies Record<string, TObject>;

type OpName = keyof typeof ARGS;
type Args<N extends OpName> = Static<(typeof ARGS)[N]>;

/** The buffers, as the operations need them. */
export type Buffers = {
  buffers: Record<string, BufferRecord>;
  order: string[];
  auditBuffer: string;
  promptBuffer: string;
};

/** Protect the automatically maintained audit and prompt tabs. */
export function requireWritable(state: Buffers, name: string): void {
  if (name === state.auditBuffer)
    throw new Error(`${name} is the read-only audit tab`);
  if (name === state.promptBuffer)
    throw new Error(`${name} is the read-only prompt tab`);
}

/** Script operations that leave the buffer and its metadata untouched. */
export const READS = new Set([
  "text",
  "line",
  "find",
  "region",
  "spans",
  "spanAt",
  "get",
  "buffers",
]);

/** Checks `args` against the operation's schema. */
function parse<N extends OpName>(op: N, args: JsonObject): Args<N> {
  const wrong = mismatch(ARGS[op], args);
  if (wrong !== undefined) throw new Error(`${op}: ${wrong}`);
  // SAFETY: `args` matched the operation's schema just above.
  return args as Args<N>;
}

function isOp(op: string): op is OpName {
  return Object.hasOwn(ARGS, op);
}

/** A buffer by name; "open" makes it when it is not there. */
export function bufferNamed(
  state: Buffers,
  name: string,
  make: boolean,
): BufferRecord {
  const found = Object.hasOwn(state.buffers, name)
    ? state.buffers[name]
    : undefined;
  if (found !== undefined) return found;
  if (!make) throw new Error(`there is no buffer ${name}`);
  const made = newBuffer({ title: name });
  state.buffers[name] = made;
  state.order.push(name);
  return made;
}

/** A span with its text, as a script reads it. */
function spanView(
  buffer: BufferRecord,
  span: BufferRecord["spans"][number],
): JsonValue {
  return toJson({
    id: span.id,
    from: span.from,
    to: span.to,
    text: buffer.doc.text.slice(span.from, span.to),
    props: span.props,
  });
}

/** Runs one operation of a script on the buffer `name`. (Showing a buffer
 * is the app's: it knows the chats.) */
export function applyOp(
  state: Buffers,
  op: string,
  name: string,
  raw: JsonObject,
  sessionBuffer?: BufferRecord,
): JsonValue {
  if (!isOp(op)) throw new Error(`there is no operation ${op}`);
  if (!READS.has(op) && !(op === "open" && Object.keys(raw).length === 0))
    requireWritable(state, name);
  const buffer = sessionBuffer ?? bufferNamed(state, name, op === "open");
  const text = buffer.doc.text;
  switch (op) {
    case "text":
      return text;
    case "line": {
      const { pos } = parse(op, raw);
      return toJson(lineAt(text, Math.min(pos, text.length)));
    }
    case "find": {
      const args = parse(op, raw);
      const at = text.indexOf(args.text);
      return at === -1 ? null : { from: at, to: at + args.text.length };
    }
    case "insert": {
      const args = parse(op, raw);
      const at =
        args.at === "end" ? text.length : args.at === "start" ? 0 : args.at;
      return edit(buffer, at, at, args.text, args.props, SCRIPT) ?? null;
    }
    case "replace": {
      const args = parse(op, raw);
      return (
        edit(buffer, args.from, args.to, args.text, args.props, SCRIPT) ?? null
      );
    }
    case "set": {
      const args = parse(op, raw);
      buffer.spans = [];
      return (
        edit(buffer, 0, text.length, args.text, args.props, SCRIPT) ?? null
      );
    }
    case "region": {
      const found = region(buffer, parse(op, raw).name);
      return found === undefined ? null : spanView(buffer, found);
    }
    case "setRegion": {
      const args = parse(op, raw);
      return setRegion(buffer, args.name, args.text, args.props, SCRIPT);
    }
    case "removeRegion": {
      const found = region(buffer, parse(op, raw).name);
      if (found !== undefined)
        edit(buffer, found.from, found.to, "", undefined, SCRIPT);
      return found !== undefined;
    }
    case "spans":
      return buffer.spans.map((span) => spanView(buffer, span));
    case "spanAt": {
      const found = spanAt(buffer, parse(op, raw).pos);
      return found === undefined ? null : spanView(buffer, found);
    }
    case "addSpan": {
      const args = parse(op, raw);
      return addSpan(buffer, args.from, args.to, args.props);
    }
    case "key": {
      const args = parse(op, raw);
      buffer.keys[args.key] = args.command;
      return null;
    }
    case "meta": {
      const args = parse(op, raw);
      if (args.title !== undefined) buffer.title = args.title;
      if (args.readOnly !== undefined) buffer.readOnly = args.readOnly;
      return null;
    }
    case "get":
      return buffer.store[parse(op, raw).key] ?? null;
    case "put": {
      const args = parse(op, raw);
      buffer.store[args.key] = args.value;
      return null;
    }
    case "open": {
      const args = parse(op, raw);
      if (args.title !== undefined) buffer.title = args.title;
      if (args.syntax !== undefined) buffer.syntax = args.syntax;
      if (args.readOnly !== undefined) buffer.readOnly = args.readOnly;
      return name;
    }
    case "buffers":
      return state.order.map((key) => ({
        name: key,
        title: state.buffers[key]?.title ?? key,
        mode: state.buffers[key]?.mode ?? null,
      }));
  }
}
