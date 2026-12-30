// One-call helpers over a fork's unpacked folder: outline or list, search, read a line range, and apply an atomic patch.
// Every output is bounded, so a typical edit is one lookup and one patch instead of many small reads.

import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { limits } from "./config.ts";
import { isNumber, isString, runtimeKind } from "./runtime-value.ts";
import { object } from "./wire.ts";

export const EDIT_LIMITS = {
  files: 150,
  matches: 30,
  outline: 80,
  readLines: 2_000,
  /** UTF-8 bytes of numbered text before JSON escaping. */
  readBytes: 50_000,
  lineChars: 200,
  /** Lines of context a search may ask for on each side of a match. */
  contextLines: 5,
  /** A read past this many lines carries the large-file note: search, read the anchor, patch. */
  largeFileLines: 1_000,
  patchEdits: 20,
  fileBytes: 1_000_000,
  scanBytes: 1_000_000,
};

const editOptions = {
  outline: {},
  search: { path: "string", ignoreCase: "boolean", context: "number" },
  read: { from: "number", to: "number", offset: "number" },
  patch: {},
};
const editExamples =
  'Use q.fork({action:"edit", read:"file", from:1, to:10, offset:0}), q.fork({action:"edit", search:"text", path:"folder", context:2, ignoreCase:false}), q.fork({action:"edit", outline:true}) (or outline:"file"), or q.fork({action:"edit", patch:{path:"file", find:"before", replace:"after"}}).';

function listPreview(items: string[], limit: number) {
  return (
    items.slice(0, limit).join(", ") +
    (items.length > limit ? `, … (${items.length - limit} more)` : "")
  );
}

/** A rejected argument can include repair guidance. File and I/O errors pass through unchanged. */
class InvalidLookupValue extends Error {
  constructor(
    readonly field: "path" | "offset",
    readonly reason: string,
  ) {
    super(`${field} ${reason}`);
  }
}

/** Summarize the supplied shape without echoing filenames, queries, patch contents or arbitrary nested data. */
function editArgumentPreview(key: string, value: JsonValue | undefined) {
  if (Array.isArray(value)) return `array[${value.length}]`;
  if (value === null) return "null";
  if (isString(value)) return "string [redacted]";
  if (["from", "to", "offset", "context"].includes(key) && isNumber(value))
    return String(value);
  const kind = runtimeKind(value);
  return kind === "boolean" ? String(value) : kind;
}

