// Deterministic repair of a memory model's reply before validation. A hosted chat (Dec 3, 2026) rejected whole updates for one bad ref
// (invalid evidence ref, missing provenance, invalid claim shape, malformed JSON): each failure cost a 20-40 s round trip and kept the
// original history in the request. Everything here fixes only what code can fix with certainty, and never touches a constraint's evidence:
// a constraint without valid evidence, or a lost constraint ref, still fails validation. Only counts are returned, never content.
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import {
  isBoolean,
  isNumber,
  isObjectValue,
  isString,
} from "./runtime-value.ts";
import type { MemorySources, WorkingBrief } from "./turn-memory.ts";

export const REPAIR_FIELDS = [
  "constraints",
  "decisions",
  "openIssues",
  "nextActions",
] as const;
const STATUSES = ["current", "superseded", "uncertain"];
const CLAIM_MAX_CHARS = 1000;
const ARCHIVE_LABEL_MAX = 120,
  ARCHIVE_TERMS_MAX = 8,
  ARCHIVE_TERM_CHARS = 48,
  EVIDENCE_REFS_MAX = 12;

/** What was repaired in one reply. Counts only: a repair record never carries claim text or refs. */
export interface RepairCounts {
  refsDropped: number;
  evidenceDropped: number;
  evidenceDeduped: number;
  claimsDropped: number;
  coerced: number;
  archivesFixed: number;
  tailStripped: number;
}
export const noRepairs = (): RepairCounts => ({
  refsDropped: 0,
  evidenceDropped: 0,
  evidenceDeduped: 0,
  claimsDropped: 0,
  coerced: 0,
  archivesFixed: 0,
  tailStripped: 0,
});
export const anyRepair = (c: RepairCounts) =>
  Object.values(c).some((n) => n > 0);
export function addRepairs(into: RepairCounts, from: RepairCounts) {
  // SAFETY: Both counter records come from noRepairs, which initializes every RepairCounts key.
  for (const k of Object.keys(into) as (keyof RepairCounts)[])
    into[k] += from[k];
}

/**
 * Close a reply that stopped mid-structure (finish reason `stop` but the JSON ends early). Cuts back to the last complete element
 * (the last comma outside a string) and closes the open containers; the result must parse, or null is returned.
 * Whether what is left is usable is decided afterwards by the same repair and validation as any reply.
 */
export function closeTruncatedJson(text: string): string | null {
  const stack: string[] = [];
  let inString = false,
    escaped = false;
  let cut: { pos: number; stack: string[] } | undefined;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") stack.push("}");
    else if (c === "[") stack.push("]");
    else if (c === "}" || c === "]") {
      if (stack.pop() !== c) return null;
    } else if (c === "," && stack.length) cut = { pos: i, stack: [...stack] };
  }
  if (!stack.length && !inString) return null; // not truncated: whatever is wrong is not a cut tail
  if (!cut) return null;
  const out = text.slice(0, cut.pos) + [...cut.stack].reverse().join("");
  try {
    JSON.parse(out);
    return out;
  } catch {
    return null;
  }
}
/** JSON.parse, else the closed prefix of a truncated reply (counted). A reply that is not a cut tail throws the original SyntaxError. */
export function parseLoose(text: string, counts: RepairCounts): JsonValue {
  try {
    return JSON.parse(text);
  } catch (error) {
    const closed = closeTruncatedJson(text);
    if (closed === null) throw error;
    counts.tailStripped++;
    return JSON.parse(closed);
  }
}

type Obj = JsonObject;
interface Options {
  /** Maps a ref as written to a supplied original ref, or undefined when it is not one of the supplied refs. */
  resolve: (ref: string) => string | undefined;
  /** Delta replies carry only new claims: the objective may be dropped when it has no evidence (the previous one stands). */
  delta?: boolean;
  hasPrevious?: boolean;
  /** Archive entries for these turns are checked (the last part of a reply). Ids are mapped like refs. */
  archives?: MemorySources["turns"] | false;
}
const isObj = (v: JsonValue | undefined): v is Obj =>
  !!v && isObjectValue(v) && !Array.isArray(v);

