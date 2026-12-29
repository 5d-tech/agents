// Model working memory is derived data. The full session audit remains authoritative and retrievable.

import { createHash } from "node:crypto";
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
  TurnContext,
} from "@portal-protocol/core/v1";
import { boundBrief, type NewChunk } from "./brief-archive.ts";
import { anyRepair, type RepairCounts } from "./brief-repair.ts";
import { type ResetInfo, resetBrief } from "./context-reset.ts";
import { forkReadFields } from "./fork-read-output.ts";
import { FORK_LOG_TITLE } from "./fork-session-log.ts";
import { forkSessionTurnIds } from "./fork-session-turns.ts";
import { LOCAL_TITLE, localRecords, recordLocal } from "./local-records.ts";
import { batchSources, memoryInput, workingNotes } from "./memory-input.ts";
import { isNumber, isObjectValue, isString } from "./runtime-value.ts";
import type { SavedResults } from "./saved-results.ts";
import { turnDigest } from "./turn-label.ts";
import { object } from "./wire.ts";

/** A delta longer than DELTA_MAX_CHARS: a fact about one batch, not about the brief; suppressed per batch only. */
export const DELTA_TOO_LONG_MESSAGE =
  "Compaction delta too long; original history retained";
/** A claim that is not a string, or one over 1,000 chars: noncompliant reply shape for one batch; suppressed per batch only. */
export const INVALID_CLAIM_MESSAGE =
  "Invalid claim shape; original history retained";
export { INVALID_CLAIM_MESSAGE as "SHAPE_MESSAGE" };
/** A summary whose result would make the next complete request larger is never committed. */
export const REQUEST_GROW_MESSAGE =
  "Compaction would grow the request; original history retained";
/** Completed-turn summaries re-emit the whole brief. Conservative growth per summarized turn before any is observed
 * (build-04/06 captures: median ~0.9k, max ~4k chars per summary), raised by growth observed in this chain, capped at TURN_ADD_MAX. */
export const TURN_ADD_PER_TURN = 2500;
export const TURN_ADD_MAX = 4500;
/** Budget, in 24,000-char piece units, for optional (overlap/window) completed-turn summaries per accepted turn; later turns continue the backlog.
 * The unit is deliberately the old piece size: synchronous requests now carry up to MEMORY_PIECE_CHARS, so this bound is conservative
 * (it may take fewer turns than a request could hold) and is not the size of any single request. */
export const MAX_TURN_SUMMARY_PIECES = 8;
/** Longest fragment one memory request summarizes. Pieces run one after another (each is written against the brief the previous one
 * produced), so every extra piece is a whole extra round trip before work starts: a 34k-char stage-1 backlog took 25-33 s as two
 * 24,000-char pieces and 11-15 s as one request (offline bench, Nov 30, 2026). */
export const MEMORY_PIECE_CHARS = 48000;
/** The previous piece size: used when the memory model's known context window is small, and after a MEMORY_PIECE_CHARS request is refused
 * as too large for the model's capacity (request bytes, not fragment chars: the fragment is JSON-encoded three times, so CJK or
 * quote/backslash-dense text can be several times its length) or its reply is too long for the output cap. */
export const MEMORY_PIECE_FALLBACK_CHARS = 24000;
/** A capacity refusal halves the piece down to this size and no further. */
export const MEMORY_PIECE_MIN_CHARS = 3000;
/** The pre-call refusal: this memory request does not fit the memory model's capacity. Nothing was sent. */
export const CAPACITY_MESSAGE =
  "Compaction request exceeds memory model capacity; original evidence retained";
export class MemoryCapacityError extends Error {
  constructor() {
    super(CAPACITY_MESSAGE);
    this.name = "MemoryCapacityError";
  }
}
/** Slack above BRIEF_TARGET_CHARS the pre-call fit check tolerates: the target is guidance to the model, the 12,000 cap is enforcement. */
export const TURN_TARGET_MARGIN = 2000;
/** Constraints are never consolidated away: size the model cannot shrink (constraints and their evidence). */
export function constraintChars(brief: WorkingBrief) {
  return JSON.stringify([
    brief.constraints,
    brief.evidence.filter((e) => e.field === "constraints"),
  ]).length;
}
/** Every previous constraint (not already superseded) keeps all its evidence refs in the new brief's constraints, merged or not.
 * `reachable`: refs the bounding step moved into an archive chunk (see brief-archive.ts). The constraint's text and refs are in that chunk in full and
 * the brief's "ARCHIVE constraints" pointer cites it, so a ref there counts as kept. A model reply that drops the pointer still fails: the pointer's own
 * ref is in `previous` and is in `reachable` only when the bounding step replaced the pointer itself. */
export function keepsConstraints(
  previous: WorkingBrief | null,
  next: WorkingBrief,
  reachable: ReadonlySet<string> = new Set(),
) {
  if (!previous) return true;
  const kept = new Set(
    next.evidence
      .filter((e) => e.field === "constraints")
      .flatMap((e) => e.refs),
  );
  return previous.evidence
    .filter((e) => e.field === "constraints" && e.status !== "superseded")
    .every((e) => e.refs.every((r) => kept.has(r) || reachable.has(r)));
}
const FALLBACK_NOTE_RE = /^NOTE \(no summary\): (\d+) earlier turns/;
/** Failed completed-turn summaries per accepted turn. */
export const MAX_TURN_SUMMARY_FAILURES_PER_TURN = 3;
/** The brief itself is too large (total chars or entries per field): retrying any root on the same brief cannot help. */
export const SIZE_LIMIT_MESSAGE =
  "Compaction brief exceeds size limit; original history retained";
/** A segment reply that is not a delta may be a full brief copied from a truncated parent view; never accepted. */
export const NOT_DELTA_MESSAGE =
  "Segment reply is not a delta; original history retained";
/** Entries allowed in each claim array. */
export const BRIEF_MAX_ENTRIES = 30;
/** Diagnostic codes are fixed strings: never persist provider bodies or user content. */
export function summaryFailure(cause: unknown, cancelled = false) {
  if (cancelled || (cause instanceof Error && cause.name === "AbortError"))
    return "cancelled";
  if (cause instanceof SyntaxError) return "malformed_json";
  const message = cause instanceof Error ? cause.message : "";
  if (message === "Compaction output limit") return "output_limit";
  if (message === "Compaction invalid response") return "invalid_response";
  if (message === CAPACITY_MESSAGE) return "memory_capacity";
  if (
    [
      "Invalid memory evidence reference",
      "Missing claim provenance",
      "Duplicate memory evidence",
      "Missing memory provenance",
      "Invalid archive label",
      "Missing archive labels",
      "Invalid archive ID",
      "Duplicate archive ID",
      "Invalid archive description",
      "Invalid archive terms",
    ].includes(message)
  )
    return "invalid_references";
  if (
    message === "Invalid compaction checkpoint; original history retained" ||
    message === SIZE_LIMIT_MESSAGE
  )
    return "invalid_checkpoint";
  if (message === NOT_DELTA_MESSAGE) return "invalid_response";
  if (message === REQUEST_GROW_MESSAGE) return "request_would_grow";
  if (message === DELTA_TOO_LONG_MESSAGE) return "delta_too_long";
  if (message === INVALID_CLAIM_MESSAGE) return "invalid_shape";
  return "transport_or_internal_error";
}

/** Only allowlisted validator messages are retained; arbitrary error text is private. */
export function validationFailure(cause: unknown): string | null {
  const reasons = new Map(
    Object.entries({
      "Invalid memory evidence reference": "invalid_evidence_reference",
      "Missing claim provenance": "missing_claim_provenance",
      "Duplicate memory evidence": "duplicate_evidence",
      "Missing memory provenance": "missing_provenance",
      "Invalid archive label": "invalid_archive_label",
      "Invalid archive ID": "invalid_archive_id",
      "Duplicate archive ID": "duplicate_archive_id",
      "Invalid archive description": "invalid_archive_description",
      "Invalid archive terms": "invalid_archive_terms",
      "Missing archive labels": "missing_archive_labels",
      "Invalid compaction checkpoint; original history retained":
        "invalid_shape_or_size",
      [SIZE_LIMIT_MESSAGE]: "size_limit",
      [INVALID_CLAIM_MESSAGE]: "invalid_claim_shape",
      [NOT_DELTA_MESSAGE]: "not_a_delta",
    }),
  );
  return cause instanceof Error ? (reasons.get(cause.message) ?? null) : null;
}

