// Portal event projection; the fork button sends only an informational scene request.

import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import {
  FORK_INTRO,
  FORK_INVITATION_COMMAND,
  invitationHistory,
} from "../src/fork-invitation.ts";
import {
  isBoolean,
  isFunction,
  isObjectValue,
  isString,
} from "../src/runtime-value.ts";
import {
  defaultTheme,
  fonts,
  themeAppearance,
  themePatch,
} from "../src/theme.ts";
import { createReveal } from "./answer-reveal.js";
import { encodeState, restoreState } from "./bootstrap.js";
import { formatDuration } from "./duration.js";
import { createForkTestHub } from "./fork-frame.js";
import { pulseToPrompt } from "./fork-pulse.js";
import {
  mountForkFrames,
  parkForkFrames,
  renderForkReview,
  renderForkTest,
} from "./fork-review.js";
import {
  forkTestEntry,
  reduceForkSession,
  reduceForkTest,
} from "./fork-test-state.js";
import { createForkWindow } from "./fork-window.js";
import { stopIntro, streamIntro } from "./intro-stream.js";
import { renderMarkdown } from "./markdown.js";
import { recordMetrics } from "./metrics-ledger.js";
import {
  incompleteTurnUsage,
  olderUsage,
  turnUsage,
  unassignedUsage,
} from "./request-usage.js";
import { watchFades } from "./scroll-fade.js";
/** A call that stopped on purpose to ask the user (a budget, internet or discard question) is waiting for the reply, not a failure. Matches the messages src/fork.ts raises. */
export const AWAITING_USER = /needs the user's (?:confirmation|words)\b/;
export const awaitsUser = (text) => isString(text) && AWAITING_USER.test(text);
/** The known part of a turn whose usage is partly unreported: a lower bound, marked incomplete, never shown as a total. */
export function incompleteLabel(u) {
  const n = (v) => v.toLocaleString("en-US");
  return `≥ ${n(u.inputTokens)} in · ≥ ${n(u.outputTokens)} out · incomplete`;
}
export function tokenLabel(u) {
  if (
    !u?.first ||
    !Number.isSafeInteger(u.inputTokens) ||
    u.inputTokens < 0 ||
    !Number.isSafeInteger(u.outputTokens) ||
    u.outputTokens < 0
  )
    return "";
  return `${u.inputTokens.toLocaleString("en-US")} in · ${u.outputTokens.toLocaleString("en-US")} out${u.shared > 1 ? ` · shared across ${u.shared} cells` : ""}`;
}

hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
/** Highlight only escaped library output; tool strings never become raw HTML. */
export function highlighted(text, language = "javascript") {
  return hljs.highlight(text, { language, ignoreIllegals: true }).value;
}
export function readableTool(name = "") {
  const parts = name.replace(/^mcp_3p_/, "").split("_");
  const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  return parts.length > 1
    ? `${capitalize(parts.shift())} → ${capitalize(parts.join(" "))}`
    : capitalize(name);
}
const pretty = (value) => {
  if (isString(value)) {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2);
};
const duration = (row) =>
  Number.isFinite(row.started) && Number.isFinite(row.ended)
    ? formatDuration(row.ended - row.started)
    : "";
