// The designer: a second model that writes the canvas's screens. The main
// model talks with the person and sends a brief (`draw`); the designer
// answers with the screen's frame and markup. It runs on the `design` alias
// in agent.json (anthropic/claude-haiku-5.5), which writes markup much
// faster than the main model, and while it writes, the main model replies
// in the chat. Its instructions are DESIGN.md.
//
// The answer streams in. As it does, the designer hands the canvas the
// screen so far (`DesignPart`): the markup up to the last complete tag,
// with the elements still open closed and the scripts left out until the
// end. A change to the current screen comes as whole elements, each of
// which replaces the element with its id, as soon as it is complete.

import {
  isRecord,
  type ModelAccess,
  modelFaultMessage,
  readString,
} from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";
import { seconds, timingLine } from "./timing.ts";
import {
  LAYOUTS,
  type Layout,
  MOODS,
  type Mood,
  PATTERNS,
  type Pattern,
} from "./ui-ops.ts";

/** Asks the designer model one question and returns its answer's text.
 * `onText`, when given, hears the answer so far as it streams in. */
export type DesignAsk = (
  system: string,
  user: string,
  signal: AbortSignal,
  onText?: (text: string) => void,
) => Promise<string>;

/** How long the designer may take for one screen. */
const CALL_TIMEOUT_MS = 180_000;
/** The most the designer may write: a large screen is about 6,000. */
const MAX_TOKENS = 16_000;
/** The least time between two parts of a screen sent to the canvas. */
const PART_MS = 600;

/** The least markup a part of a screen adds to the one before it. */
const PART_BYTES = 800;

/** How a designer sends what it writes. */
export type DesignerOptions = {
  /** The least time between two parts of a screen. */
  partMs?: number;
  /** The least markup a part adds. */
  partBytes?: number;
};

/** What `draw` asks for. */
export type Brief = {
  title: string;
  brief: string;
};

/** The screen the canvas shows when the designer is asked. */
export type CurrentScreen = {
  title: string;
  pattern: string;
  html: string;
};

/** A screen's pattern, mood and layout. */
export type DesignFrame = {
  pattern: Pattern;
  mood: Mood;
  layout: Layout;
};

/** What the designer wrote: a new screen, or a change to the current one,
 * as whole elements that each replace the element with their id. */
export type Design =
  | ({ kind: "screen"; html: string } & DesignFrame)
  | { kind: "change"; elements: string[] };

/** The answer so far, while it streams in: the screen so far, or the next
 * whole element of a change. */
export type DesignPart =
  | { kind: "screen"; frame: DesignFrame; html: string }
  | { kind: "change"; index: number; html: string };

/** A `DesignAsk` that streams the broker's chat completions. */
export function brokerDesignAsk(access: ModelAccess): DesignAsk {
  return async (system, user, signal, onText) => {
    const deadline = AbortSignal.timeout(CALL_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(access.completionsUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${access.bearer}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: access.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          max_tokens: MAX_TOKENS,
          temperature: 0.4,
          // The brief carries the decisions; the designer only writes, and
          // long thinking first would double its time. Low effort, not off:
          // some models (Claude Sonnet 5.5) refuse a request that turns
          // reasoning off, with HTTP 400 "Reasoning is mandatory".
          reasoning: { effort: "low" },
          stream: true,
        }),
        signal: AbortSignal.any([signal, deadline]),
      });
    } catch (error) {
      if (deadline.aborted && !signal.aborted)
        throw new Error(
          `the designer did not answer within ${CALL_TIMEOUT_MS / 1000} seconds`,
        );
      throw error;
    }
    if (!response.ok || !response.body)
      throw new Error(modelFaultMessage(response.status));
    let text = "";
    let finish: string | undefined;
    for await (const data of serverSentData(response.body)) {
      const chunk = parseJsonText(data);
      const choice =
        isRecord(chunk) && Array.isArray(chunk.choices)
          ? chunk.choices[0]
          : undefined;
      if (!isRecord(choice)) continue;
      finish = readString(choice.finish_reason) ?? finish;
      const delta = isRecord(choice.delta)
        ? readString(choice.delta.content)
        : undefined;
      if (!delta) continue;
      text += delta;
      onText?.(text);
    }
    if (finish === "length") throw new Error("the designer ran out of tokens");
    if (!text) throw new Error("the designer gave no text");
    return text;
  };
}

/** The `data:` payloads of a server-sent event stream, up to `[DONE]`. */
async function* serverSentData(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const bytes of body) {
    buffered += decoder.decode(bytes, { stream: true });
    let newline = buffered.indexOf("\n");
    while (newline !== -1) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      newline = buffered.indexOf("\n");
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      yield data;
    }
  }
}

/** Writes screens from briefs. */
export class Designer {
  readonly #instructions: string;
  readonly #ask: DesignAsk;
  readonly #partMs: number;
  readonly #partBytes: number;

