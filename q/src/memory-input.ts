// Memory-only views; original turns and safety receipts stay in the durable audit.

import type {
  AgentEvent,
  BlockResult,
  ContentBlock,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";
import { forkReadFields } from "./fork-read-output.ts";
import { isObjectValue, isString } from "./runtime-value.ts";
import type { MemorySources, WorkingBrief } from "./turn-memory.ts";

/** Labels belong to retrieval, not every model request. */
export function workingNotes(brief: WorkingBrief | null) {
  if (!brief) return null;
  const notes: Omit<WorkingBrief, "archives"> & {
    archives?: WorkingBrief["archives"];
  } = { ...brief };
  delete notes.archives;
  return notes;
}
/** Supply only this batch and evidence carried forward, never the global saved catalog. */
export function batchSources(
  all: MemorySources,
  ids: Set<string>,
  previous: WorkingBrief | null,
  activeRef?: string,
): MemorySources {
  const turns = all.turns.filter((t) => ids.has(t.id));
  const allowed = new Set(all.refs);
  const refs = [
    ...new Set([
      ...turns.flatMap((t) => [t.id, ...t.artifacts]),
      ...(previous?.evidence.flatMap((e) => e.refs) ?? []),
      ...(activeRef ? [activeRef] : []),
    ]),
  ].filter((id) => allowed.has(id));
  return { turns, refs };
}
/** Preserve explicit coverage metadata even when it occurs after a bulky data array. */
function coverage(
  value: JsonValue | BlockResult | undefined,
  path = "",
  out: JsonObject = {},
) {
  if (!value || !isObjectValue(value) || Array.isArray(value)) return out;
  for (const [key, v] of Object.entries(value)) {
    const at = path ? `${path}.${key}` : key;
    if (
      /^(partial|complete|incomplete|truncated|hasMore|nextCursor|nextPageToken|coverage|isError|awaitingApproval|status|error)$/i.test(
        key,
      )
    )
      out[at] = v;
    else if (isObjectValue(v)) coverage(v, at, out);
    else if (key === "text" && isString(v)) {
      try {
        coverage(JSON.parse(v), at, out);
      } catch {
        /* Non-JSON text has no declared coverage. */
      }
    }
  }
  return out;
}
export function memoryBody(value: JsonValue | BlockResult | undefined) {
  const text = isString(value) ? value : JSON.stringify(value ?? null);
  let parsed = value;
  if (isString(value)) {
    try {
      parsed = JSON.parse(value);
    } catch {
      /* text is not JSON */
    }
  }
  return {
    preview: text.slice(0, 600),
    previewTruncated: text.length > 600,
    coverage: coverage(parsed),
  };
}
/** One terminal event per call; user corrections remain verbatim and turns retain their identity. */
export function memoryInput(events: readonly AgentEvent[]) {
  const latest = new Map<string, AgentEvent>();
  const retainedReads = forkReadFields(events);
  for (const e of events)
    if (e.payload.type === "toolCall") latest.set(e.payload.toolCallId, e);
  const rows = events.map((e) => {
    const p = e.payload;
    const turn = "turnId" in p ? `turn:${p.turnId}` : undefined;
    if (p.type === "echoCommand" && p.command.type === "prompt") {
      // Auto mode continuations are Q's own synthetic prompts, not user requests: summarize them as a short marker
      // so they never read as user preferences or goals and take almost no summary space.
      const auto =
        e.sender?.kind === "agent" &&
        p.command.content.some(
          (b) =>
            b.type === "text" && b.text.trimStart().startsWith("[Auto mode]"),
        );
      return [
        {
          turn: `turn:${p.command.turnId}`,
          role: e.sender?.kind,
          content: auto
            ? [
                {
                  type: "text",
                  text: "[Auto mode continuation: Q continued its own work on the pinned original user goal; not a user request]",
                },
              ]
            : p.command.content,
        },
      ];
    }
    if (p.type === "messageEnd")
      return [{ turn, role: "assistant", content: p.content }];
    if (p.type === "toolCall" && latest.get(p.toolCallId) === e)
      return [
        {
          turn,
          ref: p.toolCallId,
          tool: p.toolName,
          status: p.status,
          ...memoryBody(
            retainedReads.has(p.toolCallId)
              ? (p.output?.text ??
                  p.content
                    ?.map((block) => (block.type === "text" ? block.text : ""))
                    .join("") ??
                  p.output)
              : p.output,
          ),
        },
      ];
    if (p.type === "unblocked")
      return [
        {
          turn,
          ref: p.toolCallId,
          approvalOutcome: p.outcome,
          ...memoryBody(p.result),
        },
      ];
    if (p.type === "blocked")
      return [{ turn, ref: p.toolCallId, status: "awaiting approval" }];
    return [];
  });
  return rows.flat();
}
/** Cap on the active prompt shown to the summarizer; the original prompt is never altered or replaced. */
export const ACTIVE_PROMPT_MAX_CHARS = 2000;
/** Each later in-turn correction is kept to this many chars; together they never exceed `ACTIVE_CORRECTIONS_MAX_CHARS`. */
export const ACTIVE_CORRECTION_MAX_CHARS = 400;
export const ACTIVE_CORRECTIONS_MAX_CHARS = 800;
const textOf = (c: readonly ContentBlock[] | string | null | undefined) =>
  (isString(c)
    ? c
    : Array.isArray(c)
      ? c
          .map((x) => (x?.type === "text" ? String(x.text ?? "") : ""))
          .filter(Boolean)
          .join("\n")
      : ""
  ).trim();
/**
 * The active turn's user request, bounded, for summarizer orientation only: the first prompt plus later user
 * corrections (steering) of the same turn, in order, within one cap. `ref` is the original turn reference that
 * indexTurns indexes, so the objective's evidence can cite the real prompt. Never stored, never replaces the original event.
 */
export function activeTurnPrompt(
  events: readonly AgentEvent[],
  turnId: string,
  max = ACTIVE_PROMPT_MAX_CHARS,
): { ref: string; text: string; truncated: boolean } | null {
  let first: string | undefined;
  const later: string[] = [];
  let truncated = false;
  for (const e of events) {
    const p = e.payload;
    if (p.type !== "echoCommand" || e.sender?.kind === "agent") continue;
    const cmd = p.command;
    if (
      (cmd.type !== "prompt" && cmd.type !== "steer") ||
      cmd.turnId !== turnId
    )
      continue;
    const text = textOf(cmd.content);
    if (!text) continue;
    if (first === undefined && cmd.type === "prompt") first = text;
    else if (first !== undefined) later.push(text);
  }
  if (first === undefined) return null;
  let corrections = "";
  for (const [i, t] of later.entries()) {
    const piece = `\n[Later correction ${i + 1}] ${t.length > ACTIVE_CORRECTION_MAX_CHARS ? t.slice(0, ACTIVE_CORRECTION_MAX_CHARS) : t}`;
    if (t.length > ACTIVE_CORRECTION_MAX_CHARS) truncated = true;
    if (corrections.length + piece.length > ACTIVE_CORRECTIONS_MAX_CHARS) {
      truncated = true;
      break;
    }
    corrections += piece;
  }
  const room = Math.max(0, max - corrections.length);
  if (first.length > room) truncated = true;
  return {
    ref: `turn:${turnId}`,
    text: first.slice(0, room) + corrections,
    truncated,
  };
}
