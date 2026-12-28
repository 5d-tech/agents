// Auto mode: Q keeps starting turns on its own until the user's goal is done, blocked, or a guard stops it.
// The per-chat latch (on/off) and each run's progress are derived from this chat's durable log, so they survive
// page reloads and server restarts: `/auto` prompts, the scene toggle's `q.autoMode` echoes, and one local
// "auto mode" record per Auto turn (turn number, outcome, progress fingerprint).

import type {
  AgentEvent,
  JsonObject,
  JsonValue,
  TurnContext,
} from "@portal-protocol/core/v1";
import { recordLocal } from "./local-records.ts";
import { isBoolean, isNumber, isString } from "./runtime-value.ts";
import { object } from "./wire.ts";

export const AUTO_COMMAND = "q.autoMode";
export const AUTO_RECORD = "auto mode";
export const AUTO_DEFAULT_MAX_TURNS = 8;
export const AUTO_MIN_TURNS = 1;
export const AUTO_MAX_TURNS = 50;
/** Consecutive auto-continued turns without meaningful progress before Auto stops. */
export const AUTO_STALL_LIMIT = 2;
/** Marks the prompt Q sends itself to continue an Auto run. */
export const AUTO_CONTINUE_PREFIX = "[Auto mode]";

export type AutoReason =
  | "off"
  | "armed"
  | "running"
  | "complete"
  | "blocked"
  | "maxTurns"
  | "stalled"
  | "cancelled"
  | "error";

export interface AutoSceneState {
  version: 1;
  enabled: boolean;
  running: boolean;
  turn: number;
  maxTurns: number;
  reason: AutoReason;
  /** Auto turn number of each Auto turn still worth labelling in the scene. */
  turns: Record<string, number>;
}

export type AutoSlash =
  | { kind: "none" }
  | { kind: "on"; maxTurns?: number }
  | { kind: "off" }
  | { kind: "run"; prompt: string; maxTurns?: number };

export const clampMaxTurns = (n: number) =>
  Math.min(AUTO_MAX_TURNS, Math.max(AUTO_MIN_TURNS, Math.floor(n)));

/**
 * `/auto`, `/auto on`, `/auto off`, `/auto [--max-turns N] <prompt>`.
 * `/auto` must be the whole first word, so `/automatic` is an ordinary prompt.
 */
