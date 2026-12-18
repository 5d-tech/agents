// Buffers: named texts with spans, as in Emacs. A span puts properties on a
// range of text (a face, read-only, data, a command to run, keys, an image
// shown in place of the text, a region name), and moves with every edit,
// the person's, the model's and the scripts'. Every change to a buffer goes
// through here, so the spans never fall behind the text.

import type { ChangeSet } from "@codemirror/state";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";
import { type Static, Type } from "typebox";
import {
  AGENT,
  agentChange,
  Doc,
  emptyDoc,
  pushUpdates,
  type Span,
  type Update,
} from "./doc.ts";

/** Any JSON: a span's data, a store's value. */
export const JsonData = Type.Unsafe<JsonValue>({});

/** The styles a span can have. The scene draws each one. */
export const Face = Type.Union([
  Type.Literal("title"),
  Type.Literal("heading"),
  Type.Literal("subtle"),
  Type.Literal("strong"),
  Type.Literal("em"),
  Type.Literal("code"),
  Type.Literal("link"),
  Type.Literal("accent"),
  Type.Literal("ok"),
  Type.Literal("warn"),
  Type.Literal("error"),
  Type.Literal("done"),
  Type.Literal("box"),
]);

/** A value as JSON, for a view or a script: what has no JSON form (an
 * absent optional field) is left out. */
export function toJson<T>(value: T): JsonValue {
  return parseJsonText(JSON.stringify(value)) ?? null;
}

export const Props = Type.Object({
  /** A review note attached to this range. */
  comment: Type.Optional(Type.String()),
  /** How the text looks. */
  face: Type.Optional(Face),
  /** The person cannot edit it. */
  readOnly: Type.Optional(Type.Boolean()),
  /** Anything the mode wants back when a command runs on it. */
  data: Type.Optional(JsonData),
  /** A command of the buffer's mode, run on a click or Enter. */
  action: Type.Optional(Type.String({ minLength: 1 })),
  /** Keys, as CodeMirror names them ("x", "Shift-d", "Mod-k"), to
   * commands, while the cursor is in it. */
  keys: Type.Optional(Type.Record(Type.String(), Type.String())),
  /** Shows an image in place of the text. `width` is a percentage of the
   * buffer's width. */
  image: Type.Optional(
    Type.Object({
      path: Type.String({ minLength: 1 }),
      width: Type.Integer({ minimum: 5, maximum: 100 }),
    }),
  ),
  /** Draws it as a button. */
  button: Type.Optional(Type.Boolean()),
  /** A field: it grows as the person types at its end. */
  field: Type.Optional(Type.Boolean()),
  /** A region's name: the mode finds it again by this name. */
  name: Type.Optional(Type.String({ minLength: 1 })),
});
export type Props = Static<typeof Props>;

export const PropSpan = Type.Object({
  id: Type.String(),
  from: Type.Integer({ minimum: 0 }),
  to: Type.Integer({ minimum: 0 }),
  props: Props,
});
export type PropSpan = Static<typeof PropSpan>;

export const BufferRecord = Type.Object({
  title: Type.String(),
  /** "markdown": the scene draws Markdown (headings, images, checkboxes). */
  syntax: Type.Union([Type.Literal("markdown"), Type.Literal("plain")]),
  /** The mode that owns it, by name, or none. */
  mode: Type.Union([Type.String(), Type.Null()]),
  /** The person cannot type in it at all; keys run commands anywhere. */
  readOnly: Type.Boolean(),
  doc: Doc,
  spans: Type.Array(PropSpan),
  /** The mode's keys, anywhere in the buffer's read-only text. */
  keys: Type.Record(Type.String(), Type.String()),
  /** What the mode keeps across restarts. */
  store: Type.Record(Type.String(), JsonData),
});
export type BufferRecord = Static<typeof BufferRecord>;

/** A new buffer. */
export function newBuffer(
  options: Partial<
    Pick<BufferRecord, "title" | "syntax" | "mode" | "readOnly">
  > & {
    text?: string;
  } = {},
): BufferRecord {
  return {
    title: options.title ?? "",
    syntax: options.syntax ?? "plain",
    mode: options.mode ?? null,
    readOnly: options.readOnly ?? false,
    doc: emptyDoc(options.text ?? ""),
    spans: [],
    keys: {},
    store: {},
  };
}

let spanCount = 0;
/** A new span's id. */
function spanId(): string {
  spanCount += 1;
  return `s${Date.now().toString(36)}${spanCount.toString(36)}`;
}

/** Moves every span through `changes`. Text typed at a span's start or
 * end stays outside it, except at a field's end. A span whose text is
 * gone is dropped. */
function mapSpans(buffer: BufferRecord, changes: ChangeSet): void {
  buffer.spans = buffer.spans.flatMap((span) => {
    const from = changes.mapPos(span.from, 1);
    const to = changes.mapPos(span.to, span.props.field ? 1 : -1);
    return from < to ? [{ ...span, from, to }] : [];
  });
}

