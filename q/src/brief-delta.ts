// Segment checkpoints are written as deltas: the model reports only new claims about new roots, and
// code merges them into the existing brief. Build 04 made the model re-emit an ~11.5k-char brief for
// every added root until it hit the 12,000-char cap / 6,000-token ceiling. Originals stay authoritative.
import type { JsonValue } from "@portal-protocol/core/v1";
import { isNumber, isString } from "./runtime-value.ts";
import type { MemorySources, WorkingBrief } from "./turn-memory.ts";
import {
  BRIEF_ADD_PER_ROOT,
  BRIEF_MAX_CHARS,
  BRIEF_MAX_ENTRIES,
  BRIEF_TARGET_CHARS,
  INVALID_CLAIM_MESSAGE,
  MemoryValidationError,
  NOT_DELTA_MESSAGE,
} from "./turn-memory.ts";
import { object } from "./wire.ts";

const FIELDS = [
  "constraints",
  "decisions",
  "openIssues",
  "nextActions",
] as const;
type Field = (typeof FIELDS)[number];
const STATUS = ["current", "superseded", "uncertain"] as const;
function isStatus(value: JsonValue): value is (typeof STATUS)[number] {
  return STATUS.some((status) => value === status);
}
/** A delta larger than this is rejected as malformed; it is well under half the output ceiling at ~2 chars/token. */
export const DELTA_MAX_CHARS = 5000;
/** Prior claims are shown to the model truncated; full claims and evidence never leave this process. */
export const PARENT_VIEW_CLAIM_CHARS = 90;
const invalidRef = (detail: string) =>
  new MemoryValidationError("Invalid memory evidence reference", detail);

export interface AliasTable {
  to: Map<string, string>;
  from: Map<string, string>;
}
/** Short stable aliases (@1, @2, ...) for supplied ids: repeated 36-char ids are the bulk of a brief's evidence array. */
export function aliasTable(sources: MemorySources): AliasTable {
  const to = new Map<string, string>(),
    from = new Map<string, string>();
  const add = (id: string) => {
    // '@N' cannot be mistaken for an original id: refuse to build a table if one ever looks like an alias.
    if (/^@\d+$/.test(id)) throw Error("Segment ids collide with aliases");
    if (!to.has(id)) {
      const a = `@${to.size + 1}`;
      to.set(id, a);
      from.set(a, id);
    }
  };
  for (const t of sources.turns) {
    add(t.id);
    t.artifacts.forEach(add);
  }
  sources.refs.forEach(add);
  return { to, from };
}
/**
 * A model sometimes cites an original id with a wrong or missing prefix (`01a2…` or `activeTurn:turn:01a2…` for `turn:01a2…`).
 * Repair that only when exactly one supplied id is that tail or ends with `:` plus that tail, so the repaired ref is certain;
 * otherwise the ref is left as written and validation rejects it.
 */
export function repairRef(ref: string, table: AliasTable): string {
  if (table.from.has(ref) || table.to.has(ref) || ref.startsWith("@"))
    return ref;
  const tail = ref.slice(ref.lastIndexOf(":") + 1);
  if (!tail) return ref;
  const matches = [...table.to.keys()].filter(
    (id) => id === tail || id.endsWith(`:${tail}`),
  );
  return matches.length === 1 ? matches[0] : ref;
}
const resolveRef = (ref: string, table: AliasTable) =>
  table.from.get(ref) ?? repairRef(ref, table);
const clip = (v: JsonValue | undefined) =>
  (isString(v) ? v : (JSON.stringify(v) ?? "undefined")).slice(0, 60);
/**
 * What is wrong with a delta, in the delta's own terms: indexes count its NEW claims (as DELTA_RULES says) and refs and archive ids
 * are printed as the model wrote them (@N aliases), never as merged indexes or resolved original ids. Used for the one correction
 * request; mergeDelta's own rejections already speak this language. `archives:false` skips labels for a part before the last.
 */
