import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import {
  isBoolean,
  isNumber,
  isObjectValue,
  isString,
  runtimeKind,
} from "./runtime-value.ts";

// JSON Schema helpers for typed tool bindings: compact TypeScript signatures and conservative
// pre-dispatch argument checks. Zero dependencies. Both are advisory views of a tool's inputSchema:
// the signature is for the model, and validation only rejects what the schema clearly forbids, so a
// permissive, empty, unknown or exotic schema never blocks a call the connector would accept.

type Obj = JsonObject;
const isObj = (v: JsonValue | undefined): v is Obj =>
  isObjectValue(v) && v !== null && !Array.isArray(v);
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const MAX_SIGNATURE_CHARS = 1200;
const MAX_ENUM = 12;
const MAX_DEPTH = 4;

// ---------- references ----------

function resolveRef(
  ref: string,
  root: JsonValue | undefined,
): JsonValue | undefined {
  if (!ref.startsWith("#")) return undefined;
  if (ref === "#") return root;
  let cur: JsonValue | undefined = root;
  for (const raw of ref.slice(2).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(cur) && /^\d+$/.test(key)) cur = cur[Number(key)];
    else if (isObj(cur) && Object.hasOwn(cur, key)) cur = cur[key];
    else return undefined;
  }
  return cur;
}

/** Follow local $ref chains (bounded); an unresolvable or remote ref becomes an unconstrained schema. */
function deref(
  schema: JsonValue | undefined,
  root: JsonValue | undefined,
  seen = 0,
): JsonValue | undefined {
  if (isObj(schema) && isString(schema.$ref) && seen < 16) {
    const target = resolveRef(schema.$ref, root);
    if (target === undefined) return {};
    const { $ref: _drop, ...siblings } = schema;
    const resolved = deref(target, root, seen + 1);
    return Object.keys(siblings).length && isObj(resolved)
      ? { ...resolved, ...siblings }
      : resolved;
  }
  return schema;
}

// ---------- TypeScript signatures ----------

const literal = (v: JsonValue | undefined): string => {
  if (isString(v)) return JSON.stringify(v);
  if (isNumber(v) || isBoolean(v) || v === null) return String(v);
  return "unknown";
};

function typesOf(s: Obj): string[] | undefined {
  if (isString(s.type)) return [s.type];
  if (Array.isArray(s.type) && s.type.every((t) => isString(t))) return s.type;
  return undefined;
}

function objectType(
  s: Obj,
  root: JsonValue | undefined,
  depth: number,
): string {
  const props = isObj(s.properties) ? s.properties : undefined;
  const required = new Set(
    Array.isArray(s.required) ? s.required.filter((k) => isString(k)) : [],
  );
  const extra = s.additionalProperties;
  if (!props || !Object.keys(props).length) {
    if (isObj(extra))
      return `Record<string, ${tsType(extra, root, depth + 1)}>`;
    return extra === false
      ? "Record<string, never>"
      : "Record<string, unknown>";
  }
  if (depth >= MAX_DEPTH) return "Record<string, unknown>";
  const parts: string[] = [];
  for (const [key, value] of Object.entries(props)) {
    const name = IDENT.test(key) ? key : JSON.stringify(key);
    parts.push(
      name +
        (required.has(key) ? "" : "?") +
        ": " +
        tsType(value, root, depth + 1),
    );
  }
  if (isObj(extra))
    parts.push(`[key: string]: ${tsType(extra, root, depth + 1)}`);
  else if (extra === true) parts.push("[key: string]: unknown");
  return `{ ${parts.join("; ")} }`;
}