/** Applies a scene's changes made at `version`; false when the buffer has
 * moved on. */
export function pushToBuffer(
  buffer: BufferRecord,
  version: number,
  updates: Update[],
): boolean {
  const sets = pushUpdates(buffer.doc, version, updates);
  if (sets === undefined) return false;
  for (const changes of sets) mapSpans(buffer, changes);
  return true;
}

/** Replaces `[from, to)` with `text`, as the model (`clientID` "agent") or
 * a script. With `props`, the new text gets a span; its id is returned. */
export function edit(
  buffer: BufferRecord,
  from: number,
  to: number,
  text: string,
  props?: Props,
  clientID = AGENT,
): string | undefined {
  const changes = agentChange(buffer.doc, from, to, text, clientID);
  mapSpans(buffer, changes);
  if (props === undefined || text === "") return undefined;
  return addSpan(buffer, from, from + text.length, props);
}

/** Puts `props` on `[from, to)` of the text there now. A span with the
 * same region name goes. */
export function addSpan(
  buffer: BufferRecord,
  from: number,
  to: number,
  props: Props,
): string {
  if (from < 0 || to <= from || to > buffer.doc.text.length)
    throw new Error(`[${from}, ${to}) is not text of the buffer`);
  if (props.name !== undefined)
    buffer.spans = buffer.spans.filter(
      (span) => span.props.name !== props.name,
    );
  const id = spanId();
  buffer.spans.push({ id, from, to, props });
  return id;
}

/** The region named `name`, or undefined. */
export function region(
  buffer: BufferRecord,
  name: string,
): PropSpan | undefined {
  return buffer.spans.find((span) => span.props.name === name);
}

/** Sets the text of the region named `name`, keeping it named (and its
 * other properties, merged with `props`). A region that is not there is
 * added at the end of the buffer, on a line of its own. */
export function setRegion(
  buffer: BufferRecord,
  name: string,
  text: string,
  props: Props = {},
  clientID = AGENT,
): string {
  const found = region(buffer, name);
  const merged: Props = { ...(found?.props ?? {}), ...props, name };
  if (found === undefined) {
    const end = buffer.doc.text.length;
    const gap = end === 0 || buffer.doc.text.endsWith("\n") ? "" : "\n";
    edit(buffer, end, end, gap, undefined, clientID);
    const at = buffer.doc.text.length;
    if (text === "") throw new Error(`the region ${name} would be empty`);
    return edit(buffer, at, at, text, merged, clientID) ?? "";
  }
  if (text === "") throw new Error(`the region ${name} would be empty`);
  const { from, to } = found;
  // Spans inside the region go with its old text.
  buffer.spans = buffer.spans.filter(
    (span) => span === found || span.from < from || span.to > to,
  );
  edit(buffer, from, to, text, undefined, clientID);
  buffer.spans = buffer.spans.filter((span) => span.props.name !== name);
  return addSpan(buffer, from, from + text.length, merged);
}

/** The innermost span at `pos`: the shortest one that holds it. */
export function spanAt(
  buffer: BufferRecord,
  pos: number,
): PropSpan | undefined {
  let best: PropSpan | undefined;
  for (const span of buffer.spans)
    if (span.from <= pos && pos < span.to)
      if (best === undefined || span.to - span.from < best.to - best.from)
        best = span;
  return best;
}

/** The line at `pos`: its number (1-based) and text, and where it is. */
export function lineAt(
  text: string,
  pos: number,
): Span & { number: number; text: string } {
  const start = pos === 0 ? 0 : text.lastIndexOf("\n", pos - 1) + 1;
  const end = text.indexOf("\n", start);
  const to = end === -1 ? text.length : end;
  return {
    from: start,
    to,
    number: text.slice(0, start).split("\n").length,
    text: text.slice(start, to),
  };
}

/** The buffer as the model reads it: the text, then each span on a line
 * of its own, so the model knows what the text does. */
export function describe(buffer: BufferRecord): string {
  const spans = buffer.spans
    .filter((span) => Object.keys(span.props).some((key) => key !== "face"))
    .filter((span, index) => index < 60 || span.props.comment !== undefined)
    .map((span) => {
      const { face: _face, ...props } = span.props;
      const text = buffer.doc.text
        .slice(span.from, span.to)
        .replace(/\n/gu, "⏎");
      if (props.comment !== undefined)
        return `- Line ${lineAt(buffer.doc.text, span.from).number}, ${JSON.stringify(text)}: ${props.comment}`;
      return `- "${text.length > 40 ? `${text.slice(0, 40)}…` : text}": ${JSON.stringify(props)}`;
    });
  return spans.length === 0
    ? buffer.doc.text
    : `${buffer.doc.text}\n\n(spans with more than a face)\n${spans.join("\n")}`;
}