/** Hard cap on a derived brief's JSON, including evidence and archives. */
export const BRIEF_MAX_CHARS = 12000;
/** Memory-model output ceiling. Hidden reasoning shares it (a real 27.8k-char group used 5,148 of 6,000; production chats hit 6,000 four times
 * in four), and every capped request is a wasted 11-20 s round trip. The brief cap above is still the validator limit. */
export const MEMORY_OUTPUT_TOKENS = 8192; // its own ceiling, separate from limits.modelOutputTokens (the main model's per-reply cap); sent as min(this, the host's reported limit)
/** Largest re-emitted brief worth requesting: ~1.8 chars/token (captures: 1.6–2.1) of the output ceiling, never above the 12,000-char cap. */
export const TURN_BRIEF_OUTPUT_CHARS = Math.min(
  BRIEF_MAX_CHARS,
  Math.floor(MEMORY_OUTPUT_TOKENS * 1.8),
);
/** Target size handed to the model so it consolidates before the cap is reached. */
export const BRIEF_TARGET_CHARS = 8000;
/** Conservative per-root brief growth before any delta has been observed (pilot median ~1.2k, max ~3k). */
export const BRIEF_ADD_PER_ROOT = 1500;
/** Largest per-root growth the gate will assume, from the build-06 pilot (max observed delta growth ~3k chars). */
export const BRIEF_ADD_MAX = 3000;
/** Typical per-root growth (build-06 pilot median ~1.2k chars) used to judge whether a batch can shrink the request. */
export const BRIEF_ADD_TYPICAL = 1200;
export interface WorkingBrief extends JsonObject {
  objective: string;
  constraints: string[];
  decisions: string[];
  openIssues: string[];
  nextActions: string[];
  evidence: Evidence[];
  archives: ArchiveLabel[];
}
interface Evidence extends JsonObject {
  field: string;
  index: number;
  refs: string[];
  status: "current" | "superseded" | "uncertain";
}
interface ArchiveLabel extends JsonObject {
  id: string;
  label: string;
  terms: string[];
}
export interface MemorySources {
  turns: { id: string; order: number; artifacts: string[] }[];
  refs: string[];
}
/** A validator rejection that also says which claim or ref failed. `detail` goes back to the memory model only (one bounded retry);
 * it is never persisted, logged or shown: it can quote refs the model wrote. `message` is the allowlisted fixed string. */
export class MemoryValidationError extends Error {
  constructor(
    message: string,
    readonly detail: string,
  ) {
    super(message);
    this.name = "MemoryValidationError";
  }
}
const clip = (v: JsonValue | undefined) => {
  const s = isString(v) ? v : JSON.stringify(v);
  return (s ?? "undefined").slice(0, 60);
};
/** Longest correction text sent back to the model. */
export const VALIDATION_DETAIL_MAX_CHARS = 1200;
export interface ValidationProblem {
  message: string;
  detail: string;
}
/** Every way a brief fails validation, in validateBrief's order (its first entry is what validateBrief throws).
 * `archives:false` checks claims and evidence only, for a part of a multi-part summary before its last part. */
export function validationProblems(
  brief: WorkingBrief,
  sources: MemorySources,
  options: { archives?: boolean } = {},
): ValidationProblem[] {
  const out: ValidationProblem[] = [];
  const refs = new Set(sources.refs);
  if (!Array.isArray(brief.evidence) || !Array.isArray(brief.archives))
    return [
      {
        message: "Missing memory provenance",
        detail: "evidence and archives must both be arrays",
      },
    ];
  const count = (f: string) => {
    if (f === "objective") return 1;
    const claims = brief[f];
    return Array.isArray(claims) ? claims.length : 0;
  };
  const bad = (detail: string) =>
    out.push({ message: "Invalid memory evidence reference", detail });
  const seen = new Set<string>(),
    entered = new Set<string>();
  for (const e of brief.evidence) {
    if (!e || !["objective", ...fields].includes(e.field)) {
      bad(`evidence entry has unknown field ${clip(e?.field)}`);
      continue;
    }
    entered.add(`${e.field}:${e.index}`);
    const at = `${e.field}[${clip(e.index)}]`;
    if (
      !Number.isInteger(e.index) ||
      e.index < 0 ||
      e.index >= count(e.field)
    ) {
      bad(
        `evidence for ${at} points at a claim that does not exist: ${e.field} has ${count(e.field)} ${count(e.field) === 1 ? "entry" : "entries"} (valid indexes ${count(e.field) ? `0-${count(e.field) - 1}` : "none"})`,
      );
      continue;
    }
    if (!["current", "superseded", "uncertain"].includes(e.status)) {
      bad(
        `evidence for ${at} has status ${clip(e.status)}; use current, superseded or uncertain`,
      );
      continue;
    }
    if (!Array.isArray(e.refs) || !e.refs.length || e.refs.length > 12) {
      bad(`evidence for ${at} must list 1-12 refs`);
      continue;
    }
    const unknown = e.refs.filter((r) => !refs.has(r));
    if (unknown.length) {
      bad(
        `evidence for ${at} cites ref(s) that were not supplied: ${unknown.slice(0, 3).map(clip).join(", ")}`,
      );
      continue;
    }
    const key = `${e.field}:${e.index}`;
    if (seen.has(key)) {
      out.push({
        message: "Duplicate memory evidence",
        detail: `more than one evidence entry for ${at}`,
      });
      continue;
    }
    seen.add(key);
  }
  // A claim whose only evidence entry was already reported as invalid is not reported again as missing.
  for (const field of ["objective", ...fields])
    for (let i = 0; i < count(field); i++)
      if (!seen.has(`${field}:${i}`) && !entered.has(`${field}:${i}`))
        out.push({
          message: "Missing claim provenance",
          detail: `${field}[${i}] has no evidence entry`,
        });
  if (options.archives === false) return out;
  const labels = new Set<string>();
  for (const a of brief.archives) {
    if (!a || !sources.turns.some((t) => t.id === a.id)) {
      out.push({
        message: "Invalid archive ID",
        detail: `archive id ${clip(a?.id)} is not one of sources.turns`,
      });
      continue;
    }
    if (labels.has(a.id)) {
      out.push({
        message: "Duplicate archive ID",
        detail: `archive id ${clip(a.id)} appears twice`,
      });
      continue;
    }
    if (!isString(a.label) || !a.label.trim() || a.label.length > 120) {
      out.push({
        message: "Invalid archive description",
        detail: `archive ${clip(a.id)} needs a label of 1-120 characters`,
      });
      continue;
    }
    if (
      !Array.isArray(a.terms) ||
      a.terms.length > 8 ||
      a.terms.some((t) => !isString(t) || t.length > 48)
    ) {
      out.push({
        message: "Invalid archive terms",
        detail: `archive ${clip(a.id)} terms must be at most 8 strings of at most 48 characters`,
      });
      continue;
    }
    labels.add(a.id);
  }
  if (labels.size !== sources.turns.length)
    out.push({
      message: "Missing archive labels",
      detail: `archives must cover each sources.turns entry exactly once (${labels.size} of ${sources.turns.length} valid)`,
    });
  return out;
}
/** Validate model-written references separately from deterministic archive metadata. */
export function validateBrief(
  brief: WorkingBrief,
  sources: MemorySources,
): WorkingBrief {
  const problems = validationProblems(brief, sources);
  if (problems.length)
    throw new MemoryValidationError(
      problems[0].message,
      problems
        .map((p) => p.detail)
        .join("; ")
        .slice(0, VALIDATION_DETAIL_MAX_CHARS),
    );
  return brief;
}
const fields = [
  "constraints",
  "decisions",
  "openIssues",
  "nextActions",
] as const;
/**
 * Some memory models wrap their JSON in one markdown fence. Accept exactly that: the whole reply is a single fenced block
 * (optional `json` tag), nothing before or after, no further fence inside. Anything else is returned unchanged and fails to parse as before.
 */