const clip = (value, limit = 20000) => {
  const text = String(value ?? "");
  return text.length > limit
    ? text.slice(0, limit) + "\n[display truncated; see chat audit]"
    : text;
};
const textOf = (blocks) =>
  (blocks ?? [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
/** Keep compact display state, not raw nested tool payloads. */
export function createTerminalState() {
  return { turns: [], sequence: 0, cells: {}, work: {}, inspectors: {} };
}
export function snapshotHistory(events) {
  const state = createTerminalState();
  for (const event of events) {
    if (
      event.payload?.type === "custom" &&
      event.payload.name === "q.bootstrap"
    )
      continue;
    reduceEvent(state, event);
  }
  return encodeState(state);
}
/** Transient events (no sequence) only draw a live answer row; they never move the sequence cursor or become durable state. */
function reduceTransient(state, p) {
  const turn = state.turns.find((t) => t.id === p.turnId);
  if (!turn) return false;
  const live = (id, text, append) => {
    let row = turn.rows.find((r) => r.id === id);
    // A row that is not live has ended: a durable messageEnd already holds its final text.
    if (row && !row.live) return false;
    // Whichever source created the row owns it until messageEnd, so fallback chunks and deltas never double the text.
    if (row && row.source === "chunks") return false;
    if (!row) {
      row = {
        id,
        kind: "answer",
        label: "Q",
        body: "",
        live: true,
        source: "deltas",
      };
      turn.rows.push(row);
      if (turn.rows.length > 200) {
        const old = turn.rows.shift();
        delete state.cells[old.id];
        turn.clipped = true;
      }
    }
    row.body = clip(append ? row.body + text : text, 128000);
    return true;
  };
  if (p.type === "textDelta" && isString(p.text) && p.contentIndex === 0)
    return live(p.messageId, p.text, true);
  if (p.type === "catchUp" && Array.isArray(p.messages))
    return p.messages
      .map(
        (m) =>
          m?.contentIndex === 0 &&
          isString(m.text) &&
          live(m.messageId, m.text, false),
      )
      .some(Boolean);
  return false;
}
/** Most recent characters of live cell output the scene keeps per running cell. */
export const CELL_LIVE_CHARS = 8000;
export const CELL_LIVE_LINES = 6;
/** The live output a running cell shows under its title: only while it runs and has no result yet. */
export function liveCellOutput(turn, row) {
  if (!row.liveText) return undefined;
  if (
    turn.status !== "running" ||
    ["completed", "failed"].includes(row.status) ||
    turn.rows.some((r) => r.id === "result:" + row.id)
  )
    return undefined;
  const lines = row.liveText.replace(/\n$/, "").split("\n");
  return {
    text: lines.slice(-CELL_LIVE_LINES).join("\n"),
    hidden: Math.max(0, lines.length - CELL_LIVE_LINES),
    truncated: row.liveTruncated === true,
  };
}
/** `/auto`, `/auto on`, `/auto off`, `/auto [--max-turns N] prompt`: show the request without the command. */
export function stripAutoPrompt(text) {
  const m = /^\s*\/auto(?:\s+([\s\S]*))?\s*$/i.exec(text ?? "");
  if (!m) return text;
  let rest = (m[1] ?? "").trim();
  const cap = /^--max-turns(?:\s*=\s*|\s+)\d+(?:\s+([\s\S]*))?$/i.exec(rest);
  if (cap) rest = (cap[1] ?? "").trim();
  if (!rest || /^(on|off)$/i.test(rest))
    return /^off$/i.test(rest) ? "Auto mode off" : "Auto mode on";
  return rest;
}
const ROCKET_PATHS = [
  "M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z",
  "m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z",
  "M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0",
  "M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5",
];
const AUTO_VARS = {
  "--bg": "#121316",
  "--surface": "#1b1d22",
  "--ink": "#e6e3da",
  "--muted": "#8d939c",
  "--line": "#2a2d34",
  "--green": "#6fb3ea",
  "--amber": "#f2b33d",
  "--red": "#f08a8a",
  "--add": "#7fc99a",
};
function autoEnabled(state) {
  if (isBoolean(state.autoPending)) return state.autoPending;
  return state.auto?.enabled === true;
}
/** Dark Overclock while Auto is on; otherwise Q's own theme (already applied by the caller). */
function applyAutoTheme(doc, state) {
  const html = doc?.documentElement;
  if (!html?.style) return;
  const on = autoEnabled(state);
  const was = html.dataset.auto === "on";
  if (on) {
    for (const [key, value] of Object.entries(AUTO_VARS))
      html.style.setProperty(key, value);
    html.style.colorScheme = "dark";
    html.dataset.scheme = "dark";
    html.dataset.auto = "on";
  } else if (was) {
    delete html.dataset.auto;
  }
  html.dataset.autoMode = on ? "on" : "off";
  if (
    doc.body &&
    isFunction(doc.createElement) &&
    !doc.querySelector?.(".auto-veil")
  ) {
    const veil = doc.createElement("div");
    veil.className = "auto-veil";
    veil.setAttribute?.("aria-hidden", "true");
    doc.body.prepend(veil);
  }
  if (was !== on && html.dataset.autoReady === "true") ignite(doc, on);
  html.dataset.autoReady = "true";
}
/** Ignition: a GPU radial sheen from the rocket's corner, plus a top hairline. */
function ignite(doc, on) {
  const reduced =
    "window" in globalThis &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  if (reduced || !doc.body || !isFunction(doc.createElement)) return;
  for (const old of doc.querySelectorAll?.(".auto-sweep,.auto-hairline") ?? [])
    old.remove?.();
  const button = doc.querySelector?.('[data-control="auto-mode"]');
  const rect = button?.getBoundingClientRect?.();
  const x = rect ? rect.right : (doc.documentElement.clientWidth ?? 0) - 48;
  const y = rect ? rect.top : 20;
  const sweep = doc.createElement("div");
  sweep.className = `auto-sweep ${on ? "ignite" : "cool"}`;
  sweep.style?.setProperty?.("--auto-x", `${x}px`);
  sweep.style?.setProperty?.("--auto-y", `${y}px`);
  sweep.setAttribute?.("aria-hidden", "true");
  const hair = doc.createElement("div");
  hair.className = `auto-hairline ${on ? "on" : "off"}`;
  hair.setAttribute?.("aria-hidden", "true");
  doc.body.append(sweep, hair);
  const life = on ? 340 : 260;
  setTimeout(() => {
    sweep.remove?.();
    hair.remove?.();
  }, life);
  doc.documentElement.dataset.autoMotion = on ? "on" : "off";
}
function autoPillText(state) {
  const auto = state.auto;
  if (auto?.running && auto.turn > 0)
    return { main: "AUTO", sub: `· Turn ${auto.turn}` };
  return { main: "AUTO", sub: "" };
}
export function reduceEvent(state, event) {
  event = invitationHistory([event])[0];
  if (event.sequence === undefined)
    return event.payload ? reduceTransient(state, event.payload) : false;
  if (event.sequence <= state.sequence) return false;
  state.sequence = event.sequence;
  if (
    event.payload?.type === "custom" &&
    event.payload.name === "q.bootstrap"
  ) {
    const data = event.payload.data;
    if (
      !data ||
      !Number.isInteger(data.index) ||
      !Number.isInteger(data.count) ||
      data.count < 1 ||
      data.count > 4096 ||
      !isString(data.text) ||
      data.text.length > 16384
    )
      return false;
    if (data.index === 0) state.bootstrap = { count: data.count, parts: [] };
    const pending = state.bootstrap;
    if (
      !pending ||
      pending.count !== data.count ||
      pending.parts.length !== data.index
    )
      return false;
    pending.parts.push(data.text);
    if (pending.parts.length === data.count) {
      try {
        restoreState(state, pending.parts.join(""));
      } catch {
        return false;
      } finally {
        delete state.bootstrap;
      }
      return true;
    }
    return false;
  }
  const metricsChanged = recordMetrics(state, event);
  const p = event.payload;
  if (!p) return false;
  if (p.type === "custom" && p.name === "q.theme") {
    try {
      state.theme = themePatch(p.data);
      return true;
    } catch {
      return false;
    }
  }
  if (p.type === "custom" && p.name === "q.autoMode") {
    const d = p.data;
    if (!d || !isBoolean(d.enabled)) return false;
    const turns = {};
    if (isObjectValue(d.turns) && !Array.isArray(d.turns))
      for (const [id, n] of Object.entries(d.turns))
        if (Number.isInteger(n) && n > 0) turns[id] = n;
    // A queued mid-turn toggle is the user's latest choice until it is sent.
    if (state.autoQueued) state.autoPending = state.autoQueued.enabled;
    const pending = state.autoPending;
    const echoed = d.enabled;
    state.autoServerEnabled = echoed;
    state.auto = {
      enabled: isBoolean(pending) && echoed !== pending ? pending : echoed,
      running: d.running === true,
      turn: Number.isInteger(d.turn) ? d.turn : 0,
      maxTurns: Number.isInteger(d.maxTurns) ? d.maxTurns : 8,
      reason: isString(d.reason) ? d.reason : d.enabled ? "armed" : "off",
      turns: { ...(state.auto?.turns ?? {}), ...turns },
    };
    if (!isBoolean(pending) || echoed === pending) delete state.autoPending;
    return true;
  }
  if (p.type === "custom" && p.name === "q.forkState") {
    const owner = state.turns.find(
      (t) => t.forkReview?.id === p.data?.reviewId,
    );
    if (!owner) return false;
    Object.assign(owner.forkReview, {
      status: p.data.status,
      confirmation: p.data.confirmation,
    });
    return true;
  }
  // The live fork window's own scene commands are not user prompts: they never become a turn in Q's transcript.
  if (
    p.type === "echoCommand" &&
    p.command?.type === "custom" &&
    isString(p.command.name) &&
    p.command.name.startsWith("q.forkSession.")
  )
    return !!metricsChanged;
  // A live session lives on state.forkSessions, not in a turn: the turn that started it may be gone, and the commands that drive it belong to no turn.
  if (
    p.type === "custom" &&
    (p.name === "q.forkSession" ||
      p.name === "q.forkSessionBoot" ||
      ((p.name === "q.forkScene" ||
        p.name === "q.forkEvent" ||
        p.name === "q.forkFile") &&
        isString(p.data?.sessionId)))
  )
    return reduceForkSession(state, p.name, p.data, p.turnId);
  const command = p.type === "echoCommand" ? p.command : null;
  if (
    command?.type === "prompt" &&
    command.turnId !== "opening" &&
    event.sender?.kind !== "system"
  ) {
    const rawPrompt = textOf(command.content);
    const autoContinuation =
      event.sender?.kind === "agent" &&
      rawPrompt.trimStart().startsWith("[Auto mode]");
    state.turns.push({
      id: command.turnId,
      prompt: clip(autoContinuation ? "" : stripAutoPrompt(rawPrompt)),
      autoContinuation,
      status: "running",
      started: Date.parse(event.createdAt),
      saved: [],
      rows: [],
      approvals: [],
    });
    if (state.turns.length > 12) {
      const old = state.turns.shift();
      delete state.work[old.id];
      delete state.inspectors[old.id];
      delete state.inspectors[`prompt:${old.id}`];
      for (const row of old.rows) delete state.cells[row.id];
    }
    return true;
  }
  let turn = state.turns.find((t) => t.id === (p.turnId ?? command?.turnId));
  if (p.type === "unblocked")
    turn = state.turns.find((t) => t.rows.some((r) => r.id === p.toolCallId));
  if (!turn) return !!metricsChanged;
  if (p.type === "custom" && p.name === "q.usage") return true;
  if (p.type === "custom" && p.name === "q.answerProgress") {
    // Throttled durable fallback for scenes without deltas, and for drafts that may be revised.
    // Each chunk adds text in order. The durable messageEnd replaces the row and closes it to further updates.
    const d = p.data;
    if (
      !d ||
      !isString(d.messageId) ||
      !Number.isSafeInteger(d.seq) ||
      d.seq < 0 ||
      !isString(d.text) ||
      !["writing", "drafting"].includes(d.mode)
    )
      return false;
    let row = turn.rows.find((r) => r.id === d.messageId);
    if (row && (!row.live || row.source !== "chunks")) return false;
    if (!row) {
      if (d.seq !== 0) return false;
      row = {
        id: d.messageId,
        kind: "answer",
        label: "Q",
        body: "",
        live: true,
        source: "chunks",
        chunkSeq: -1,
      };
      turn.rows.push(row);
      if (turn.rows.length > 200) {
        const old = turn.rows.shift();
        delete state.cells[old.id];
        turn.clipped = true;
      }
    }
    if (d.seq !== row.chunkSeq + 1) return false;
    row.chunkSeq = d.seq;
    row.mode = d.mode;
    row.body = clip(row.body + d.text, 128000);
    return true;
  }
  if (p.type === "custom" && p.name === "q.summaryProgress") {
    const d = p.data,
      ok = (n) => Number.isSafeInteger(n) && n >= 0;
    if (!d || !ok(d.request) || !ok(d.chars) || !ok(d.reasoningChars))
      return false;
    turn.summaryProgress = {
      request: d.request,
      chars: d.chars,
      reasoningChars: d.reasoningChars,
    };
    return true;
  }
  if (
    p.type === "custom" &&
    p.name === "q.forkReview" &&
    isString(p.data?.name)
  ) {
    turn.forkReview = {
      ...p.data,
      changes: (p.data.changes ?? []).map((c) => ({ ...c, diff: "" })),
    };
    return true;
  }
  if (
    p.type === "custom" &&
    p.name === "q.forkDiff" &&
    turn.forkReview?.id === p.data?.reviewId
  ) {
    const change = turn.forkReview.changes.find((c) => c.path === p.data.path);
    if (change && change.diff.length === p.data.offset) {
      change.diff += p.data.text;
      change.total = p.data.total;
      return true;
    }
    return false;
  }
  if (
    p.type === "custom" &&
    (p.name === "q.forkTest" ||
      p.name === "q.forkScene" ||
      p.name === "q.forkEvent")
  )
    return reduceForkTest(turn, p.name, p.data);
  if (p.type === "custom" && p.name === "q.cellProgress") {
    // Live output of a running execute_code cell: ordered chunks append to the cell's live text. Once the cell has its result
    // (or its turn ended) the chunks are ignored, so a late or replayed chunk never shows output twice.
    const d = p.data;
    if (
      !d ||
      !isString(d.toolCallId) ||
      !Number.isSafeInteger(d.seq) ||
      d.seq < 0 ||
      !isString(d.text) ||
      !["stdout", "stderr"].includes(d.stream)
    )
      return false;
    const row = turn.rows.find((r) => r.id === d.toolCallId);
    if (
      !row ||
      !row.root ||
      turn.status !== "running" ||
      ["completed", "failed"].includes(row.status) ||
      turn.rows.some((r) => r.id === "result:" + d.toolCallId)
    )
      return false;
    if (d.seq !== (row.liveSeq ?? -1) + 1) return false;
    row.liveSeq = d.seq;
    const text =
      (row.liveText ?? "") +
      (d.stream === "stderr" &&
      d.text &&
      row.liveText &&
      !row.liveText.endsWith("\n")
        ? "\n"
        : "") +
      d.text;
    row.liveText =
      text.length > CELL_LIVE_CHARS
        ? text.slice(text.length - CELL_LIVE_CHARS)
        : text;
    if (d.truncated === true) row.liveTruncated = true;
    return true;
  }
  if (p.type === "custom" && p.name === "q.cellUsage") {
    const row = turn.rows.find((r) => r.id === p.data?.toolCallId);
    if (row) row.usage = p.data;
    return !!row;
  }
  const upsert = (id, data) => {
    let row = turn.rows.find((r) => r.id === id);
    if (!row) {
      row = { id };
      turn.rows.push(row);
      if (turn.rows.length > 200) {
        const old = turn.rows.shift();
        delete state.cells[old.id];
        turn.clipped = true;
      }
    }
    Object.assign(row, data);
  };
  if (command?.type === "steer")
    upsert(event.sequence, {
      kind: "prompt",
      label: "steering",
      body: clip(textOf(command.content)),
    });
  else if (p.type === "toolCall") {
    const root =
      p.title?.startsWith("Code mode: ") ||
      turn.rows.find((r) => r.id === p.toolCallId)?.root;
    const previous = turn.rows.find((r) => r.id === p.toolCallId);
    const parent =
      previous?.parent ??
      (!root ? turn.rows.findLast((r) => r.root)?.id : undefined);
    // A new or finished wait starts from no progress; the next record belongs to the new summary request.
    if (
      p.toolName === "compaction wait started" ||
      p.toolName === "compaction wait ended"
    )
      turn.summaryProgress = undefined;
    const row = {
      started:
        previous?.started ??
        (p.status === "inProgress" ? Date.parse(event.createdAt) : undefined),
      ended: ["completed", "failed"].includes(p.status)
        ? Date.parse(event.createdAt)
        : previous?.ended,
      parent,
      root: !!root,
      kind: root
        ? "code"
        : p.title?.startsWith("Q local: ") || previous?.kind === "local"
          ? "local"
          : "tool",
      label: p.toolName,
      status: p.status,
    };
    // Only the two counts a compaction progress record carries (never the raw record): the Work list derives one summary line from them.
    const q = p.output?.qLocal;
    if (
      row.kind === "local" &&
      p.toolName === "compaction progress" &&
      q &&
      isObjectValue(q)
    ) {
      const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : undefined);
      row.compaction = {
        outcome: isString(q.outcome) ? q.outcome : undefined,
        covered: count(q.coveredTurns),
        pending: count(q.pendingTurns),
      };
    }
    // What the step is for, in the model's own words (execute_code's `purpose`): the cell's title.
    if (root && isString(p.input?.purpose) && p.input.purpose.trim())
      row.purpose = p.input.purpose.trim().replace(/\s+/g, " ").slice(0, 80);
    if (root && isString(p.input?.code))
      row.lines = p.input.code
        ? p.input.code.replace(/(?:\r\n|\r|\n)$/, "").split(/\r\n|\r|\n/).length
        : 0;
    if (root && p.output?.metrics) row.metrics = p.output.metrics;
    if (root && p.input)
      row.body = clip(
        p.toolName === "execute_code" ? p.input.code : p.input.query,
      );
    if (!root && p.input)
      row.arguments = clip(
        JSON.stringify(
          p.input,
          (key, value) =>
            /^(secret|password|token|access_token|refresh_token|authorization|api[_-]?key)$/i.test(
              key,
            )
              ? "[redacted]"
              : value,
          2,
        ),
        3000,
      );
    // Display bounded previews only; full connector data remains in the audit.
    if (root && (p.content || p.output)) {
      const raw = textOf(p.content) || p.output?.text || p.output?.error;
      if (raw) {
        try {
          const result = JSON.parse(raw);
          if (p.toolName === "search_tools" && Array.isArray(result.tools))
            row.schemas = result.tools
              .map((t) => t.name)
              .filter((n) => isString(n))
              .slice(0, 8);
          if (result.error) {
            row.error = clip(result.error);
            if (awaitsUser(result.error)) row.awaitsUser = true;
          }
          for (const ref of result.savedResults ?? []) retainSaved(turn, ref);
          row.result = clip(
            p.toolName === "search_tools"
              ? `${result.tools?.length ?? 0} tools discovered`
              : [
                  result.stdout,
                  result.stderr,
                  result.value === undefined
                    ? ""
                    : JSON.stringify(result.value, null, 2),
                  result.error,
                ]
                  .filter(Boolean)
                  .join("\n"),
          );
        } catch {
          row.result = clip(raw);
        }
      }
    }
    if (p.output?.savedResult)
      retainSaved(turn, p.output.savedResult, row.result);
    if (!root && p.output?.runtimeOutcome)
      row.preview = clip(pretty(p.output.runtimeOutcome), 3000);
    const { result, ...call } = row;
    upsert(p.toolCallId, call);
    if (result)
      upsert(`result:${p.toolCallId}`, {
        kind: "result",
        label: "result",
        body: result,
      });
  } else if (p.type === "blocked") {
    if (!turn.approvals.includes(p.blockId)) turn.approvals.push(p.blockId);
    upsert(p.toolCallId ?? p.blockId, {
      kind: "tool",
      label: p.toolName ?? "Agency approval",
      status: "approval",
      note: "Waiting for approval in Agency",
    });
  } else if (p.type === "unblocked")
    upsert(
      p.toolCallId,
      (() => {
        const options = { ended: Date.parse(event.createdAt) };
        if (p.result?.output?.runtimeOutcome)
          Object.assign(options, {
            preview: clip(pretty(p.result.output.runtimeOutcome), 3000),
          });
        const optionsWithDetails = Object.assign(options, {
          status: p.outcome,
          note:
            p.outcome === "completed"
              ? "Approval completed"
              : `Approval ended: ${p.outcome}. Check Agency’s audit before retrying a write.`,
        });
        return optionsWithDetails;
      })(),
    );
  else if (p.type === "messageEnd")
    // Replaces the live row of the same message in place: the final text wins, nothing is appended or duplicated.
    upsert(p.messageId, {
      kind: "answer",
      label: "Q",
      live: false,
      body: clip(textOf(p.content), 128000),
    });
  else if (p.type === "turnEnd") {
    turn.ended = Date.parse(event.createdAt);
    turn.status = p.stopReason === "endTurn" ? "complete" : p.stopReason;
    // A nested test still "running" when its turn ends never got its result (Q stopped, crashed or lost the relay): say so, never leave it pulsing forever.
    for (const t of turn.forkTests ?? [])
      if (t.test?.outcome === "running") t.interrupted = true;
    if (p.error)
      upsert(`error:${turn.id}`, {
        kind: "error",
        body: clip(p.error.message ?? "The turn could not finish."),
      });
  } else return false;
  return true;
}
/** Keep only host-declared references and a bounded selected-output preview. */
function retainSaved(turn, ref, preview = "") {
  if (
    !ref ||
    !isString(ref.id) ||
    !isString(ref.source) ||
    !Number.isSafeInteger(ref.bytes) ||
    ref.bytes < 0 ||
    !isBoolean(ref.available)
  )
    return;
  turn.saved ??= [];
  const existing = turn.saved.find((r) => r.id === ref.id);
  if (existing) {
    if (preview) existing.preview = clip(preview, 700);
    return;
  }
  if (turn.saved.length >= 128) {
    turn.clipped = true;
    return;
  }
  turn.saved.push({
    id: clip(ref.id, 160),
    source: clip(ref.source, 120),
    bytes: ref.bytes,
    available: ref.available,
    reason: clip(ref.reason, 200),
    preview: clip(
      preview || turn.rows.find((r) => r.id === ref.id)?.preview || "",
      700,
    ),
  });
}
const formatSize = (bytes) =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
export function elapsedLabel(turn, now = Date.now()) {
  const end = turn.status === "running" ? now : turn.ended;
  return Number.isFinite(turn.started) && Number.isFinite(end)
    ? formatDuration(end - turn.started, 0)
    : null;
}
export function workSummary(turn, now = Date.now()) {
  const parts = [];
  const elapsed = elapsedLabel(turn, now);
  if (elapsed !== null) parts.push(elapsed);
  const calls = turn.rows.filter((r) => r.kind === "tool");
  if (calls.length > 0)
    parts.push(`${calls.length} tool call${calls.length === 1 ? "" : "s"}`);
  const count = (turn.saved ?? []).filter((r) => r.available).length;
  if (count > 0) parts.push(`${count} saved result${count === 1 ? "" : "s"}`);
  const connectors = [
    ...new Set(
      calls
        .map((r) => r.label.match(/^mcp_3p_([a-z]+)_/i)?.[1])
        .filter(Boolean),
    ),
  ];
  if (connectors.length) parts.push(connectors.join(" + "));
  return parts;
}
/** Group only observed overlapping intervals; missing timestamps never imply parallelism. */
export function executionGroups(rows) {
  const groups = [];
  let end = -Infinity;
  for (const row of rows) {
    if (groups.length && Number.isFinite(row.started) && row.started < end)
      groups.at(-1).push(row);
    else {
      groups.push([row]);
      end = -Infinity;
    }
    if (Number.isFinite(row.started))
      end = Math.max(end, Number.isFinite(row.ended) ? row.ended : Infinity);
  }
  return groups;
}
/** Completion describes recorded execution, never an inferred guarantee of answer quality. */
export function turnPresentation(
  turn,
  revealing = false,
  autoContinuing = false,
) {
  const lastAnswer = turn.rows.findLastIndex(
    (r) => r.kind === "answer" && r.body?.trim(),
  );
  const lastWork = turn.rows.findLastIndex((r) =>
    ["code", "tool", "prompt"].includes(r.kind),
  );
  const finalAnswer = lastAnswer > lastWork ? turn.rows[lastAnswer] : undefined;
  // Keep the post-work answer visible as its text catches up, even after turnEnd folds Work.
  if (revealing && turn.rows.some((r) => r.kind === "answer"))
    return {
      kind: "running",
      label: "Writing answer",
      detail: "",
      currentAnswer: finalAnswer,
    };
  const pending = turn.rows.filter((r) => r.status === "approval");
  const failed = turn.rows.some(
    (r) =>
      r.kind === "error" ||
      (r.error && !r.awaitsUser) ||
      (["failed", "error", "unknown", "cancelled", "denied"].includes(
        r.status,
      ) &&
        !r.awaitsUser),
  );
  const asking = turn.rows.some((r) => r.awaitsUser);
  if (turn.status !== "running") {
    const unfinished = turn.rows.some((r) =>
      ["pending", "inProgress", "approval"].includes(r.status),
    );
    const complete =
      turn.status === "complete" && finalAnswer && !failed && !unfinished;
    if (complete && asking)
      return {
        kind: "waiting",
        label: "Waiting for your reply",
        detail: "Q asked a question and needs your answer to continue.",
        finalAnswer,
      };
    return {
      kind: complete ? "complete" : lastAnswer >= 0 ? "partial" : "failed",
      label: complete ? "Complete" : lastAnswer >= 0 ? "Partial" : "Failed",
      detail: complete
        ? ""
        : turn.status === "complete"
          ? autoContinuing
            ? ""
            : "Some work did not finish. Open Work for details."
          : autoContinuing
            ? ""
            : "The run stopped before completion. Open Work for details.",
      finalAnswer,
    };
  }
  if (pending.length)
    return {
      kind: "approval",
      label: "Waiting for approval",
      detail: "Review the request in Agency.",
      currentAnswer: finalAnswer,
    };
  const active = turn.rows.filter(
    (r) => r.kind === "tool" && r.status === "inProgress",
  );
  const queued = turn.rows.filter(
    (r) => r.kind === "tool" && r.status === "pending",
  ).length;
  const names = [
    ...new Set(
      active.map((r) => r.label.replace(/^mcp_3p_/, "").replaceAll("_", " ")),
    ),
  ];
  const root = turn.rows.findLast((r) => r.root && r.status === "inProgress");
  const waiting = compactionOpen(turn);
  const label = waiting
    ? "Summarizing earlier work"
    : active.length
      ? `${active.length} tool call${active.length === 1 ? "" : "s"} running`
      : root?.label === "search_tools"
        ? "Discovering tools"
        : root
          ? "Running code"
          : finalAnswer?.live
            ? finalAnswer.mode === "drafting"
              ? "Drafting answer"
              : "Writing answer"
            : finalAnswer
              ? "Finishing turn"
              : turn.rows.length
                ? "Preparing response"
                : "Starting";
  // Only what the model service has reported so far: no fixed duration claim. Without progress records (a provider that does not stream) there is no hint.
  const hint = waiting ? summaryProgressLabel(turn.summaryProgress) : undefined;
  const options = { kind: "running", label, currentAnswer: finalAnswer };
  if (hint) Object.assign(options, { hint });
  if (waiting) Object.assign(options, { explain: SUMMARIZING_DETAIL });
  const optionsWithDetails = Object.assign(options, {
    detail: waiting
      ? SUMMARIZING_DETAIL
      : [names.join(" · "), queued ? `${queued} queued` : ""]
          .filter(Boolean)
          .join(" · "),
  });
  return optionsWithDetails;
}
/** Shown as visible text under the label while a summary runs (a tooltip alone never shows on a phone). Stopping the turn in Agency's composer cancels the wait: the harness drops the wait record when the turn's signal aborts. */
export const SUMMARIZING_DETAIL =
  "Q is summarizing earlier turns so this chat can keep going. Stopping the turn in Agency cancels it.";
/** True while the latest compaction wait has no later end record and no work, prompt or answer after it. */
function compactionOpen(turn) {
  const wait = turn.rows.findLastIndex(
    (r) => r.kind === "local" && r.label === "compaction wait started",
  );
  return (
    wait >= 0 &&
    !turn.rows
      .slice(wait + 1)
      .some(
        (r) =>
          (r.kind === "local" && r.label === "compaction wait ended") ||
          ["code", "tool", "prompt", "answer"].includes(r.kind),
      )
  );
}
/** Internal bookkeeping records: never shown in the Work list. */
const COMPACTION_HIDDEN = new Set([
  "compact completed turn",
  "compaction progress",
  "compaction wait ended",
]);
/** One compaction line per turn for the Work list, or undefined when the turn has no compaction wait. Each memory call of a backlog adds its own records; shown raw they repeat "Summarizing earlier work · in progress" once per call, even for calls that finished. Here the state comes from the latest wait only. Counts come from the progress records (coveredTurns, and pendingTurns = turns left before that group, so the total is pendingTurns plus what earlier groups covered) and are left out when the turn dropped old rows. */
export function compactionSummary(turn) {
  const locals = turn.rows.filter((r) => r.kind === "local");
  const anchor = locals.find((r) => r.label === "compaction wait started");
  if (!anchor) return undefined;
  const open = compactionOpen(turn),
    running = turn.status === "running";
  let covered = 0,
    total = 0;
  for (const r of locals) {
    const c = r.label === "compaction progress" ? r.compaction : undefined;
    if (!c) continue;
    if (c.pending !== undefined) total = Math.max(total, covered + c.pending);
    if (c.outcome === "committed" && c.covered !== undefined)
      covered += c.covered;
  }
  const known = !turn.clipped && covered > 0;
  const failed = locals.filter((r) => r.label === "compaction failed").length,
    skipped = locals.filter((r) => r.label === "compaction skipped").length;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const issues = [
    failed ? `${plural(failed, "attempt")} failed, full history kept` : "",
    skipped ? `${skipped} skipped` : "",
  ].filter(Boolean);
  let head;
  if (open && running)
    head = [
      "Summarizing earlier work · in progress",
      known
        ? total >= covered
          ? `${covered} of ${plural(total, "turn")}`
          : plural(covered, "turn")
        : "",
    ];
  else if (open)
    head = [
      "Summarizing earlier work · stopped",
      known
        ? total >= covered
          ? `${covered} of ${plural(total, "turn")}`
          : plural(covered, "turn")
        : "",
    ];
  else if (covered > 0 || !issues.length)
    head = [
      "Summarized earlier work · done",
      known ? plural(covered, "turn") : "",
    ];
  else head = ["Earlier work not summarized", ""];
  return {
    anchor: anchor.id,
    open: open && running,
    text: [...head, ...issues].filter(Boolean).join(" · "),
  };
}
/** The Work list's line for a compaction record: the summary text on the first wait, null (hidden) for every other compaction record the summary covers, undefined for any other row. */
export function compactionWaitRow(row, summary) {
  if (row.kind !== "local") return undefined;
  if (COMPACTION_HIDDEN.has(row.label)) return null;
  if (!summary) return undefined;
  if (row.label === "compaction failed" || row.label === "compaction skipped")
    return null;
  if (row.label === "compaction wait started")
    return row.id === summary.anchor ? summary.text : null;
  return undefined;
}
/** "thinking · 1.2k chars" while the model reasons, then "writing summary · 1.2k chars"; restarting (and saying so) on each new model request of the same wait. Characters, not tokens: provider token counts arrive only at the end. */
export function summaryProgressLabel(progress) {
  if (!progress) return undefined;
  const count = (n) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);
  return [
    progress.chars > 0
      ? "writing summary"
      : progress.reasoningChars > 0
        ? "thinking"
        : "summarizing",
    progress.request > 1 ? `request ${progress.request}` : "",
    progress.chars > 0
      ? `${count(progress.chars)} chars`
      : progress.reasoningChars > 0
        ? `${count(progress.reasoningChars)} chars`
        : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
/** A turn that ends with a red error block already says it stopped; the "Open Work" line then repeats it. */
export function completionNote(presentation, hasDetails, hasErrorBlock) {
  if (!["partial", "failed"].includes(presentation.kind) || hasErrorBlock)
    return "";
  return hasDetails
    ? presentation.detail
    : presentation.detail.replace(" Open Work for details.", "");
}
/**
 * A step's title in the work list: what it is for. The model's own `purpose` when it gave one; otherwise read from the step itself: a search's query,
 * the code's first comment, the tools it calls, the q helper it uses. Never the word "code".
 */
export function stepTitle(row) {
  if (row.purpose) return row.purpose;
  const body = String(row.body ?? "");
  if (row.label === "search_tools")
    return body.trim()
      ? `Find tools: ${body.trim().slice(0, 60)}`
      : "Find tools";
  const comment = /^\s*\/\/\s*(.+)$/m.exec(body)?.[1]?.trim();
  if (comment) return comment.replace(/[.:]+$/, "").slice(0, 80);
  const called = [
    ...new Set(
      [...body.matchAll(/tools\.call\(\s*["'`]([^"'`]+)["'`]/g)].map((m) =>
        readableTool(m[1]),
      ),
    ),
  ];
  if (called.length)
    return `Call ${called[0]}${called.length > 1 ? ` and ${called.length - 1} more` : ""}`;
  const fork = /q\.fork\(\s*\{[^}]*action\s*:\s*["'`](\w+)["'`]/.exec(
    body,
  )?.[1];
  if (fork) return `Fork: ${fork}`;
  if (/q\.help\(/.test(body)) return "Read the guide";
  if (/results\.(search|read|list|json|data|select)\(/.test(body))
    return "Read saved results";
  if (/\bui\.setTheme\(/.test(body)) return "Change the theme";
  if (/\btasks\.save\(/.test(body)) return "Save a checkpoint";
  return "Run code";
}
/** Longer prompts fold to this many rendered lines. The state lives in state.inspectors, so redraws keep the reader's choice. */
export const PROMPT_LINES = 6;
const measurePre = (pre) => ({
  height: pre.scrollHeight,
  line: parseFloat(getComputedStyle(pre).lineHeight) || 0,
});
/** Fold a prompt taller than PROMPT_LINES rendered lines behind a Show more / Show less button; returns the button, or null when it fits. */
export function collapsePrompt(body, pre, ui, control, measure = measurePre) {
  const { height, line } = measure(pre);
  if (!(line > 0 && height > line * PROMPT_LINES + 1)) return null;
  const button = document.createElement("button");
  button.className = "prompt-toggle";
  button.type = "button";
  button.dataset.control = control;
  const sync = () => {
    body.dataset.collapsed = String(!ui.expanded);
    button.textContent = ui.expanded ? "Show less" : "Show more";
    button.setAttribute("aria-expanded", String(ui.expanded));
  };
  button.addEventListener("click", () => {
    ui.expanded = !ui.expanded;
    sync();
  });
  sync();
  body.append(button);
  return button;
}
const AUTO_FLUSH_DELAYS = [0, 50, 100, 150, 250, 400];

function turnIsRunning(state) {
  return state.turns.some((t) => t.status === "running");
}

function busySendError(error, state) {
  const text =
    error !== null && isObjectValue(error) && "code" in error
      ? `${error.code} ${error.message ?? ""}`
      : String(error?.message ?? error);
  return (
    text.includes("not-ready-or-busy") ||
    text.includes("turn-in-progress") ||
    turnIsRunning(state)
  );
}

/** Send a toggle that Agency refused while a turn was open, once the turn has ended. */
function flushAutoQueued(root, state, view) {
  if (!state.autoQueued || state.autoFlushing || turnIsRunning(state)) return;
  if (
    state.autoServerEnabled === state.autoQueued.enabled &&
    !(state.autoQueued.enabled && state.autoQueued.afterTurnId)
  ) {
    delete state.autoQueued;
    delete state.autoPending;
    return;
  }
  state.autoFlushing = true;
  const queued = state.autoQueued;
  const attempt = async (index) => {
    if (
      state.autoQueued !== queued &&
      state.autoQueued?.enabled !== queued.enabled
    ) {
      state.autoFlushing = false;
      flushAutoQueued(root, state, view);
      return;
    }
    const payload = { enabled: queued.enabled };
    if (queued.afterTurnId) payload.afterTurnId = queued.afterTurnId;
    try {
      await window.scene.send("q.autoMode", payload);
      if (state.autoQueued?.enabled === queued.enabled) {
        delete state.autoQueued;
      }
      state.autoFlushing = false;
      if (state.autoQueued) flushAutoQueued(root, state, view);
    } catch (error) {
      if (!busySendError(error, state) && !turnIsRunning(state)) {
        delete state.autoQueued;
        delete state.autoPending;
        state.autoFlushing = false;
        if ("document" in globalThis) renderTerminal(root, state, view);
        return;
      }
      const next = index + 1;
      if (next >= AUTO_FLUSH_DELAYS.length) {
        state.autoFlushing = false;
        return;
      }
      setTimeout(() => {
        void attempt(next);
      }, AUTO_FLUSH_DELAYS[next]);
    }
  };
  setTimeout(() => {
    void attempt(0);
  }, AUTO_FLUSH_DELAYS[0]);
}

/** Native DOM disclosures retain expansion and keyboard focus across live event updates. */
export function renderTerminal(root, state, view) {
  flushAutoQueued(root, state, view);
  stopIntro(root);
  if (!root.dataset.fadeWatch) {
    root.dataset.fadeWatch = "true";
    watchFades(root);
  }
  const theme = state.theme ?? defaultTheme;
  const style = root.ownerDocument.documentElement.style;
  for (const [key, css] of Object.entries({
    background: "--bg",
    surface: "--surface",
    text: "--ink",
    muted: "--muted",
    accent: "--green",
  }))
    style.setProperty(css, theme[key]);
  style.setProperty("--sans", fonts[theme.font]);
  const appearance = themeAppearance(theme);
  style.colorScheme = appearance.scheme;
  root.ownerDocument.documentElement.dataset.scheme = appearance.scheme;
  style.setProperty("--amber", appearance.warning);
  style.setProperty("--red", appearance.error);
  applyAutoTheme(root.ownerDocument, state);
  const focused = document.activeElement?.dataset?.control;
  state.forkFrames ??= {};
  const forkTests = {
    hub: state.forkHub,
    frames: state.forkFrames,
    support: state.forkFrameSupport === true,
    moves: state.forkFrameMoves === true,
    holder: state.forkHolder,
    redraw: state.redraw,
    state: (id) => {
      const key = `forktest:${id}`;
      state.inspectors[key] ??= {};
      return state.inspectors[key];
    },
    entry: (id) => {
      for (const t of state.turns) {
        const e = forkTestEntry(t, id);
        if (e) return e;
      }
    },
  };
  parkForkFrames(forkTests);
  root.replaceChildren();
  const node = (tag, cls, text) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const human = readableTool;
  {
    const empty = node("section", "empty");
    const intro = node("div", "markdown intro-copy");
    renderMarkdown(
      intro,
      'i’m Q, a general-purpose agent with only two model-facing tools: `search_tools()` and `execute_code()`. i coordinate your tools with JavaScript in Bun, and can use Bash and Python for local computation. that lets me batch calls, filter data, and pass results between tools without putting every intermediate result into the model’s context. lmk what you want to work on.\n\np.s. u can fork me or any "open" agent on Agency right from this session (click on the fork in the top right if you’re interested)',
    );
    empty.append(intro);
    root.append(empty);
    if (state.turns.length) state.introFinished = true;
    const fullIntro = intro.innerHTML;
    streamIntro(root, intro, state);
    const forkButton = node("button", "fork-invite-toggle");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 32");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute(
      "d",
      "M6 2a1 1 0 0 1 2 0v9h3V2a1 1 0 0 1 2 0v9h3V2a1 1 0 0 1 2 0l.5 10c0 3-2 4.5-3.5 6L15.5 28a3.5 3.5 0 0 1-7 0L9 18c-1.5-1.5-3.5-3-3.5-6Z",
    );
    svg.append(path);
    forkButton.append(svg);
    forkButton.type = "button";
    forkButton.setAttribute("aria-label", "Customize Q");
    forkButton.title = "Customize Q";
    forkButton.dataset.control = "fork-invite";
    forkButton.disabled = !!state.forkSending;
    const forkDock = node("div", "fork-dock");
    const autoOn = autoEnabled(state);
    const autoButton = node("button", "auto-toggle");
    autoButton.type = "button";
    autoButton.dataset.control = "auto-mode";
    autoButton.setAttribute("aria-pressed", String(autoOn));
    autoButton.setAttribute(
      "aria-label",
      autoOn ? "Auto mode on" : "Auto mode off",
    );
    autoButton.title = autoOn
      ? "Auto mode is on: Q keeps working across turns until the goal is done. Click to turn it off."
      : "Turn on Auto mode: Q keeps working across turns until the goal is done.";
    autoButton.dataset.on = String(autoOn);
    const rocket = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "svg",
    );
    rocket.setAttribute("viewBox", "0 0 24 24");
    rocket.setAttribute("width", "20");
    rocket.setAttribute("height", "20");
    rocket.setAttribute("aria-hidden", "true");
    rocket.setAttribute("fill", "none");
    rocket.setAttribute("stroke", "currentColor");
    rocket.setAttribute("stroke-width", "1.7");
    rocket.setAttribute("stroke-linecap", "round");
    rocket.setAttribute("stroke-linejoin", "round");
    for (const d of ROCKET_PATHS) {
      const piece = document.createElementNS(rocket.namespaceURI, "path");
      piece.setAttribute("d", d);
      rocket.append(piece);
    }
    autoButton.append(rocket);
    autoButton.dataset.autoMode = autoOn ? "on" : "off";
    const motion = root.ownerDocument.documentElement.dataset.autoMotion;
    if (motion) {
      autoButton.classList.add(motion === "on" ? "launch" : "cool");
    }
    const toggleAuto = async () => {
      const next = !autoEnabled(state);
      state.autoClick = (state.autoClick ?? 0) + 1;
      const click = state.autoClick;
      const running = state.turns.findLast((t) => t.status === "running");
      state.autoPending = next;
      // Flip the theme on this frame, before the server round-trip.
      applyAutoTheme(root.ownerDocument, state);
      renderTerminal(root, state, view);
      const payload = { enabled: next };
      if (running?.id) payload.afterTurnId = running.id;
      try {
        await window.scene.send("q.autoMode", payload);
        if (state.autoQueued?.enabled === next) delete state.autoQueued;
      } catch (error) {
        if (click !== state.autoClick) return;
        if (busySendError(error, state)) {
          const active = state.turns.findLast((t) => t.status === "running");
          state.autoQueued = {
            enabled: next,
            afterTurnId: active?.id ?? state.autoQueued?.afterTurnId,
          };
          state.autoPending = next;
          if (!turnIsRunning(state)) flushAutoQueued(root, state, view);
          return;
        }
        delete state.autoPending;
        delete state.autoQueued;
        renderTerminal(root, state, view);
      }
    };
    // pointerdown, not click: streaming redraws replace this button between down and click.
    autoButton.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      state.autoPointerToggle = true;
      setTimeout(() => {
        state.autoPointerToggle = false;
      }, 700);
      void toggleAuto();
    });
    autoButton.addEventListener("click", () => {
      if (state.autoPointerToggle) {
        state.autoPointerToggle = false;
        return;
      }
      void toggleAuto();
    });
    const drawerMotion = root.ownerDocument.documentElement.dataset.autoMotion;
    if (drawerMotion)
      delete root.ownerDocument.documentElement.dataset.autoMotion;
    if (autoOn || drawerMotion === "off") {
      state.cancelAutoDrawerExit?.();
      state.cancelAutoDrawerExit = undefined;
    }
    const win = root.ownerDocument.defaultView;
    if (!autoOn && drawerMotion === "off" && win) {
      const timer = win.setTimeout(() => {
        state.cancelAutoDrawerExit = undefined;
        if (
          !root.isConnected ||
          root.ownerDocument.defaultView !== win ||
          root.ownerDocument !== globalThis.document
        )
          return;
        renderTerminal(root, state, view);
      }, 220);
      state.cancelAutoDrawerExit = () => win.clearTimeout(timer);
    }
    if (autoOn || state.cancelAutoDrawerExit) {
      const pill = node("div", "auto-pill");
      pill.dataset.control = "auto-pill";
      pill.setAttribute("role", "status");
      const label = autoPillText(state);
      pill.append(node("span", "dot"), node("span", "", label.main));
      if (label.sub) pill.append(node("span", "sub", label.sub));
      if (drawerMotion === "on") pill.classList.add("slide-out");
      if (!autoOn) {
        pill.classList.add("slide-in");
        pill.setAttribute("aria-hidden", "true");
      }
      forkDock.append(pill);
    }
    forkDock.append(autoButton, forkButton);
    root.prepend(forkDock);
    forkButton.addEventListener("click", async () => {
      if (state.forkSending) return;
      state.forkSending = true;
      forkButton.disabled = true;
      stopIntro(root);
      state.introFinished = true;
      intro.innerHTML = fullIntro;
      intro.dataset.streaming = "false";
      const origin = forkButton.getBoundingClientRect();
      const destination = node("section", "turn fork-destination");
      const marker = node("div", "prompt");
      marker.style.minHeight = "46px";
      destination.append(marker);
      root.append(destination);
      root.scrollTop = root.scrollHeight;
      window.dispatchEvent(new CustomEvent("q:panel-open", { detail: "fork" }));
      try {
        await pulseToPrompt(
          { x: origin.x + origin.width / 2, y: origin.y + origin.height / 2 },
          marker,
        );
        await window.scene.send(FORK_INVITATION_COMMAND, {});
      } catch {
        const error = node(
          "div",
          "fork-invite",
          "Couldn’t send the request. Try again.",
        );
        error.setAttribute("role", "alert");
        forkDock.append(error);
      } finally {
        destination.remove();
        state.forkSending = false;
        const current = root.querySelector('[data-control="fork-invite"]');
        if (current) current.disabled = false;
      }
    });
    if (!state.turns.length) return;
  }
  const older = olderUsage(state);
  if (older) {
    const line = node(
      "div",
      "cell-meta",
      `${older.turns} earlier turns · ${tokenLabel({ ...older, first: true })}`,
    );
    line.dataset.olderUsage = "true";
    root.append(line);
  }
  const promptFolds = [];
  for (const turn of state.turns) {
    const section = node("section", "turn");
    section.dataset.turnId = turn.id;
    const presentation = turnPresentation(
      turn,
      view?.revealing(turn),
      state.auto?.enabled === true && state.auto?.running === true,
    );
    section.dataset.status = presentation.kind;
    const prompt = node("div", "prompt"),
      promptBody = node("div", "prompt-body"),
      promptText = node("pre", "", turn.prompt);
    promptBody.append(node("span", "sigil", "›"), promptText);
    prompt.append(promptBody);
    if (!turn.autoContinuation) section.append(prompt);
    state.inspectors[`prompt:${turn.id}`] ??= { expanded: false };
    promptFolds.push([
      promptBody,
      promptText,
      state.inspectors[`prompt:${turn.id}`],
      `prompt:${turn.id}`,
    ]);
    const work = node("div", "work");
    state.work[turn.id] ??= {
      open: turn.status === "running",
      manual: false,
    };
    const workUI = state.work[turn.id];
    if (!workUI.manual) workUI.open = turn.status === "running";
    work.dataset.open = String(workUI.open);
    const workToggle = node("button", "work-toggle");
    workToggle.type = "button";
    workToggle.dataset.control = `work:${turn.id}`;
    workToggle.append(
      node(
        "span",
        `work-status ${presentation.kind}`,
        presentation.kind === "complete"
          ? ""
          : /^\d+ tool calls? running$/.test(presentation.label)
            ? "Running"
            : presentation.label,
      ),
    );
    if (presentation.hint)
      workToggle.append(node("span", "work-hint", presentation.hint));
    if (presentation.detail) workToggle.title = presentation.detail;
    workToggle.setAttribute("aria-expanded", String(workUI.open));
    const workDrawer = node("div", "cell-drawer");
    workDrawer.id = `work-${turn.id}`;
    workDrawer.inert = !workUI.open;
    workToggle.setAttribute("aria-controls", workDrawer.id);
    const workInner = node("div", "drawer-inner");
    const workBody = node("div", "work-body");
    workInner.append(workBody);
    workDrawer.append(workInner);
    work.append(workToggle, workDrawer);
    section.append(work);
    const autoTurn = state.auto?.turns?.[turn.id];
    if (turn.autoContinuation || (autoTurn ?? 0) > 1) {
      const n = autoTurn ?? 0;
      const chain = node("div", "auto-chain");
      chain.append(
        node(
          "span",
          "auto-chain-label",
          n > 1
            ? `Turn ${n} · auto · started without a “continue”`
            : "Auto · continued",
        ),
      );
      workBody.prepend(chain);
    }
    if (presentation.explain)
      section.append(node("p", "live-detail", presentation.explain));
    workToggle.addEventListener("click", () => {
      workUI.manual = true;
      workUI.open = !workUI.open;
      work.dataset.open = String(workUI.open);
      workToggle.setAttribute("aria-expanded", String(workUI.open));
      workDrawer.inert = !workUI.open;
    });
    const mainAnswer = presentation.finalAnswer ?? presentation.currentAnswer;
    let answerNode;
    const savedDisclosure = (ref) => {
      const inspector = node("details", "saved-inline");
      inspector.open = !!state.inspectors[ref.id];
      inspector.addEventListener("toggle", () => {
        state.inspectors[ref.id] = inspector.open;
      });
      const summary = node(
        "summary",
        "",
        `${ref.available ? "saved" : "not retained"} · ${formatSize(ref.bytes)}`,
      );
      summary.dataset.control = `saved:${ref.id}`;
      inspector.append(summary);
      const entry = node("div", "saved-entry");
      entry.append(node("code", "saved-id", ref.id));
      const preview = node("pre", "saved-preview");
      const text = ref.available
        ? ref.preview || "Preview unavailable. Retrieve by ID."
        : ref.reason || "Not retained.";
      let cursor = 0;
      for (const match of text.matchAll(/https?:\/\/[^\s<>"'}\])]+/g)) {
        preview.append(
          document.createTextNode(text.slice(cursor, match.index)),
        );
        const link = node("a", "", match[0]);
        link.href = match[0];
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        preview.append(link);
        cursor = match.index + match[0].length;
      }
      preview.append(document.createTextNode(text.slice(cursor)));
      entry.append(preview);
      inspector.append(entry);
      return inspector;
    };
    const compaction = compactionSummary(turn);
    let activity = node("div", "activity");
    for (const row of turn.rows) {
      if (row.kind === "result") continue;
      const waitRow = compactionWaitRow(row, compaction);
      if (waitRow === null) continue;
      if (waitRow !== undefined) {
        activity.append(node("div", "nested-call", waitRow));
        continue;
      }
      if (row.kind === "tool" || row.kind === "local") {
        if (!row.parent || !turn.rows.some((r) => r.id === row.parent)) {
          activity.append(
            node(
              "div",
              row.status === "approval"
                ? "approval-note"
                : ["failed", "unknown", "cancelled"].includes(row.status)
                  ? "failure-note"
                  : "nested-call",
              `${human(row.label)} · ${row.note || row.status}`,
            ),
          );
        }
        continue;
      }
      if (row.kind === "answer") {
        const answer = node(
          "article",
          row === mainAnswer ? "answer" : "answer progress",
        );
        const body = node("div", "markdown");
        renderMarkdown(body, view ? view.text(row) : row.body || "");
        if ((row.body || "").trim() === FORK_INTRO)
          body.classList.add("fork-introduction");
        answer.append(body);
        if (row === mainAnswer) {
          answerNode = answer;
        } else {
          workBody.append(activity, answer);
          activity = node("div", "activity");
        }
        continue;
      }
      if (row.kind === "error" || row.kind === "prompt") {
        section.append(
          node(
            "div",
            row.kind === "error" ? "error-banner" : "steering",
            row.body,
          ),
        );
        continue;
      }
      // A step shows its title; its code, calls and result stay folded until the user opens it.
      state.cells[row.id] ??= { open: false, expanded: {} };
      const ui = state.cells[row.id];
      const nested = turn.rows.filter((r) => r.parent === row.id);
      const pending = nested.some((r) => r.status === "approval");
      const asking = row.awaitsUser || nested.some((r) => r.awaitsUser);
      const failed =
        !asking &&
        (["failed", "error", "cancelled", "unknown"].includes(row.status) ||
          nested.some((r) =>
            ["failed", "error", "cancelled", "unknown"].includes(r.status),
          ));
      const result = turn.rows.find((r) => r.id === `result:${row.id}`)?.body;
      const title = stepTitle(row);
      const cell = node("div", "cell");
      cell.dataset.rowId = row.id;
      cell.dataset.open = String(ui.open);
      const toggle = node("button", "cell-toggle");
      toggle.type = "button";
      toggle.dataset.control = `toggle:${row.id}`;
      const status = pending ? "approval" : failed ? "failed" : row.status;
      const head = node("span", "cell-head");
      head.append(
        node("span", "cell-title", title),
        node(
          "span",
          "cell-meta",
          [duration(row), tokenLabel(row.usage)].filter(Boolean).join(" · "),
        ),
      );
      // The arrow is its own fixed slot beside the header text, so a meta line that wraps never leaves it on a line of its own.
      toggle.append(
        node(
          "span",
          `activity-icon ${status}`,
          pending ? "◷" : failed ? "!" : status === "completed" ? "✓" : "·",
        ),
        head,
        node("span", "chevron", "›"),
      );
      toggle.title =
        "Tokens reported for the model request that produced this cell; execution itself does not consume model tokens.";
      toggle.setAttribute("aria-expanded", String(ui.open));
      const drawer = node("div", "cell-drawer");
      drawer.id = `drawer-${row.id}`;
      toggle.setAttribute("aria-controls", drawer.id);
      drawer.inert = !ui.open;
      const inner = node("div", "drawer-inner");
      const panel = node("div", "cell-panel");
      const excerpt = (text, kind, limit) => {
        const lines = text.split("\n");
        const expanded = !!ui.expanded[kind];
        const block = node("div", "excerpt");
        const content = node(
          "pre",
          kind === "code" ? "code-content" : "result-content",
        );
        content.id = `${kind}-${row.id}`;
        content.innerHTML = highlighted(
          expanded ? text : lines.slice(0, limit).join("\n"),
          kind === "code" ? "javascript" : "json",
        );
        block.append(content);
        if (lines.length > limit) {
          const more = node(
            "button",
            "more-lines",
            expanded
              ? "Collapse " + kind
              : `… ${lines.length - limit} more lines · expand ${kind}`,
          );
          more.type = "button";
          more.dataset.control = `${kind}:${row.id}`;
          more.setAttribute("aria-controls", content.id);
          more.setAttribute("aria-expanded", String(expanded));
          more.addEventListener("click", () => {
            ui.expanded[kind] = !ui.expanded[kind];
            const top = root.scrollTop;
            renderTerminal(root, state, view);
            root.scrollTop = top;
          });
          block.append(more);
        }
        return block;
      };
      panel.append(excerpt(row.body || "No code recorded.", "code", 4));

      if (nested.length) {
        const tree = node("div", "nested-calls");
        for (const group of executionGroups(nested)) {
          const branch = node("div", "call-group");
          if (group.length > 1)
            branch.title = `${group.length} overlapping calls`;
          for (const n of group) {
            state.cells[n.id] ??= { open: false, expanded: {} };
            const toolUI = state.cells[n.id];
            const item = node("details", `nested-call ${n.status}`);
            item.open = toolUI.open;
            item.addEventListener("toggle", () => {
              toolUI.open = item.open;
            });
            const heading = node("summary", "call-heading");
            heading.dataset.control = `tool:${n.id}`;
            heading.append(
              node(
                "span",
                "tool-name",
                `${n.status === "completed" ? "✓" : n.status === "pending" ? "◷" : "·"} ${human(n.label)}`,
              ),
              node(
                "span",
                "call-state",
                [
                  n.status === "pending"
                    ? "queued"
                    : n.status === "completed"
                      ? ""
                      : n.status === "inProgress"
                        ? "running"
                        : n.status,
                  duration(n),
                ]
                  .filter(Boolean)
                  .join(" · "),
              ),
              node("span", "tool-chevron", "⌄"),
            );
            item.append(heading);
            const previews = node("div", "tool-previews");
            if (n.arguments) {
              const args = node("pre", "result-content arguments");
              args.innerHTML = highlighted(n.arguments, "json");
              previews.append(args);
            }
            if (n.preview) {
              const lines = n.preview.split("\n"),
                expanded = !!toolUI.expanded.result;
              const output = node("pre", "result-content tool-output");
              output.innerHTML = highlighted(
                expanded ? n.preview : lines.slice(0, 2).join("\n"),
                "json",
              );
              previews.append(output);
              if (lines.length > 2) {
                const more = node(
                  "button",
                  "more-lines",
                  expanded
                    ? "Collapse result"
                    : `… ${lines.length - 2} more lines · expand result`,
                );
                more.type = "button";
                more.dataset.control = `result:${n.id}`;
                more.setAttribute("aria-expanded", String(expanded));
                more.addEventListener("click", () => {
                  toolUI.expanded.result = !expanded;
                  renderTerminal(root, state, view);
                });
                previews.append(more);
              }
            }
            if (["failed", "unknown", "cancelled", "denied"].includes(n.status))
              previews.append(
                node(
                  "div",
                  "tool-error",
                  "Call did not complete successfully.",
                ),
              );
            const evidence = turn.saved?.find((ref) => ref.id === n.id);
            if (evidence) previews.append(savedDisclosure(evidence));
            item.append(previews);
            branch.append(item);
          }
          tree.append(branch);
        }
        panel.append(tree);
      }
      if (result) panel.append(excerpt(result, "result", 2));
      const saved = turn.saved?.find((ref) => ref.id === row.id);
      if (saved) panel.append(savedDisclosure(saved));
      inner.append(panel);
      drawer.append(inner);
      const live = row.root ? liveCellOutput(turn, row) : undefined;
      if (live) {
        const box = node("div", "cell-live");
        box.dataset.liveRow = row.id;
        if (live.hidden)
          box.append(
            node(
              "div",
              "cell-live-note",
              "… " +
                live.hidden +
                " earlier line" +
                (live.hidden === 1 ? "" : "s"),
            ),
          );
        box.append(node("pre", "cell-live-text", live.text));
        if (live.truncated)
          box.append(
            node(
              "div",
              "cell-live-note",
              "Live output paused (display limit); the full result appears when this step finishes.",
            ),
          );
        cell.append(toggle, box, drawer);
      } else cell.append(toggle, drawer);
      toggle.addEventListener("click", () => {
        ui.open = !ui.open;
        cell.dataset.open = String(ui.open);
        toggle.title =
          "Tokens reported for the model request that produced this cell; execution itself does not consume model tokens.";
        toggle.setAttribute("aria-expanded", String(ui.open));
        drawer.inert = !ui.open;
      });
      activity.append(cell);
    }
    if (activity.childNodes.length && !activity.parentNode)
      workBody.append(activity);
    const summary = workSummary(turn);
    const usage = turnUsage(state.metricsLedger?.turns.get(turn.id));
    if (usage) summary.push(tokenLabel({ ...usage, first: true }));
    else {
      const partial = incompleteTurnUsage(
        state.metricsLedger?.turns.get(turn.id),
      );
      if (partial) summary.push(incompleteLabel(partial));
    }
    const receipt = node("div", "receipt");
    receipt.append(
      node(
        "span",
        presentation.kind === "complete" ? "receipt-dot" : "receipt-status",
        presentation.kind === "complete" ? "✓" : "",
      ),
    );
    for (const [index, part] of summary.entries()) {
      const item = node("span", "", part);
      if (index === 0 && elapsedLabel(turn) !== null) {
        item.dataset.elapsedTurn = turn.id;
        item.title = "Elapsed time, including approval waits";
      }
      receipt.append(item);
    }
    if (turn.clipped) receipt.append(node("span", "", "recent activity shown"));
    for (const ref of turn.saved ?? []) {
      if (!turn.rows.some((row) => row.id === ref.id))
        workBody.append(savedDisclosure(ref));
    }
    workToggle.append(receipt);
    const hasDetails = workBody.childElementCount > 0;
    if (hasDetails && turn.status !== "running") {
      const indicator = node("span", "summary-chevron", "⌄");
      indicator.setAttribute("aria-hidden", "true");
      workToggle.append(indicator);
    }
    if (hasDetails) workToggle.title = "Show or hide execution details";
    else {
      const summaryLine = node("div", "work-toggle");
      summaryLine.append(...workToggle.childNodes);
      workToggle.replaceWith(summaryLine);
      workDrawer.remove();
    }

    const note = completionNote(
      presentation,
      hasDetails,
      turn.rows.some((r) => r.kind === "error"),
    );
    if (note) section.append(node("div", "completion-note", note));
    if (presentation.kind === "approval")
      section.append(
        node(
          "div",
          "approval-note",
          "Review the read or write request in Agency to continue.",
        ),
      );
    if (answerNode) section.append(answerNode);
    if (turn.forkReview) {
      const id = `fork:${turn.id}`;
      state.inspectors[id] ??= { open: false };
      section.append(
        renderForkReview(turn.forkReview, state.inspectors[id], forkTests),
      );
    }
    for (const entry of turn.forkTests ?? [])
      if (turn.forkReview?.test?.testId !== entry.testId)
        section.append(renderForkTest(entry, forkTests));
    if (state.forkWindow)
      section.append(...state.forkWindow.placeholders(state, turn));
    const remaining = unassignedUsage(
      turn,
      state.metricsLedger?.turns.get(turn.id),
    );
    for (const request of remaining) {
      const label =
        request.kind === "tools"
          ? "code / discovery request"
          : "model response";
      const line = node(
        "div",
        "request-usage",
        `${label} · ${tokenLabel({ ...request, first: true })}`,
      );
      line.dataset.usageRequest = String(request.request);
      line.title =
        "Provider-reported model request usage. Counted once in the turn total.";
      section.append(line);
    }
    root.append(section);
  }
  for (const [body, pre, ui, control] of promptFolds)
    collapsePrompt(body, pre, ui, control);
  mountForkFrames(root, forkTests);
  if (focused) {
    const el = [...root.querySelectorAll("[data-control]")].find(
      (e) => e.dataset.control === focused,
    );
    el?.focus({ preventScroll: true });
  }
}
if (globalThis.window !== undefined && window.scene) {
  const state = createTerminalState(),
    root = document.getElementById("terminal");
  // Nested fork test frames: messages count only when they come from a registered frame's own window, and nothing is forwarded to Agency.
  const forkHub = createForkTestHub({
    entryFor: (testId) => {
      for (const t of state.turns) {
        const e = forkTestEntry(t, testId);
        if (e) return e;
      }
    },
    redraw: () => state.redraw(),
  });
  state.forkHub = forkHub;
  state.forkFrameSupport =
    globalThis.HTMLIFrameElement !== undefined &&
    "srcdoc" in HTMLIFrameElement.prototype;
  state.forkFrameMoves =
    globalThis.Element !== undefined &&
    isFunction(Element.prototype.moveBefore);
  {
    const holder = document.createElement("div");
    holder.hidden = true;
    holder.setAttribute("aria-hidden", "true");
    document.body.append(holder);
    state.forkHolder = holder;
  }
  // The live fork window: one fixed layer outside the redraw root, so its iframe never reloads.
  const forkWin = createForkWindow({
    document,
    redraw: () => state.redraw(),
    send: (name, data) => window.scene.send(name, data),
    getRoot: () => root,
    observe: (node, cb) => {
      if (globalThis.ResizeObserver === undefined) return () => {};
      const o = new ResizeObserver(cb);
      o.observe(node);
      return () => o.disconnect();
    },
  });
  state.forkWindow = forkWin;
  window.addEventListener("message", (e) => {
    forkHub.handle(e);
    forkWin.handleMessage(e);
  });
  window.addEventListener("resize", () => forkWin.place());

  let scheduled = false,
    followOutput = true,
    unseen = false,
    connectionMode = "live",
    replaying = false;
  const reveal = createReveal();
  let lastDraw = 0;
  const reduced = () =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const jump = document.getElementById("new-activity");
  const updateJump = () => {
    const atBottom =
      root.scrollHeight - root.clientHeight - root.scrollTop <= 40;
    if (atBottom) unseen = false;
    jump.hidden = followOutput || atBottom || !unseen;
  };
  root.addEventListener("scroll", () => {
    forkWin.place();
    followOutput = root.scrollHeight - root.clientHeight - root.scrollTop <= 40;
    if (followOutput) unseen = false;
    updateJump();
  });
  root.addEventListener("click", (e) => {
    const button = e.target.closest("button");
    // Header controls (Auto rocket, fork, the Auto drawer) are chrome, not transcript reading.
    if (
      button &&
      !button.closest(
        ".fork-dock, .header-actions, .auto-toggle, .fork-invite-toggle, .fork-trigger",
      )
    )
      followOutput = false;
  });
  jump.addEventListener("click", () => {
    followOutput = true;
    unseen = false;
    root.scrollTop = root.scrollHeight;
    updateJump();
  });
  state.redraw = () => {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(draw);
    }
  };
  const draw = () => {
    scheduled = false;
    const now = performance.now();
    // Paced reveal: advance shown lengths, redraw at most ~30 times a second while any is running.
    if (lastDraw && now - lastDraw < 32 && reveal.advance(state, now)) {
      scheduled = true;
      requestAnimationFrame(draw);
      return;
    }
    lastDraw = now;
    const revealing = reveal.advance(state, now);
    const top = root.scrollTop;
    // Anchor to the visible turn as completed Work collapses above it.
    const anchor = [...root.querySelectorAll(".turn")].find(
      (el) => el.offsetTop + el.offsetHeight > root.offsetTop + top,
    );
    const offset = anchor ? anchor.offsetTop - top : 0;
    renderTerminal(root, state, reveal);
    forkWin.update(state, { replay: replaying });
    const restored = anchor
      ? [...root.querySelectorAll(".turn")].find(
          (el) => el.dataset.turnId === anchor.dataset.turnId,
        )
      : null;
    root.scrollTop = followOutput
      ? root.scrollHeight
      : restored
        ? restored.offsetTop - offset
        : top;
    updateJump();
    forkWin.sync();
    const connection = document.getElementById("connection");
    connection.hidden = connectionMode === "live";
    connection.textContent = connectionMode;
    if (revealing && !scheduled) {
      scheduled = true;
      requestAnimationFrame(draw);
    }
  };
  window.scene.onEvent(
    (event, replay) => {
      event = invitationHistory([event])[0];
      reveal.seed(state);
      if (
        !replay &&
        event.payload?.type === "echoCommand" &&
        event.payload.command?.type === "prompt"
      ) {
        followOutput = true;
        unseen = false;
      }
      replaying = replay === true;
      if (reduceEvent(state, event)) {
        // A live session's relayed page and events update only the window, never the whole transcript.
        const relay =
          event.payload?.type === "custom" &&
          (event.payload.name === "q.forkScene" ||
            event.payload.name === "q.forkEvent") &&
          isString(event.payload.data?.sessionId);
        if (relay) {
          forkWin.update(state, { replay: replaying });
          return;
        }
        // Only text that arrives live in the current turn is paced; replay, bootstrap and restore show whole.
        reveal.observe(state, {
          animate:
            !replay && event.payload?.name !== "q.bootstrap" && !reduced(),
          now: performance.now(),
        });
        const autoChrome =
          event.payload?.type === "custom" &&
          event.payload.name === "q.autoMode";
        if (!replay && !followOutput && !autoChrome) unseen = true;
        if (!scheduled) {
          scheduled = true;
          requestAnimationFrame(draw);
        }
      }
    },
    { transient: true },
  );
  window.scene.onStatus((status) => {
    connectionMode = status.mode;
    forkWin.setStatus(status);
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(draw);
    }
  });
  // Tick only the elapsed text: do not rebuild disclosures, shift scroll, or flag new activity.
  const clock = setInterval(() => {
    for (const turn of state.turns) {
      if (turn.status !== "running") continue;
      const el = [...root.querySelectorAll("[data-elapsed-turn]")].find(
        (el) => el.dataset.elapsedTurn === turn.id,
      );
      if (el) el.textContent = elapsedLabel(turn) ?? "";
    }
  }, 1000);
  window.addEventListener("pagehide", () => clearInterval(clock), {
    once: true,
  });
  draw();
}