  /** `instructions` is DESIGN.md. */
  constructor(
    instructions: string,
    ask: DesignAsk,
    options: DesignerOptions = {},
  ) {
    this.#instructions = instructions;
    this.#ask = ask;
    this.#partMs = options.partMs ?? PART_MS;
    this.#partBytes = options.partBytes ?? PART_BYTES;
  }

  /** The screen for a brief, given the screen the canvas shows now.
   * `onPart` hears the screen so far while it streams in. */
  async design(
    brief: Brief,
    current: CurrentScreen | undefined,
    signal: AbortSignal,
    onPart?: (part: DesignPart) => void,
  ): Promise<Design> {
    const parts = [`Title: ${brief.title}`, `Brief:\n${brief.brief}`];
    if (current)
      parts.push(
        `The screen the canvas shows now is "${current.title}" (pattern ${current.pattern}). When the brief changes it, start from it; otherwise do not use the pattern ${current.pattern} again.\n${current.html}`,
      );
    const start = performance.now();
    const stream = new DesignStream(this.#partMs, this.#partBytes, (part) => {
      if (stream.sent === 1)
        timingLine(
          `the designer's first part of "${brief.title}" after ${seconds(performance.now() - start)}`,
        );
      onPart?.(part);
    });
    const answer = await this.#ask(
      this.#instructions,
      parts.join("\n\n"),
      signal,
      (text) => stream.update(text),
    );
    timingLine(
      `the designer wrote "${brief.title}" (${Math.round(answer.length / 1024)} KB, ${stream.sent} parts sent while writing) in ${seconds(performance.now() - start)}`,
    );
    return parseDesign(answer);
  }
}

/** Reads an answer while it streams in, and hands out its parts. */
class DesignStream {
  readonly #partMs: number;
  readonly #partBytes: number;
  readonly #onPart: (part: DesignPart) => void;
  /** The frame, once its line is complete; null when the answer has none. */
  #frame: (DesignFrame & { change: boolean }) | null | undefined;
  #lastCut = 0;
  #lastSent = 0;
  /** Parts handed out. */
  sent = 0;

  constructor(
    partMs: number,
    partBytes: number,
    onPart: (part: DesignPart) => void,
  ) {
    this.#partMs = partMs;
    this.#partBytes = partBytes;
    this.#onPart = onPart;
  }