export function unfence(text: string): string {
  const match = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(
    text.trim(),
  );
  return match && !match[1].includes("```") ? match[1].trim() : text;
}
/** Over the 12,000-char cap or 30 entries in a field. */
export function overCaps(value: JsonObject): boolean {
  return (
    fields.some(
      (key) =>
        Array.isArray(value[key]) && value[key].length > BRIEF_MAX_ENTRIES,
    ) || JSON.stringify(value).length > BRIEF_MAX_CHARS
  );
}
/** `bound`: the caller bounds the brief (brief-archive.ts) before enforcing the size and entry caps, so those two checks are left to it. */
export function parseBrief(text: string, bound = false): WorkingBrief {
  const value = JSON.parse(unfence(text));
  if (
    !value ||
    !isString(value.objective) ||
    value.objective.length > 1000 ||
    fields.some(
      (key) =>
        !Array.isArray(value[key]) ||
        value[key].some((v: JsonValue) => !isString(v) || v.length > 1000),
    )
  )
    throw Error(INVALID_CLAIM_MESSAGE);
  if (!bound && overCaps(value)) throw Error(SIZE_LIMIT_MESSAGE);
  return {
    objective: value.objective,
    constraints: value.constraints,
    decisions: value.decisions,
    openIssues: value.openIssues,
    nextActions: value.nextActions,
    evidence: value.evidence ?? [],
    archives: value.archives ?? [],
  };
}
function turnId(event: AgentEvent): string | undefined {
  const p = event.payload;
  return p.type === "echoCommand" && p.command.type === "prompt"
    ? p.command.turnId
    : "turnId" in p && isString(p.turnId)
      ? p.turnId
      : undefined;
}
/** Stable original-turn references, including prompts, results, approval receipts and attachments. */
export function indexTurns(
  allEvents: readonly AgentEvent[],
  saved: SavedResults,
) {
  // Session logs are saved results Q reads on demand; their records (written in Q's own turns too) never enter a summary.
  const logCards = new Set(
    allEvents.flatMap((e) =>
      e.payload.type === "toolCall" && e.payload.title === FORK_LOG_TITLE
        ? [e.payload.toolCallId]
        : [],
    ),
  );
  const events = logCards.size
    ? allEvents.filter(
        (e) =>
          !(
            e.payload.type === "toolCall" && logCards.has(e.payload.toolCallId)
          ),
      )
    : allEvents;
  const turns = new Map<string, AgentEvent[]>();
  // Fork test session commands call no model: their turns are never summarized or counted as eligible.
  const skipped = forkSessionTurnIds(events);
  for (const event of events) {
    const id = turnId(event);
    if (!id || id === "opening" || skipped.has(id)) continue;
    const entries = turns.get(id) ?? [];
    entries.push(event);
    turns.set(id, entries);
  }
  // Calls without output still have authoritative receipts that summaries may cite.
  const calls = new Map<string, AgentEvent[]>();
  for (const event of events) {
    const p = event.payload;
    if (p.type !== "toolCall" && p.type !== "blocked" && p.type !== "unblocked")
      continue;
    if (!p.toolCallId) continue;
    const entries = calls.get(p.toolCallId) ?? [];
    entries.push(event);
    calls.set(p.toolCallId, entries);
  }
  for (const [id, entries] of calls)
    if (!saved.has(id)) {
      saved.index(id, `Operation receipt ${id}`, () => JSON.stringify(entries));
      saved.describe(id, { provenance: "original operation receipt" });
    }
  for (const [id, entries] of turns) {
    saved.index(`turn:${id}`, `Conversation turn ${id}`, () =>
      JSON.stringify(entries),
    );
    saved.describe(`turn:${id}`, { provenance: "original turn" });
  }
  return turns;
}
/** `groups`: the caller commits a multi-turn backlog in groups of whole turns and splits a group itself when a reply hits the output cap,
 * so the summarizer must not re-split such a group internally (that would redo, and then discard, the pieces that worked).
 * `pieceChars`: after such a split, the largest fragment one request may carry (a single turn bigger than that is cut into pieces of it).
 * With `groups`, a reply that hits the output cap is thrown to the caller, never retried here. */
export type Summarize = (
  previous: WorkingBrief | null,
  events: readonly AgentEvent[],
  source: string,
  sources: MemorySources,
  options?: { groups?: boolean; pieceChars?: number },
) => Promise<string>;
/** Why the synchronous path skips new-turn summaries on a parent that already failed in two different turns (a fixed string). */
export const PARENT_FAILED_REPEATEDLY = "failed_parent_repeated";
/** Expected size of a memory reply per summarized turn, used to size a group so its reply fits the output cap before the call (estimates, not
 * measurements: a turn's reply holds an archive entry and a few claims with evidence, and grows with the work the turn did). The output cap
 * is shared with hidden reasoning (3.2-4.9k of 8,192 tokens at effort low in the real-model check), so the visible reply gets about 2.5k tokens (about 4,000 chars). */
export const TURN_REPLY_BASE_CHARS = 300;
export const TURN_REPLY_PER_CALL_CHARS = 60;
export const GROUP_REPLY_CHARS = 4000;
/** Smallest reply budget a split may reach (one turn is always allowed). */
export const GROUP_REPLY_MIN_CHARS = 600;
/** Distinct turns whose failures on the same parent brief stop further attempts on it until meaningful new work (3 turns or 16k chars,
 * the existing rule) arrives or the parent changes. */
export const MAX_FAILED_TURNS_PER_PARENT = 2;
/** What the harness measured about the request it is about to send: the serialized chars of the whole body (system prompt, tools, history,
 * notes), the share of the budget at which compaction starts, the budget itself, and the room the request must leave under that budget
 * (`compactHeadroom`: one batch of the turn's own growth, or on a known main-model window 120,000 chars, never starting below 60,000). With a known main-model
 * window the share is `triggerTokens` instead of `triggerChars`, and `reportedTokens` is the provider's prompt token count for this chat's
 * latest main-model request, when it reported one, with `reportedChars` the measured size of the request that produced that count
 * (`lastReportedInput`). */
export interface RequestMeasure {
  chars: number;
  triggerChars: number;
  maxChars: number;
  headroomChars: number;
  triggerTokens?: number | undefined;
  reportedTokens?: number | undefined;
  reportedChars?: number | undefined;
}
/** Tokens the token share compares: the reported count scaled by how much the request has grown or shrunk since that report (reported tokens x
 * current chars / the reported request's chars), so a large new prompt counts at once and a compacted history counts less. chars / 4 when
 * there is no report or the reported request's size is unknown or zero. Never more than the request's chars: a token is at least one char. */
export function requestTokens(r: RequestMeasure) {
  const scaled =
    r.reportedTokens === undefined ||
    !(r.reportedChars !== undefined && r.reportedChars > 0)
      ? Math.ceil(r.chars / 4)
      : (r.reportedTokens * r.chars) / r.reportedChars;
  return Math.min(scaled, r.chars);
}
/** Compact when the request has reached its share of the budget, or leaves less than `headroomChars` under the fit limit. The fit check stays
 * in chars, which the budget counts at one byte per token, so a request never overflows the window whatever the token share says, and on a
 * small window (128K, 200K) the headroom starts compaction before the token share and before the fit check would cut whole turns. */
export function requestNeedsCompaction(r: RequestMeasure) {
  const share =
    r.triggerTokens === undefined
      ? r.chars >= r.triggerChars
      : requestTokens(r) >= r.triggerTokens;
  return share || r.chars + r.headroomChars > r.maxChars;
}
/** The awaited (synchronous) path sends at most this many MEMORY REQUESTS (retries and pieces included), and starts no new group after SYNC_MAX_MS,
 * before the turn's main request. A chat with no usable brief (after an upgrade whose old brief records no longer verify, or a first long chat) has its
 * whole backlog pending: 23-28 sequential requests took 4-6 minutes for one turn (real-model run, Dec 3, 2026). The turns left over are not lost: they
 * stay in the request (cut by the projector like any older turn, or covered by the no-model pointer brief when even that cannot fit), stay findable by
 * topic (code-written labels, see `turnDigest`), and the next turn continues with the next groups, oldest first. Four requests cover the 11-turn
 * edit-heavy backlog the reply sizing was tuned for.
 * Why requests and not groups: the real c7 chat (Dec 3) committed ONE group of one large turn, sent as 8 sequential pieces: 8 requests, 93-99 s, with
 * the old 4-group bound never consulted (it was read only between groups, and the first group was always exempt). A group whose pieces would not fit
 * the allowance is first made to use larger pieces (up to MEMORY_PIECE_CHARS), and is not started at all when even that cannot fit. */