function primitive(
  t: string,
  s: Obj,
  root: JsonValue | undefined,
  depth: number,
): string {
  switch (t) {
    case "string":
      return "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "object":
      return objectType(s, root, depth);
    case "array": {
      if (Array.isArray(s.prefixItems))
        return (
          "[" +
          s.prefixItems.map((p) => tsType(p, root, depth + 1)).join(", ") +
          "]"
        );
      if (Array.isArray(s.items))
        return `[${s.items.map((p) => tsType(p, root, depth + 1)).join(", ")}]`;
      const inner =
        s.items === undefined ? "unknown" : tsType(s.items, root, depth + 1);
      return /^[\w$.[\]"]+$/.test(inner) ? `${inner}[]` : `Array<${inner}>`;
    }
    default:
      return "unknown";
  }
}

const wrapUnion = (p: string) =>
  p.includes("|") || p.includes("&") ? `(${p})` : p;

/** A compact TypeScript type for one schema node. Unknown constructs become "unknown", never a wrong type. */
export function tsType(
  schema: JsonValue | undefined,
  root: JsonValue | undefined = schema,
  depth = 0,
): string {
  schema = deref(schema, root);
  if (schema === true || schema === undefined) return "unknown";
  if (schema === false) return "never";
  if (!isObj(schema)) return "unknown";
  if (depth > MAX_DEPTH + 2) return "unknown";
  if ("const" in schema) return literal(schema.const);
  if (Array.isArray(schema.enum)) {
    if (!schema.enum.length) return "never";
    const shown = schema.enum.slice(0, MAX_ENUM).map(literal);
    if (schema.enum.length > MAX_ENUM)
      shown.push(`string /* +${schema.enum.length - MAX_ENUM} more */`);
    return shown.join(" | ");
  }
  for (const key of ["anyOf", "oneOf"] as const) {
    const list = schema[key];
    if (Array.isArray(list) && list.length) {
      const parts = [...new Set(list.map((p) => tsType(p, root, depth + 1)))];
      return parts.join(" | ");
    }
  }
  if (Array.isArray(schema.allOf) && schema.allOf.length) {
    const parts = [
      ...new Set(schema.allOf.map((p) => tsType(p, root, depth + 1))),
    ].filter((p) => p !== "unknown");
    if (!parts.length) return "unknown";
    return parts.map(wrapUnion).join(" & ");
  }
  const types = typesOf(schema);
  if (types)
    return [
      ...new Set(types.map((t) => primitive(t, schema, root, depth))),
    ].join(" | ");
  if (isObj(schema.properties) || schema.additionalProperties === false)
    return objectType(schema, root, depth);
  if (schema.items !== undefined || schema.prefixItems !== undefined)
    return primitive("array", schema, root, depth);
  return "unknown";
}

/** "name(args: { ... })" for a tool. Long signatures are cut at a field boundary with a marker. */
export function tsSignature(
  name: string,
  schema: JsonValue | undefined,
): string {
  const root = deref(schema, schema);
  let args: string;
  if (
    schema === undefined ||
    schema === null ||
    root === true ||
    (isObj(root) && !Object.keys(root).length)
  )
    args = "args?: Record<string, unknown>";
  else {
    const t = tsType(schema, schema, 0);
    const optional =
      isObj(root) && !(Array.isArray(root.required) && root.required.length);
    args = t.startsWith("{ ")
      ? `args${optional ? "?" : ""}: ${t}`
      : t.startsWith("Record<")
        ? `args?: ${t}`
        : `args: ${t}`;
  }
  let sig = `${name}(${args})`;
  if (sig.length > MAX_SIGNATURE_CHARS) {
    const cut = sig.lastIndexOf("; ", MAX_SIGNATURE_CHARS - 20);
    sig = `${sig.slice(0, cut > 0 ? cut : MAX_SIGNATURE_CHARS - 20)}; /* ... */ })`;
  }
  return sig;
}

// ---------- validation ----------

export interface Problem {
  path: string;
  message: string;
}

const typeOf = (v: JsonValue | undefined): string =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "array"
      : isNumber(v)
        ? Number.isInteger(v)
          ? "integer"
          : "number"
        : runtimeKind(v);

const short = (v: JsonValue | undefined): string => {
  let s: string;
  try {
    s = JSON.stringify(v) ?? String(v);
  } catch {
    s = String(v);
  }
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

const show = (path: string) => (path ? `\`${path}\`` : "arguments");

function matchesType(expected: string, v: JsonValue | undefined): boolean {
  switch (expected) {
    case "integer":
      return isNumber(v) && Number.isInteger(v);
    case "number":
      return isNumber(v) && Number.isFinite(v);
    case "object":
      return isObj(v);
    case "array":
      return Array.isArray(v);
    case "null":
      return v === null;
    case "string":
      return isString(v);
    case "boolean":
      return isBoolean(v);
    default:
      return true; // unknown type keyword: do not judge
  }
}

const same = (a: JsonValue | undefined, b: JsonValue | undefined): boolean => {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return a === b;
  }
};

/** Collects violations of the constraints a schema states explicitly. Returns true when the value is acceptable. */
function check(
  schemaIn: JsonValue | undefined,
  value: JsonValue | undefined,
  root: JsonValue | undefined,
  path: string,
  out: Problem[],
  depth: number,
): boolean {
  if (depth > 32) return true;
  const schema = deref(schemaIn, root);
  if (schema === false) {
    out.push({ path, message: `${show(path)} is not allowed here` });
    return false;
  }
  if (!isObj(schema)) return true;
  const before = out.length;
  const types = typesOf(schema);
  if (types && !types.some((t) => matchesType(t, value))) {
    out.push({
      path,
      message:
        show(path) +
        " must be " +
        types.join(" or ") +
        ", got " +
        typeOf(value),
    });
    return false;
  }
  if (
    Array.isArray(schema.enum) &&
    schema.enum.length &&
    !schema.enum.some((e) => same(e, value))
  )
    out.push({
      path,
      message:
        show(path) +
        " must be one of " +
        schema.enum.slice(0, MAX_ENUM).map(short).join(", ") +
        (schema.enum.length > MAX_ENUM ? ", ..." : "") +
        "; got " +
        short(value),
    });
  if ("const" in schema && !same(schema.const, value))
    out.push({
      path,
      message:
        show(path) +
        " must be " +
        short(schema.const) +
        "; got " +
        short(value),
    });
  if (isObj(value)) {
    const props = isObj(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required))
      for (const key of schema.required)
        if (isString(key) && !Object.hasOwn(value, key))
          out.push({
            path,
            message:
              "missing required " +
              (path ? `\`${path}.${key}\`` : `argument \`${key}\``),
          });
    for (const [key, sub] of Object.entries(props))
      if (Object.hasOwn(value, key))
        check(
          sub,
          value[key],
          root,
          path ? `${path}.${key}` : key,
          out,
          depth + 1,
        );
    const patterns = isObj(schema.patternProperties)
      ? Object.entries(schema.patternProperties)
      : [];
    const unknown: string[] = [];
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(props, key)) continue;
      const matched = patterns.filter(([p]) => {
        try {
          return new RegExp(p, "u").test(key);
        } catch {
          return true;
        }
      });
      if (matched.length) {
        for (const [, sub] of matched)
          check(
            sub,
            value[key],
            root,
            path ? `${path}.${key}` : key,
            out,
            depth + 1,
          );
        continue;
      }
      if (schema.additionalProperties === false) unknown.push(key);
      else if (isObj(schema.additionalProperties))
        check(
          schema.additionalProperties,
          value[key],
          root,
          path ? `${path}.${key}` : key,
          out,
          depth + 1,
        );
    }
    if (unknown.length)
      out.push({
        path,
        message:
          "unknown " +
          (unknown.length === 1 ? "argument " : "arguments ") +
          unknown.map((k) => `\`${path ? `${path}.` : ""}${k}\``).join(", ") +
          "; allowed: " +
          (Object.keys(props)
            .map((k) => `\`${k}\``)
            .join(", ") || "none"),
      });
  }
  if (Array.isArray(value)) {
    if (Array.isArray(schema.prefixItems)) {
      const prefix = schema.prefixItems;
      prefix.forEach((sub, i) => {
        if (i < value.length)
          check(sub, value[i], root, `${path}[${i}]`, out, depth + 1);
      });
      if (schema.items !== undefined && !Array.isArray(schema.items))
        value.forEach((item, i) => {
          if (i >= prefix.length)
            check(schema.items, item, root, `${path}[${i}]`, out, depth + 1);
        });
    } else if (Array.isArray(schema.items)) {
      schema.items.forEach((sub, i) => {
        if (i < value.length)
          check(sub, value[i], root, `${path}[${i}]`, out, depth + 1);
      });
    } else if (schema.items !== undefined) {
      value.forEach((item, i) => {
        check(schema.items, item, root, `${path}[${i}]`, out, depth + 1);
      });
    }
  }
  for (const key of ["anyOf", "oneOf"] as const) {
    const list = schema[key];
    if (Array.isArray(list) && list.length) {
      const results = list.map((sub) => {
        const errs: Problem[] = [];
        return { ok: check(sub, value, root, path, errs, depth + 1), errs };
      });
      if (!results.some((r) => r.ok)) {
        const best = results.reduce((a, b) =>
          b.errs.length < a.errs.length ? b : a,
        );
        const forms = [...new Set(list.map((s) => tsType(s, root, 1)))].join(
          " | ",
        );
        out.push({
          path,
          message:
            show(path) +
            " matches none of the allowed forms (" +
            forms +
            ")" +
            (best.errs.length ? `: ${best.errs[0].message}` : ""),
        });
      }
    }
  }
  if (Array.isArray(schema.allOf))
    for (const sub of schema.allOf)
      check(sub, value, root, path, out, depth + 1);
  return out.length === before;
}