export function deltaProblems(
  delta: JsonValue | undefined,
  table: AliasTable,
  sources: MemorySources,
  options: { archives?: boolean } = {},
): { message: string; detail: string }[] {
  if (!object(delta)) return [];
  const d = delta;
  const out: { message: string; detail: string }[] = [];
  const counts = new Map([["objective", isString(d.objective) ? 1 : 0]]);
  for (const f of FIELDS) {
    const claims = d[f];
    counts.set(f, Array.isArray(claims) ? claims.length : 0);
  }
  const supplied = new Set(sources.refs),
    entered = new Set<string>();
  for (const e of Array.isArray(d.evidence) ? d.evidence : []) {
    if (!object(e) || !isString(e.field) || !Number.isInteger(e.index))
      continue;
    entered.add(`${e.field}:${e.index}`);
    if (!Array.isArray(e.refs)) continue;
    const unknown = e.refs.filter(
      (r) => isString(r) && !supplied.has(resolveRef(r, table)),
    );
    if (unknown.length)
      out.push({
        message: "Invalid memory evidence reference",
        detail: `evidence for ${e.field}[${e.index}] cites ref(s) that were not supplied: ${unknown.slice(0, 3).map(clip).join(", ")}; use only the @N aliases listed in sources or the activeTurn ref`,
      });
  }
  for (const [field, count] of counts)
    for (let i = 0; i < count; i++)
      if (!entered.has(`${field}:${i}`))
        out.push({
          message: "Missing claim provenance",
          detail: `your new ${field}[${i}] has no evidence entry (this reply has ${count} new ${field} ${count === 1 ? "claim" : "claims"}; an evidence index is a position in your new array)`,
        });
  if (options.archives === false) return out;
  const ids = new Set<string>();
  for (const archive of Array.isArray(d.archives) ? d.archives : []) {
    const a = object(archive) ? archive : undefined;
    const id = isString(a?.id) ? resolveRef(a.id, table) : undefined;
    if (id === undefined || !sources.turns.some((t) => t.id === id)) {
      out.push({
        message: "Invalid archive ID",
        detail: `archive id ${clip(a?.id)} is not one of the @N aliases of sources.turns`,
      });
      continue;
    }
    if (ids.has(id)) {
      out.push({
        message: "Duplicate archive ID",
        detail: `archive id ${clip(a?.id)} appears twice`,
      });
      continue;
    }
    ids.add(id);
  }
  if (ids.size !== sources.turns.length)
    out.push({
      message: "Missing archive labels",
      detail: `archives must cover each sources.turns entry exactly once (${ids.size} of ${sources.turns.length} valid)`,
    });
  return out;
}
/** Supplied refs that are not this batch's own turns or artifacts (evidence carried forward). */
export function previousRefs(sources: MemorySources) {
  return sources.refs.filter(
    (id) => !sources.turns.some((t) => t.id === id || t.artifacts.includes(id)),
  );
}
export function aliasedSources(sources: MemorySources, table: AliasTable) {
  const a = (id: string) => table.to.get(id)!;
  return {
    turns: sources.turns.map((t) => ({
      id: a(t.id),
      order: t.order,
      artifacts: t.artifacts.map(a),
    })),
    previousRefs: previousRefs(sources).map(a),
  };
}
/**
 * Short parent reference: plain truncated strings only, so the model has no object shape to copy. A claim's index is
 * its position in its array; superseded claims keep their `[superseded]` marker. No evidence, no ids, no status objects.
 */
export function parentView(previous: WorkingBrief | null) {
  if (!previous) return null;
  const status = (field: string, index: number) =>
    previous.evidence.find((e) => e.field === field && e.index === index)
      ?.status;
  const cut = (s: string) =>
    s.length > PARENT_VIEW_CLAIM_CHARS
      ? `${s.slice(0, PARENT_VIEW_CLAIM_CHARS)}…`
      : s;
  return {
    objective: cut(previous.objective),
    ...Object.fromEntries(
      FIELDS.map((f) => [
        f,
        previous[f].map(
          (text, i) =>
            (status(f, i) === "superseded" && !text.startsWith("[superseded] ")
              ? "[superseded] "
              : "") + cut(text),
        ),
      ]),
    ),
  };
}
const empty = (): WorkingBrief => ({
  objective: "",
  constraints: [],
  decisions: [],
  openIssues: [],
  nextActions: [],
  evidence: [],
  archives: [],
});
/** Longest text kept for a superseded claim once it is reduced to a stub. */
export const STUB_CHARS = 60;
const isStub = (t: string) => t.startsWith(STUB_PREFIX);
const STUB_PREFIX = "[superseded] ";
/**
 * Shrink a brief without losing protected context. Constraints are never reduced or removed. A superseded
 * claim in another field becomes a one-line stub that keeps its original refs; only when a field would still
 * exceed the entry limit are the oldest superseded stubs of that field dropped (their replacement claims remain,
 * and the originals stay retrievable). `stubs=false` only enforces the entry limit.
 */