export const SYNC_MAX_REQUESTS = 4;
export const SYNC_MAX_MS = 30000;
export interface CompactOptions {
  signal?: AbortSignal;
  skipUnchanged?: boolean;
  request?: RequestMeasure;
  /** The full request, including exact fork reads, cannot fit without more room. */
  required?: boolean;
  /** Test hook: override SYNC_MAX_REQUESTS / SYNC_MAX_MS for the awaited path. */
  syncBound?: { requests?: number; ms?: number };
  /** Memory requests the caller has sent so far in this turn, retries and pieces included (a running total). Without it each committed group counts as one. */
  requestsUsed?: () => number;
  /** Takes (and resets) the counts of what code repaired in the replies since the last call: put on the progress record, never content. */
  takeRepairs?: () => RepairCounts;
}
/** Expected reply size of one turn: a base plus a share per tool call (see TURN_REPLY_BASE_CHARS). */
export function expectedReplyChars(events: readonly AgentEvent[]) {
  const calls = new Set(
    events.flatMap((e) =>
      e.payload.type === "toolCall" ? [e.payload.toolCallId] : [],
    ),
  ).size;
  return TURN_REPLY_BASE_CHARS + TURN_REPLY_PER_CALL_CHARS * calls;
}
/** ctx.history is a snapshot taken when the turn starts, so failures within one turn are tracked here as well as in records. */
const turnState = new WeakMap<
  object,
  { failures: number; sizeBlocked: Set<string>; failedParents: Set<string> }
>();
/** Start of the label code gives a turn it covered by a pointer only. */
const POINTER_LABEL = "Covered without a summary";
const MAX_META_LABEL = 200;
/** Catch up at the next request, including after a crash; preserve three most recent user prompts verbatim.
 * Each atomic audit record covers a batch of ended turns (a synchronous backlog is committed as several chained batches, oldest first).
 * Never commit a partial/invalid model summary.
 */
