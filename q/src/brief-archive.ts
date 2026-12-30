import { z } from "zod";
// Bounded working notes. The brief has two tiers: an ACTIVE tier (objective, constraints, recent claims, with their refs) held under a fixed
// character budget, and an ARCHIVE tier: when a field outgrows its budget, code moves its oldest claims, in full and with their refs, into a saved
// chunk and leaves one short pointer claim per field ("ARCHIVE decisions: 12 earlier ... → results.read"). No model call, nothing clipped away.
// Chunks chain (each names its previous one) and every FAN chunks of one level roll into one index chunk, so a long chat stays a few reads deep.
// Size therefore cannot grow with chat length: active <= ACTIVE_BUDGET_CHARS, at most four pointer lines <= INDEX_BUDGET_CHARS.

import { createHash } from "node:crypto";
import type { JsonObject } from "@portal-protocol/core/v1";
import type { WorkingBrief } from "./turn-memory.ts";

export const ACTIVE_BUDGET_CHARS = 6000;
/** After an eviction the active tier is brought down to this, so evictions come in batches (one chunk per several turns), not every turn. */
export const ACTIVE_LOW_WATER_CHARS = 4500;
/** Four pointer claims (one per field), each at most POINTER_MAX_CHARS of text plus one evidence entry citing a single ref. */
export const INDEX_BUDGET_CHARS = 1500;
export const POINTER_MAX_CHARS = 250;
/** Constraints (text and their evidence) kept verbatim; past this the oldest move to a constraint archive that stays binding. */
export const CONSTRAINT_BUDGET_CHARS = 2000;
export const CONSTRAINT_LOW_WATER_CHARS = 1500;
/** Entries per field (a field holds at most 30; one is the pointer): past this the oldest go to the archive, down to ENTRY_LOW_WATER. */
export const ENTRY_BUDGET = 22;
export const ENTRY_LOW_WATER = 16;
/** Index chunks: FAN chunks of one level become one chunk of the next level. */
export const ARCHIVE_FAN = 8;
/** Newest claims per field that are evicted only when nothing older is left. */
const RECENT_PROTECTED = 3;
export const ARCHIVE_PREFIX = "archive:";

const FIELDS = [
  "constraints",
  "decisions",
  "openIssues",
  "nextActions",
] as const;
export type ArchiveField = (typeof FIELDS)[number];
const ACTIVE_FIELDS: readonly ArchiveField[] = [
  "decisions",
  "openIssues",
  "nextActions",
];
export interface Claim {
  text: string;
  refs: string[];
  status: "current" | "superseded" | "uncertain";
}
/** One saved chunk, as JSON text. A leaf holds claims; an index chunk (level >= 1) lists the chunks it rolled up. `previous` is the next older chunk. */
export interface ArchiveNode {
  kind: "briefArchive";
  field: ArchiveField;
  level: number;
  count: number;
  previous: string | null;
  claims?: Claim[];
  children?: { id: string; count: number; first: string }[];
}
const ArchiveNodeSchema = z.looseObject({
  kind: z.literal("briefArchive"),
  field: z.enum(FIELDS),
  level: z.number().int(),
  count: z.number().int(),
  previous: z.string().nullable(),
  claims: z
    .array(
      z.object({
        text: z.string(),
        refs: z.array(z.string()),
        status: z.enum(["current", "superseded", "uncertain"]),
      }),
    )
    .optional(),
  children: z
    .array(
      z.object({
        id: z.string(),
        count: z.number().int(),
        first: z.string(),
      }),
    )
    .optional(),
});

function parseArchiveNode(text: string): ArchiveNode {
  return ArchiveNodeSchema.parse(JSON.parse(text));
}

type ArchiveEvictions = { [Field in ArchiveField]: Claim[] };