  update(text: string): void {
    const body = text.trimStart().replace(/^```[a-z]*\n/u, "");
    if (this.#frame === undefined) {
      if (body.startsWith("<")) this.#frame = null;
      else {
        const newline = body.indexOf("\n");
        if (newline === -1) return;
        this.#frame = readFrame(body.slice(0, newline));
      }
    }
    const frame = this.#frame;
    const html = frame === null ? body : body.slice(body.indexOf("\n") + 1);
    const scan = scanMarkup(html);
    if (frame?.change) {
      for (const [index, element] of scan.elements.entries()) {
        if (index < this.sent) continue;
        this.sent += 1;
        this.#onPart({
          kind: "change",
          index,
          html: html.slice(element.start, element.end),
        });
      }
      return;
    }
    const now = performance.now();
    // The first part goes as soon as there is something to show; after
    // it, a part waits for more, so a screen is a dozen parts, not hundreds.
    const least = this.sent === 0 ? 1 : this.#partBytes;
    if (scan.cut - this.#lastCut < least || now - this.#lastSent < this.#partMs)
      return;
    this.#lastCut = scan.cut;
    this.#lastSent = now;
    this.sent += 1;
    const { change: _, ...plain } = frame ?? readFrame("");
    this.#onPart({
      kind: "screen",
      frame: plain,
      html: partialMarkup(html, scan),
    });
  }
}

/** A frame line's values; a missing or unknown one takes its default. */
function readFrame(line: string): DesignFrame & { change: boolean } {
  const frame = line.trim().startsWith("{") ? parseJsonText(line) : undefined;
  const pick = <T extends string>(
    options: readonly T[],
    key: string,
    fallback: T,
  ): T => {
    const value = isRecord(frame) ? readString(frame[key]) : undefined;
    return options.find((option) => option === value) ?? fallback;
  };
  return {
    pattern: pick(PATTERNS, "pattern", "custom"),
    mood: pick(MOODS, "mood", "default"),
    layout: pick(LAYOUTS, "layout", "column"),
    change: isRecord(frame) && frame.change === true,
  };
}

/** Reads the designer's answer: a JSON frame on the first line, then the
 * markup. A frame with `"change": true` is a change: the elements that
 * follow each replace the element with their id. */
export function parseDesign(answer: string): Design {
  const text = answer
    .trim()
    .replace(/^```[a-z]*\n/u, "")
    .replace(/\n```$/u, "")
    .trim();
  const newline = text.indexOf("\n");
  const head = newline === -1 ? text : text.slice(0, newline);
  const hasFrame = head.startsWith("{");
  const html = (hasFrame ? text.slice(newline + 1) : text).trim();
  if (!html.startsWith("<"))
    throw new Error("the designer's answer was not a screen");
  const { change, ...frame } = readFrame(hasFrame ? head : "");
  if (!change) return { kind: "screen", ...frame, html };
  const elements = scanMarkup(html).elements.map((element) =>
    html.slice(element.start, element.end),
  );
  if (elements.length === 0)
    throw new Error("the designer's change had no elements");
  return { kind: "change", elements };
}

/** Elements with no closing tag. */
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);
/** Elements whose content is text up to their closing tag. */
const RAW_ELEMENTS = new Set(["script", "style", "textarea", "title"]);
/** Elements that close an open `<p>`. */
const CLOSES_P = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);
/** Elements that close an open sibling of these kinds. */
const CLOSES_SIBLING = new Map<string, readonly string[]>([
  ["li", ["li"]],
  ["dt", ["dt", "dd"]],
  ["dd", ["dt", "dd"]],
  ["tr", ["tr", "td", "th"]],
  ["td", ["td", "th"]],
  ["th", ["td", "th"]],
  ["option", ["option"]],
]);

/** Where markup that is still being written can be cut. */
export type MarkupScan = {
  /** The end of the last complete tag, comment or text-only element. */
  cut: number;
  /** The elements open at `cut`, outermost first, with where each starts. */
  open: { name: string; start: number }[];
  /** The complete top-level elements. */
  elements: { start: number; end: number }[];
};

/** Reads markup that may stop anywhere: where it can be cut, and what is
 * open there. */
export function scanMarkup(html: string): MarkupScan {
  const open: MarkupScan["open"] = [];
  const elements: MarkupScan["elements"] = [];
  let cut = 0;
  let openAtCut: MarkupScan["open"] = [];
  let topStart = 0;
  let at = 0;
  const settle = (end: number) => {
    at = end;
    cut = end;
    openAtCut = [...open];
  };
  for (;;) {
    const lt = html.indexOf("<", at);
    if (lt === -1) break;
    if (html.startsWith("<!", lt)) {
      const close = html.startsWith("<!--", lt)
        ? html.indexOf("-->", lt + 4) + 3
        : html.indexOf(">", lt) + 1;
      if (close <= 0) break;
      settle(close);
      continue;
    }
    const tag = /^<(\/?)([A-Za-z][\w:-]*)/u.exec(html.slice(lt, lt + 80));
    if (!tag?.[2]) {
      at = lt + 1;
      continue;
    }
    const end = tagEnd(html, lt + tag[0].length);
    if (end === -1) break;
    const name = tag[2].toLowerCase();
    if (tag[1]) {
      const index = open.map((element) => element.name).lastIndexOf(name);
      if (index !== -1) open.length = index;
      if (index === 0) elements.push({ start: topStart, end });
      settle(end);
      continue;
    }
    if (open.at(-1)?.name === "p" && CLOSES_P.has(name)) open.pop();
    const siblings = CLOSES_SIBLING.get(name);
    while (siblings?.includes(open.at(-1)?.name ?? "")) open.pop();
    if (open.length === 0) topStart = lt;
    if (RAW_ELEMENTS.has(name)) {
      const closing = new RegExp(`</${name}\\s*>`, "giu");
      closing.lastIndex = end;
      const found = closing.exec(html);
      if (!found) break;
      const close = found.index + found[0].length;
      if (open.length === 0) elements.push({ start: lt, end: close });
      settle(close);
      continue;
    }
    if (VOID_ELEMENTS.has(name) || html[end - 2] === "/") {
      if (open.length === 0) elements.push({ start: lt, end });
      settle(end);
      continue;
    }
    open.push({ name, start: lt });
    settle(end);
  }
  return { cut, open: openAtCut, elements };
}

/** The index just past the `>` that ends a tag whose attributes start at
 * `from`, or -1 when it has not been written yet. */
function tagEnd(html: string, from: number): number {
  let quote = "";
  for (let index = from; index < html.length; index += 1) {
    const char = html[index];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return index + 1;
  }
  return -1;
}

/** Markup cut where `scan` says, with what is open closed and without its
 * scripts: a script runs once, when the whole screen is in. A component
 * (`m-tabs`, `m-chart`) sets itself up once, from what it holds then, so it
 * is left out until it is complete. */
export function partialMarkup(html: string, scan: MarkupScan): string {
  const component = scan.open.findIndex((element) =>
    element.name.includes("-"),
  );
  const open = component === -1 ? scan.open : scan.open.slice(0, component);
  const cut = component === -1 ? scan.cut : (scan.open[component]?.start ?? 0);
  const closing = [...open]
    .reverse()
    .map((element) => `</${element.name}>`)
    .join("");
  return (html.slice(0, cut) + closing).replace(
    /<script\b[\s\S]*?<\/script\s*>/giu,
    "",
  );
}