/** Convert edit aliases to one operation before any directory access. Mixing lookup and patch fields is an error. */
export function editArguments(args: JsonObject) {
  const modes = Object.entries(editOptions).filter(
    ([key]) => args[key] !== undefined,
  );
  const shorthand = !modes.length && args.path !== undefined;
  const [mode, fields] = modes[0] ?? ["read", editOptions.read];
  const value = args[mode];
  const options = new Map(Object.entries(fields));
  const nested =
    (mode === "read" || mode === "search") && object(value) ? value : undefined;
  const primaryKey = mode === "read" ? "path" : "text";
  const primary = nested ? nested[primaryKey] : shorthand ? args.path : value;
  const issues: string[] = [];
  const supplied: string[] = ["action: edit"];
  const primaryField = nested
    ? `${mode}.${primaryKey}`
    : shorthand
      ? "path"
      : mode;
  const normalized: JsonObject = { [mode]: primary };
  if (modes.length !== 1 && !shorthand)
    issues.push(
      `edit takes exactly one of outline, search, read or patch (got ${modes.map(([key]) => key).join(", ") || "none"})`,
    );
  if (mode === "read" && !isString(primary))
    issues.push(`${primaryField} must be a file path string`);
  if (
    mode === "search" &&
    (!isString(primary) || !primary || primary.length > 200)
  )
    issues.push(`${primaryField} must contain 1–200 characters`);
  if (mode === "outline" && primary !== true && !isString(primary))
    issues.push("outline must be true or a file path string");
  if (mode === "patch" && !object(primary) && !Array.isArray(primary))
    issues.push("patch must be an edit object or an array of edit objects");

  for (const [source, prefix] of [
    [args, ""],
    [nested ?? {}, `${mode}.`],
  ] as const) {
    for (const [index, [key, fieldValue]] of Object.entries(source).entries()) {
      if (!prefix && key === "action") continue;
      const field =
        prefix +
        (/^[a-zA-Z][a-zA-Z0-9_-]{0,23}$/.test(key)
          ? key
          : `[redacted field ${index + 1}]`);
      supplied.push(`${field}: ${editArgumentPreview(key, fieldValue)}`);
      if (
        prefix
          ? key === primaryKey
          : Object.hasOwn(editOptions, key) || (shorthand && key === "path")
      )
        continue;
      const expected = options.get(key);
      if (expected === undefined) {
        issues.push(`${field} is not an option for ${mode}`);
        continue;
      }
      if (runtimeKind(fieldValue) !== expected)
        issues.push(`${field} must be a ${expected}`);
      if (prefix && Object.hasOwn(args, key))
        issues.push(`${field} conflicts with ${key}`);
      normalized[key] = fieldValue;
    }
  }
  const diagnostic = (problems: string[]) =>
    Error(
      `${listPreview(problems, 12)}. Arguments supplied: ${listPreview(supplied, 16)}. ${editExamples}`,
    );
  if (issues.length) throw diagnostic(issues);
  function explainLookupError(error: Error): never {
    if (!(error instanceof InvalidLookupValue)) throw error;
    const field =
      error.field === "path"
        ? primaryField
        : nested && Object.hasOwn(nested, "offset")
          ? "read.offset"
          : "offset";
    throw diagnostic([`${field} ${error.reason}`]);
  }
  return { mode, args: normalized, explainLookupError };
}

const SKIP = /^(?:node_modules|\.git)(?:\/|$)/;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const isText = (b: Uint8Array) => !b.subarray(0, 4096).includes(0);