export interface NewChunk {
  id: string;
  name: string;
  text: string;
  sources: string[];
}
export interface Bounded {
  brief: WorkingBrief;
  chunks: NewChunk[];
  evicted: number;
  /** Refs now reachable only through an archive: lets `keepsConstraints` accept the pointer. */
  reachable: Set<string>;
}

const clip = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, max - 1)}…` : s;
const head = (s: string, max: number) =>
  clip(s.replace(/\s+/g, " ").replace(/"/g, "'"), max);
const POINTER_RE =
  /^ARCHIVE (constraints|decisions|openIssues|nextActions)(?: \([^)]*\))?: (\d+) earlier/;
const FIRST_RE = /First: "([^"]*)"/;

/** The pointer claim of `field` in `brief`, when its text and its single archive ref say it is one. */
function pointerOf(brief: WorkingBrief, field: ArchiveField) {
  const at = brief[field].findIndex((t, i) => {
    const m = POINTER_RE.exec(t);
    return (
      !!m &&
      m[1] === field &&
      !!brief.evidence
        .find((e) => e.field === field && e.index === i)
        ?.refs.some((r) => r.startsWith(ARCHIVE_PREFIX))
    );
  });
  if (at < 0) return undefined;
  const text = brief[field][at],
    refs = brief.evidence.find(
      (e) => e.field === field && e.index === at,
    )!.refs;
  return {
    at,
    id: refs.find((r) => r.startsWith(ARCHIVE_PREFIX))!,
    count: Number(POINTER_RE.exec(text)![2]),
    first: FIRST_RE.exec(text)?.[1] ?? "",
  };
}
export const isArchivePointer = (brief: WorkingBrief, field: ArchiveField) =>
  pointerOf(brief, field) !== undefined;

function claimsOf(brief: WorkingBrief, field: ArchiveField): Claim[] {
  return brief[field].map((text, i) => {
    const e = brief.evidence.find((x) => x.field === field && x.index === i);
    return { text, refs: e ? [...e.refs] : [], status: e?.status ?? "current" };
  });
}
interface Parts {
  pointers: Partial<
    Record<
      ArchiveField,
      { id: string; count: number; first: string; text: string }
    >
  >;
  items: Record<ArchiveField, Claim[]>;
}
function assemble(
  base: WorkingBrief,
  parts: Parts,
  withPointers: boolean,
): WorkingBrief {
  const out: JsonObject = {};
  const evidence = base.evidence.filter((e) => e.field === "objective");
  for (const f of FIELDS) {
    const list: Claim[] = [];
    const p = parts.pointers[f];
    if (withPointers && p)
      list.push({ text: p.text, refs: [p.id], status: "current" });
    list.push(...parts.items[f]);
    out[f] = list.map((c) => c.text);
    list.forEach((c, index) => {
      if (c.refs.length)
        evidence.push({ field: f, index, refs: c.refs, status: c.status });
    });
  }
  return { ...base, ...out, evidence } satisfies WorkingBrief;
}
const notesSize = (b: WorkingBrief) => {
  const { archives: _a, ...n } = b;
  return JSON.stringify(n).length;
};
const claimSize = (c: Claim) =>
  JSON.stringify(c.text).length + JSON.stringify(c.refs).length + 40;
const sha = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

function pointerText(
  field: ArchiveField,
  count: number,
  first: string,
  latest: string,
  id: string,
) {
  const lead =
    field === "constraints"
      ? `ARCHIVE constraints (STILL BINDING, read before work they may touch): ${count} earlier`
      : `ARCHIVE ${field}: ${count} earlier`;
  // Heads shrink to fit the cap; the id is never cut.
  for (const h of [48, 32, 16, 0]) {
    const text = `${lead}, oldest first, in full with refs. First: "${head(first, h)}"; latest: "${head(latest, h)}". results.read({id:"${id}"}); each chunk names its previous.`;
    if (text.length <= POINTER_MAX_CHARS) return text;
  }
  return clip(`${lead}. results.read({id:"${id}"})`, POINTER_MAX_CHARS);
}

/** Add `claims` to the chunk chain of `field` ending at `headId`; returns the new head. Rolls FAN same-level chunks into one index chunk. */
function appendChain(
  field: ArchiveField,
  headId: string | null,
  claims: Claim[],
  read: (id: string) => ArchiveNode | undefined,
  out: NewChunk[],
): string {
  const local = new Map<string, ArchiveNode>();
  const get = (id: string) => local.get(id) ?? read(id);
  const put = (node: ArchiveNode, sources: string[]): string => {
    const text = JSON.stringify(node);
    const id = ARCHIVE_PREFIX + sha(text);
    out.push({
      id,
      name: `Archived earlier ${field} (${node.count}${node.level ? `, index level ${node.level}` : ""})`,
      text,
      sources: sources.slice(0, 100),
    });
    local.set(id, node);
    return id;
  };
  let top = put(
    {
      kind: "briefArchive",
      field,
      level: 0,
      count: claims.length,
      previous: headId,
      claims,
    },
    [...new Set(claims.flatMap((c) => c.refs))],
  );
  for (;;) {
    // The run of same-level chunks at the head of the chain.
    const run: { id: string; node: ArchiveNode }[] = [];
    const level = get(top)!.level;
    for (let id: string | null = top; id && run.length < ARCHIVE_FAN; ) {
      const node: ArchiveNode | undefined = get(id);
      if (!node || node.level !== level) break;
      run.push({ id, node });
      id = node.previous;
    }
    if (run.length < ARCHIVE_FAN) break;
    run.reverse();
    const first = (n: ArchiveNode) =>
      n.claims ? (n.claims[0]?.text ?? "") : (n.children?.[0]?.first ?? "");
    top = put(
      {
        kind: "briefArchive",
        field,
        level: level + 1,
        count: run.reduce((n, r) => n + r.node.count, 0),
        previous: run[0].node.previous,
        children: run.map((r) => ({
          id: r.id,
          count: r.node.count,
          first: head(first(r.node), 60),
        })),
      },
      run.map((r) => r.id),
    );
  }
  return top;
}
/** Every claim an archive holds, oldest first, read back through its chain and index chunks. `read` returns a chunk's JSON text. */
export function readArchive(
  headId: string,
  read: (id: string) => string | undefined,
): Claim[] {
  const out: Claim[][] = [];
  // A child of an index chunk is taken alone: its `previous` is its older sibling, which the index lists too.
  const expand = (id: string): void => {
    const text = read(id);
    if (text === undefined) return;
    const node = parseArchiveNode(text);
    if (node.claims) out.push(node.claims);
    else for (const c of node.children ?? []) expand(c.id);
  };
  const seen = new Set<string>(),
    chain: ArchiveNode[] = [];
  for (let cur: string | null = headId; cur && !seen.has(cur); ) {
    seen.add(cur);
    const text = read(cur);
    if (text === undefined) break;
    const node = parseArchiveNode(text);
    chain.push(node);
    cur = node.previous;
  }
  for (const node of chain.reverse()) {
    if (node.claims) out.push(node.claims);
    else for (const c of node.children ?? []) expand(c.id);
  }
  return out.flat();
}

/**
 * Bound `brief`: constraints to CONSTRAINT_BUDGET_CHARS and the other claims to ACTIVE_BUDGET_CHARS, moving the oldest claims (superseded first) into
 * archive chunks, in full with refs. Returns the brief itself (no chunks) when it already fits. Pure: the caller saves `chunks` before it records the brief.
 * `read` returns the JSON text of an existing chunk (needed to extend the chain); a chunk it cannot read just starts a new chain.
 */
export function boundBrief(
  brief: WorkingBrief,
  read: (id: string) => string | undefined = () => undefined,
): Bounded {
  const parts: Parts = {
    pointers: {},
    items: { constraints: [], decisions: [], openIssues: [], nextActions: [] },
  };
  for (const f of FIELDS) {
    const p = pointerOf(brief, f);
    const claims = claimsOf(brief, f);
    if (p) {
      const claim = claims[p.at];
      parts.pointers[f] = {
        id: p.id,
        count: p.count,
        first: p.first,
        text: claim.text,
      };
      claims.splice(p.at, 1);
    }
    parts.items[f] = claims;
  }
  const itemChars = (f: ArchiveField) =>
    parts.items[f].reduce((n, c) => n + claimSize(c), 0);
  const evictions: ArchiveEvictions = {
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: [],
  };
  const evictOne = (f: ArchiveField, at: number) => {
    evictions[f].push(parts.items[f].splice(at, 1)[0]);
  };
  // The oldest claim that can go: a superseded one anywhere first, else the oldest outside the protected newest `keep`.
  const oldest = (f: ArchiveField, keep: number) => {
    const list = parts.items[f];
    const sup = list.findIndex((c) => c.status === "superseded");
    if (sup >= 0) return sup;
    return list.length > keep ? 0 : -1;
  };
  // Constraints first: they have their own budget.
  if (itemChars("constraints") > CONSTRAINT_BUDGET_CHARS)
    while (
      itemChars("constraints") > CONSTRAINT_LOW_WATER_CHARS &&
      parts.items.constraints.length
    )
      evictOne("constraints", oldest("constraints", 0));
  // Entry counts: a reply may carry more entries than a field may hold; they are bounded here, before the size check.
  for (const f of FIELDS)
    if (parts.items[f].length > ENTRY_BUDGET)
      while (parts.items[f].length > ENTRY_LOW_WATER) evictOne(f, oldest(f, 0));
  const active = () => notesSize(assemble(brief, parts, false));
  if (active() > ACTIVE_BUDGET_CHARS) {
    for (const keep of [RECENT_PROTECTED, 0]) {
      while (active() > ACTIVE_LOW_WATER_CHARS) {
        // The field holding the most (unfinished work counts half: it is evicted last), then its oldest claim.
        let best: ArchiveField | undefined,
          bestScore = -1;
        for (const f of ACTIVE_FIELDS) {
          if (oldest(f, keep) < 0) continue;
          const score = itemChars(f) * (f === "decisions" ? 1 : 0.5);
          if (score > bestScore) {
            best = f;
            bestScore = score;
          }
        }
        if (!best) break;
        evictOne(best, oldest(best, keep));
      }
      if (active() <= ACTIVE_LOW_WATER_CHARS) break;
    }
  }
  const reachable = new Set<string>();
  const chunks: NewChunk[] = [];
  let evicted = 0;
  for (const f of FIELDS) {
    const gone = evictions[f];
    if (!gone.length) continue;
    const old = parts.pointers[f];
    const readNode = (id: string) => {
      const t = read(id);
      return t === undefined ? undefined : parseArchiveNode(t);
    };
    // A chain that cannot be read back (a chunk missing) is not extended: the old pointer stays reachable as the new chunk's `previous` only when readable.
    const headId = appendChain(
      f,
      old && read(old.id) !== undefined ? old.id : null,
      gone,
      readNode,
      chunks,
    );
    const keepsOld = old && read(old.id) !== undefined;
    const total = (keepsOld ? old.count : 0) + gone.length;
    parts.pointers[f] = {
      id: headId,
      count: total,
      first: keepsOld && old.first ? old.first : gone[0].text,
      text: pointerText(
        f,
        total,
        keepsOld && old.first ? old.first : gone[0].text,
        gone[gone.length - 1].text,
        headId,
      ),
    };
    for (const c of gone) for (const r of c.refs) reachable.add(r);
    if (old) reachable.add(old.id);
    evicted += gone.length;
  }
  if (!evicted) return { brief, chunks: [], evicted: 0, reachable };
  return { brief: assemble(brief, parts, true), chunks, evicted, reachable };
}