/** Repair a parsed reply (a full brief or a delta) in place of the model's own: returns a new object, never mutates `value`. */
export function repairReply(
  value: JsonValue | undefined,
  options: Options,
  counts: RepairCounts,
): JsonValue | undefined {
  if (!isObj(value)) return value;
  const d: Obj = structuredClone(value);
  // 1. Shapes that are wrong but unambiguous.
  for (const f of REPAIR_FIELDS) {
    const v = d[f];
    if (v === undefined) {
      if (!options.delta) {
        d[f] = [];
        counts.coerced++;
      }
      continue;
    }
    if (isString(v)) {
      d[f] = [v];
      counts.coerced++;
    }
    if (!Array.isArray(d[f])) continue;
    d[f] = (d[f] satisfies JsonValue[]).map((x) => {
      if (isNumber(x) || isBoolean(x)) {
        counts.coerced++;
        return String(x);
      }
      if (isString(x) && x.length > CLAIM_MAX_CHARS) {
        counts.coerced++;
        return x.slice(0, CLAIM_MAX_CHARS);
      }
      return x;
    });
  }
  if (isString(d.objective) && d.objective.length > CLAIM_MAX_CHARS) {
    d.objective = d.objective.slice(0, CLAIM_MAX_CHARS);
    counts.coerced++;
  }
  const claims = (f: string) =>
    f === "objective"
      ? isString(d.objective)
        ? 1
        : 0
      : Array.isArray(d[f])
        ? (d[f] satisfies JsonValue[]).length
        : 0;
  // 2. Evidence: keep an entry only when it names a real claim, with a valid status and at least one supplied ref.
  const kept = new Map<
    string,
    { field: string; index: number; refs: string[]; status: string }
  >();
  for (const raw of Array.isArray(d.evidence)
    ? (d.evidence satisfies JsonValue[])
    : []) {
    if (
      !isObj(raw) ||
      !isString(raw.field) ||
      (raw.field !== "objective" &&
        !REPAIR_FIELDS.some((field) => field === raw.field))
    ) {
      counts.evidenceDropped++;
      continue;
    }
    let index = raw.index;
    if (isString(index) && /^\d+$/.test(index)) {
      index = Number(index);
      counts.coerced++;
    }
    let status = raw.status;
    if (
      isString(status) &&
      STATUSES.includes(status.toLowerCase()) &&
      status !== status.toLowerCase()
    ) {
      status = status.toLowerCase();
      counts.coerced++;
    }
    let refs = raw.refs;
    if (isString(refs)) {
      refs = [refs];
      counts.coerced++;
    }
    if (
      !isNumber(index) ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= claims(raw.field) ||
      !isString(status) ||
      !STATUSES.includes(status) ||
      !Array.isArray(refs)
    ) {
      counts.evidenceDropped++;
      continue;
    }
    const good: string[] = [];
    for (const r of refs) {
      const resolved = isString(r) ? options.resolve(r) : undefined;
      if (resolved === undefined) {
        counts.refsDropped++;
        continue;
      }
      if (good.includes(resolved)) {
        counts.refsDropped++;
        continue;
      }
      good.push(resolved);
    }
    // A constraint's evidence is never shortened to fit the 12-ref bound: the reply fails instead (validation names it).
    const limited =
      raw.field === "constraints" ? good : good.slice(0, EVIDENCE_REFS_MAX);
    counts.refsDropped += good.length - limited.length;
    if (!limited.length) {
      counts.evidenceDropped++;
      continue;
    }
    const key = `${raw.field}:${index}`;
    const earlier = kept.get(key);
    if (earlier) {
      counts.evidenceDeduped++;
      continue;
    }
    kept.set(key, {
      field: raw.field,
      index,
      refs: limited,
      status,
    });
  }
  // 3. A non-constraint claim left without evidence is dropped (indexes after it shift down). A constraint or the objective is not repairable here,
  // except a delta's optional objective.
  const dropped = new Map<string, Set<number>>();
  for (const f of REPAIR_FIELDS) {
    if (f === "constraints") continue;
    const gone = new Set<number>();
    for (let i = 0; i < claims(f); i++) if (!kept.has(`${f}:${i}`)) gone.add(i);
    if (gone.size) dropped.set(f, gone);
  }
  for (const [f, gone] of dropped) {
    const claims = d[f];
    if (!Array.isArray(claims)) continue;
    d[f] = claims.filter((_, i) => !gone.has(i));
    counts.claimsDropped += gone.size;
  }
  if (
    options.delta &&
    options.hasPrevious &&
    isString(d.objective) &&
    !kept.has("objective:0")
  ) {
    delete d.objective;
    counts.claimsDropped++;
  }
  const shift = (f: string, i: number) => {
    const gone = dropped.get(f);
    return gone ? i - [...gone].filter((g) => g < i).length : i;
  };
  d.evidence = [...kept.values()]
    .filter((e) =>
      e.field === "objective"
        ? isString(d.objective)
        : !dropped.get(e.field)?.has(e.index),
    )
    .map((e) => ({
      field: e.field,
      index: e.field === "objective" ? e.index : shift(e.field, e.index),
      refs: e.refs,
      status: e.status,
    }));
  // A supersede names a replacement claim of this reply by index: follow a shift, drop one whose replacement was dropped (the old claim then stays current).
  if (Array.isArray(d.supersede)) {
    d.supersede = (d.supersede satisfies JsonValue[]).filter((s) => {
      if (!isObj(s) || !isObj(s.by)) return true;
      const by = s.by;
      if (!isString(by.field) || !isNumber(by.index)) return true;
      if (dropped.get(by.field)?.has(by.index)) {
        counts.claimsDropped += 0;
        counts.evidenceDropped++;
        return false;
      }
      by.index = shift(by.field, by.index);
      return true;
    });
  }
  // 4. Archive labels are derived metadata: invalid or repeated entries are dropped, over-long text is cut, and a turn without an entry gets a plain one.
  if (options.archives) {
    const turns = options.archives;
    const seen = new Set<string>();
    const out: JsonValue[] = [];
    for (const a of Array.isArray(d.archives)
      ? (d.archives satisfies JsonValue[])
      : []) {
      const id = isObj(a) && isString(a.id) ? options.resolve(a.id) : undefined;
      if (
        !isObj(a) ||
        id === undefined ||
        !turns.some((t) => t.id === id) ||
        seen.has(id)
      ) {
        counts.archivesFixed++;
        continue;
      }
      seen.add(id);
      let label = isString(a.label) ? a.label.trim() : "";
      const originalTerms = a.terms;
      const terms = Array.isArray(originalTerms)
        ? originalTerms
            .filter((t): t is string => isString(t))
            .slice(0, ARCHIVE_TERMS_MAX)
            .map((t) => t.slice(0, ARCHIVE_TERM_CHARS))
        : [];
      if (!label)
        label = `Conversation turn ${turns.find((t) => t.id === id)!.order}`;
      if (label.length > ARCHIVE_LABEL_MAX)
        label = label.slice(0, ARCHIVE_LABEL_MAX);
      if (
        label !== a.label ||
        terms.length !==
          (Array.isArray(originalTerms) ? originalTerms.length : -1) ||
        (Array.isArray(originalTerms) &&
          terms.some((t, i) => t !== originalTerms[i]))
      )
        counts.archivesFixed++;
      out.push({ ...a, id, label, terms });
    }
    for (const t of turns)
      if (!seen.has(t.id)) {
        out.push({
          id: t.id,
          label: `Conversation turn ${t.order}`,
          terms: [],
        });
        counts.archivesFixed++;
      }
    d.archives = out;
  }
  return d;
}

/** A repaired full brief is still checked by parseBrief and validateBrief by the caller; this only fixes the reply. */
export function repairBriefReply(
  value: JsonValue | undefined,
  sources: MemorySources,
  options: { archives: boolean },
  counts: RepairCounts,
): JsonValue | undefined {
  const supplied = new Set(sources.refs);
  return repairReply(
    value,
    {
      resolve: (r) => (supplied.has(r) ? r : undefined),
      archives: options.archives ? sources.turns : false,
    },
    counts,
  );
}
export type { WorkingBrief };