/** A path inside the folder: relative, no `..`, not under node_modules or .git, and not leaving the folder through a symlink. */
export function safePath(dir: string, rel: JsonValue | undefined): string {
  if (!isString(rel) || !rel || rel.length > 300 || rel.includes("\0"))
    throw new InvalidLookupValue("path", "must be a relative file path");
  const norm = rel.replace(/\\/g, "/");
  if (
    norm.startsWith("/") ||
    /^[a-zA-Z]:/.test(norm) ||
    norm.split("/").some((s) => s === "..")
  )
    throw new InvalidLookupValue("path", "must stay inside the fork folder");
  if (SKIP.test(norm.replace(/^\.\//, "")))
    throw new InvalidLookupValue(
      "path",
      "is under node_modules or .git, which are not edited",
    );
  const abs = resolve(dir, norm);
  const root = realpathSync(dir);
  let probe = abs;
  while (!existsSync(probe) && probe !== dirname(probe)) probe = dirname(probe);
  const real = realpathSync(probe);
  if (real !== root && !real.startsWith(root + sep))
    throw Error(`path "${clip(rel, 80)}" leaves the fork folder`);
  return abs;
}
function walk(dir: string): { path: string; size: number }[] {
  const out: { path: string; size: number }[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir, { recursive: true, encoding: "utf8" });
  } catch {
    return out;
  }
  for (const rel of names) {
    const p = rel.split(sep).join("/");
    if (SKIP.test(p)) continue;
    try {
      const st = statSync(join(dir, rel));
      if (st.isFile()) out.push({ path: p, size: st.size });
    } catch {
      /* vanished */
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
const DECL =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|interface|type|enum|abstract class)\s+[\w$]+/;
const MD = /^#{1,6}\s/;
function outlineOf(path: string, text: string) {
  const lines = text.split("\n");
  const re = /\.md$/i.test(path)
    ? MD
    : /\.(?:[cm]?[jt]sx?)$/.test(path)
      ? DECL
      : undefined;
  const entries: { line: number; text: string }[] = [];
  if (re)
    for (let i = 0; i < lines.length; i++)
      if (re.test(lines[i])) {
        entries.push({
          line: i + 1,
          text: clip(lines[i].trimEnd(), EDIT_LIMITS.lineChars),
        });
      }
  return { lines: lines.length, entries };
}
async function readText(abs: string, rel: string): Promise<string> {
  const bytes = new Uint8Array(await readFile(abs));
  if (!isText(bytes)) throw Error(`${rel} is a binary file`);
  return new TextDecoder().decode(bytes);
}
/** Without `path`: the files (with sizes). With one: its outline (headings or declarations with line numbers). */
export async function outline(
  dir: string,
  path?: JsonValue | undefined,
): Promise<JsonObject> {
  if (path !== undefined) {
    const abs = safePath(dir, path);
    if (!existsSync(abs)) throw Error(`No file ${String(path)} in the fork`);
    const text = await readText(abs, String(path));
    const o = outlineOf(String(path), text);
    type RecordFields = {
      note?: string | undefined;
      truncated?: true | undefined;
      total?: number | undefined;
      path: string;
      size: number;
      lines: number;
      outline: { line: number; text: string }[];
    };
    const record: RecordFields = {
      path: String(path),
      size: text.length,
      lines: o.lines,
      outline: o.entries.slice(0, EDIT_LIMITS.outline),
    };
    if (o.entries.length > EDIT_LIMITS.outline) {
      record.truncated = true;
      record.total = o.entries.length;
    }
    if (o.entries.length === 0) {
      record.note =
        "No headings or declarations found; use read with a line range.";
    }
    return record;
  }
  const files = walk(dir);
  const record = {
    fileCount: files.length,
    files: files.slice(0, EDIT_LIMITS.files),
  };
  if (files.length > EDIT_LIMITS.files)
    return {
      ...record,
      truncated: true,
      note: 'Pass outline:"<path>" for one file, or search to find files.',
    };
  return record;
}
/** The part of a long line around a match, so a hit deep in a bundled or minified line still shows the match. */
function around(line: string, at: number, length: number): string {
  const n = EDIT_LIMITS.lineChars;
  if (line.length <= n) return line;
  const start = Math.max(
    0,
    Math.min(at - Math.floor(Math.max(0, n - length) / 2), line.length - n),
  );
  return `${start > 0 ? "…" : ""}${line.slice(start, start + n)}${start + n < line.length ? "…" : ""}`;
}
/** Literal search over the text files, optionally under a path prefix, with up to 5 lines of context per match. It runs in Q's own process,
 * so it takes no regular expression (one can backtrack for ever); a regex search is `grep -nE` over the folder from execute_code. */
export async function search(
  dir: string,
  query: JsonValue | undefined,
  opts: {
    path?: JsonValue | undefined;
    ignoreCase?: boolean;
    context?: JsonValue | undefined;
  } = {},
): Promise<JsonObject> {
  if (!isString(query) || !query || query.length > 200)
    throw Error("search must be a non-empty text of at most 200 characters");
  const prefix = isString(opts.path) ? opts.path.replace(/^\.\//, "") : "";
  const ignoreCase = opts.ignoreCase !== false;
  const needle = ignoreCase ? query.toLowerCase() : query;
  const context = isNumber(opts.context)
    ? Math.max(0, Math.min(EDIT_LIMITS.contextLines, Math.floor(opts.context)))
    : 0;
  const matches: {
    path: string;
    line: number;
    text: string;
    before?: string[];
    after?: string[];
  }[] = [];
  const skipped: string[] = [];
  let truncated = false,
    scanned = 0;
  for (const f of walk(dir)) {
    if (prefix && !f.path.startsWith(prefix)) continue;
    if (f.size > EDIT_LIMITS.scanBytes) {
      skipped.push(f.path);
      continue;
    }
    let text: string;
    try {
      const bytes = new Uint8Array(await readFile(join(dir, f.path)));
      if (!isText(bytes)) continue;
      text = new TextDecoder().decode(bytes);
    } catch {
      continue;
    }
    scanned++;
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const at = (ignoreCase ? lines[i].toLowerCase() : lines[i]).indexOf(
        needle,
      );
      if (at < 0) continue;
      if (matches.length >= EDIT_LIMITS.matches) {
        truncated = true;
        break;
      }
      const near = (from: number, to: number) =>
        lines
          .slice(Math.max(0, from), Math.max(0, to))
          .map((l) => clip(l.trimEnd(), EDIT_LIMITS.lineChars));
      const match: SearchMatch = {
        path: f.path,
        line: i + 1,
        text: around(lines[i], at, needle.length).trim(),
      };
      if (context) {
        match.before = near(i - context, i);
        match.after = near(i + 1, i + 1 + context);
      }
      matches.push(match);
    }
    if (truncated) break;
  }
  const record: JsonObject = { query, scannedFiles: scanned, matches };
  if (skipped.length)
    record.skippedLargeFiles = {
      over: EDIT_LIMITS.scanBytes,
      paths: skipped.slice(0, 10),
    };
  if (truncated)
    return {
      ...record,
      truncated: true,
      note: `Only the first ${EDIT_LIMITS.matches} matches are shown; narrow with path or a more distinctive query.`,
    };
  return record;
}
const splitsCodePoint = (line: string, at: number) =>
  line.charCodeAt(at - 1) >= 0xd800 &&
  line.charCodeAt(at - 1) <= 0xdbff &&
  line.charCodeAt(at) >= 0xdc00 &&
  line.charCodeAt(at) <= 0xdfff;

/** A numbered range of up to 2,000 lines and 50 KB of UTF-8 text. Its serialized reply also fits under the bridge limit. */
export async function read(
  dir: string,
  path: JsonValue | undefined,
  from?: JsonValue | undefined,
  to?: JsonValue | undefined,
  offset?: JsonValue | undefined,
  envelope: JsonObject = {},
): Promise<JsonObject> {
  const abs = safePath(dir, path);
  if (!existsSync(abs)) throw Error(`No file ${String(path)} in the fork`);
  const bytes = await readFile(abs);
  if (!isText(bytes)) throw Error(`${String(path)} is a binary file`);
  const lines = new TextDecoder("utf-8", { ignoreBOM: true })
    .decode(bytes)
    .split("\n");
  const a = isNumber(from) && from >= 1 ? Math.floor(from) : 1;
  const requestedTo = isNumber(to) && to >= a ? Math.floor(to) : undefined;
  const b = Math.min(
    requestedTo ?? Infinity,
    a + EDIT_LIMITS.readLines - 1,
    lines.length,
  );
  const start = offset === undefined ? 0 : offset;
  const first = lines[a - 1] ?? "";
  if (
    !isNumber(start) ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    start > first.length ||
    splitsCodePoint(first, start)
  )
    throw new InvalidLookupValue(
      "offset",
      "must be a UTF-16 offset at a character boundary on the from line",
    );
  const note =
    lines.length > EDIT_LIMITS.largeFileLines
      ? `${String(path)} has ${lines.length} lines: use search to find distinctive anchors before paging; read around the hit (from/to), then patch with find/replace.`
      : undefined;
  const base = {
    path: String(path),
    from: a,
    ...(start > 0 && { offset: start }),
    totalLines: lines.length,
    ...envelope,
  };
  // Reserve the largest metadata for this page before counting the text: a paging note and both cursor coordinates may be needed.
  const overhead = Buffer.byteLength(
    JSON.stringify({
      ...base,
      to: lines.length,
      text: "",
      nextFrom: lines.length,
      nextOffset: bytes.length,
      note,
    }),
  );
  const out: string[] = [];
  let textBytes = 0,
    jsonBytes = overhead,
    last = a - 1,
    nextOffset = 0;
  for (let i = a; i <= b; i++) {
    const line = lines[i - 1];
    const at = i === a ? start : 0;
    const prefix = `${out.length ? "\n" : ""}${i}: `;
    const fits = (chunk: string) =>
      textBytes + Buffer.byteLength(chunk) <= EDIT_LIMITS.readBytes &&
      jsonBytes + Buffer.byteLength(JSON.stringify(chunk)) - 2 <=
        limits.resultBytes;
    let end = line.length;
    let chunk = prefix + line.slice(at);
    if (!fits(chunk)) {
      let low = at,
        high = end;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (fits(prefix + line.slice(at, middle))) low = middle;
        else high = middle - 1;
      }
      end = splitsCodePoint(line, low) ? low - 1 : low;
      if (end === at && (end < line.length || !fits(prefix))) break;
      chunk = prefix + line.slice(at, end);
    }
    out.push(chunk);
    last = i;
    if (end < line.length) {
      nextOffset = end;
      break;
    }
    textBytes += Buffer.byteLength(chunk);
    jsonBytes += Buffer.byteLength(JSON.stringify(chunk)) - 2;
  }
  const record = { ...base, to: last, text: out.join("") };
  if (!nextOffset && last >= lines.length) return record;
  return {
    ...record,
    nextFrom: nextOffset ? last : last + 1,
    ...(nextOffset > 0 && { nextOffset }),
    ...(note &&
      (requestedTo === undefined || last < requestedTo || nextOffset > 0) && {
        note,
      }),
  };
}
/** One place a find text matches: character offsets in the file, end exclusive. */
interface Span {
  start: number;
  end: number;
}
/** How a find text was matched, strictest first. indentationFlexible runs before lineTrimmed because every match it finds is also a
 * lineTrimmed match: in the other order it could never fire, and it is the tier that re-indents the replacement. */
export const MATCH_TIERS = [
  "exact",
  "indentationFlexible",
  "lineTrimmed",
  "whitespaceNormalized",
  "escapeNormalized",
] as const;
export type MatchTier = (typeof MATCH_TIERS)[number];

type SearchMatch = {
  path: string;
  line: number;
  text: string;
  before?: string[];
  after?: string[];
};
/** The file's lines with the offset each starts at. */
function lineStarts(text: string) {
  const lines = text.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += l.length + 1;
  }
  return { lines, starts };
}
/** The find text's lines; a trailing newline adds no line to match. */
function findLines(find: string): string[] {
  const lines = find.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines;
}
const leading = (l: string) => /^[ \t]*/.exec(l)?.[0] ?? "";
/** The indent every non-blank line starts with: the shortest, when each is a prefix of the next; none when two differ. */
function commonIndent(lines: string[]): string {
  let common: string | undefined;
  for (const l of lines) {
    if (!l.trim()) continue;
    const ind = leading(l);
    if (common === undefined || ind.startsWith(common)) common ??= ind;
    else if (common.startsWith(ind)) common = ind;
    else return "";
  }
  return common ?? "";
}
function dedent(lines: string[]): string[] {
  const ind = commonIndent(lines);
  return lines.map((l) => (l.trim() ? l.slice(ind.length) : ""));
}
const trimLines = (ls: string[]) => ls.map((l) => l.trim());
const squashLines = (ls: string[]) =>
  ls.map((l) => l.replace(/[ \t]+/g, " ").trim());
/** Exact occurrences in file order: non-overlapping, or every occurrence (overlaps included) when `overlapping` counts them for the
 * ambiguity check. */
function exactSpans(text: string, find: string, overlapping = false): Span[] {
  const out: Span[] = [];
  const step = overlapping ? 1 : find.length;
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + step))
    out.push({ start: at, end: at + find.length });
  return out;
}
/** Non-overlapping windows of whole lines whose normalized form equals the find text's, in file order. A span runs from the window's first
 * character to the end of its last line, taking that line's newline only when the find text ends with one, so exactly the original text
 * is replaced. */
