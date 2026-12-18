// The model's language: plain SVG, one element per line, on a 1600 x 900 board
// (viewBox 0 0 1600 900, the scene's own pixels). Models have seen a great deal
// of SVG, so there is nothing to teach beyond a few extra tags:
//
//   <circle id="sun" cx="1300" cy="160" r="70" stroke="yellow"/>   any shape: circle
//        ellipse rect line polyline polygon path; same id again = redraw it
//   <text id="t" x="200" y="120" font-size="48">Hello</text>      handwriting
//   <tex id="eq" x="800" y="450" font-size="60">E = mc^2</tex>    typeset maths
//   <erase id="house.window"/>    erases it and its pieces (house.window.*)
//   <clear/>  <say>Done!</say>  <done/>  <stop/>  <resume/>
//   <undo/>   a check: the look's fix made it worse, put it back
//   <speed value="faster" for="text"/>
//   <!-- plan: walls, roof, door, two windows -->   the model's own checklist
//
// The stream is cut into whole elements as they complete (not lines), so an
// element split across lines, or two on one line, both work. Wrappers (<svg>,
// <g>, code fences) and stray prose are skipped.

import { type Control, parseLine } from "./ops.ts";

export type Attrs = Record<string, string>;

/** A shape (or text / tex) to draw. */
export interface Element {
  tag: string;
  id: string;
  attrs: Attrs;
  /** Text content (text, tex). */
  text?: string;
  /** The element as written, whitespace collapsed. */
  source: string;
}

export type Statement =
  | { t: "draw"; el: Element }
  | { t: "erase"; ids: string[] }
  | { t: "clear" }
  | { t: "say"; text: string }
  | { t: "plan"; text: string }
  | { t: "done" }
  | { t: "undo" }
  | { t: "control"; control: Control }
  | { t: "skip"; reason?: string };

/** Tags that draw something. */
export const DRAWN_TAGS = new Set([
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "path",
  "text",
  "tex",
]);
/** Tags that wrap others; their own tags are ignored and their children kept. */
const WRAPPERS = new Set(["svg", "g", "defs", "?xml"]);

const ENTITIES = new Map<string, string>([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X"
          ? Number.parseInt(e.slice(2), 16)
          : Number(e.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : m;
    }
    return ENTITIES.get(e.toLowerCase()) ?? m;
  });
}

function parseAttrs(s: string): Attrs {
  return Object.fromEntries(
    [...s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [
      (m[1] ?? "").toLowerCase(),
      decodeEntities(m[2] ?? m[3] ?? ""),
    ]),
  );
}