export function prepareCompaction(
  ctx: TurnContext,
  saved: SavedResults,
  activeRef?: string,
) {
  // Never let newly emitted work or steering alter a batch already being summarized.
  const snapshot = structuredClone(ctx.history);
  const turns = indexTurns(snapshot, saved);
  const readFields = forkReadFields(snapshot);
  const pointerCovered = new Set<string>();
  // Every older turn is findable by topic with results.list: a turn no summary has labelled yet gets a label and terms written by code. A model label
  // (`describe` below, once a summary or a pointer brief covers the turn) replaces it.
  for (const [id, entries] of turns) {
    const d = turnDigest(entries);
    saved.describe(`turn:${id}`, { label: d.label, terms: d.terms });
  }
  const internalIds = new Set(
    snapshot.flatMap((e) =>
      e.payload.type === "toolCall" &&
      e.payload.title === `${LOCAL_TITLE}compact completed turn`
        ? [e.payload.toolCallId]
        : [],
    ),
  );
  const visible = (events: readonly AgentEvent[]) =>
    events.filter(
      (e) =>
        e.payload.type !== "toolCall" || !internalIds.has(e.payload.toolCallId),
    );
  const prompts = snapshot
    .filter(
      (e) =>
        e.payload.type === "echoCommand" &&
        e.payload.command.type === "prompt" &&
        e.sender?.kind === "user",
    )
    .map((e) => turnId(e)!);
  const recent = new Set(prompts.slice(-3));
  const eligible = [...turns].filter(
    ([id, events]) =>
      !recent.has(id) && events.some((e) => e.payload.type === "turnEnd"),
  );
  let brief: WorkingBrief | null = null;
  const covered = new Set<string>();
  // Turns a user-confirmed context reset covers: unlike a summary, a reset also drops the three most recent prompts from the request.
  const resetCovered = new Set<string>();
  const shows = (id: string, cov: ReadonlySet<string>) =>
    !cov.has(id) || (recent.has(id) && !resetCovered.has(id));
  let parent: string | null = null;
  const growths: number[] = [];
  // Records are trusted only as derived notes; their contents never affect permission/retry decisions.
  const allSources: MemorySources = {
    turns: [...turns].map(([id, entries], order) => ({
      id: `turn:${id}`,
      order,
      artifacts: [
        ...new Set(
          entries.flatMap((e) =>
            e.payload.type === "toolCall" && saved.has(e.payload.toolCallId)
              ? [e.payload.toolCallId]
              : [],
          ),
        ),
      ],
    })),
    refs: saved.ids(),
  };
  // A pointer archive entry is kept tiny in the brief (every archive entry counts against the brief's size cap), but the turn it points at is described
  // for results.list with its own words, written by code: a turn no summary describes must still be reachable by topic.
  const describe = (labels: ArchiveLabel[]) => {
    for (const a of labels) {
      const meta = allSources.turns.find((t) => t.id === a.id)!;
      const pointer = a.label.startsWith(POINTER_LABEL);
      const d = pointer
        ? turnDigest(turns.get(a.id.slice(5)) ?? [])
        : undefined;
      saved.describe(a.id, {
        label: d ? `${a.label}. ${d.label}`.slice(0, MAX_META_LABEL) : a.label,
        terms: d ? d.terms : a.terms,
        order: meta.order,
        artifacts: meta.artifacts,
        provenance: "original turn",
      });
    }
  };
  for (const record of localRecords(snapshot)) {
    if (
      record.kind !== "workingBrief" ||
      (record.version !== 2 && record.version !== 3 && record.version !== 4) ||
      !Array.isArray(record.turns) ||
      record.parent !== parent
    )
      continue;
    const batch = record.turns.filter(
      (entry): entry is JsonObject & { id: string; digest: string } =>
        object(entry) && isString(entry.id) && isString(entry.digest),
    );
    if (batch.length !== record.turns.length) continue;
    // A consolidation record covers no turn: it only replaces the brief with a shrunk copy of its parent.
    if (!batch.length && record.consolidates !== true) continue;
    if (
      batch.some(
        (t) =>
          !turns.has(t.id) ||
          t.digest !==
            (record.version === 4
              ? stableDigest(turns.get(t.id)!)
              : digest(turns.get(t.id)!, record.version === 3)),
      )
    )
      continue;
    try {
      const sources = {
        ...allSources,
        turns: allSources.turns.filter((t) =>
          batch.some((b) => t.id === `turn:${b.id}`),
        ),
      };
      const next = validateBrief(
        parseBrief(JSON.stringify(record.brief)),
        sources,
      );
      if (brief && batch.length)
        growths.push(
          Math.max(
            0,
            (JSON.stringify(next).length - JSON.stringify(brief).length) /
              batch.length,
          ),
        );
      describe(next.archives);
      brief = next;
      if (record.reset) pointerCovered.clear();
      for (const t of batch) {
        covered.add(t.id);
        if (record.fallback) pointerCovered.add(t.id);
        if (
          record.reset ||
          (object(record.fallback) && record.fallback.includesRecent === true)
        )
          resetCovered.add(t.id);
      }
      parent = digestRecord(record);
    } catch {
      /* Invalid derived notes never remove originals. */
    }
  }
  // Failure memory survives restart: size failures block the unchanged brief; every failure counts against this turn's cap.
  const allFailures = localRecords(snapshot).filter(
    (r) => r.kind === "compactionFailure",
  );
  // Older chats may hold failures of the retired model consolidation request (phase "consolidate"); they never count against new-turn summaries.
  const failures = allFailures.filter((r) => r.phase !== "consolidate");
  const live = turnState.get(ctx) ?? {
    failures: 0,
    sizeBlocked: new Set<string>(),
    failedParents: new Set<string>(),
  };
  turnState.set(ctx, live);
  const turnFailures =
    failures.filter((r) => r.turnId === ctx.turnId).length + live.failures;
  const sizeBlocked = new Set(
    failures
      .filter(
        (r) =>
          (r.category === "output_limit" || r.validation === "size_limit") &&
          isString(r.parentKey) &&
          r.parentKey !== "null",
      )
      .map((r) => String(r.parentKey)),
  );
  const sizeBlockedThisTurn = new Set([
    ...failures
      .filter(
        (r) =>
          r.turnId === ctx.turnId &&
          (r.category === "output_limit" || r.validation === "size_limit") &&
          isString(r.parentKey) &&
          r.parentKey !== "null",
      )
      .map((r) => String(r.parentKey)),
    ...live.sizeBlocked,
  ]);
  const pending = eligible.filter(([id]) => !covered.has(id));
  const view = () => ({
    events: visible(
      snapshot.filter((event) => {
        const id = turnId(event) ?? "";
        if (shows(id, covered)) return true;
        if (!pointerCovered.has(id)) return false;
        const { payload } = event;
        if (payload.type === "toolCall")
          return readFields.has(payload.toolCallId);
        // The projector needs the end marker to keep the read's arguments in the archive.
        return (
          payload.type === "turnEnd" &&
          turns
            .get(id)
            ?.some(
              (e) =>
                e.payload.type === "toolCall" &&
                readFields.has(e.payload.toolCallId),
            )
        );
      }),
    ),
    brief,
    covered: covered.size,
  });
  /** The JSON text of an archive chunk, when this chat holds it. */
  const readChunk = (id: string) => {
    try {
      return saved.has(id) ? saved.text(id) : undefined;
    } catch {
      return undefined;
    }
  };
  /** Archive chunks are durable `briefArchive` records written before the brief record that points at them, so a restart rebuilds both. */
  const persistChunks = (chunks: readonly NewChunk[]) => {
    for (const c of chunks) {
      if (saved.has(c.id)) continue;
      recordLocal(ctx, "archive evicted notes", {
        kind: "briefArchive",
        id: c.id,
        name: c.name,
        text: c.text,
        sources: c.sources,
      });
      allSources.refs.push(c.id); // later groups of this turn may cite it (batchSources and validation read this list)
      saved.index(c.id, c.name, () => c.text);
      saved.describe(c.id, {
        provenance: "derived result: evicted working-note claims, in full",
        sources: c.sources,
      });
    }
  };
  let started = false;
  let attemptedSummary = false;
  return {
    canSummarize: () =>
      !attemptedSummary && pending.some(([id]) => !covered.has(id)),
    view: view(),
    /** The view as it is now (after a reset); `view` stays the snapshot taken when the plan was made, which the overlap rescue compares against. */
    current: view,
    /** A user-confirmed context reset: every ended earlier turn (the three most recent prompts included) becomes covered by a pointer brief built in code, with no model call. It is a normal chained record, so a restart rebuilds it. */
    commitReset(info: ResetInfo): CompactionCount {
      const batch = [...turns].filter(
        ([id, events]) =>
          !covered.has(id) && events.some((e) => e.payload.type === "turnEnd"),
      );
      if (!batch.length) return { covered: 0 };
      const ids = batch.map(([id]) => `turn:${id}`);
      const next = resetBrief(
        brief,
        allSources.turns.filter((t) => ids.includes(t.id)),
        info,
      );
      validateBrief(next, {
        ...allSources,
        turns: allSources.turns.filter((t) => ids.includes(t.id)),
      });
      const record = {
        kind: "workingBrief",
        version: 4,
        turns: batch.map(([id, entries]) => ({
          id,
          digest: stableDigest(entries),
        })),
        parent,
        reset: {
          plan: info.plan,
          checkpoint: info.checkpoint,
          proposalTurn: info.proposalTurn,
        },
        brief: next,
      };
      recordLocal(ctx, "compact completed turn", record);
      describe(next.archives);
      brief = next;
      pointerCovered.clear();
      for (const [id] of batch) {
        covered.add(id);
        resetCovered.add(id);
      }
      parent = digestRecord(record);
      return { covered: batch.length };
    },
    /**
     * No-model fallback: the request cannot fit even after every projector cut, and summarizing failed or the memory model is down. Code covers the oldest
     * uncovered ended turns with a pointer brief (the same kind as a context reset, built with no model call), so the turn can run. The previous brief is
     * kept whole (it is bounded); one NOTE claim says how many turns are covered by pointers only. Nothing is deleted: every turn stays retrievable as
     * `turn:<id>`. `includesRecent` also covers the three most recent user prompts (the second, last step). Records the fixed reason `request_over_budget`.
     */
    commitFallback(includesRecent: boolean): CompactionCount {
      const batch = [...turns].filter(
        ([id, events]) =>
          !covered.has(id) &&
          (includesRecent || !recent.has(id)) &&
          events.some((e) => e.payload.type === "turnEnd"),
      );
      if (!batch.length) return { covered: 0 };
      const ids = batch.map(([id]) => `turn:${id}`);
      const batchTurns = allSources.turns.filter((t) => ids.includes(t.id));
      const previousNote = brief?.nextActions
        .map((t, i) => ({ t, i }))
        .find((x) => FALLBACK_NOTE_RE.test(x.t));
      const total =
        batch.length +
        (previousNote ? Number(FALLBACK_NOTE_RE.exec(previousNote.t)![1]) : 0);
      const note = `NOTE (no summary): ${total} earlier turns are covered by pointers only, because summarizing was unavailable and the request was over budget. Their messages and results are intact: results.search, or results.read({id:"${ids[0]}"}) and later turns. Look there for user constraints before acting.`;
      const anchor = [ids[0], ids[ids.length - 1]].filter(
        (r, i, a) => a.indexOf(r) === i,
      );
      const base: WorkingBrief = brief ?? {
        objective: `Continue the conversation: ${total} earlier turns are covered by pointers only (see next actions).`,
        constraints: [],
        decisions: [],
        openIssues: [],
        nextActions: [],
        evidence: [
          {
            field: "objective",
            index: 0,
            refs: [ids[ids.length - 1]],
            status: "current",
          },
        ],
        archives: [],
      };
      const kept = base.nextActions.filter((_, i) => i !== previousNote?.i);
      const evidence = base.evidence
        .filter((e) => e.field !== "nextActions")
        .concat(
          base.nextActions.flatMap((_, i) => {
            if (i === previousNote?.i) return [];
            const e = base.evidence.find(
              (x) => x.field === "nextActions" && x.index === i,
            );
            return e
              ? [
                  {
                    ...e,
                    index: i - (previousNote && previousNote.i < i ? 1 : 0),
                  },
                ]
              : [];
          }),
          [
            {
              field: "nextActions",
              index: kept.length,
              refs: anchor,
              status: "current" as const,
            },
          ],
        );
      const withNote: WorkingBrief = {
        ...base,
        nextActions: [...kept, note],
        evidence,
        archives: batchTurns.map((t, index) => ({
          id: t.id,
          label: `${POINTER_LABEL}, turn ${index + 1} of ${batchTurns.length}`,
          terms: [],
        })),
      };
      const bounded = boundBrief(withNote, readChunk);
      const next = bounded.brief;
      if (!keepsConstraints(brief, next, bounded.reachable))
        return { covered: 0 };
      // The chunks the bounding just made are valid refs of this brief even though they are not saved yet.
      validateBrief(next, {
        turns: batchTurns,
        refs: [...allSources.refs, ...bounded.chunks.map((c) => c.id)],
      });
      persistChunks(bounded.chunks);
      const record = {
        kind: "workingBrief",
        version: 4,
        turns: batch.map(([id, entries]) => ({
          id,
          digest: stableDigest(entries),
        })),
        parent,
        fallback: { reason: "request_over_budget", includesRecent },
        brief: next,
      };
      recordLocal(ctx, "compact completed turn", record);
      recordLocal(ctx, "compaction fallback", {
        kind: "compactionFallback",
        reason: "request_over_budget",
        coveredTurns: batch.length,
        includesRecent,
        turnId: ctx.turnId,
      });
      describe(next.archives);
      brief = next;
      for (const [id] of batch) {
        covered.add(id);
        if (includesRecent) resetCovered.add(id);
        pointerCovered.add(id);
      }
      parent = digestRecord(record);
      return { covered: batch.length };
    },
    async compact(summarize: Summarize, options: CompactOptions = {}) {
      if (started && !(options.required && !attemptedSummary))
        throw Error("Compaction batch already started");
      started = true;
      // When to summarize. With a request measurement (the harness always passes one): only when the request about to be sent has reached a share of its
      // real budget, or would not fit with one batch of this turn's own growth; below the share the memory model is not called at all and the turn pays
      // nothing. Without one (direct callers), the older count rule: 3 pending turns or 16,000 chars.
      const refresh =
        options.required ||
        (options.request
          ? pending.length > 0 && requestNeedsCompaction(options.request)
          : pending.length >= 3 || JSON.stringify(pending).length >= 16000);
      // Optional work covers one whole ended turn. Oversized turns still use the
      // existing fragment path; never truncate originals to meet the deadline.
      // Total work per turn is bounded: take the longest prefix of the backlog that fits the piece budget (at least one turn).
      // Opportunistic (overlap/window: they pass a signal) work is bounded; the synchronous path covers its whole backlog,
      // as build 06 did, until validation or a real failure stops it. It now does so in committed groups of whole turns (below)
      // instead of one all-or-nothing summary: a hosted chat lost two valid pieces to a third that hit the output cap, every turn.
      const optional =
        options.skipUnchanged === true || options.signal !== undefined;
      // Window mode (skipUnchanged) only changes timing: it covers the same whole backlog as the awaited path. Build 08 took pending.slice(0,1),
      // so a one-turn summary replaced less than it cost and request_would_grow rejected it every time.
      const selected =
        options.skipUnchanged || !optional
          ? pending
          : (() => {
              let pieces = 0;
              const out: typeof pending = [];
              for (const item of pending) {
                const n = Math.max(
                  1,
                  Math.ceil(
                    JSON.stringify(memoryInput(visible(item[1]))).length /
                      24000,
                  ),
                );
                if (out.length && pieces + n > MAX_TURN_SUMMARY_PIECES) break;
                pieces += n;
                out.push(item);
              }
              return out;
            })();
      const batch = selected.map(([id, entries]) => ({
        id,
        digest: stableDigest(entries),
      }));
      const attemptKey = createHash("sha256")
        .update(JSON.stringify(canonical({ batch, parent })))
        .digest("hex");
      const attempts = localRecords(snapshot).filter(
        (r) => r.kind === "compactionAttempt",
      );
      const attempted = attempts.some((r) => r.key === attemptKey);
      const pendingChars = JSON.stringify(
        memoryInput(pending.flatMap(([, entries]) => visible(entries))),
      ).length;
      const previousAttempt = attempts.findLast(
        (r) =>
          r.parent === parent &&
          isNumber(r.pendingTurns) &&
          isNumber(r.pendingChars),
      );
      // A single newly eligible turn is not meaningful progress. Three new turns or
      // 16k of useful input allows another attempt; committed coverage resets the gate.
      const meaningful =
        previousAttempt &&
        (pending.length - Number(previousAttempt.pendingTurns) >= 3 ||
          pendingChars - Number(previousAttempt.pendingChars) >= 16000);
      const skip =
        options.skipUnchanged && (previousAttempt ? !meaningful : attempted);
      // Pre-call bounds: never pay for a call that cannot succeed. Optional work stays suppressed on an unchanged
      // brief after a size failure; a later accepted turn's required (synchronous) work may try once.
      // Evaluated before every request of this call (the brief, and so its size and constraints, changes as groups commit).
      const gateFor = (
        group: typeof pending,
        left: number,
        leftChars: number,
      ) => {
        const parentKey = String(parent);
        const previousChars = brief ? JSON.stringify(brief).length : 0;
        const growth =
          Math.min(TURN_ADD_MAX, Math.max(TURN_ADD_PER_TURN, ...growths)) *
          Math.min(group.length, 2);
        // Typical (median of this chain, else the pilot median ~1.2k: a delta only adds new claims) growth of ONE summary: the synchronous gate's estimate of new material.
        const typical = growths.length
          ? [...growths].sort((a, b) => a - b)[Math.floor(growths.length / 2)]
          : BRIEF_ADD_TYPICAL;
        // The summarizer is told to consolidate to the target, so a large previous brief is not by itself a reason to stop.
        const expectedChars = Math.min(
          previousChars + growth,
          BRIEF_TARGET_CHARS + TURN_TARGET_MARGIN,
        );
        // Optional work keeps the conservative bound. The synchronous path is never stricter than build 06: it skips a call only when
        // the constraints (which cannot shrink) plus one summary's typical new material cannot fit the 12,000-char validation cap.
        const unshrinkable = brief
          ? constraintChars(brief) +
            (optional ? growth : Math.min(typical, TURN_ADD_MAX))
          : 0;
        const unshrinkableLimit = optional
          ? TURN_BRIEF_OUTPUT_CHARS
          : BRIEF_MAX_CHARS;
        // After a synchronous request_would_grow on this brief, wait for meaningful new work (the existing rule) before paying again.
        const lastGrow = localRecords(snapshot).findLast(
          (r) =>
            r.kind === "compactionGrowRejected" &&
            r.parent === parent &&
            isNumber(r.pendingTurns) &&
            isNumber(r.pendingChars),
        );
        const growSuppressed =
          !!lastGrow &&
          !(
            left - Number(lastGrow.pendingTurns) >= 3 ||
            leftChars - Number(lastGrow.pendingChars) >= 16000
          );
        const bound =
          turnFailures >= MAX_TURN_SUMMARY_FAILURES_PER_TURN
            ? "failure_cap"
            : parent !== null &&
                repeatedFailure(
                  failures,
                  live.failedParents,
                  parentKey,
                  left,
                  leftChars,
                  ctx.turnId,
                )
              ? PARENT_FAILED_REPEATEDLY
              : parent !== null &&
                  (sizeBlockedThisTurn.has(parentKey) ||
                    (options.skipUnchanged && sizeBlocked.has(parentKey)))
                ? "size_limit_unchanged_brief"
                : growSuppressed
                  ? "request_would_grow_unchanged"
                  : previousChars > 0 && unshrinkable > unshrinkableLimit
                    ? "brief_full"
                    : undefined;
        return { bound, parentKey, previousChars, expectedChars };
      };
      // Synchronous work is committed in groups of WHOLE turns, oldest first, each as its own validated record that chains to the previous
      // one. A turn is the unit because a covered turn leaves the request, so a piece that cuts a turn in two cannot be committed. A group
      // that fails never discards the groups already committed; when it fails because the model's reply hit the output cap it is split
      // made smaller and retried, within MAX_TURN_SUMMARY_FAILURES_PER_TURN. Optional (overlap/window) work is one group, as before.
      const turnChars = new Map(
        pending.map(([id, entries]) => [
          id,
          JSON.stringify(memoryInput(visible(entries))).length + 1,
        ]),
      );
      const turnReply = new Map(
        pending.map(([id, entries]) => [
          id,
          expectedReplyChars(visible(entries)),
        ]),
      );
      // A group is bounded by what one request can read (limit chars) AND by what its reply can hold (replyLimit): edit-heavy turns carry few chars
      // but many claims, and a reply over the output cap is wasted (a hosted chat: the last two failures). At least one turn always goes.
      const takeGroup = (
        items: typeof pending,
        limit: number,
        replyLimit: number,
      ) => {
        let chars = 2,
          reply = 0;
        const out: typeof pending = [];
        for (const item of items) {
          const c = turnChars.get(item[0])!,
            r = turnReply.get(item[0])!;
          if (out.length && (chars + c > limit || reply + r > replyLimit))
            break;
          chars += c;
          reply += r;
          out.push(item);
        }
        return out;
      };
      const charsOf = (items: typeof pending) =>
        items.reduce((n, [id]) => n + turnChars.get(id)!, 2);
      const leftOver = (done: number) => {
        const rest = pending.filter(([id]) => !covered.has(id));
        return {
          turns: rest.length,
          chars: done
            ? JSON.stringify(
                memoryInput(rest.flatMap(([, entries]) => visible(entries))),
              ).length
            : pendingChars,
        };
      };
      // Bound: a brief over its budgets is bounded by code, with no model call (the real memory model could not shrink one: 0 of 5 requests reached 8,000
      // chars, 25-45 s each; real-model run, Dec 3, 2026). The oldest claims, constraints included, move in full into saved
      // archive chunks (brief-archive.ts), so nothing is clipped away. Free, so it does not wait for the budget share. Only the awaited (synchronous) path commits
      // it. A record that bounds a brief covers no turn; it carries no archive labels (the batch that wrote them already described them).
      if (!optional && brief) {
        const before = JSON.stringify(brief).length,
          left = leftOver(0);
        const bounded = boundBrief(brief, readChunk);
        if (bounded.evicted) {
          const next = { ...bounded.brief, archives: [] };
          if (keepsConstraints(brief, next, bounded.reachable)) {
            ctx.signal.throwIfAborted();
            persistChunks(bounded.chunks);
            const record = {
              kind: "workingBrief",
              version: 4,
              turns: [],
              consolidates: true,
              parent,
              brief: next,
            };
            recordLocal(ctx, "compact completed turn", record);
            brief = next;
            parent = digestRecord(record);
            recordLocal(ctx, "compaction progress", {
              kind: "compactionProgress",
              outcome: "committed",
              phase: "consolidate",
              turnId: ctx.turnId,
              coveredTurns: 0,
              previousChars: before,
              briefCharsAfter: JSON.stringify(next).length,
              archivedClaims: bounded.evicted,
              pendingTurns: left.turns,
            });
          }
        }
      }
      if (refresh && !skip) {
        attemptedSummary = true;
        const syncRequests = options.syncBound?.requests ?? SYNC_MAX_REQUESTS,
          syncMs = options.syncBound?.ms ?? SYNC_MAX_MS,
          startedAt = Date.now();
        let committedGroups = 0;
        const requestsAtStart = options.requestsUsed?.() ?? 0;
        const spent = () =>
          options.requestsUsed
            ? options.requestsUsed() - requestsAtStart
            : committedGroups;
        let remaining = selected,
          limit = learnedGroupChars(localRecords(snapshot), ctx.turnId),
          replyLimit = learnedReplyChars(localRecords(snapshot), ctx.turnId),
          failed = 0,
          done = 0;
        while (remaining.length) {
          const group = optional
            ? remaining
            : takeGroup(remaining, limit, replyLimit);
          const left = leftOver(done);
          // Piece size for this group: the learned limit, raised (never past MEMORY_PIECE_CHARS) so the group's pieces fit what is left of the request allowance.
          // A group that cannot fit even then is not started: its pieces are all-or-nothing, so a partial run would be paid for and thrown away.
          const allowance = syncRequests - spent();
          const base = Math.min(limit, MEMORY_PIECE_CHARS);
          const piece = Math.min(
            MEMORY_PIECE_CHARS,
            Math.max(base, Math.ceil(charsOf(group) / Math.max(1, allowance))),
          );
          const requestsNeeded = Math.max(1, Math.ceil(charsOf(group) / piece));
          if (
            !optional &&
            ((committedGroups > 0 && Date.now() - startedAt >= syncMs) ||
              allowance < 1 ||
              requestsNeeded > allowance)
          ) {
            recordLocal(ctx, "compaction bounded", {
              kind: "compactionProgress",
              outcome: "skipped",
              reason: "sync_bound",
              coveredTurns: done,
              pendingTurns: left.turns,
              pendingChars: left.chars,
              groups: committedGroups,
              requests: spent(),
              requestsNeeded,
              elapsedMs: Date.now() - startedAt,
            });
            break;
          }
          const gate = gateFor(group, left.turns, left.chars);
          const { parentKey, previousChars, expectedChars } = gate;
          if (gate.bound) {
            recordLocal(ctx, "compaction skipped", {
              kind: "compactionProgress",
              outcome: "skipped",
              reason: gate.bound,
              previousChars,
              expectedChars,
              pendingTurns: left.turns,
            });
            break;
          }
          options.signal?.throwIfAborted();
          if (options.skipUnchanged && !done)
            recordLocal(ctx, "compaction attempt", {
              kind: "compactionAttempt",
              key: attemptKey,
              parent,
              pendingTurns: pending.length,
              pendingChars,
              turns: batch.map((t) => t.id),
            });
          const sources = batchSources(
            allSources,
            new Set(group.map(([id]) => `turn:${id}`)),
            brief,
            activeRef,
          );
          try {
            const summed = validateBrief(
              parseBrief(
                await summarize(
                  brief,
                  group.flatMap(([, entries]) => visible(entries)),
                  sources.turns.map((t) => t.id).join(", "),
                  sources,
                  {
                    groups: !optional,
                    ...(!optional && piece < MEMORY_PIECE_CHARS
                      ? { pieceChars: piece }
                      : optional && limit < MEMORY_PIECE_CHARS
                        ? { pieceChars: limit }
                        : {}),
                  },
                ),
                true,
              ),
              sources,
            );
            // The delta path only appends, so the notes are bounded by code on every commit: the oldest claims move in full to archive chunks (never to the
            // model, which cannot count characters). A moved constraint stays binding through its pointer; a pointer the reply lost is a shape failure.
            const bounded = boundBrief(summed, readChunk);
            const next = bounded.brief;
            if (!keepsConstraints(brief, next, bounded.reachable))
              throw Error(INVALID_CLAIM_MESSAGE);
            // The size and entry caps apply to the bounded result: a reply that merged a turn into a brief near the cap is bounded first, not refused.
            if (overCaps(next)) throw Error(SIZE_LIMIT_MESSAGE);
            const shrunkFrom = bounded.evicted
              ? JSON.stringify(summed).length
              : undefined;
            ctx.signal.throwIfAborted();
            options.signal?.throwIfAborted();
            // Never commit a summary that makes the next complete request larger (events kept plus the note).
            // Measure what the model request carries. Custom scene records (q.answerProgress, q.summaryProgress, q.usage, q.cellUsage) never reach it, so their removal is no saving.
            const size = (b: WorkingBrief | null, cov: ReadonlySet<string>) =>
              JSON.stringify(
                visible(
                  snapshot.filter(
                    (e) =>
                      e.payload.type !== "custom" &&
                      shows(turnId(e) ?? "", cov),
                  ),
                ),
              ).length + JSON.stringify(workingNotes(b)).length;
            const requestBefore = size(brief, covered),
              requestAfter = size(
                next,
                new Set([...covered, ...group.map(([id]) => id)]),
              );
            if (requestAfter >= requestBefore) {
              recordLocal(ctx, "compaction progress", {
                kind: "compactionProgress",
                outcome: "rejected",
                reason: "request_would_grow",
                requestCharsBefore: requestBefore,
                requestCharsAfter: requestAfter,
                pendingTurns: left.turns,
              });
              recordLocal(ctx, "compaction grow rejected", {
                kind: "compactionGrowRejected",
                parent,
                pendingTurns: left.turns,
                pendingChars: left.chars,
              });
              throw Error(REQUEST_GROW_MESSAGE);
            }
            persistChunks(bounded.chunks);
            const record = {
              kind: "workingBrief",
              version: 4,
              turns: group.map(([id, entries]) => ({
                id,
                digest: stableDigest(entries),
              })),
              parent,
              brief: next,
            };
            recordLocal(ctx, "compact completed turn", record);
            // The chain continues from this record, exactly as a restart would rebuild it above.
            if (brief)
              growths.push(
                Math.max(
                  0,
                  (JSON.stringify(next).length - JSON.stringify(brief).length) /
                    group.length,
                ),
              );
            describe(next.archives);
            brief = next;
            for (const [id] of group) covered.add(id);
            parent = digestRecord(record);
            const repaired = options.takeRepairs?.();
            recordLocal(ctx, "compaction progress", {
              kind: "compactionProgress",
              outcome: "committed",
              turnId: ctx.turnId,
              coveredTurns: group.length,
              requestCharsBefore: requestBefore,
              requestCharsAfter: requestAfter,
              previousChars,
              pendingTurns: left.turns,
              briefCharsAfter: JSON.stringify(next).length,
              ...(shrunkFrom !== undefined && {
                shrunkFromChars: shrunkFrom,
                archivedClaims: bounded.evicted,
              }),
              ...(repaired &&
                anyRepair(repaired) && { repaired: { ...repaired } }),
            });
            remaining = remaining.slice(group.length);
            done += group.length;
            committedGroups++;
          } catch (error) {
            failed++;
            // A group whose reply hit the output cap is made smaller and retried, within the per-turn failure allowance: half its characters, so
            // several turns split by turns and a single turn is cut into pieces of that size. Later groups of this call keep the smaller size.
            const outputCap =
              error instanceof Error &&
              (error.message === "Compaction output limit" ||
                error.message === DELTA_TOO_LONG_MESSAGE);
            const half = Math.floor(Math.min(charsOf(group), limit) / 2); // a single turn is already cut into pieces of `limit`
            const groupReply = group.reduce(
                (n, [id]) => n + turnReply.get(id)!,
                0,
              ),
              halfReply = Math.max(
                GROUP_REPLY_MIN_CHARS,
                Math.floor(Math.min(groupReply, replyLimit) / 2),
              );
            if (
              outputCap &&
              !optional &&
              (group.length > 1 || half >= MEMORY_PIECE_MIN_CHARS) &&
              turnFailures + failed < MAX_TURN_SUMMARY_FAILURES_PER_TURN &&
              !ctx.signal.aborted
            ) {
              limit = half;
              replyLimit = halfReply;
              recordLocal(ctx, "compaction split", {
                kind: "compactionSplit",
                reason: summaryFailure(error),
                parentKey,
                turnId: ctx.turnId,
                turns: sources.turns.map((t) => t.id),
                groupChars: charsOf(group),
                nextGroupChars: limit,
                nextReplyChars: replyLimit,
              });
              continue;
            }
            // An aborted turn may no longer accept records; cancellation remains in its
            // authoritative turn outcome and request usage, never a fabricated checkpoint. Groups committed before this point stay committed.
            {
              const category = summaryFailure(error);
              live.failures++;
              live.failedParents.add(parentKey);
              if (
                parent !== null &&
                (category === "output_limit" ||
                  validationFailure(error) === "size_limit")
              )
                live.sizeBlocked.add(parentKey);
            }
            if (!ctx.signal.aborted)
              recordLocal(ctx, "compaction failed", {
                kind: "compactionFailure",
                category: summaryFailure(error),
                validation: validationFailure(error),
                parentKey,
                turnId: ctx.turnId,
                turns: sources.turns.map((t) => t.id),
                pendingTurns: left.turns,
                pendingChars: left.chars,
              });
            ctx.signal.throwIfAborted();
            break;
          }
        }
      }
      return view();
    },
  };
}
/** True when failures on this parent brief span MAX_FAILED_TURNS_PER_PARENT different turns (records plus this turn's own failures) and no
 * meaningful new work has arrived since the latest one (3 more pending turns or 16k more pending chars: the existing rule). A changed parent
 * is a different key, so a commit re-arms. A failure record without its pending counts (older chats) never re-arms by work alone. */
