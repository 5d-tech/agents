import { object } from "./wire.ts";
// One-call helpers over a fork's unpacked folder: outline or list, search, read a line range, and apply an atomic patch.
// Every output is bounded, so a typical edit is one lookup and one patch instead of many small reads.

import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { isNumber, isString } from "./runtime-value.ts";

export const EDIT_LIMITS = {
  files: 150,
  matches: 30,
  outline: 80,
  readLines: 300,
  readChars: 16_000,
  lineChars: 200,
  patchEdits: 20,
  fileBytes: 1_000_000,
  scanBytes: 1_000_000,
};
const SKIP = /^(?:node_modules|\.git)(?:\/|$)/;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const isText = (b: Uint8Array) => !b.subarray(0, 4096).includes(0);

/** A path inside the folder: relative, no `..`, not under node_modules or .git, and not leaving the folder through a symlink. */
export function safePath(dir: string, rel: JsonValue | undefined): string {
  if (!isString(rel) || !rel || rel.length > 300 || rel.includes("\0"))
    throw Error("path must be a relative file path");
  const norm = rel.replace(/\\/g, "/");
  if (
    norm.startsWith("/") ||
    /^[a-zA-Z]:/.test(norm) ||
    norm.split("/").some((s) => s === "..")
  )
    throw Error(`path "${clip(rel, 80)}" must stay inside the fork folder`);
  if (SKIP.test(norm.replace(/^\.\//, "")))
    throw Error(
      `path "${clip(rel, 80)}" is under node_modules or .git, which are not edited`,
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
/** Literal search over the text files (optionally under a path prefix). */
export async function search(
  dir: string,
  query: JsonValue | undefined,
  opts: { path?: JsonValue | undefined; ignoreCase?: boolean } = {},
): Promise<JsonObject> {
  if (!isString(query) || !query || query.length > 200)
    throw Error("search must be a non-empty text of at most 200 characters");
  const prefix = isString(opts.path) ? opts.path.replace(/^\.\//, "") : "";
  const needle = opts.ignoreCase === false ? query : query.toLowerCase();
  const matches: { path: string; line: number; text: string }[] = [];
  let truncated = false,
    scanned = 0;
  for (const f of walk(dir)) {
    if (prefix && !f.path.startsWith(prefix)) continue;
    if (f.size > EDIT_LIMITS.scanBytes) continue;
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
      const hay = opts.ignoreCase === false ? lines[i] : lines[i].toLowerCase();
      if (hay.includes(needle)) {
        if (matches.length >= EDIT_LIMITS.matches) {
          truncated = true;
          break;
        }
        matches.push({
          path: f.path,
          line: i + 1,
          text: clip(lines[i].trim(), EDIT_LIMITS.lineChars),
        });
      }
    }
    if (truncated) break;
  }
  const record = { query, scannedFiles: scanned, matches };
  if (truncated)
    return {
      ...record,
      truncated: true,
      note: `Only the first ${EDIT_LIMITS.matches} matches are shown; narrow with path.`,
    };
  return record;
}
/** A line range of one text file (at most 300 lines and 16,000 characters per call). */
export async function read(
  dir: string,
  path: JsonValue | undefined,
  from?: JsonValue | undefined,
  to?: JsonValue | undefined,
): Promise<JsonObject> {
  const abs = safePath(dir, path);
  if (!existsSync(abs)) throw Error(`No file ${String(path)} in the fork`);
  const lines = (await readText(abs, String(path))).split("\n");
  const a = isNumber(from) && from >= 1 ? Math.floor(from) : 1;
  let b =
    isNumber(to) && to >= a ? Math.floor(to) : a + EDIT_LIMITS.readLines - 1;
  b = Math.min(b, a + EDIT_LIMITS.readLines - 1, lines.length);
  const out: string[] = [];
  let chars = 0,
    last = a - 1;
  for (let i = a; i <= b; i++) {
    const l = `${i}: ${lines[i - 1]}`;
    if (chars + l.length > EDIT_LIMITS.readChars && out.length > 0) break;
    out.push(l);
    chars += l.length + 1;
    last = i;
  }
  const record = {
    path: String(path),
    from: a,
    to: last,
    totalLines: lines.length,
    text: out.join("\n"),
  };
  if (last < lines.length) return { ...record, nextFrom: last + 1 };
  return record;
}
/** Apply edits atomically: every edit is checked against the in-memory result of the earlier ones, and nothing is written unless all pass. */
export async function patch(
  dir: string,
  edits: JsonValue | undefined,
): Promise<JsonObject> {
  if (
    !Array.isArray(edits) ||
    edits.length < 1 ||
    edits.length > EDIT_LIMITS.patchEdits
  )
    throw Error(
      `patch needs 1 to ${EDIT_LIMITS.patchEdits} edits of the form {path, find, replace, all?}, {path, content} or {path, delete:true}`,
    );
  const state = new Map<string, string | null>();
  const summary: JsonObject[] = [];
  const load = async (rel: string, abs: string) => {
    if (state.has(rel)) return state.get(rel)!;
    if (!existsSync(abs)) return null;
    return readText(abs, rel);
  };
  for (const [i, raw] of edits.entries()) {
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
    if (!isString(e.find) || !e.find || !isString(e.replace))
      throw Error(
        `edit ${i + 1}: give find and replace, content, or delete:true`,
      );
    const text = await load(rel, abs);
    if (text === null) throw Error(`edit ${i + 1}: ${rel} does not exist`);
    const parts = text.split(e.find);
    const n = parts.length - 1;
    if (n === 0)
      throw Error(
        `edit ${i + 1}: the find text is not in ${rel}. Use search or read to copy it exactly.`,
      );
    if (n > 1 && e.all !== true) {
      const at: number[] = [];
      let idx = -1;
      while (at.length < 5) {
        idx = text.indexOf(e.find, idx + 1);
        if (idx < 0) break;
        at.push(text.slice(0, idx).split("\n").length);
      }
      throw Error(
        `edit ${i + 1}: the find text occurs ${n} times in ${rel} (lines ${at.join(", ")}${n > at.length ? ", …" : ""}). Add surrounding text to make it unique, or set all:true.`,
      );
    }
    const next = parts.join(e.replace);
    if (next.length > EDIT_LIMITS.fileBytes)
      throw Error(
        `edit ${i + 1}: ${rel} would exceed ${EDIT_LIMITS.fileBytes} characters`,
      );
    state.set(rel, next);
    summary.push({
      path: rel,
      op: "edit",
      replacements: n,
      lines: next.split("\n").length,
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