/** Where a start tag ends (its `>`), skipping quoted values; -1 if not yet. */
function tagEnd(buf: string, from: number): number {
  let quote = "";
  for (let i = from; i < buf.length; i++) {
    const c = buf[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

/**
 * Cuts a streamed reply into whole elements. `push` returns the elements that
 * completed with this chunk; `end` flushes what's left (an element missing
 * only its closing tag still counts).
 */
export class ElementStream {
  #buf = "";

  push(chunk: string): string[] {
    this.#buf += chunk;
    return this.#drain(false);
  }

  end(): string[] {
    const out = this.#drain(true);
    this.#buf = "";
    return out;
  }

  #drain(final: boolean): string[] {
    const out: string[] = [];
    for (;;) {
      const lt = this.#buf.indexOf("<");
      if (lt === -1) {
        // Prose outside elements is dropped; keep nothing.
        this.#buf = "";
        return out;
      }
      const buf = this.#buf.slice(lt);
      if (buf.startsWith("<!--")) {
        const close = buf.indexOf("-->");
        if (close === -1) {
          this.#buf = buf;
          if (final) out.push(`${buf}-->`);
          return out;
        }
        out.push(buf.slice(0, close + 3));
        this.#buf = buf.slice(close + 3);
        continue;
      }
      const gt = tagEnd(buf, 1);
      if (gt === -1) {
        this.#buf = buf;
        if (final && /^<\w/.test(buf)) out.push(`${buf.replace(/\/?$/, "")}/>`);
        return out;
      }
      const head = buf.slice(0, gt + 1);
      const name = /^<\/?([\w?:-]+)/.exec(head)?.[1]?.toLowerCase() ?? "";
      if (
        head.startsWith("</") ||
        head.endsWith("/>") ||
        WRAPPERS.has(name) ||
        head.startsWith("<!")
      ) {
        if (
          !head.startsWith("</") &&
          !WRAPPERS.has(name) &&
          !head.startsWith("<!")
        )
          out.push(head);
        this.#buf = buf.slice(gt + 1);
        continue;
      }
      // An element with content: wait for its closing tag.
      const closeTag = `</${name}`;
      const close = buf.toLowerCase().indexOf(closeTag, gt + 1);
      if (close === -1) {
        this.#buf = buf;
        if (final) out.push(`${buf}</${name}>`);
        return out;
      }
      const closeEnd = buf.indexOf(">", close);
      if (closeEnd === -1) {
        this.#buf = buf;
        if (final) out.push(`${buf.slice(0, close)}</${name}>`);
        return out;
      }
      out.push(buf.slice(0, closeEnd + 1));
      this.#buf = buf.slice(closeEnd + 1);
    }
  }
}

/** Ids may be dotted (house.door); anything else is cleaned out. */
const cleanId = (id: string | undefined) =>
  id
    ?.trim()
    .replace(/^#/, "")
    .replace(/[^\w.-]/g, "") || undefined;

/** One whole element (from ElementStream) as a statement. */
export function parseElement(
  raw: string,
  nextId: (tag: string) => string = (tag) => tag,
): Statement {
  const s = raw.trim();
  if (s.startsWith("<!--")) {
    const text = s.slice(4).replace(/-->$/, "").trim();
    return text
      ? { t: "plan", text: text.replace(/^plan\s*:\s*/i, "") }
      : { t: "skip" };
  }
  const m = /^<([\w-]+)([\s\S]*?)(\/?)>([\s\S]*?)(?:<\/\1\s*>)?$/i.exec(s);
  if (!m) return { t: "skip", reason: "not an element" };
  const tag = (m[1] ?? "").toLowerCase();
  const attrs = parseAttrs(m[2] ?? "");
  const text = decodeEntities((m[4] ?? "").replace(/<[^>]*>/g, "")).trim();
  switch (tag) {
    case "say":
      return text ? { t: "say", text } : { t: "skip" };
    case "done":
      return { t: "done" };
    case "better": // older looks wrote notes for later; they draw nothing
      return { t: "skip" };
    case "undo":
      return { t: "undo" };
    case "clear":
      return { t: "clear" };
    case "erase": {
      const ids = (attrs.id ?? attrs.ids ?? text)
        .split(/[\s,]+/)
        .map(cleanId)
        .filter((x): x is string => !!x);
      return ids.length
        ? { t: "erase", ids }
        : { t: "skip", reason: "erase needs an id" };
    }
    case "stop":
    case "resume":
      return { t: "control", control: { action: tag } };
    case "speed": {
      const scope =
        attrs.for === "text" || attrs.for === "shapes" ? `${attrs.for} ` : "";
      const p = parseLine(`speed ${scope}${attrs.value ?? text}`);
      return p.kind === "control"
        ? { t: "control", control: p.control }
        : { t: "skip", reason: "bad speed" };
    }
  }
  if (!DRAWN_TAGS.has(tag))
    return { t: "skip", reason: `unknown element <${tag}>` };
  const id = cleanId(attrs.id) ?? nextId(tag);
  // The listing shows every element with its id, so it can be erased or redrawn.
  const source = (
    attrs.id ? s : s.replace(/^<[\w-]+/, (t) => `${t} id="${id}"`)
  ).replace(/\s+/g, " ");
  return {
    t: "draw",
    el: {
      tag,
      id,
      attrs,
      text: tag === "text" || tag === "tex" ? text : undefined,
      source,
    },
  };
}