function repeatedFailure(
  records: readonly JsonObject[],
  liveParents: ReadonlySet<string>,
  parentKey: string,
  turnsLeft: number,
  charsLeft: number,
  currentTurn: string | undefined,
): boolean {
  const mine = records.filter((r) => r.parentKey === parentKey);
  const turnIds = new Set(mine.map((r) => r.turnId));
  if (liveParents.has(parentKey)) turnIds.add(currentTurn ?? "");
  if (turnIds.size < MAX_FAILED_TURNS_PER_PARENT) return false;
  const last = mine.findLast(
    (r) => isNumber(r.pendingTurns) && isNumber(r.pendingChars),
  );
  const rearmed =
    !!last &&
    (turnsLeft - Number(last.pendingTurns) >= 3 ||
      charsLeft - Number(last.pendingChars) >= 16000);
  return !rearmed;
}
/** Group size a turn starts at, derived from the persisted records (so it survives a restart): each output-cap split lowers it to the size it
 * split to; a later turn that committed with no split or failure of its own doubles it, up to MEMORY_PIECE_CHARS. The current turn's own
 * splits count (a second compaction in the turn keeps what the first learned); only earlier turns grow it back. */
export function learnedGroupChars(
  records: readonly JsonObject[],
  currentTurnId: string | undefined,
): number {
  const troubled = new Set(
    records
      .filter(
        (r) => r.kind === "compactionSplit" || r.kind === "compactionFailure",
      )
      .map((r) => r.turnId),
  );
  const grown = new Set<unknown>();
  let limit = MEMORY_PIECE_CHARS;
  for (const r of records) {
    if (r.kind === "compactionSplit" && isNumber(r.nextGroupChars))
      limit = Math.max(
        MEMORY_PIECE_MIN_CHARS,
        Math.min(MEMORY_PIECE_CHARS, r.nextGroupChars),
      );
    else if (
      r.kind === "compactionProgress" &&
      r.outcome === "committed" &&
      r.turnId !== undefined &&
      r.turnId !== currentTurnId &&
      !troubled.has(r.turnId) &&
      !grown.has(r.turnId)
    ) {
      grown.add(r.turnId);
      limit = Math.min(MEMORY_PIECE_CHARS, limit * 2);
    }
  }
  return limit;
}