export function consolidate(brief: WorkingBrief, stubs = true): WorkingBrief {
  const out: WorkingBrief = {
    ...brief,
    evidence: [],
    archives: brief.archives,
  };
  const status = (f: string, i: number) =>
    brief.evidence.find((x) => x.field === f && x.index === i)?.status;
  const kept = new Map<string, number>();
  for (const f of FIELDS) {
    const entries = brief[f].map((text, i) => ({
      text,
      i,
      superseded: f !== "constraints" && status(f, i) === "superseded",
    }));
    let extra = entries.length - BRIEF_MAX_ENTRIES;
    const kept_ = entries.filter((e) => {
      if (e.superseded && extra > 0) {
        extra--;
        return false;
      }
      return true;
    });
    out[f] = [];
    for (const e of kept_) {
      kept.set(`${f}:${e.i}`, out[f].length);
      out[f].push(
        stubs && e.superseded && !isStub(e.text)
          ? STUB_PREFIX +
              (e.text.length > STUB_CHARS
                ? `${e.text.slice(0, STUB_CHARS)}…`
                : e.text)
          : e.text,
      );
    }
  }
  for (const e of brief.evidence) {
    if (e.field === "objective") {
      out.evidence.push(e);
      continue;
    }
    const n = kept.get(`${e.field}:${e.index}`);
    if (n !== undefined) out.evidence.push({ ...e, index: n });
  }
  // Size-driven: above the target, drop the oldest superseded stubs (their replacements carry current evidence and the
  // originals stay retrievable). Constraints are never dropped.
  if (stubs) {
    let cur = out;
    while (JSON.stringify(cur).length > BRIEF_TARGET_CHARS) {
      const f = FIELDS.find(
        (fl) =>
          fl !== "constraints" &&
          cur[fl].some(
            (_, i) =>
              cur.evidence.find((e) => e.field === fl && e.index === i)
                ?.status === "superseded",
          ),
      );
      if (!f) break;
      const i = cur[f].findIndex(
        (_, k) =>
          cur.evidence.find((e) => e.field === f && e.index === k)?.status ===
          "superseded",
      );
      cur = {
        ...cur,
        [f]: cur[f].filter((_, k) => k !== i),
        evidence: cur.evidence
          .filter((e) => !(e.field === f && e.index === i))
          .map((e) =>
            e.field === f && e.index > i ? { ...e, index: e.index - 1 } : e,
          ),
      } satisfies WorkingBrief;
    }
    return cur;
  }
  return out;
}
/** Merge a model delta into the brief. Every previous claim keeps its sources; refs are deduplicated, never truncated. */
export function mergeDelta(
  previous: WorkingBrief | null,
  delta: JsonValue | undefined,
  table: AliasTable,
): WorkingBrief {
  if (!object(delta) || delta.delta !== true) throw Error(NOT_DELTA_MESSAGE);
  const d = delta;
  const brief: WorkingBrief = previous ? structuredClone(previous) : empty();
  const newObjective = isString(d.objective) ? d.objective : undefined;
  if (!previous && newObjective === undefined)
    throw Error("Missing memory provenance");
  const at = new Map<string, number>();
  if (newObjective !== undefined) at.set("objective:0", 0);
  const added: Record<string, string[]> = {};
  for (const f of FIELDS) {
    const add = d[f];
    if (add === undefined) continue;
    if (!Array.isArray(add) || !add.every(isString))
      throw Error(INVALID_CLAIM_MESSAGE);
    added[f] = add;
  }
  // Evidence for the new claims first, so a supersede can require a replacement with current evidence.
  const fresh: {
    field: string;
    index: number;
    refs: string[];
    status: "current" | "superseded" | "uncertain";
  }[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(d.evidence) ? d.evidence : []) {
    const e = object(raw) ? raw : undefined;
    const field = e?.field;
    const index = e?.index;
    const valid =
      isString(field) &&
      isNumber(index) &&
      (field === "objective"
        ? newObjective !== undefined && index === 0
        : Number.isInteger(index) &&
          index >= 0 &&
          index < (added[field]?.length ?? 0));
    if (
      !e ||
      !valid ||
      !Array.isArray(e.refs) ||
      !isStatus(e.status) ||
      seen.has(`${e.field}:${e.index}`)
    ) {
      const n =
        e && isString(e.field)
          ? e.field === "objective"
            ? newObjective !== undefined
              ? 1
              : 0
            : (added[e.field]?.length ?? 0)
          : 0;
      throw invalidRef(
        e && isString(e.field)
          ? `evidence for ${e.field}[${String(e.index).slice(0, 20)}] is not valid: this reply has ${n} new ${e.field} ${n === 1 ? "claim" : "claims"} (valid indexes ${n ? `0-${n - 1}` : "none"}), each needs exactly one entry with refs (an array) and status current, superseded or uncertain`
          : "an evidence entry has no valid field",
      );
    }
    seen.add(`${e.field}:${e.index}`);
    fresh.push({
      field,
      index,
      refs: [
        ...new Set(
          e.refs
            .filter((r): r is string => isString(r))
            .map((r) => resolveRef(r, table)),
        ),
      ],
      status: e.status,
    });
  }
  // A supersede names its replacement: a new claim in this delta with current evidence. Otherwise the delta is rejected.
  for (const raw of Array.isArray(d.supersede) ? d.supersede : []) {
    const s = object(raw) ? raw : undefined;
    const e =
      s &&
      s.field !== "objective" &&
      brief.evidence.find((x) => x.field === s.field && x.index === s.index);
    const by = s && object(s.by) ? s.by : undefined;
    if (
      !e ||
      !by ||
      !isString(by.field) ||
      !isNumber(by.index) ||
      by.field === "objective" ||
      (s.field === "constraints" && by.field !== "constraints") ||
      !(by.index < (added[by.field]?.length ?? 0)) ||
      !fresh.some(
        (x) =>
          x.field === by.field &&
          x.index === by.index &&
          x.status === "current",
      )
    )
      throw invalidRef(
        `supersede ${String(s?.field).slice(0, 20)}[${String(s?.index).slice(0, 20)}] must name an existing parent claim and a new claim in this reply (by) that has current evidence`,
      );
    e.status = "superseded";
  }
  if (newObjective !== undefined) {
    brief.objective = newObjective;
    brief.evidence = brief.evidence.filter((e) => e.field !== "objective");
  }
  for (const f of FIELDS)
    for (const [i, text] of (added[f] ?? []).entries()) {
      at.set(`${f}:${i}`, brief[f].length);
      brief[f].push(text);
    }
  for (const e of fresh)
    brief.evidence.push({ ...e, index: at.get(`${e.field}:${e.index}`)! });
  brief.archives = [];
  for (const archive of Array.isArray(d.archives) ? d.archives : []) {
    if (!object(archive) || !isString(archive.id))
      throw new MemoryValidationError(
        "Invalid archive ID",
        "Each archive must name one of sources.turns",
      );
    const id = resolveRef(archive.id, table);
    if (!isString(archive.label))
      throw new MemoryValidationError(
        "Invalid archive description",
        `archive ${clip(id)} needs a label of 1-120 characters`,
      );
    if (!Array.isArray(archive.terms) || !archive.terms.every(isString))
      throw new MemoryValidationError(
        "Invalid archive terms",
        `archive ${clip(id)} terms must be at most 8 strings of at most 48 characters`,
      );
    brief.archives.push({
      ...archive,
      id,
      label: archive.label,
      terms: archive.terms,
    });
  }
  // Stub superseded claims above the target size; always enforce the entry limit before the size check.
  let out =
    JSON.stringify(brief).length > BRIEF_TARGET_CHARS
      ? consolidate(brief)
      : brief;
  if (FIELDS.some((f) => out[f].length > BRIEF_MAX_ENTRIES))
    out = consolidate(out, false);
  return out;
}

/** Pre-call fit: can one more batch of `roots` be added without exceeding the char cap or any field's entry limit? */
export function fitsAnother(
  brief: WorkingBrief | null,
  roots: number,
  perRoot = BRIEF_ADD_PER_ROOT,
) {
  const c = brief ? consolidate(brief) : null;
  const chars = c ? JSON.stringify(c).length : 0;
  const expectedChars = chars + perRoot * roots;
  // Superseded non-constraint entries can be dropped by a merge, so only constraints and live entries count.
  const live = (f: Field) =>
    c?.[f].filter(
      (_, i) =>
        f === "constraints" ||
        c.evidence.find((e) => e.field === f && e.index === i)?.status !==
          "superseded",
    ).length ?? 0;
  const fieldFull = !!c && FIELDS.some((f) => live(f) >= BRIEF_MAX_ENTRIES);
  return {
    chars,
    expectedChars,
    fits: expectedChars <= BRIEF_MAX_CHARS && !fieldFull,
    reason: fieldFull ? "entry_limit" : "brief_full",
  };
}
