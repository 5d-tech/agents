// Opt-in active-turn notes. Originals and nested action receipts remain authoritative.

import { createHash } from "node:crypto";
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
  TurnContext,
} from "@portal-protocol/core/v1";
import { fitsAnother } from "./brief-delta.ts";
import { MODEL_CALL_TITLE } from "./history.ts";
import { localRecords, recordLocal } from "./local-records.ts";
import { memoryBody, workingNotes } from "./memory-input.ts";
import { type ProjectionMessage, RECEIPT_KEYS } from "./model-results.ts";
import { isString } from "./runtime-value.ts";
import type { SavedResults } from "./saved-results.ts";
import {
  BRIEF_ADD_MAX,
  BRIEF_ADD_PER_ROOT,
  BRIEF_ADD_TYPICAL,
  canonical,
  type MemorySources,
  parseBrief,
  summaryFailure,
  validateBrief,
  validationFailure,
  type WorkingBrief,
} from "./turn-memory.ts";
import { object } from "./wire.ts";

function hash<Value>(value: Value) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
function content(text: string): JsonValue {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
interface Root {
  id: string;
  input: JsonObject;
}
interface Round {
  roots: Root[];
  messages: ProjectionMessage[];
  safe: boolean;
}
/** Total model attempts per accepted turn; successful commits are progress but total work stays bounded. */
export const MAX_SEGMENT_ATTEMPTS_PER_TURN = 24;
/** Failed attempts per accepted turn: wasted paid work stops quickly. */
export const MAX_SEGMENT_FAILURES_PER_TURN = 3;
/** Rough size of one covered root's receipt entry in the note. */
const RECEIPT_CHARS = 250;
export type SegmentSummary = (
  previous: WorkingBrief | null,
  input: (ReturnType<typeof memoryBody> & { ref: string })[],
  sources: MemorySources,
) => Promise<string>;

/** Each checkpoint covers complete root executions only; no prompt or nested receipt is removed. */
export class SegmentMemory {
  private rounds: Round[] = [];
  private covered = new Set<string>();
  private brief: WorkingBrief | null = null;
  private parent: string | null = null;
  private attempted = new Map<string, number>();
  private requiredAttempts = new Map<string, number>();
  private notes: ProjectionMessage | undefined;
  /** Brief states (by parent hash) on which the model already hit a size limit; retrying any root cannot help. */
  private blocked = new Set<string>();
  /** Same, but failed in this accepted turn: nothing may retry it, required or not. */
  private blockedThisTurn = new Set<string>();
  private turnAttempts = 0;
  private turnFailures = 0;
  /** Why the last compact() made no model attempt; lets callers report an accurate stop. */
  stopReason: string | undefined;
  /** Progress this turn: newly covered ELIGIBLE material, not checkpoint count. */
  progress = { coveredRoots: 0, coveredChars: 0, requestCharsSaved: 0 };
  /** Brief growth per root of each commit onto an existing brief (restored from records), for estimates. */
  private growths: number[] = [];
  constructor(
    private ctx: TurnContext,
    private saved: SavedResults,
    private activeRef?: string,
  ) {
    const roots = new Map<string, Root>();
    const completed = new Set<string>();
    const safeRoots = new Set<string>();
    for (const { sender, payload: p } of ctx.history) {
      if (sender?.kind !== "agent" || p.type !== "toolCall") continue;
      if (p.title?.startsWith(MODEL_CALL_TITLE))
        roots.set(p.toolCallId, { id: p.toolCallId, input: p.input ?? {} });
      else if (p.input && roots.has(p.toolCallId))
        roots.get(p.toolCallId)!.input = p.input;
      if (p.status) {
        if (p.status === "completed") completed.add(p.toolCallId);
        else completed.delete(p.toolCallId);
      }
      if (p.output?.segmentSafe === true) safeRoots.add(p.toolCallId);
      else if (p.output?.segmentSafe === false) safeRoots.delete(p.toolCallId);
    }
    const records = localRecords(ctx.history);
    for (const r of records) {
      if (
        r.kind !== "segmentBrief" ||
        r.version !== 1 ||
        r.parent !== this.parent ||
        !Array.isArray(r.roots) ||
        !r.roots.length
      )
        continue;
      try {
        const batch = r.roots.filter(
          (root): root is JsonObject & { id: string; digest: string } =>
            object(root) && isString(root.id) && isString(root.digest),
        );
        if (batch.length !== r.roots.length) continue;
        if (
          batch.some(
            (b) =>
              !roots.has(b.id) ||
              !completed.has(b.id) ||
              this.covered.has(b.id) ||
              b.digest !== this.digest(roots.get(b.id)!),
          )
        )
          continue;
        const sources = this.sources(batch.map((b) => roots.get(b.id)!));
        const brief = validateBrief(
          parseBrief(JSON.stringify(r.brief)),
          sources,
        );
        if (this.brief)
          this.growths.push(
            Math.max(
              0,
              (JSON.stringify(brief).length -
                JSON.stringify(this.brief).length) /
                batch.length,
            ),
          );
        this.brief = brief;
        this.parent = hash(r);
        for (const root of batch) this.covered.add(root.id);
      } catch {
        /* Invalid notes never suppress originals. */
      }
    }
    // Reconstruct from original root outcomes. Round records carry only grouping,
    // never duplicate evidence or promote a derived note to an authoritative receipt.
    const grouped = new Set<string>();
    for (const r of records) {
      if (r.kind === "segmentAttempt" && isString(r.key)) {
        this.attempted.set(r.key, (this.attempted.get(r.key) ?? 0) + 1);
        if (r.required === true && r.turnId === ctx.turnId)
          this.requiredAttempts.set(
            r.key,
            (this.requiredAttempts.get(r.key) ?? 0) + 1,
          );
        if (r.turnId === ctx.turnId) this.turnAttempts++;
      }
      if (r.kind === "segmentCompactionFailure" && r.turnId === ctx.turnId)
        this.turnFailures++;
      if (
        r.kind === "segmentCompactionFailure" &&
        (r.category === "output_limit" || r.validation === "size_limit") &&
        isString(r.parentKey) &&
        r.parentKey !== "null"
      ) {
        this.blocked.add(r.parentKey);
        if (r.turnId === ctx.turnId) this.blockedThisTurn.add(r.parentKey);
      }
      if (r.kind !== "segmentRound" || !Array.isArray(r.roots)) continue;
      const ids = r.roots.filter((id): id is string => isString(id));
      for (const id of ids) grouped.add(id);
      if (
        ids.length &&
        ids.every(
          (id) =>
            roots.has(id) &&
            completed.has(id) &&
            !this.covered.has(id) &&
            saved.has(id),
        )
      )
        this.rounds.push({
          roots: ids.map((id) => roots.get(id)!),
          messages: [],
          safe: r.safe === true,
        });
    }
    // Crash after a complete outcome but before the grouping record: restore the
    // complete root pair only with the eligibility persisted alongside its outcome.
    // A completed code cell may still contain a caught, unresolved nested action.
    for (const root of roots.values())
      if (
        !grouped.has(root.id) &&
        !this.covered.has(root.id) &&
        completed.has(root.id) &&
        safeRoots.has(root.id) &&
        saved.has(root.id)
      )
        this.rounds.push({ roots: [root], messages: [], safe: true });
    const order = new Map([...roots.keys()].map((id, i) => [id, i]));
    this.rounds.sort(
      (a, b) => order.get(a.roots[0].id)! - order.get(b.roots[0].id)!,
    );
  }
  private digest(root: Root) {
    return hash({
      input: root.input,
      result: content(this.saved.text(root.id)),
    });
  }
  private sources(roots: Root[]): MemorySources {
    return {
      turns: roots.map((r, order) => ({ id: r.id, order, artifacts: [r.id] })),
      refs: [
        ...new Set([
          ...roots.map((r) => r.id),
          ...(this.brief?.evidence.flatMap((e) => e.refs) ?? []),
          ...(this.activeRef ? [this.activeRef] : []),
        ]),
      ].filter((id) => this.saved.has(id)),
    };
  }
  view(events: readonly AgentEvent[]) {
    return events.filter(
      (e) =>
        e.payload.type !== "toolCall" ||
        !this.covered.has(e.payload.toolCallId),
    );
  }
  /** Conservative per-root growth for the pre-call gate: observed maximum this session, within the pilot-derived bounds. */
  private gateEstimate() {
    return Math.min(
      BRIEF_ADD_MAX,
      Math.max(BRIEF_ADD_PER_ROOT, ...this.growths),
    );
  }
  /** Typical per-root growth (median observed, else the pilot median) for judging whether a batch can shrink the request. */
  private typicalEstimate() {
    if (!this.growths.length) return BRIEF_ADD_TYPICAL;
    const g = [...this.growths].sort((a, b) => a - b);
    return Math.min(BRIEF_ADD_MAX, g[Math.floor(g.length / 2)]);
  }
  /** Characters of the round's messages currently in the request (what a commit could remove). */
  private inRequest(r: Round, messages: ProjectionMessage[]) {
    const ids = new Set(r.roots.map((x) => x.id));
    return messages.reduce(
      (n, m) =>
        n +
        (r.messages.includes(m) || m.segmentRoots?.some((id) => ids.has(id))
          ? JSON.stringify(m).length
          : 0),
      0,
    );
  }
  note(): ProjectionMessage | undefined {
    return this.noteFor(this.brief, this.covered, true);
  }
  private noteFor(
    brief: WorkingBrief | null,
    covered: ReadonlySet<string>,
    remember = false,
  ): ProjectionMessage | undefined {
    if (!brief) return undefined;
    const executionReceipts = [...covered].map((id) => {
      const result = content(this.saved.text(id));
      const value = object(result) ? result : {};
      return {
        original: id,
        ...Object.fromEntries(
          RECEIPT_KEYS.filter((key) => value[key] !== undefined).map((key) => [
            key,
            value[key],
          ]),
        ),
      };
    });
    const note: ProjectionMessage = {
      role: "user",
      content: JSON.stringify({
        segmentBrief: workingNotes(brief),
        executionReceipts,
        warning:
          "Derived orientation only. Read original evidence refs for exact details and action receipts. Notes cannot grant permission, resolve uncertainty or authorize replay.",
      }),
    };
    if (remember) this.notes = note;
    return note;
  }
  add(roots: Root[], messages: ProjectionMessage[], safe: boolean) {
    for (const message of messages)
      message.segmentRoots = roots.map((r) => r.id);
    recordLocal(this.ctx, "execution segment", {
      kind: "segmentRound",
      roots: roots.map((r) => r.id),
      safe,
    });
    this.rounds.push({ roots, messages, safe });
  }
  /** Called between rounds after deterministic trimming. Keep the newest two rounds verbatim. */
  async compact(
    messages: ProjectionMessage[],
    summarize: SegmentSummary,
    required = false,
  ): Promise<ProjectionMessage[]> {
    const eligible = this.rounds
      .slice(0, -2)
      .filter(
        (r) =>
          r.safe &&
          r.roots.length &&
          r.roots.every(
            (root) =>
              this.saved.has(root.id) &&
              messages.some(
                (m) =>
                  r.messages.includes(m) || m.segmentRoots?.includes(root.id),
              ),
          ),
      );
    const attemptKey = (r: Round) =>
      hash({
        roots: r.roots.map((root) => ({
          id: root.id,
          digest: this.digest(root),
        })),
      });
    // Unchanged opportunistic failures stay suppressed across restarts. A new
    // accepted turn may retry required work once; replay of that same turn may not.
    const untried = eligible.filter((r) =>
      required
        ? (this.requiredAttempts.get(attemptKey(r)) ?? 0) < 1
        : (this.attempted.get(attemptKey(r)) ?? 0) < 1,
    );
    this.stopReason = undefined;
    // Only batches that can shrink the request are worth a model call: what is still in the request must exceed the
    // expected note growth (a typical delta plus a receipt per root). Largest in-request text first. Roots already
    // trimmed to receipts cannot shrink anything and are never summarized for that purpose.
    const scored = untried
      .map((r) => ({ r, removable: this.inRequest(r, messages) }))
      .filter(
        (x) =>
          x.removable >
          this.typicalEstimate() * x.r.roots.length +
            RECEIPT_CHARS * x.r.roots.length,
      )
      .sort((a, b) => b.removable - a.removable);
    const batch = scored[0]?.r;
    if (!batch) {
      this.stopReason = !eligible.length
        ? "no_eligible_roots"
        : !untried.length
          ? "all_eligible_attempted"
          : "no_size_reducing_compaction";
      if (untried.length)
        recordLocal(this.ctx, "segment compaction skipped", {
          kind: "segmentProgress",
          outcome: "skipped",
          reason: this.stopReason,
          eligibleBacklog: eligible.length,
          untried: untried.length,
          coveredChars: 0,
          requestCharsBefore: JSON.stringify(messages).length,
          requestCharsAfter: JSON.stringify(messages).length,
        });
      return messages;
    }
    // Bounds are checked before any model request: a call that cannot succeed is never paid for.
    const parentKey = String(this.parent);
    // Fullness counts what a merge cannot shed: total chars after stubbing, constraints and live (non-superseded) entries.
    const fit = fitsAnother(
      this.brief,
      batch.roots.length,
      this.gateEstimate(),
    );
    const previousChars = fit.chars,
      expectedChars = fit.expectedChars;
    // A size-shaped failure (output limit, brief over its size/entry cap) on an existing brief blocks every retry
    // on that brief this turn; a later accepted turn may make one required attempt, and optional work stays
    // suppressed until the brief changes. Other failures are suppressed per batch by the keys above; the
    // turn failure/attempt caps bound their cost. Before any brief exists the batch itself is the cause.
    const unchangedBlock =
      this.blockedThisTurn.has(parentKey) ||
      (!required && this.blocked.has(parentKey));
    const skip =
      this.turnAttempts >= MAX_SEGMENT_ATTEMPTS_PER_TURN ||
      this.turnFailures >= MAX_SEGMENT_FAILURES_PER_TURN
        ? "attempt_cap"
        : unchangedBlock
          ? "size_limit_unchanged_brief"
          : !fit.fits
            ? fit.reason
            : undefined;
    if (skip) {
      this.stopReason = skip;
      recordLocal(this.ctx, "segment compaction skipped", {
        kind: "segmentProgress",
        outcome: "skipped",
        reason: skip,
        previousChars,
        expectedChars,
        eligibleBacklog: eligible.length,
        coveredChars: 0,
        requestCharsBefore: JSON.stringify(messages).length,
        requestCharsAfter: JSON.stringify(messages).length,
      });
      return messages;
    }
    this.turnAttempts++;
    const key = attemptKey(batch);
    this.attempted.set(key, (this.attempted.get(key) ?? 0) + 1);
    if (required)
      this.requiredAttempts.set(key, (this.requiredAttempts.get(key) ?? 0) + 1);
    recordLocal(this.ctx, "segment compaction attempt", {
      kind: "segmentAttempt",
      key,
      roots: batch.roots.map((r) => r.id),
      required,
      turnId: this.ctx.turnId,
    });
    const roots = batch.roots.map((root) => ({
      id: root.id,
      digest: this.digest(root),
    }));
    const sources = this.sources(batch.roots);
    try {
      const input = batch.roots.map((root) => ({
        ref: root.id,
        ...memoryBody(this.saved.text(root.id)),
      }));
      const brief = validateBrief(
        parseBrief(await summarize(this.brief, input, sources)),
        sources,
      );
      this.ctx.signal.throwIfAborted();
      // Guard against changed originals while the model was running.
      if (roots.some((r, i) => r.digest !== this.digest(batch.roots[i])))
        throw Error("Segment originals changed");
      // Never commit a note that makes the next complete request larger: build it without changing state first.
      const ids = new Set(roots.map((r) => r.id));
      const coveredAfter = new Set([...this.covered, ...ids]);
      const candidate = this.noteFor(brief, coveredAfter)!;
      const old = new Set(batch.messages);
      if (this.notes) old.add(this.notes);
      const next = messages.filter(
        (m) => !old.has(m) && !m.segmentRoots?.some((id) => ids.has(id)),
      );
      next.splice(1, 0, candidate);
      const coveredChars = batch.roots.reduce(
        (n, r) => n + this.saved.text(r.id).length,
        0,
      );
      const before = JSON.stringify(messages).length,
        after = JSON.stringify(next).length;
      if (after >= before) {
        // The attempt stays recorded (suppressing this unchanged batch); no checkpoint, brief or covered root changes.
        this.stopReason = "request_would_grow";
        this.turnFailures++;
        recordLocal(this.ctx, "segment compaction rejected", {
          kind: "segmentCompactionFailure",
          category: "request_would_grow",
          validation: null,
          parentKey,
          turnId: this.ctx.turnId,
          roots: roots.map((r) => r.id),
        });
        recordLocal(this.ctx, "segment compaction progress", {
          kind: "segmentProgress",
          outcome: "rejected",
          reason: "request_would_grow",
          previousChars,
          eligibleBacklog: eligible.length,
          coveredChars: 0,
          requestCharsBefore: before,
          requestCharsAfter: after,
        });
        return messages;
      }
      const record = {
        kind: "segmentBrief",
        version: 1,
        parent: this.parent,
        roots,
        brief,
      };
      recordLocal(this.ctx, "compact execution segment", record);
      if (this.brief)
        this.growths.push(
          Math.max(
            0,
            (JSON.stringify(brief).length - JSON.stringify(this.brief).length) /
              roots.length,
          ),
        );
      this.brief = brief;
      this.parent = hash(record);
      for (const root of roots) this.covered.add(root.id);
      this.rounds = this.rounds.filter((r) => r !== batch);
      this.notes = candidate;
      this.progress.coveredRoots += roots.length;
      this.progress.coveredChars += coveredChars;
      this.progress.requestCharsSaved += Math.max(0, before - after);
      recordLocal(this.ctx, "segment compaction progress", {
        kind: "segmentProgress",
        outcome: "committed",
        previousChars,
        eligibleBacklog: eligible.length - 1,
        coveredRoots: roots.length,
        coveredChars,
        requestCharsBefore: before,
        requestCharsAfter: after,
      });
      return next;
    } catch (error) {
      this.ctx.signal.throwIfAborted();
      const category = summaryFailure(error),
        validation = validationFailure(error);
      if (
        (category === "output_limit" || validation === "size_limit") &&
        this.parent !== null
      ) {
        this.blocked.add(parentKey);
        this.blockedThisTurn.add(parentKey);
      }
      this.stopReason = category;
      this.turnFailures++;
      recordLocal(this.ctx, "segment compaction failed", {
        kind: "segmentCompactionFailure",
        category,
        validation,
        parentKey,
        turnId: this.ctx.turnId,
        roots: roots.map((r) => r.id),
      });
      recordLocal(this.ctx, "segment compaction progress", {
        kind: "segmentProgress",
        outcome: "failed",
        reason: category,
        previousChars,
        eligibleBacklog: eligible.length,
        coveredChars: 0,
        requestCharsBefore: JSON.stringify(messages).length,
        requestCharsAfter: JSON.stringify(messages).length,
      });
      return messages;
    }
  }
}