/** Reply budget a turn starts at, learned like learnedGroupChars: a split lowers it, a later clean turn doubles it back up to GROUP_REPLY_CHARS. */
export function learnedReplyChars(
  records: readonly JsonObject[],
  currentTurnId: string | undefined,
): number {
  const troubled = new Set(
    records
      .filter(
        (r) => r.kind === "compactionSplit" || r.kind === "compactionFailure",
      )
      .map((r) => r.turnId),
  );
  const grown = new Set<unknown>();
  let limit = GROUP_REPLY_CHARS;
  for (const r of records) {
    if (r.kind === "compactionSplit" && isNumber(r.nextReplyChars))
      limit = Math.max(
        GROUP_REPLY_MIN_CHARS,
        Math.min(GROUP_REPLY_CHARS, r.nextReplyChars),
      );
    else if (
      r.kind === "compactionProgress" &&
      r.outcome === "committed" &&
      r.turnId !== undefined &&
      r.turnId !== currentTurnId &&
      !troubled.has(r.turnId) &&
      !grown.has(r.turnId)
    ) {
      grown.add(r.turnId);
      limit = Math.min(GROUP_REPLY_CHARS, limit * 2);
    }
  }
  return limit;
}

interface CompactionCount {
  covered: number;
}

/** Existing synchronous path, also used when older history must shrink before answering. */
export async function compactTurns(
  ctx: TurnContext,
  saved: SavedResults,
  summarize: Summarize,
) {
  return prepareCompaction(ctx, saved).compact(summarize);
}