export function parseAutoSlash(text: string): AutoSlash {
  const trimmed = text.trim();
  const head = /^\/auto(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (!head) return { kind: "none" };
  let rest = (head[1] ?? "").trim();
  let maxTurns: number | undefined;
  const cap = /^--max-turns(?:\s*=\s*|\s+)(\d+)(?:\s+([\s\S]*))?$/i.exec(rest);
  if (cap) {
    maxTurns = clampMaxTurns(Number(cap[1]));
    rest = (cap[2] ?? "").trim();
  } else if (/^--max-turns\b/i.test(rest)) {
    // A malformed cap: drop the flag and its value, keep any prompt after it.
    rest = rest.replace(/^--max-turns\S*(?:\s+\S+)?\s*/i, "").trim();
  }
  if (!rest)
    return maxTurns === undefined ? { kind: "on" } : { kind: "on", maxTurns };
  if (maxTurns === undefined && /^on$/i.test(rest)) return { kind: "on" };
  if (maxTurns === undefined && /^off$/i.test(rest)) return { kind: "off" };
  return maxTurns === undefined
    ? { kind: "run", prompt: rest }
    : { kind: "run", prompt: rest, maxTurns };
}

export const promptTextOf = (
  content: readonly { type: string; text?: string }[],
) =>
  content
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("\n");

/** The prompt as the model and the scene should read it: without a leading `/auto` command. */
export function stripAutoSlash(text: string): string {
  const parsed = parseAutoSlash(text);
  if (parsed.kind === "run") return parsed.prompt;
  if (parsed.kind === "on") return "Turn Auto mode on for this chat.";
  if (parsed.kind === "off") return "Turn Auto mode off for this chat.";
  return text;
}

type PromptEvent = {
  turnId: string;
  sender: string;
  text: string;
  sequence: number;
};

function promptOf(event: AgentEvent): PromptEvent | undefined {
  const p = event.payload;
  if (p.type !== "echoCommand" || p.command.type !== "prompt") return undefined;
  if (p.command.turnId === "opening") return undefined;
  if (event.sender?.kind === "system") return undefined;
  return {
    turnId: p.command.turnId,
    sender: event.sender?.kind ?? "user",
    text: promptTextOf(p.command.content),
    sequence: event.sequence ?? 0,
  };
}

const AUTO_REASONS: readonly AutoReason[] = [
  "off",
  "armed",
  "running",
  "complete",
  "blocked",
  "maxTurns",
  "stalled",
  "cancelled",
  "error",
];
const readReason = (value: string): AutoReason =>
  AUTO_REASONS.find((reason) => reason === value) ?? "armed";

type TurnOrigin = { kind: "user" | "auto" | "other"; text: string };

/** Who started this turn: a user prompt, an Auto continuation, or something else (scene command). */
export function turnOrigin(
  history: readonly AgentEvent[],
  turnId: string,
): TurnOrigin {
  for (const event of history) {
    const prompt = promptOf(event);
    if (!prompt || prompt.turnId !== turnId) continue;
    if (prompt.sender === "agent")
      return {
        kind: prompt.text.trimStart().startsWith(AUTO_CONTINUE_PREFIX)
          ? "auto"
          : "other",
        text: prompt.text,
      };
    return { kind: "user", text: prompt.text };
  }
  return { kind: "other", text: "" };
}

interface RunState {
  active: boolean;
  turn: number;
  maxTurns: number;
  stalls: number;
  fingerprint?: string;
  reason: AutoReason;
  goal?: string;
  /** Latest goal checkpoint status seen in this run. */
  checkpoint?: string;
  /** The prompt was a status or summary question: it is answered in one turn and never chained. */
  informational?: boolean;
  turns: Record<string, number>;
}

export interface AutoSnapshot {
  enabled: boolean;
  run: RunState;
  /** Last explicit cap from `/auto --max-turns N`, used by later runs in this chat. */
  preferredMaxTurns?: number;
}

const freshRun = (maxTurns = AUTO_DEFAULT_MAX_TURNS): RunState => ({
  active: false,
  turn: 0,
  maxTurns,
  stalls: 0,
  reason: "armed",
  turns: {},
});

function readRecord(value: JsonObject, run: RunState) {
  if (isBoolean(value.active)) run.active = value.active;
  if (isNumber(value.turn)) run.turn = value.turn;
  if (isNumber(value.maxTurns)) run.maxTurns = clampMaxTurns(value.maxTurns);
  if (isNumber(value.stalls)) run.stalls = value.stalls;
  if (isString(value.fingerprint)) run.fingerprint = value.fingerprint;
  if (isString(value.reason)) run.reason = readReason(value.reason);
  if (isString(value.goal)) run.goal = value.goal;
  if (isString(value.checkpoint)) run.checkpoint = value.checkpoint;
  if (isString(value.turnId) && isNumber(value.turn))
    run.turns[value.turnId] = value.turn;
}

/**
 * Replays the chat's log into the Auto latch and the latest run. `live` carries toggles that a scene call
 * accepted while a turn was running after that turn's history snapshot was taken.
 */
export function autoSnapshot(
  history: readonly AgentEvent[],
  live?: { enabled: boolean; afterSequence: number },
): AutoSnapshot {
  let enabled = false;
  let preferredMaxTurns: number | undefined;
  let run = freshRun();
  const localIds = new Map<string, boolean>();
  for (const event of history) {
    const p = event.payload;
    if (p.type === "echoCommand") {
      const cmd = p.command;
      if (cmd.type === "custom" && cmd.name === AUTO_COMMAND) {
        const data = cmd.data;
        if (object(data) && isBoolean(data.enabled)) {
          enabled = data.enabled;
          if (!enabled) {
            run.active = false;
            run.reason = "off";
          } else if (!run.active) run.reason = "armed";
        }
        continue;
      }
      const prompt = promptOf(event);
      if (!prompt || prompt.sender === "agent") continue;
      const slash = parseAutoSlash(prompt.text);
      if (slash.kind === "none") {
        if (enabled && isStatusQuestion(prompt.text)) {
          // "what have we accomplished" restarted a 3-turn read-only run in chat 8b100bb4: a status question starts no run.
          run = freshRun(preferredMaxTurns);
          run.informational = true;
        } else if (enabled) {
          run = freshRun(preferredMaxTurns);
          run.active = true;
          run.turn = 1;
          run.reason = "running";
          run.goal = prompt.text;
          run.turns[prompt.turnId] = 1;
        } else run.active = false;
        continue;
      }
      if (slash.kind === "off") {
        enabled = false;
        run.active = false;
        run.reason = "off";
        continue;
      }
      enabled = true;
      if (slash.maxTurns !== undefined) preferredMaxTurns = slash.maxTurns;
      if (slash.kind === "run") {
        run = freshRun(slash.maxTurns ?? preferredMaxTurns);
        run.active = true;
        run.turn = 1;
        run.reason = "running";
        run.goal = slash.prompt;
        run.turns[prompt.turnId] = 1;
      } else if (!run.active) run.reason = "armed";
      continue;
    }
    if (p.type !== "toolCall" || event.sender?.kind !== "agent") continue;
    if (p.title?.startsWith("Q local: ")) localIds.set(p.toolCallId, true);
    if (!localIds.has(p.toolCallId) || p.status !== "completed") continue;
    const record = p.output?.qLocal;
    if (!object(record) || record.kind !== "autoMode") continue;
    localIds.delete(p.toolCallId);
    readRecord(record, run);
  }
  // Turn observations use synthetic sequences near MAX_SAFE_INTEGER. Compare the live toggle
  // only with real log sequences, or a mid-turn toggle is ignored once the turn writes anything.
  const realLast = history.reduce(
    (n, e) =>
      (e.sequence ?? 0) < Number.MAX_SAFE_INTEGER - 2_000_000
        ? Math.max(n, e.sequence ?? 0)
        : n,
    0,
  );
  if (live && live.afterSequence >= realLast) {
    enabled = live.enabled;
    if (!enabled) {
      run.active = false;
      run.reason = "off";
    }
  }
  const snapshot: AutoSnapshot = { enabled, run };
  if (preferredMaxTurns !== undefined)
    snapshot.preferredMaxTurns = preferredMaxTurns;
  return snapshot;
}

export function sceneStateOf(snapshot: AutoSnapshot): AutoSceneState {
  const { enabled, run } = snapshot;
  const entries = Object.entries(run.turns).slice(-24);
  return {
    version: 1,
    enabled,
    running: enabled && run.active,
    turn: run.turn,
    maxTurns: run.maxTurns,
    reason: enabled ? run.reason : "off",
    turns: Object.fromEntries(entries),
  };
}

/** Checkpoints (`tasks.save`) written during one turn, latest revision per name. */
export function checkpointsInTurn(
  history: readonly AgentEvent[],
  turnId: string,
): { name: string; status: string; revision: number }[] {
  const latest = new Map<
    string,
    { name: string; status: string; revision: number }
  >();
  const ids = new Set<string>();
  for (const event of history) {
    const p = event.payload;
    if (p.type !== "toolCall" || event.sender?.kind !== "agent") continue;
    if (p.title?.startsWith("Q local: ")) ids.add(p.toolCallId);
    if (!ids.has(p.toolCallId) || p.status !== "completed") continue;
    if (p.turnId !== turnId) continue;
    const r = p.output?.qLocal;
    if (!object(r) || r.kind !== "checkpoint" || !isString(r.name)) continue;
    latest.set(r.name, {
      name: r.name,
      status: isString(r.status) ? r.status : "active",
      revision: isNumber(r.revision) ? r.revision : 0,
    });
  }
  return [...latest.values()];
}

/** Imperative or continuation cues: a message with one is work, even when it also asks for status. */
const ACTION_START =
  /^(?:please\s+|ok(?:ay)?[,.]?\s+|now\s+|then\s+|and\s+)*(?:continue|keep|go|proceed|carry|resume|finish|fix|build|implement|add|make|create|write|update|edit|patch|change|run|test|deploy|publish|ship|start|try|do|use|remove|delete|refactor|rename|move|set|install|apply|commit|push|retry|redo|undo|revert|let'?s|fork|debug|investigate|check)\b/;
const ACTION_ANYWHERE =
  /\b(?:keep going|keep working|go ahead|carry on|continue|proceed|then (?:fix|build|finish|do|make|add|run|test|publish))\b/;
const STATUS_CLAUSE = [
  /^(?:status|progress|update|recap|summary|eta)(?:\s+(?:update|report|check|so far|please))?$/,
  /^(?:what|which)\b.*\b(?:accomplish(?:ed)?|done|did|do so far|changed?|finished|achieved|completed|status|progress|left|remaining|so far|fixed|edited|modified|built|working on)\b/,
  /^where\s+(?:are|were|do|did)\s+(?:we|you|things|it)\b/,
  /^how(?:'s|\s+is|\s+are|\s+far|\s+much)\b.*\b(?:going|progress|along|far|left|done)\b/,
  /^(?:summari[sz]e|recap|remind me|tell me|give me (?:a |an |the )?(?:summary|recap|status|update|rundown))\b/,
  /^(?:can|could|would)\s+you\s+(?:summari[sz]e|recap|remind me|tell me|give me (?:a |an |the )?(?:summary|recap|status|update|rundown))\b/,
  /^(?:did|have|has)\s+(?:you|we|it)\b.*\b(?:finish(?:ed)?|done|fix(?:ed)?|change[d]?|complete[d]?|buil[dt]|work(?:ed|ing)?|pass(?:ed)?)\b/,
  /^(?:is|are)\s+(?:it|that|this|we|you|everything)\s+(?:done|finished|working|fixed|complete|ready)\b/,
];
/** True when an action verb follows a comma or "and" inside a clause: "what did you change, and implement the rest" asks for work. */
function joinedAction(clause: string): boolean {
  for (const m of clause.matchAll(/(?:,|\band\b)\s*/g))
    if (ACTION_START.test(clause.slice(m.index + m[0].length))) return true;
  return false;
}
/**
 * A short message that only asks for status or a summary ("what have we accomplished", "status?", "where are we at?"). Auto answers it in
 * one turn instead of starting a run. Each sentence must be a status question and none may ask for work, so "status? then keep going" is work.
 */
export function isStatusQuestion(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[’‘]/g, "'");
  if (!t || t.length > 200 || ACTION_ANYWHERE.test(t)) return false;
  const clauses = t
    .split(/[?.!;\n]+/)
    .map((c) =>
      c.trim().replace(/^(?:so|ok(?:ay)?|hey|and|also|btw)[,]?\s+/, ""),
    )
    .filter(Boolean);
  return (
    clauses.length > 0 &&
    clauses.every(
      (c) =>
        !ACTION_START.test(c) &&
        !joinedAction(c) &&
        STATUS_CLAUSE.some((re) => re.test(c)),
    )
  );
}

/**
 * A lightweight fingerprint of real forward progress in this chat: what each checkpoint records as completed or decided and its status,
 * fork edits, fork reviews and tests, and session file versions. Reads, searches, results.save, q.state writes and checkpoint saves that only
 * move a cursor or reword pending steps do not change it: in chat 8b100bb4 they reset the stall guard for six read-only turns.
 */
export function progressFingerprint(history: readonly AgentEvent[]): string {
  const checkpoints = new Map<string, string>();
  let forkEdits = 0;
  let forkTests = 0;
  let fork = "";
  const files = new Map<string, string>();
  const ids = new Set<string>();
  for (const event of history) {
    const p = event.payload;
    if (p.type === "fileAdded") {
      files.set(p.path, p.sha256);
      continue;
    }
    if (p.type === "fileRemoved") {
      files.delete(p.path);
      continue;
    }
    if (p.type !== "toolCall" || event.sender?.kind !== "agent") continue;
    if (p.title?.startsWith("Q local: ")) ids.add(p.toolCallId);
    if (!ids.has(p.toolCallId) || p.status !== "completed") continue;
    const r = p.output?.qLocal;
    if (!object(r)) continue;
    if (r.kind === "checkpoint" && isString(r.name))
      checkpoints.set(
        r.name,
        JSON.stringify([
          r.status ?? "active",
          r.completed ?? [],
          r.decisions ?? [],
        ]),
      );
    else if (r.kind === "forkEdits") forkEdits++;
    else if (r.kind === "forkTest") forkTests++;
    else if (r.kind === "fork")
      // The fork's saved state: a patch saved, a review run or a publication changes it; a lookup does not write one.
      fork = JSON.stringify([
        r.status ?? null,
        object(r.pending) ? (r.pending.sha256 ?? null) : null,
        object(r.review) ? (r.review.id ?? null) : null,
      ]);
  }
  return JSON.stringify([
    [...checkpoints.entries()].sort(),
    forkEdits,
    forkTests,
    fork,
    [...files.entries()].sort(),
  ]);
}

export type AutoDecision =
  | { next: true; turn: number; stalls: number; fingerprint: string }
  | { next: false; reason: AutoReason; stalls: number; fingerprint: string };

/** Decide after an Auto turn ends whether Q starts the next turn itself. */
export function decideAuto(input: {
  enabled: boolean;
  active: boolean;
  turn: number;
  maxTurns: number;
  stalls: number;
  previousFingerprint?: string;
  fingerprint: string;
  outcome: "clean" | "roundLimit" | "cancelled" | "error";
  /** Latest status of each checkpoint written during this turn. */
  checkpoints: { status: string }[];
  /** An active goal checkpoint from an earlier turn of this run is still open. */
  carriedActive: boolean;
}): AutoDecision {
  const { fingerprint } = input;
  const stop = (reason: AutoReason, stalls = input.stalls): AutoDecision => ({
    next: false,
    reason,
    stalls,
    fingerprint,
  });
  if (input.outcome === "cancelled") return stop("cancelled");
  if (!input.enabled) return stop("off");
  if (!input.active) return stop("armed");
  if (input.outcome === "error") return stop("error");
  if (input.checkpoints.some((c) => c.status === "complete"))
    return stop("complete");
  if (input.checkpoints.some((c) => c.status === "blocked"))
    return stop("blocked");
  const wroteActive = input.checkpoints.some((c) => c.status === "active");
  const pending =
    wroteActive ||
    input.outcome === "roundLimit" ||
    (input.carriedActive && input.checkpoints.length === 0);
  // Ended normally with no open goal checkpoint: a quick request finished in this turn.
  if (!pending) return stop("complete");
  if (input.turn >= input.maxTurns) return stop("maxTurns");
  // Only auto-continued turns (turn 2 onward) count toward the stall guard.
  let stalls = input.stalls;
  if (input.turn >= 2)
    stalls = input.previousFingerprint === fingerprint ? stalls + 1 : 0;
  if (stalls >= AUTO_STALL_LIMIT) return stop("stalled", stalls);
  return { next: true, turn: input.turn + 1, stalls, fingerprint };
}

/** Latest checkpoint per name, with the handoff fields the next Auto turn needs. */
export function latestCheckpointHandoff(
  history: readonly AgentEvent[],
): string | undefined {
  const latest = new Map<string, JsonObject>();
  const ids = new Set<string>();
  for (const event of history) {
    const p = event.payload;
    if (p.type !== "toolCall" || event.sender?.kind !== "agent") continue;
    if (p.title?.startsWith("Q local: ")) ids.add(p.toolCallId);
    if (!ids.has(p.toolCallId) || p.status !== "completed") continue;
    const r = p.output?.qLocal;
    if (!object(r) || r.kind !== "checkpoint" || !isString(r.name)) continue;
    latest.set(r.name, r);
  }
  const active = [...latest.values()].filter((r) => r.status === "active");
  const chosen = active.at(-1) ?? [...latest.values()].at(-1);
  if (!chosen || chosen.status !== "active") return undefined;
  const list = (value: JsonObject[string] | undefined) =>
    Array.isArray(value) ? value.filter(isString).slice(0, 12) : [];
  const block = {
    name: chosen.name,
    status: chosen.status,
    revision: chosen.revision,
    objective: chosen.objective,
    completed: list(chosen.completed),
    pending: list(chosen.pending),
    cursor: chosen.cursor ?? null,
  };
  return `Active tasks.save checkpoint for this Auto run (resume from it; do not re-read files or slices it already records, and do not dump large raw file JSON to stdout; continue at the next concrete edit or test):
<<<CHECKPOINT
${JSON.stringify(block)}
CHECKPOINT>>>`;
}

export function autoGuidance(turn: number, maxTurns: number, goal?: string) {
  return [
    `You are running in Auto mode (Turn ${turn} of ${maxTurns}).`,
    'Keep working toward the user\'s goal across turns without asking the user to reply "continue": when this turn ends with work left, Q starts the next turn on its own.',
    'Before this turn ends, especially when approaching the tool-round budget, save exact progress with tasks.save: completed steps, the next concrete action, and file/byte cursors (cursor), with status "active", so the next turn picks up immediately without re-reading the same files.',
    'Only mark the task "complete" when the user\'s goal is actually achieved, or "blocked" if you genuinely need a user decision or credential, or hit an unrecoverable blocker.',
    "If the request is a quick question you can answer fully in this turn, just answer it; do not create an active checkpoint for it.",
    "Before this turn ends, and always by the round-14 warning, record the handoff in tasks.save: exact file paths, the line/byte offsets already read, edits made, and the next concrete step (cursor); keep small cursors, lookup maps and path:line anchors in q.state, never file text. The next turn resumes from that checkpoint after compaction instead of re-reading files. Do not re-read files or slices already recorded in the checkpoint, and do not dump large raw file JSON to stdout; resume directly at the next concrete edit or test.",
    goal
      ? `Original user goal for this Auto run, verbatim and pinned (it overrides any paraphrase in working notes or checkpoints; keep every constraint in it):\n<<<GOAL\n${goal}\nGOAL>>>`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The round-14 warning while Auto mode is active: an explicit handoff contract. */
export const AUTO_HANDOFF_WARNING =
  'Two tool rounds remain before an answer-only final turn. Auto mode is on: before this turn ends, save the handoff with tasks.save (status "active" unless the goal is complete or blocked): exact file paths, the line/byte offsets already read, edits made, completed steps, and the next concrete step (cursor). Keep small cursors and path:line anchors in q.state, never file text. The next Auto turn resumes from that checkpoint after compaction instead of re-reading files. Then give a concise progress answer.';

/** Minimal synthetic continuation: the pinned goal and handoff rules are injected as Auto turn context. */
export function continuePrompt(turn: number, maxTurns: number) {
  return `${AUTO_CONTINUE_PREFIX} Continue (Turn ${turn} of ${maxTurns}).`;
}

/** The note after a run pauses. Auto itself stays on, so the note says the run paused and what a reply does, never "stopped". */
export function stopNote(reason: AutoReason, turn: number, maxTurns: number) {
  if (reason === "maxTurns")
    return `Auto paused after ${turn} of ${maxTurns} turns with the goal not finished. Reply to keep going, or turn Auto off.`;
  if (reason === "stalled")
    return `Auto paused after ${AUTO_STALL_LIMIT} turns with no edits or build progress. Reply to steer the next step, or turn Auto off.`;
  if (reason === "blocked")
    return "Auto paused: this needs your input before it can continue. Reply to continue, or turn Auto off.";
  return undefined;
}

/** Model history: show `/auto` prompts without the command, as the user meant them. */
export function stripAutoHistory(events: readonly AgentEvent[]): AgentEvent[] {
  return events.map((event) => {
    const p = event.payload;
    if (p.type !== "echoCommand" || p.command.type !== "prompt") return event;
    if (event.sender?.kind === "agent") return event;
    let changed = false;
    const content = p.command.content.map((block) => {
      if (changed || block.type !== "text") return block;
      const stripped = stripAutoSlash(block.text);
      if (stripped === block.text) return block;
      changed = true;
      return { ...block, text: stripped };
    });
    if (!changed) return event;
    return {
      ...event,
      payload: { ...p, command: { ...p.command, content } },
    };
  });
}

export function toggleFromScene(
  data: JsonValue | undefined,
): boolean | undefined {
  if (!object(data) || !isBoolean(data.enabled)) return undefined;
  return data.enabled;
}

/** The turn that was running when the scene queued this toggle, if the scene named one. */
export function afterTurnFromScene(
  data: JsonValue | undefined,
): string | undefined {
  if (!object(data) || !isString(data.afterTurnId) || !data.afterTurnId)
    return undefined;
  return data.afterTurnId;
}

/** The scene state as plain JSON data. */
function sceneStateJson(state: AutoSceneState): JsonValue {
  return {
    version: state.version,
    enabled: state.enabled,
    running: state.running,
    turn: state.turn,
    maxTurns: state.maxTurns,
    reason: state.reason,
    turns: { ...state.turns },
  };
}

// ---- Server-side controller: one per server process. ----

export interface AutoTurnReport {
  roundLimit: boolean;
}

type SceneEmitter = (
  sessionId: string,
  sceneId: string,
  name: string,
  data: JsonValue,
) => void;

interface LiveSession {
  toggle?: { enabled: boolean; afterSequence: number };
  timer?: ReturnType<typeof setTimeout>;
  pendingTurn?: number;
  report?: AutoTurnReport;
  /** Last finished prompt turn, so a queued toggle ON can continue unfinished work. */
  lastEnd?: {
    turnId: string;
    unfinished: boolean;
    nextTurn: number;
    maxTurns: number;
    goal?: string;
  };
  /** Toggle ON named a turn that had not ended yet. */
  resumeAfter?: string;
  /** Continuation started because Auto was turned on after that turn, while the run was not active. */
  adopt?: { turn: number; maxTurns: number; goal?: string };
}

export function currentSceneId(
  history: readonly AgentEvent[],
): string | undefined {
  const last = history.findLast(
    (e) => e.payload.type === "setScene" || e.payload.type === "removeScene",
  );
  return last?.payload.type === "setScene" ? last.payload.sceneId : undefined;
}

const lastSequence = (history: readonly AgentEvent[]) =>
  history.reduce((n, e) => Math.max(n, e.sequence ?? 0), 0);

export class AutoController {
  private sessions = new Map<string, LiveSession>();
  constructor(
    private host: {
      promptAsAgent(
        sessionId: string,
        content: { type: "text"; text: string }[],
      ): string | undefined;
      custom: SceneEmitter;
    },
    private options: { delayMs?: number; modelRounds: number },
  ) {}
  private live(sessionId: string) {
    let live = this.sessions.get(sessionId);
    if (!live) {
      live = {};
      this.sessions.set(sessionId, live);
    }
    return live;
  }
  snapshot(sessionId: string, history: readonly AgentEvent[]) {
    return autoSnapshot(history, this.live(sessionId).toggle);
  }
  private emit(
    sessionId: string,
    sceneId: string | undefined,
    state: AutoSceneState,
  ) {
    if (!sceneId) return;
    try {
      this.host.custom(sessionId, sceneId, AUTO_COMMAND, sceneStateJson(state));
    } catch {}
  }
  cancelPending(sessionId: string) {
    const live = this.live(sessionId);
    if (live.timer) clearTimeout(live.timer);
    live.timer = undefined;
    live.pendingTurn = undefined;
  }
  /** Scene toggle (`q.autoMode`, `{enabled}`), handled with no model call, even mid-turn. */
  toggle(
    sessionId: string,
    history: readonly AgentEvent[],
    sceneId: string | undefined,
    enabled: boolean,
    afterTurnId?: string,
  ) {
    const live = this.live(sessionId);
    live.toggle = { enabled, afterSequence: lastSequence(history) };
    if (!enabled) {
      live.resumeAfter = undefined;
      live.adopt = undefined;
      this.cancelPending(sessionId);
    }
    const snapshot = autoSnapshot(history, live.toggle);
    this.emit(
      sessionId,
      sceneId ?? currentSceneId(history),
      sceneStateOf(snapshot),
    );
    // Idle toggle ON has no afterTurnId and must not start a model call.
    if (enabled && afterTurnId)
      this.resumeUnfinished(sessionId, history, sceneId, afterTurnId);
  }
  private resumeUnfinished(
    sessionId: string,
    history: readonly AgentEvent[],
    sceneId: string | undefined,
    afterTurnId: string,
  ) {
    const live = this.live(sessionId);
    const ended = live.lastEnd;
    if (!ended || ended.turnId !== afterTurnId) {
      live.resumeAfter = afterTurnId;
      return;
    }
    live.resumeAfter = undefined;
    if (!ended.unfinished) return;
    if (live.pendingTurn !== undefined || live.timer) return;
    const snapshot = autoSnapshot(history, live.toggle);
    if (!snapshot.enabled) return;
    if (ended.nextTurn > ended.maxTurns) return;
    live.adopt = {
      turn: ended.nextTurn,
      maxTurns: ended.maxTurns,
      goal: ended.goal,
    };
    this.schedule(sessionId, history, sceneId, ended.nextTurn, ended.maxTurns);
  }
  private schedule(
    sessionId: string,
    history: readonly AgentEvent[],
    _sceneId: string | undefined,
    nextTurn: number,
    maxTurns: number,
  ) {
    const live = this.live(sessionId);
    live.pendingTurn = nextTurn;
    live.timer = setTimeout(() => {
      live.timer = undefined;
      if (live.pendingTurn !== nextTurn) return;
      live.pendingTurn = undefined;
      const now = this.snapshot(sessionId, history);
      const toggledOff = live.toggle?.enabled === false;
      if (!now.enabled || toggledOff) return;
      try {
        this.host.promptAsAgent(sessionId, [
          { type: "text", text: continuePrompt(nextTurn, maxTurns) },
        ]);
      } catch {}
    }, this.options.delayMs ?? 750);
  }
  /** Session load (restart or reload): tell the scene the durable Auto state. */
  onSessionLoaded(sessionId: string, history: readonly AgentEvent[]) {
    this.live(sessionId).toggle = undefined;
    this.emit(
      sessionId,
      currentSceneId(history),
      sceneStateOf(autoSnapshot(history)),
    );
  }
  /** Tell the scene which Auto turn is starting, before the model call. */
  announceTurn(
    ctx: Pick<TurnContext, "sessionId" | "turnId" | "history">,
    sceneId: string | undefined,
    turn: number,
  ) {
    const snapshot = this.snapshot(ctx.sessionId, ctx.history);
    if (!snapshot.enabled) return;
    const state = sceneStateOf(snapshot);
    state.running = true;
    state.turn = turn;
    state.turns = { ...state.turns, [ctx.turnId]: turn };
    this.emit(ctx.sessionId, sceneId, state);
  }
  report(sessionId: string, report: AutoTurnReport) {
    this.live(sessionId).report = report;
  }
  /**
   * Starts a prompt turn. Returns a reply when the prompt only switches Auto on or off
   * (no model call); otherwise undefined and the caller runs the turn.
   */
  beginTurn(
    ctx: TurnContext,
    sceneId: string | undefined,
  ): { reply: string } | undefined {
    const live = this.live(ctx.sessionId);
    const origin = turnOrigin(ctx.history, ctx.turnId);
    // Any new prompt ends a queued continuation: a user message starts fresh, and the continuation itself is now running.
    this.cancelPending(ctx.sessionId);
    live.report = undefined;
    if (origin.kind !== "user") return undefined;
    live.adopt = undefined;
    const slash = parseAutoSlash(origin.text);
    if (slash.kind !== "on" && slash.kind !== "off") return undefined;
    // The slash prompt's own echo is in history, so the snapshot already reflects it.
    if (slash.kind === "on" && slash.maxTurns !== undefined)
      recordLocal(ctx, AUTO_RECORD, {
        kind: "autoMode",
        maxTurns: slash.maxTurns,
      });
    const after = this.snapshot(ctx.sessionId, ctx.history);
    if (slash.kind === "on") live.toggle = undefined;
    this.emit(ctx.sessionId, sceneId, sceneStateOf(after));
    if (slash.kind === "off")
      return { reply: "Auto mode is off for this chat." };
    const cap =
      slash.maxTurns ?? after.preferredMaxTurns ?? AUTO_DEFAULT_MAX_TURNS;
    return {
      reply: `Auto mode is on for this chat and stays on until you turn it off. Send a request and I'll keep working across turns until it's done (up to ${cap} turns per request).`,
    };
  }
  /** Whether this turn runs under an active Auto run, with its guidance. */
  guidanceFor(ctx: Pick<TurnContext, "sessionId" | "turnId" | "history">) {
    const origin = turnOrigin(ctx.history, ctx.turnId);
    if (origin.kind === "other") return undefined;
    if (origin.kind === "user") {
      const slash = parseAutoSlash(origin.text);
      if (slash.kind === "on" || slash.kind === "off") return undefined;
    }
    const snapshot = this.snapshot(ctx.sessionId, ctx.history);
    const adopt = this.live(ctx.sessionId).adopt;
    if (
      origin.kind === "auto" &&
      snapshot.enabled &&
      !snapshot.run.active &&
      adopt
    ) {
      const handoff = latestCheckpointHandoff(ctx.history);
      return {
        turn: adopt.turn,
        maxTurns: adopt.maxTurns,
        text:
          autoGuidance(adopt.turn, adopt.maxTurns, adopt.goal) +
          (handoff ? ` ${handoff}` : ""),
      };
    }
    if (!snapshot.enabled || !snapshot.run.active) return undefined;
    const turn = origin.kind === "auto" ? snapshot.run.turn + 1 : 1;
    return {
      turn,
      maxTurns: snapshot.run.maxTurns,
      text:
        autoGuidance(
          turn,
          snapshot.run.maxTurns,
          // Turn 1 already carries the goal verbatim as the user's own message, which is never cut.
          // Later Auto turns pin the full verbatim goal, since compaction may have summarized Turn 1.
          origin.kind === "auto" ? snapshot.run.goal : undefined,
        ) +
        (origin.kind === "auto"
          ? (() => {
              const handoff = latestCheckpointHandoff(ctx.history);
              return handoff ? ` ${handoff}` : "";
            })()
          : ""),
    };
  }
  /**
   * After a turn ends: record the Auto outcome and schedule the next turn when the goal is still open.
   * `history` is the turn's history plus what the turn wrote (observed through its output calls).
   */
  endTurn(
    ctx: Pick<
      TurnContext,
      "sessionId" | "turnId" | "history" | "toolCall" | "signal" | "message"
    >,
    sceneId: string | undefined,
    failure: { failed: boolean; roundLimit: boolean },
  ) {
    const live = this.live(ctx.sessionId);
    const origin = turnOrigin(ctx.history, ctx.turnId);
    if (origin.kind === "other") return;
    if (origin.kind === "user") {
      const slash = parseAutoSlash(origin.text);
      if (slash.kind === "on" || slash.kind === "off") return;
    }
    const snapshot = this.snapshot(ctx.sessionId, ctx.history);
    const run = snapshot.run;
    // The first continuation after a toggle ON adopts the turn that ran with Auto off: its run is not in the log yet.
    if (origin.kind === "auto" && !run.active && live.adopt) {
      const from = live.lastEnd?.turnId;
      run.active = true;
      run.turn = live.adopt.turn - 1;
      run.maxTurns = live.adopt.maxTurns;
      run.goal = live.adopt.goal;
      run.stalls = 0;
      run.fingerprint = undefined;
      run.checkpoint = from
        ? checkpointsInTurn(ctx.history, from).at(-1)?.status
        : undefined;
      live.adopt = undefined;
    }
    const checkpoints = checkpointsInTurn(ctx.history, ctx.turnId);
    const roundLimit = failure.roundLimit || live.report?.roundLimit === true;
    const outcome = ctx.signal.aborted
      ? "cancelled"
      : roundLimit
        ? "roundLimit"
        : failure.failed
          ? "error"
          : "clean";
    const finishedTurn = origin.kind === "auto" ? run.turn + 1 : 1;
    const blocked = checkpoints.some(
      (c) => c.status === "complete" || c.status === "blocked",
    );
    const unfinished =
      outcome !== "cancelled" &&
      outcome !== "error" &&
      !blocked &&
      (outcome === "roundLimit" ||
        checkpoints.some((c) => c.status === "active") ||
        (origin.kind === "auto" &&
          run.checkpoint === "active" &&
          checkpoints.length === 0));
    const goal =
      run.goal ??
      (origin.kind === "user" ? stripAutoSlash(origin.text) : undefined);
    live.lastEnd = {
      turnId: ctx.turnId,
      unfinished,
      nextTurn: finishedTurn + 1,
      maxTurns: run.maxTurns || AUTO_DEFAULT_MAX_TURNS,
      goal,
    };
    // A status question never chains on its own (only an explicit mid-turn toggle ON resumes after it).
    const informational = origin.kind === "user" && run.informational === true;
    const resumeWanted =
      snapshot.enabled &&
      unfinished &&
      (live.resumeAfter === ctx.turnId || (!run.active && !informational));
    if (
      (!snapshot.enabled || !run.active) &&
      origin.kind !== "auto" &&
      !resumeWanted
    ) {
      if (live.resumeAfter === ctx.turnId) live.resumeAfter = undefined;
      this.emit(ctx.sessionId, sceneId, sceneStateOf(snapshot));
      return;
    }
    if (resumeWanted && !run.active) {
      live.resumeAfter = undefined;
      live.adopt = {
        turn: finishedTurn + 1,
        maxTurns: live.lastEnd.maxTurns,
        goal,
      };
      this.emit(ctx.sessionId, sceneId, {
        ...sceneStateOf(snapshot),
        running: true,
        turn: finishedTurn,
      });
      this.schedule(
        ctx.sessionId,
        ctx.history,
        sceneId,
        finishedTurn + 1,
        live.lastEnd.maxTurns,
      );
      return;
    }
    const turn = finishedTurn;
    const fingerprint = progressFingerprint(ctx.history);
    const decision = decideAuto({
      enabled: snapshot.enabled,
      active: run.active || origin.kind === "auto",
      turn,
      maxTurns: run.maxTurns,
      stalls: origin.kind === "auto" ? run.stalls : 0,
      previousFingerprint: origin.kind === "auto" ? run.fingerprint : undefined,
      fingerprint,
      outcome,
      checkpoints,
      carriedActive: origin.kind === "auto" && run.checkpoint === "active",
    });
    const latest = checkpoints.at(-1)?.status;
    const checkpoint =
      latest ?? (origin.kind === "auto" ? run.checkpoint : undefined);
    const record: JsonObject = {
      kind: "autoMode",
      turnId: ctx.turnId,
      turn,
      maxTurns: run.maxTurns,
      active: decision.next,
      stalls: decision.stalls,
      fingerprint,
      reason: decision.next ? "running" : decision.reason,
    };
    if (checkpoint) record.checkpoint = checkpoint;
    if (run.goal) record.goal = run.goal;
    try {
      recordLocal(ctx, AUTO_RECORD, record);
    } catch {}
    const after = this.snapshot(ctx.sessionId, ctx.history);
    // The record above is not in the snapshot history (it is a turn-start snapshot plus observations), so apply it.
    after.run.active = decision.next;
    after.run.turn = turn;
    after.run.maxTurns = run.maxTurns;
    after.run.reason = decision.next ? "running" : decision.reason;
    after.run.turns[ctx.turnId] = turn;
    this.emit(ctx.sessionId, sceneId, sceneStateOf(after));
    if (!decision.next) {
      const note = snapshot.enabled
        ? stopNote(decision.reason, turn, run.maxTurns)
        : undefined;
      if (note && "message" in ctx) {
        try {
          const m = ctx.message();
          m.text(note);
          m.end();
        } catch {}
      }
      return;
    }
    const nextTurn = decision.turn;
    this.schedule(ctx.sessionId, ctx.history, sceneId, nextTurn, run.maxTurns);
  }
}