/** Problems with \`args\` for a tool's inputSchema; empty when acceptable or when the schema cannot be judged. */
export function validateArgs(
  schema: JsonValue | undefined,
  args: JsonValue | undefined,
): Problem[] {
  if (schema === undefined || schema === null) return [];
  const out: Problem[] = [];
  check(schema, args, schema, "", out, 0);
  return out;
}

// ---------- names ----------

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    prev = cur;
  }
  return prev[b.length];
}

/** Close tool names for an unknown name: substring matches first, then small edit distance. */
export function suggestNames(
  name: string,
  names: string[],
  limit = 3,
): string[] {
  const want = name.toLowerCase();
  const tail =
    want
      .replace(/^mcp_3p_/, "")
      .split(/[._]/)
      .filter(Boolean)
      .pop() ?? want;
  return names
    .map((n) => {
      const low = n.toLowerCase();
      const d = editDistance(want, low);
      const sub =
        low.includes(want) ||
        want.includes(low) ||
        (tail.length >= 4 && low.includes(tail));
      return { n, score: sub ? Math.min(d, 2) : d };
    })
    .filter((x) => x.score <= Math.max(2, Math.floor(want.length / 3)))
    .sort((a, b) => a.score - b.score || a.n.localeCompare(b.n))
    .slice(0, limit)
    .map((x) => x.n);
}