// Durable stores may reorder JSON keys. Array order and every value remain significant.
type CanonicalJson =
  | string
  | number
  | boolean
  | null
  | undefined
  | CanonicalJson[]
  | {
      [key: string]: CanonicalJson;
    };

export function canonical<Value>(value: Value): Value | CanonicalJson {
  return Array.isArray(value)
    ? value.map(canonical)
    : value && isObjectValue(value)
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, canonical(v)]),
        )
      : value;
}
/**
 * What a turn's records vouch for, from the fields that survive a resume: the user's prompts, the assistant's messages, the calls (id and tool name) and
 * whether the turn ended. Not timestamps, sequence numbers, outputs, call statuses, scene (custom) events or approval payloads: a hosted chat's first
 * brief record stopped matching its turn after a resume (an approval turn; the exact changed event could not be recovered from the resumed log), and the
 * whole chain was dropped and summarized again. Outputs are not vouched for here because they stay authoritative in the original turn; a record whose
 * turn has another prompt, another answer or other calls still does not match.
 */
export function stableDigest(events: readonly AgentEvent[]) {
  const prompts: unknown[] = [],
    answers: unknown[] = [],
    calls = new Map<string, string>();
  let ended = false;
  for (const e of events) {
    const p = e.payload;
    if (p.type === "echoCommand" && p.command.type === "prompt")
      prompts.push(p.command.content);
    else if (p.type === "messageEnd") answers.push(p.content);
    else if (
      (p.type === "toolCall" ||
        p.type === "blocked" ||
        p.type === "unblocked") &&
      isString(p.toolCallId) &&
      p.toolCallId &&
      !calls.has(p.toolCallId)
    )
      calls.set(p.toolCallId, String(p.toolName ?? ""));
    else if (p.type === "turnEnd") ended = true;
  }
  return createHash("sha256")
    .update(
      JSON.stringify(
        canonical({
          prompts,
          answers,
          calls: [...calls].sort(([a], [b]) => a.localeCompare(b)),
          ended,
        }),
      ),
    )
    .digest("hex");
}
export function digest(events: readonly AgentEvent[], stable = true) {
  return createHash("sha256")
    .update(JSON.stringify(stable ? canonical(events) : events))
    .digest("hex");
}

function digestRecord(record: JsonObject): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        record.version === 3 || record.version === 4
          ? canonical([record.turns, record.parent, record.brief])
          : [record.turns, record.parent, record.brief],
      ),
    )
    .digest("hex");
}

/** A whole turn is committed only after every bounded fragment succeeds. */
export async function summarizePieces<Conversation>(
  previous: WorkingBrief | null,
  conversation: Conversation,
  summarize: (
    previous: WorkingBrief | null,
    fragment: string,
    part: number,
    parts: number,
  ) => Promise<string>,
) {
  const text = JSON.stringify(conversation);
  // The full re-emission fallback keeps 24,000-char pieces: every part re-emits the whole brief, so a larger piece buys no round trip here.
  const size = 24000;
  const parts = Math.max(1, Math.ceil(text.length / size));
  let brief = previous;
  for (let part = 0; part < parts; part++) {
    brief = parseBrief(
      await summarize(
        brief,
        text.slice(part * size, (part + 1) * size),
        part + 1,
        parts,
      ),
    );
  }
  return JSON.stringify(brief);
}
