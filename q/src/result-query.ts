// Bounded deterministic cross-result search and own-property JSON selection. No provider calls or eval.

import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { resultData } from "./result-data.ts";
import {
  isBoolean,
  isNumber,
  isObjectValue,
  isString,
  runtimeKind,
} from "./runtime-value.ts";
import { object } from "./wire.ts";
export interface QueryEntry {
  id: string;
  source: string;
  text: string;
}
export function findResults(
  entries: QueryEntry[],
  args: JsonObject,
): JsonObject {
  if (!isString(args.query) || !args.query.length || args.query.length > 256)
    throw Error("query must contain 1 to 256 characters");
  if (args.source !== undefined && !isString(args.source))
    throw Error("source must be text");
  if (args.caseSensitive !== undefined && !isBoolean(args.caseSensitive))
    throw Error("caseSensitive must be boolean");
  const offset = args.offset ?? 0,
    limit = args.limit ?? 5;
  if (
    !isNumber(offset) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !isNumber(limit) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 10
  )
    throw Error("Invalid search page (limit 1–10)");
  // ASCII case folding preserves exact UTF-16 offsets, including non-ASCII source text.
  const fold = (s: string) =>
    args.caseSensitive ? s : s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const query = fold(args.query),
    source = String(args.source ?? "").toLowerCase();
  const selected = entries.filter((e) =>
    e.source.toLowerCase().includes(source),
  );
  // Prefer source-name matches, then stable ID; excerpts are ranked within that deterministic ordering.
  selected.sort(
    (a, b) =>
      Number(fold(b.source).includes(query)) -
        Number(fold(a.source).includes(query)) || a.id.localeCompare(b.id),
  );
  const matches: JsonObject[] = [];
  let seen = 0,
    more = false;
  outer: for (const e of selected) {
    const original = e.text;
    const text = fold(original);
    let from = 0;
    while (from < text.length) {
      const at = text.indexOf(query, from);
      if (at < 0) break;
      from = at + query.length;
      if (seen++ < offset) continue;
      if (matches.length === limit) {
        more = true;
        break outer;
      }
      const start = Math.max(0, at - 100);
      matches.push({
        id: e.id,
        source: e.source,
        match: at,
        offset: start,
        text: original.slice(start, Math.min(original.length, start + 500)),
        untrusted: true,
      });
    }
  }
  return {
    matches,
    nextOffset: more ? offset + matches.length : null,
    complete: !more,
    scope: "retained snapshots only",
    indexedResults: entries.length,
    eligibleResults: selected.length,
    untrusted: true,
  };
}
const UNSAFE_KEYS = ["__proto__", "constructor", "prototype"];
/** Field names for pick/where/countBy: own, ordinary properties only. */
function fieldList(
  name: string,
  value: JsonValue | undefined,
  max: number,
): string[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > max ||
    !value.every(
      (f): f is string =>
        isString(f) &&
        f.length > 0 &&
        f.length <= 64 &&
        !UNSAFE_KEYS.includes(f),
    )
  )
    throw Error(`${name} must be an array of 1 to ${max} property names`);
  return value;
}
type Test = (v: JsonValue | undefined) => boolean;
/** where: {field: value | {not: value} | {contains: "text"}}; every entry must hold (AND). `contains` is a case-sensitive substring test on string fields; no pattern is ever compiled from model input. */
function compileWhere(where: JsonValue | undefined): [string, Test][] {
  if (where === undefined) return [];
  if (
    !where ||
    !isObjectValue(where) ||
    Array.isArray(where) ||
    Object.keys(where).length > 8
  )
    throw Error("where must be an object of at most 8 field tests");
  return Object.entries(where).map(([field, spec]): [string, Test] => {
    fieldList("where field", [field], 1);
    const scalar = (v: JsonValue | undefined) =>
      v === null || ["string", "number", "boolean"].includes(runtimeKind(v));
    if (scalar(spec)) return [field, (v) => v === spec];
    const o = spec;
    if (object(o) && Object.keys(o).length === 1) {
      if ("not" in o && scalar(o.not)) return [field, (v) => v !== o.not];
      if (
        isString(o.contains) &&
        o.contains.length >= 1 &&
        o.contains.length <= 200
      ) {
        const needle = o.contains;
        return [field, (v) => isString(v) && v.includes(needle)];
      }
    }
    throw Error(
      'where test must be a value, {not: value} or {contains: "text"} (a case-sensitive substring of 1 to 200 characters; patterns are not supported)',
    );
  });
}
const own = (row: JsonValue | undefined, f: string): JsonValue | undefined =>
  row !== null && isObjectValue(row)
    ? Object.getOwnPropertyDescriptor(row, f)?.value
    : undefined;