function lineSpans(
  text: string,
  find: string,
  normalize: (lines: string[]) => string[],
  overlapping = false,
): Span[] {
  const wanted = findLines(find);
  const want = normalize(wanted).join("\n");
  const k = wanted.length;
  const { lines, starts } = lineStarts(text);
  // Every tier's match also matches with runs of whitespace squashed, so a first line that differs even then rules the window out cheaply.
  const head = squashLines([wanted[0]])[0];
  const newline = find.endsWith("\n") ? 1 : 0;
  const out: Span[] = [];
  for (let i = 0; i + k <= lines.length; i++) {
    if (squashLines([lines[i]])[0] !== head) continue;
    if (normalize(lines.slice(i, i + k)).join("\n") !== want) continue;
    const end = starts[i + k - 1] + lines[i + k - 1].length;
    out.push({
      start: starts[i],
      end: text[end] === "\n" ? end + newline : end,
    });
    if (!overlapping) i += k - 1;
  }
  return out;
}
/** Escapes a model doubles when it copies source as a JSON string: \n, \t, \r, \", \' and \\ written as two characters. */
function unescapeText(s: string): string {
  return s.replace(/\\([ntr"'\\])/g, (_, c: string) =>
    c === "n" ? "\n" : c === "t" ? "\t" : c === "r" ? "\r" : c,
  );
}
/** A tier's matches, or none when the tier does not apply to this find text. */
function tierSpans(
  tier: MatchTier,
  text: string,
  find: string,
  overlapping = false,
): Span[] {
  if (tier === "exact") return exactSpans(text, find, overlapping);
  // A blank find text would match every blank line once whitespace stops counting.
  if (!find.trim()) return [];
  if (tier === "indentationFlexible")
    return lineSpans(text, find, dedent, overlapping);
  if (tier === "lineTrimmed")
    return lineSpans(text, find, trimLines, overlapping);
  if (tier === "whitespaceNormalized")
    return lineSpans(text, find, squashLines, overlapping);
  const plain = unescapeText(find);
  return plain !== find && plain ? exactSpans(text, plain, overlapping) : [];
}
/** Length without each line's indent, so a deeply indented block is not mistaken for a long one. */
const unindented = (s: string) =>
  s
    .split("\n")
    .map((l) => l.trimStart())
    .join("\n").length;
/** A fuzzy match this much longer than its find text is refused: the tolerance is for indentation, whitespace runs and escapes, never for
 * taking other code. */
function disproportionate(matched: string, find: string): boolean {
  return (
    unindented(matched) >
    2 * unindented(find) + 16 * findLines(find).length + 64
  );
}
const lineOf = (text: string, offset: number) =>
  text.slice(0, offset).split("\n").length;
/** Shift the replacement's indent from the find text's to the matched lines', so an indentation-only mismatch keeps the file's indent. */
function reindent(replace: string, find: string, matched: string): string {
  const from = commonIndent(findLines(find));
  const to = commonIndent(matched.split("\n"));
  if (from === to) return replace;
  return replace
    .split("\n")
    .map((l) =>
      l.trim() && l.startsWith(from) ? to + l.slice(from.length) : l,
    )
    .join("\n");
}
/** Where the find text's first distinctive line really is, with numbered lines around it, so the next call can copy the real text. */
function missHint(text: string, find: string): string {
  const candidates = findLines(find)
    .map((l) => l.trim())
    .filter((l) => l.length >= 4);
  // A line of 12 or more characters is distinctive; shorter ones ("});") are tried last.
  const ordered = [
    ...candidates.filter((l) => l.length >= 12),
    ...candidates.filter((l) => l.length < 12),
  ];
  const { lines } = lineStarts(text);
  for (const needle of ordered) {
    const at = lines.findIndex((l) => l.includes(needle));
    if (at < 0) continue;
    const first = Math.max(0, at - 2);
    const near = lines
      .slice(first, at + 3)
      .map((l, j) => `  ${first + j + 1}: ${clip(l, EDIT_LIMITS.lineChars)}`)
      .join("\n");
    return ` Its line ${JSON.stringify(clip(needle, 80))} is line ${at + 1}, where the file reads:\n${near}\nCopy that text, or replace the lines with {path, from, to, replace}.`;
  }
  return " No line of it is in the file: search for a distinctive literal, then read around the hit.";
}
/** One find/replace through the tier cascade: the first tier with a match decides, and it must match once unless `all`. */
export function replaceText(
  text: string,
  find: string,
  replace: string,
  all: boolean,
  rel: string,
) {
  if (find === replace)
    throw Error(
      "find and replace are identical, so there is nothing to change",
    );
  for (const tier of MATCH_TIERS) {
    // Without `all`, overlapping occurrences count too, so `tick();\ntick();` in three such lines is refused as ambiguous.
    const spans = tierSpans(tier, text, find, !all);
    if (!spans.length) continue;
    if (spans.length > 1 && !all) {
      const at = spans.slice(0, 5).map((s) => lineOf(text, s.start));
      throw Error(
        `the find text occurs ${spans.length} times in ${rel} (lines ${at.join(", ")}${spans.length > at.length ? ", …" : ""}${tier === "exact" ? "" : `; matched ${tier}`}). Add surrounding text to make it unique, use {path, from, to, replace}, or set all:true.`,
      );
    }
    const wide =
      tier === "exact"
        ? undefined
        : spans.find((s) => disproportionate(text.slice(s.start, s.end), find));
    if (wide)
      throw Error(
        `the closest ${tier} match in ${rel} (line ${lineOf(text, wide.start)}) spans ${wide.end - wide.start} characters for a ${find.length}-character find text, so it was refused. Copy the exact text, or use {path, from, to, replace}.`,
      );
    // One linear pass: the pieces between matches and their replacements, joined once.
    const pieces: string[] = [];
    let cursor = 0;
    for (const s of spans) {
      pieces.push(text.slice(cursor, s.start));
      pieces.push(
        tier === "escapeNormalized"
          ? unescapeText(replace)
          : tier === "indentationFlexible"
            ? reindent(replace, find, text.slice(s.start, s.end))
            : replace,
      );
      cursor = s.end;
    }
    pieces.push(text.slice(cursor));
    const out = pieces.join("");
    return {
      text: out,
      replacements: spans.length,
      match: tier,
      line: lineOf(text, spans[0].start),
    };
  }
  throw Error(
    `the find text is not in ${rel}, even ignoring indentation, whitespace and escapes.${missHint(text, find)}`,
  );
}
/** Replace lines `from`..`to` (1-indexed, inclusive) with `replace`; an empty `replace` deletes them. */
export function replaceLines(
  text: string,
  from: JsonValue | undefined,
  to: JsonValue | undefined,
  replace: string,
  rel: string,
) {
  const lines = text.split("\n");
  const whole = (n: JsonValue | undefined): n is number =>
    isNumber(n) && Number.isInteger(n);
  if (!whole(from) || !whole(to) || from < 1 || to < from || to > lines.length)
    throw Error(
      `from and to must be whole line numbers with 1 <= from <= to <= ${lines.length} (the lines ${rel} has now)`,
    );
  const was = [lines[from - 1], ...(to > from ? [lines[to - 1]] : [])].map(
    (l) => clip(l, EDIT_LIMITS.lineChars),
  );
  const next = [
    ...lines.slice(0, from - 1),
    ...(replace === "" ? [] : replace.split("\n")),
    ...lines.slice(to),
  ];
  return { text: next.join("\n"), was };
}
/** The edited text, refused when it would pass the file size limit. */
function sized(text: string, i: number, rel: string): string {
  if (text.length > EDIT_LIMITS.fileBytes)
    throw Error(
      `edit ${i + 1}: ${rel} would exceed ${EDIT_LIMITS.fileBytes} characters`,
    );
  return text;
}
/** Run one edit step, prefixing its error with the edit's number. */
function step<T>(i: number, run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw Error(
      `edit ${i + 1}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
/** Apply edits atomically: every edit is checked against the in-memory result of the earlier ones, and nothing is written unless all pass. */
export async function patch(
  dir: string,
  edits: JsonValue | undefined,
): Promise<JsonObject> {
  // One edit may be passed on its own: patch:{path, find, replace} is patch:[{path, find, replace}].
  const list = object(edits) ? [edits] : edits;
  if (
    !Array.isArray(list) ||
    list.length < 1 ||
    list.length > EDIT_LIMITS.patchEdits
  )
    throw Error(
      `patch needs one edit or a list of 1 to ${EDIT_LIMITS.patchEdits}, each {path, find, replace, all?}, {path, from, to, replace}, {path, content} or {path, delete:true}`,
    );
  const state = new Map<string, string | null>();
  const summary: JsonObject[] = [];
  const load = async (rel: string, abs: string) => {
    if (state.has(rel)) return state.get(rel)!;
    if (!existsSync(abs)) return null;
    return readText(abs, rel);
  };
  for (const [i, raw] of list.entries()) {
    const e = raw;
    if (!object(e) || !isString(e.path))
      throw Error(`edit ${i + 1}: path is required`);
    const abs = safePath(dir, e.path);
    const rel = e.path.replace(/^\.\//, "");
    if (e.delete === true) {
      if ((await load(rel, abs)) === null)
        throw Error(`edit ${i + 1}: ${rel} does not exist`);
      state.set(rel, null);
      summary.push({ path: rel, op: "delete" });
      continue;
    }
    if (isString(e.content)) {
      if (e.content.length > EDIT_LIMITS.fileBytes)
        throw Error(
          `edit ${i + 1}: content over ${EDIT_LIMITS.fileBytes} characters`,
        );
      const existed = (await load(rel, abs)) !== null;
      state.set(rel, e.content);
      summary.push({
        path: rel,
        op: existed ? "replace file" : "create",
        lines: e.content.split("\n").length,
      });
      continue;
    }
    if (e.from !== undefined || e.to !== undefined) {
      const replace = e.replace;
      if (!isString(replace))
        throw Error(
          `edit ${i + 1}: a line-range edit needs replace (a string; "" deletes the lines)`,
        );
      const text = await load(rel, abs);
      if (text === null) throw Error(`edit ${i + 1}: ${rel} does not exist`);
      const done = step(i, () =>
        replaceLines(text, e.from, e.to, replace, rel),
      );
      state.set(rel, sized(done.text, i, rel));
      summary.push({
        path: rel,
        op: "lines",
        from: Number(e.from),
        to: Number(e.to),
        was: done.was,
        lines: done.text.split("\n").length,
      });
      continue;
    }
    const { find, replace } = e;
    if (!isString(find) || !find || !isString(replace))
      throw Error(
        `edit ${i + 1}: give find and replace, from/to and replace, content, or delete:true`,
      );
    const text = await load(rel, abs);
    if (text === null) throw Error(`edit ${i + 1}: ${rel} does not exist`);
    const done = step(i, () =>
      replaceText(text, find, replace, e.all === true, rel),
    );
    state.set(rel, sized(done.text, i, rel));
    summary.push({
      path: rel,
      op: "edit",
      replacements: done.replacements,
      match: done.match,
      line: done.line,
      lines: done.text.split("\n").length,
    });
  }
  for (const [rel, text] of state) {
    const abs = safePath(dir, rel);
    if (text === null) await rm(abs, { force: true });
    else {
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, text);
    }
  }
  return { edits: summary, files: state.size };
}