export interface NamedTool {
  name: string;
  connector?: string | undefined;
}

export type Resolution =
  | { kind: "exact"; name: string }
  | { kind: "alias"; name: string }
  | { kind: "ambiguous"; candidates: string[] }
  | { kind: "unknown"; suggestions: string[] };

const norm = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

/**
 * Resolve a proxy path to an attached tool. An exact name always wins. Otherwise a dotted path
 * "connector.action" (or "mcp_3p_connector.action") matches mcp_3p_<connector>_<action>, <connector>_<action>,
 * <connector>.<action>, or a tool named <action> whose connector matches; "_" joins are tried too.
 */
export function resolveToolName(
  requested: string,
  tools: NamedTool[],
): Resolution {
  const names = tools.map((t) => t.name);
  if (names.includes(requested)) return { kind: "exact", name: requested };
  const candidates = new Set<string>();
  const tryPair = (connector: string, action: string) => {
    const c = norm(connector).replace(/^mcp_3p_/, "");
    const a = norm(action);
    if (!c || !a) return;
    for (const t of tools) {
      const n = norm(t.name);
      if (
        n === `mcp_3p_${c}_${a}` ||
        n === `${c}_${a}` ||
        n === `${c}_${a.replace(/^_/, "")}`
      )
        candidates.add(t.name);
      else if (
        t.connector &&
        norm(t.connector) === c &&
        (n === a || n.endsWith(`_${a}`))
      )
        candidates.add(t.name);
    }
  };
  if (requested.includes(".")) {
    const parts = requested.split(".");
    for (let i = 1; i < parts.length; i++)
      tryPair(parts.slice(0, i).join("_"), parts.slice(i).join("_"));
  } else {
    const low = norm(requested);
    for (const t of tools) if (norm(t.name) === low) candidates.add(t.name);
  }
  if (candidates.size === 1) return { kind: "alias", name: [...candidates][0] };
  if (candidates.size > 1)
    return { kind: "ambiguous", candidates: [...candidates].sort() };
  return { kind: "unknown", suggestions: suggestNames(requested, names) };
}