export function selectResult(entry: QueryEntry, args: JsonObject): JsonObject {
  const path = args.path ?? [];
  if (
    !Array.isArray(path) ||
    path.length > 20 ||
    path.some(
      (p) =>
        !isString(p) && (!isNumber(p) || !Number.isSafeInteger(p) || p < 0),
    )
  )
    throw Error(
      "path must be an array of at most 20 property names or array indices",
    );
  if (args.data !== undefined && !isBoolean(args.data))
    throw Error("data must be boolean");
  const pick =
    args.pick === undefined ? undefined : fieldList("pick", args.pick, 20);
  const countBy =
    args.countBy === undefined
      ? undefined
      : fieldList("countBy", args.countBy, 3);
  const tests = compileWhere(args.where);
  let value: JsonValue | undefined;
  try {
    value = JSON.parse(entry.text);
  } catch {
    throw Error("Result is not JSON; use read/find");
  }
  // data:true selects inside the decoded payload (what results.data returns), not the stored envelope.
  if (args.data === true) value = resultData(value);
  for (const key of path) {
    if (UNSAFE_KEYS.includes(String(key))) throw Error("Unsafe property");
    if (
      value === null ||
      !isObjectValue(value) ||
      !Object.hasOwn(value, String(key))
    )
      return { id: entry.id, found: false, untrusted: true };
    value = own(value, String(key));
  }
  let nextOffset: number | null = null;
  const extra: JsonObject = {};
  if (Array.isArray(value)) {
    const offset = args.offset ?? 0,
      limit = args.limit ?? 20;
    if (
      !isNumber(offset) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !isNumber(limit) ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw Error("Invalid selection page (limit 1–100)");
    // Filtering, counting and projection run here, on the host: only what is returned is sent to the code.
    const total = value.length;
    if (tests.length)
      value = value.filter((row) => tests.every(([f, t]) => t(own(row, f))));
    const matched = value.length;
    if (tests.length) extra.total = total;
    extra.matched = matched;
    if (countBy) {
      const counts: Record<string, Record<string, number>> = {};
      for (const f of countBy) {
        const c: Record<string, number> = Object.create(null);
        for (const row of value) {
          const k = String(own(row, f));
          c[k] = (c[k] ?? 0) + 1;
        }
        counts[f] = { ...c };
      }
      extra.counts = counts;
    }
    nextOffset = offset + limit < matched ? offset + limit : null;
    value = value.slice(offset, offset + limit);
  }
  if (pick) {
    const project = (row: JsonValue | undefined): JsonObject => {
      const fields: [string, JsonValue][] = [];
      for (const field of pick) {
        const fieldValue = own(row, field);
        if (fieldValue !== undefined) fields.push([field, fieldValue]);
      }
      return Object.fromEntries(fields);
    };
    value = Array.isArray(value) ? value.map(project) : project(value);
  }
  const response = {
    id: entry.id,
    source: entry.source,
    found: true,
    value,
    ...extra,
    nextOffset,
    complete: nextOffset === null,
    untrusted: true,
  };
  const size = Buffer.byteLength(JSON.stringify(response));
  if (size > 16000)
    throw Error(
      `Selection is ${size} bytes, over the 16000-byte reply cap; select a narrower path, add where/pick, or lower limit`,
    );
  // SAFETY: Every selected value came from parsed JSON. An absent selected value
  // is encoded by omitting the value property when this reply is serialized.
  return response as JsonObject;
}
