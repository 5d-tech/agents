// The live fork test window: one fixed layer OUTSIDE the transcript's redraw tree, so the fork's iframe is created once and never reloads.
// Driven by `q.forkSession` status events and the session's relayed page and events (state in fork-test-state.js, keyed by sessionId).
//   docked     the layer follows a placeholder slot rendered in the turn that started the session (ResizeObserver + scroll)
//   expanded   fills Q's scene viewport below the pinned-controls band (fullscreen is not allowed in Agency's frame)
//   minimized  a corner player at the gutter, draggable: the same iframe, scaled down by CSS, with a compact header; clicking the preview restores
//   Focus order: the layer is last in the DOM, so a docked window has an entry stop and an exit stop inside its slot in the transcript; Tab moves between them and the window.
// Everything the user types goes to Q as scene input (`q.forkSession.send|sceneInput|stop`); Agency refuses scene input while a turn runs,
// so one message is held until Q is idle. Nothing from the fork's page reaches Agency except through those named commands.

import {
  isFunction,
  isNumber,
  isObjectValue,
  isString,
} from "../src/runtime-value.ts";
import { createBootNode, FADE_MS, PHASE_TEXT, revealAt } from "./fork-boot.js";
import { createFrameHub, frameDocument } from "./fork-frame.js";
import { applyFrameMessage, BOOT_PREFIX } from "./fork-test-state.js";
import { renderMarkdown } from "./markdown.js";

/** The relay's caps (src/fork-relay.ts MAX_RELAY_EVENTS, MAX_RELAY_EVENT_CHARS, MAX_EVENT_BYTES): past them the fork's newer events never reach this window, so its chat stops there and says so. */
export const RELAY_EVENTS = 1500,
  RELAY_EVENT_CHARS = 1_500_000,
  RELAY_EVENT_BYTES = 48 * 1024;

/** Agency's one row of the field: a draft whose scrollHeight passes ONE_ROW + 2 wraps. */
const ONE_ROW = 38;
/** The user's "Add $1" for a session that used its budget ($1 to start, then more on request, at most $10 in all). */
export const ADD_BUDGET = "q.forkSession.addBudget",
  BUDGET_STEP_USD = 1;
export const SEND = "q.forkSession.send",
  SCENE_INPUT = "q.forkSession.sceneInput",
  STOP = "q.forkSession.stop",
  SYNC = "q.forkSession.sync",
  FILE = "q.forkSession.file",
  REMOVE_FILE = "q.forkSession.removeFile";
/** A file added here goes to the test session in pieces, each a scene command (Portal echoes every command into Q's chat log), so it stays small. Matches the server's limits. */
export const FILE_MAX_BYTES = 2 * 1024 * 1024,
  PIECE_BYTES = 36000,
  MESSAGE_FILES_MAX = 10;
/** Agency's size words for a file (transcript/model/content-blocks.ts formatByteSize). */
export function byteSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GiB`;
}
/** Agency's chip caption (chat-files/model/composer-files.ts attachmentCaption). */
export function fileCaption(a) {
  if (a.state === "uploading")
    return `Uploading ${Math.min(100, Math.round((a.loaded / Math.max(a.size, 1)) * 100))}%`;
  if (a.state === "ready") return byteSize(a.size);
  return a.reason;
}
export const HELD_TEXT = "Held: sends when Q is free";
export const RETRY_MS = 1500;
/** A first click on Stop only arms it; the arm lapses after this long without a second click. */
export const CONFIRM_MS = 6000;
/** After a stop command succeeds, how long the window waits for the `stopped` status before it asks the server and goes back to the real state. */
export const STOP_CHECK_MS = 4000;
/** While a session shows answering or stopping, or a message is held, and Q is idle, the window asks the server for the status that was produced outside any turn (a budget, idle or crash stop; the end of an answer that outlived Q's turn). One ask in flight, at most one per this long. */
export const SYNC_MS = 3000;
const MAX_TEXT = 2000;
const clip = (text, max) =>
  text.length > max ? text.slice(0, max) + "…" : text;
const money = (n, places) =>
  Number.isFinite(n) ? `$${n.toFixed(places)}` : "";
const isBusyError = (e) => /not-ready-or-busy/.test(String(e?.message ?? e));

const STATE_LABEL = {
  booting: ["○", "Building"],
  starting: ["○", "Starting"],
  ready: ["●", "Ready"],
  busy: ["●", "Answering"],
  stopping: ["●", "Stopping"],
  stopped: ["■", "Stopped"],
};
// Page input: at most one forward a second; a page that keeps sending without the user touching it is paused after a few.
export const INPUT_MIN_MS = 1000,
  UNPROMPTED_BURST = 3,
  GESTURE_WINDOW_MS = 3000;
/** The spend in words: a lower bound ("at least") while some request's usage is unknown, never a plain figure that hides it. */
export function spendText(s) {
  const spent = money(s.spentUsd, s.spentUsd < 1 ? 4 : 2),
    budget = money(s.budgetUsd, 2);
  if (!spent) return "";
  const lead = s.costComplete === false ? `at least ${spent}` : spent;
  return budget ? `${lead} of ${budget}` : lead;
}
// 16px line icons, one path each.
// Agency's input-bar icons, copied from app.agency (24px viewBox, stroke 2): add, dictate, send (return arrow).
const AGENCY_ICONS = {
  add: "M5 12h14m-7 7V5",
  dictate:
    "M12 19v2m0-2a7 7 0 0 1-6.93-6M12 19a7 7 0 0 0 6.929-6M12 16a4 4 0 0 1-4-4V7a4 4 0 1 1 8 0v5a4 4 0 0 1-4 4Z",
  send: "M9.5 9.5 5 14l4.5 4.5m-4-4.5H16a2 2 0 0 0 2-2V5",
};
// Agency's attachment chip glyphs (paperclip and close), drawn on a 16px box.
const FILE_ICONS = {
  clip: "M10.5 4.5 5.8 9.2a1.5 1.5 0 0 0 2.1 2.1l4.9-4.9a3 3 0 0 0-4.2-4.2L3.7 7.1a4.5 4.5 0 0 0 6.4 6.4L13 10.6",
  close: "M4.5 4.5l7 7M11.5 4.5l-7 7",
};
const ICONS = {
  expand: "M9.5 3H13v3.5M6.5 13H3V9.5M13 3L9 7M3 13l4-4",
  dock: "M13 6.5H9.5V3M3 9.5h3.5V13M9.5 6.5L13 3M6.5 9.5L3 13",
  minimize: "M4 12h8",
  stop: "M5 5h6v6H5z",
  close: "M4.5 4.5l7 7M11.5 4.5l-7 7",
  move: "M6 4v.01M10 4v.01M6 8v.01M10 8v.01M6 12v.01M10 12v.01",
  send: "M3.5 8h9M8.5 4l4 4-4 4",
  chat: "M2.5 4.5a1.5 1.5 0 011.5-1.5h8a1.5 1.5 0 011.5 1.5v5a1.5 1.5 0 01-1.5 1.5H7l-3 2.5V11a1.5 1.5 0 01-1.5-1.5z",
};
/** A limit in words: 10 → "10 minutes", 1 → "1 minute", 90 s → "90 seconds", 120 s → "2 minutes". */
export function durationWords(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return "";
  const unit = (v, w) => `${+v.toFixed(2)} ${v === 1 ? w : w + "s"}`;
  if (n >= 3600 && n % 3600 === 0) return unit(n / 3600, "hour");
  if (n >= 60 && n % 60 === 0) return unit(n / 60, "minute");
  return n < 60 ? unit(n, "second") : unit(n / 60, "minute");
}
/** `session` (the view) supplies the effective limits; without it the defaults are named. */
/** The stop reason in words. The server's reason strings are matched loosely so a new one still reads sensibly. */
export function stopReasonText(reason, session) {
  const r = String(reason ?? "").toLowerCase();
  if (!r) return "Stopped";
  if (r === "turn_timeout")
    return `Stopped: an answer took longer than ${durationWords(session?.answerSeconds) || "2 minutes"} and was cancelled, so its cost is unknown`;
  if (r === "turn_cancelled")
    return "Stopped: an answer was cancelled, so its cost is unknown";
  if (r === "unknown_usage")
    return "Stopped: a model response reported no usage, so the spend can’t be confirmed";
  if (/idle|timeout/.test(r))
    return `Stopped after ${durationWords((session?.idleMinutes ?? 10) * 60)} without input`;
  if (/budget|spend|limit/.test(r)) return "Stopped at the spend limit";
  if (/crash|exit|died/.test(r)) return "The fork stopped unexpectedly";
  if (/restart/.test(r)) return "Q restarted, so the session was closed";
  if (/shutdown/.test(r)) return "Q shut down";
  if (/^(user|stop|stopped|window|request|tool)/.test(r))
    return "Stopped on request";
  return `Stopped: ${r.replace(/_/g, " ")}`;
}
/** What the cleanup check found; `warn` when anything was left behind or it was never reported. */
export function cleanupText(cleanup) {
  if (!cleanup || !isObjectValue(cleanup))
    return { text: "Cleanup was not reported.", warn: true };
  const left = cleanup.processesLeft,
    removed = cleanup.dirRemoved;
  if (left === 0 && removed === true)
    return {
      text: "Cleaned up: no processes left, files removed.",
      warn: false,
    };
  const parts = [];
  if (left !== 0)
    parts.push(
      Number.isInteger(left)
        ? `${left} ${left === 1 ? "process is" : "processes are"} still running`
        : "a running process may remain",
    );
  if (removed !== true) parts.push("files were not removed");
  return { text: `Cleanup incomplete: ${parts.join("; ")}.`, warn: true };
}
/** While the fork answers: the tool it is using right now, when it is using one. */
function progressText(entry) {
  const last = entry.events[entry.events.length - 1]?.payload;
  return last?.type === "toolCall" &&
    last.status === "inProgress" &&
    isString(last.toolName)
    ? `using ${clip(last.toolName, 60)}`
    : "";
}

/**
 * deps: `document`; `send(name,data)` (the scene's send); `getRoot()` (the transcript element, for the slot and its rect);
 * `viewport()` -> {w,h,pad}; `observe(element,callback)` -> disconnect (ResizeObserver); `timers` ({setTimeout,clearTimeout}); `now()`.
 */
export function createForkWindow(deps) {
  const doc = deps.document,
    timers = deps.timers ?? {
      setTimeout: (f, ms) => setTimeout(f, ms),
      clearTimeout: (t) => clearTimeout(t),
    };
  const viewport =
    deps.viewport ??
    (() => ({
      w: innerWidth,
      h: innerHeight,
      pad:
        parseFloat(
          getComputedStyle(doc.documentElement).getPropertyValue("--pad"),
        ) || 20,
    }));
  const el = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const button = (cls, label, aria) => {
    const b = el("button", cls, label);
    b.type = "button";
    if (aria) b.setAttribute("aria-label", aria);
    return b;
  };
  /** An icon-only button: the name is its aria-label and its tooltip; the glyph is replaced as the state changes. */
  const iconButton = (cls, icon, name) => {
    const b = button(`fw-icon ${cls}`, undefined, name);
    b.setAttribute("title", name);
    setIcon(b, icon);
    return b;
  };
  function setIcon(b, icon) {
    if (b.dataset.icon === icon) return;
    b.dataset.icon = icon;
    b.textContent = "";
    if (!doc.createElementNS) return;
    const ns = "http://www.w3.org/2000/svg",
      svg = doc.createElementNS(ns, "svg"),
      path = doc.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", ICONS[icon]);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    b.append(svg);
  }
  /** One of Agency's own icons, at its own size: the whole content of its button. */
  function setAgencyIcon(b, icon, size) {
    b.textContent = "";
    if (!doc.createElementNS) return;
    const ns = "http://www.w3.org/2000/svg",
      svg = doc.createElementNS(ns, "svg"),
      path = doc.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", AGENCY_ICONS[icon]);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    b.append(svg);
  }
  const agencyButton = (cls, icon, name, size) => {
    const b = button(cls, undefined, name);
    setAgencyIcon(b, icon, size);
    return b;
  };
  const label = (b, name) => {
    b.setAttribute("aria-label", name);
    b.setAttribute("title", name);
  };
  const clock = () => (deps.now ? deps.now() : Date.now());
  function clearTimeout_(u) {
    if (u.confirmTimer !== null && u.confirmTimer !== undefined) {
      timers.clearTimeout(u.confirmTimer);
      u.confirmTimer = null;
    }
  }
  /** Drop the armed Stop (a second click is needed again). */
  function disarm(u, redraw) {
    clearTimeout_(u);
    if (u.confirmStop) {
      u.confirmStop = false;
      if (redraw) render();
    }
  }
  const reduced = () =>
    deps.reducedMotion
      ? deps.reducedMotion()
      : isFunction(globalThis.matchMedia) &&
        matchMedia("(prefers-reduced-motion: reduce)").matches === true;

  let sessions = { order: [], byId: {} }; // the scene state's `forkSessions` (set by update)
  let layer = null,
    parts = {},
    hub = null,
    frame = null,
    observed = null,
    disconnect = null,
    disconnectRoot = null;
  let status = { mode: "replay", busy: true };
  const uis = {}; // per-session window state: {mode,restore,pos,dismissed,draft,notice,error,stopping,lastState}
  let held = null,
    sending = null,
    refused = false,
    retryTimer = null,
    syncTimer = null,
    syncing = false;
  let chat = null; // what the fork's chat already shows: {sessionId, done (events drawn), tools (row by toolCallId)}
  let emptyBar = null; // the input bar's height with an empty draft (the grow-up base)
  // Attached files of the current session, as Agency's composer keeps them: {id, name, size, mimeType, state:'uploading'|'ready'|'failed', loaded, path?, reason?, file?, sessionId}.
  let attachments = [],
    uploading = null,
    uploadSeq = 0;
  let drag = null;
  const frameSeen = { over: false, focusAt: undefined }; // what this window itself observed about the user and the fork's frame
  const win = deps.window ?? doc.defaultView;
  let boot = null,
    replaying = false; // the boot animation: {id,owner,state:'wait'|'reveal'|'fail'|'done',t0,revealAt,timer,node,reduced}
  let docks = { entry: null, exit: null }; // the focus stops in the current docked slot (rebuilt with each transcript redraw)

  const ui = (id) => {
    uis[id] ??= {
      mode: "docked",
      restore: "docked",
      pos: null,
      dismissed: false,
      lastState: undefined,
    };
    return uis[id];
  };
  const currentId = () => {
    for (let i = sessions.order.length - 1; i >= 0; i--) {
      const id = sessions.order[i];
      if (sessions.byId[id] && !ui(id).dismissed) return id;
    }
    return undefined;
  };
  const entryOf = (id) => (id ? sessions.byId[id] : undefined);
  const current = () => entryOf(currentId());
  const stopped = (entry) => entry?.session.state === "stopped";
  const composerDisabled = (entry) =>
    !entry ||
    status.mode === "readOnly" ||
    stopped(entry) ||
    ui(entry.sessionId).stopping === true ||
    entry.session.state === "booting" ||
    entry.session.state === "stopping";

  // ---- sending: one held message; sent once Q is idle ------------------------------------------------------------
  const canSend = (item) => {
    const entry = current();
    if (!entry || item.sessionId !== entry.sessionId) return false;
    if (status.mode !== "live" || status.busy || refused) return false;
    // A stop needs only an idle Q. Anything else goes out while the fork is ready or shown as answering: the window's "Answering" can be stale (a send that
    // outlived Q's turn finished with its status still buffered), and a send is what makes the server flush it. If the fork really is busy the server refuses with
    // `busy` and its fresh status names the refused input, so the typed text comes back (giveBackRefused).
    return (
      item.kind === "stop" ||
      entry.session.state === "ready" ||
      entry.session.state === "busy"
    );
  };
  /** The stop was accepted: if no `stopped` status follows soon (the status was lost or never sent), ask the server and show the real state again. */
  function watchStop(id) {
    const u = ui(id);
    clearStopWatch(u);
    u.stopWatch = timers.setTimeout(() => {
      u.stopWatch = null;
      const entry = entryOf(id);
      if (!entry || stopped(entry) || !u.stopping) return;
      u.stopping = false;
      render();
      // A repeated stop is idempotent on the server and ends by announcing the session's status.
      try {
        Promise.resolve(deps.send(STOP, { sessionId: id })).catch(() => {});
      } catch {}
    }, STOP_CHECK_MS);
  }
  function clearStopWatch(u) {
    if (u.stopWatch !== null && u.stopWatch !== undefined) {
      timers.clearTimeout(u.stopWatch);
      u.stopWatch = null;
    }
  }
  // ---- sync: status the server could only buffer -------------------------------------------------------------------
  /** True while the window shows something that a status produced outside any turn would change, and Q is idle so the server can answer. */
  function needsSync() {
    const e = current();
    if (!e || status.mode !== "live" || status.busy) return false;
    const st = e.session.state;
    return (
      st === "busy" ||
      st === "stopping" ||
      (held !== null && held.sessionId === e.sessionId && st !== "stopped")
    );
  }
  function scheduleSync() {
    if (syncTimer !== null || syncing || !needsSync()) return;
    syncTimer = timers.setTimeout(() => {
      syncTimer = null;
      const e = current();
      // Not while a command of ours is in flight (its turn brings status itself); try again later.
      if (!e || !needsSync()) {
        return;
      }
      if (sending) {
        scheduleSync();
        return;
      }
      syncing = true;
      let r;
      try {
        r = Promise.resolve(deps.send(SYNC, { sessionId: e.sessionId }));
      } catch (err) {
        r = Promise.reject(err);
      }
      // A refusal (Q is running a turn) is harmless: that turn's own status arrives. Either way ask again later if it still matters.
      r.catch(() => {}).then(() => {
        syncing = false;
        scheduleSync();
      });
    }, SYNC_MS);
  }
  function drop(item, message) {
    try {
      item?.fail?.(new Error(message));
    } catch {}
    giveBackChips(item);
  }
  /** Restore unsent text to its own session without replacing a newer draft. */
  function restoreDraft(item) {
    if (item.kind === "send" && entryOf(item.sessionId))
      ui(item.sessionId).draft ||= item.text;
  }
  /** A message that never reached the fork gives its files back to the composer. */
  function giveBackChips(item) {
    if (!item?.chips?.length) return;
    for (const c of item.chips)
      if (!attachments.includes(c)) attachments.push(c);
    item.chips = undefined;
    renderFiles();
    syncSend();
  }
  /** A newer item replaces the held one; the UI says so. A stop is never replaced. */
  function submit(item) {
    const entry = current();
    if (!entry || item.sessionId !== entry.sessionId || stopped(entry)) {
      drop(item, "The test session has stopped.");
      return false;
    }
    const u = ui(item.sessionId);
    if (u.stopping && item.kind !== "stop") {
      drop(item, "The test session is stopping.");
      return false;
    }
    if (held) {
      u.notice =
        held.kind === "send"
          ? "Replaced your earlier held message."
          : "Replaced an earlier held input from the page.";
      drop(held, "Replaced by newer input.");
    } else u.notice = undefined;
    held = item;
    u.error = undefined;
    render();
    flush();
    return true;
  }
  function flush() {
    if (retryTimer !== null) {
      timers.clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (!held || sending || !canSend(held)) {
      render();
      return;
    }
    const item = held;
    const u = ui(item.sessionId);
    held = null;
    sending = item;
    if (item.kind === "send" && item.inputId) {
      sentSends.set(item.inputId, item);
      while (sentSends.size > 20)
        sentSends.delete(sentSends.keys().next().value);
    }
    render();
    let result;
    try {
      result = Promise.resolve(deps.send(item.name, item.data));
    } catch (e) {
      result = Promise.reject(e);
    }
    result.then(
      (r) => {
        sending = null;
        try {
          item.ok?.(r);
        } catch {}
        // The held message went out: the note that it replaced an earlier one is done too (it would otherwise stay in the header).
        if (uis[item.sessionId] === u) {
          if (!held && /^Replaced /.test(u.notice ?? "")) u.notice = undefined;
          if (item.kind === "stop") watchStop(item.sessionId);
        }
        flush();
      },
      (e) => {
        sending = null;
        if (uis[item.sessionId] !== u) {
          drop(item, "The test session was removed.");
          flush();
          return;
        }
        const entry = current();
        if (
          isBusyError(e) &&
          entry &&
          item.sessionId === entry.sessionId &&
          !stopped(entry)
        ) {
          // Refused because Q was running a turn after all: keep it, and try again soon and whenever the status changes.
          if (held) drop(item, "Replaced by newer input.");
          else held = item;
          refused = true;
          retryTimer = timers.setTimeout(() => {
            retryTimer = null;
            refused = false;
            flush();
          }, RETRY_MS);
        } else {
          // Any other refusal is a real failure: say so, and give a typed message back to the composer.
          if (item.kind === "stop") u.stopping = false;
          restoreDraft(item);
          u.error =
            item.kind === "stop"
              ? "Couldn’t stop the session. Try again."
              : "Couldn’t send. Try again.";
          drop(item, "The request could not be sent.");
          flush();
        }
        render();
      },
    );
  }
  let inputSeq = 0;
  const nextInputId = () => `w${++inputSeq}-${clock()}`;
  // Messages sent to Q and not yet confirmed as delivered to the fork, by input id: a refusal that names one gives its text back.
  const sentSends = new Map(),
    restored = new Set();
  function sendMessage(text) {
    const entry = current();
    if (composerDisabled(entry)) return false;
    const value = String(text ?? "")
      .trim()
      .slice(0, MAX_TEXT);
    if (!value) return false;
    // As Agency: Send waits while a file uploads, and the message carries every ready one; the row clears once the message is on its way.
    if (attachments.some((x) => x.state === "uploading")) return false;
    const chips = attachments
      .filter((x) => x.state === "ready" && x.sessionId === entry.sessionId)
      .slice(0, MESSAGE_FILES_MAX);
    const files = chips.map((x) => x.path);
    const inputId = nextInputId();
    // Only the files this message carries leave the row; they come back if the message is dropped (replaced, refused, or the session stops).
    if (chips.length) {
      attachments = attachments.filter((x) => !chips.includes(x));
      renderFiles();
    }
    const ok = submit({
      kind: "send",
      sessionId: entry.sessionId,
      name: SEND,
      data: (() => {
        const output = { sessionId: entry.sessionId, text: value, inputId };
        if (files.length) Object.assign(output, { files });
        return output;
      })(),
      text: value,
      inputId,
      chips,
    });
    return ok;
  }
  function stop() {
    const entry = current();
    if (!entry || stopped(entry)) return false;
    const u = ui(entry.sessionId);
    if (u.stopping) return false;
    // Stopping outranks a waiting message: the held one is dropped, and the stop waits for Q instead.
    if (held && held.kind !== "stop") {
      drop(held, "The test session is stopping.");
      held = null;
    }
    u.stopping = true;
    u.error = undefined;
    return submit({
      kind: "stop",
      sessionId: entry.sessionId,
      name: STOP,
      data: { sessionId: entry.sessionId },
    });
  }
  /** Add $1 to a session that used its budget: the user's click is the yes; it waits for Q like any input. */
  function addBudget() {
    const entry = current();
    if (!entry || stopped(entry) || entry.session.outOfBudget !== true)
      return false;
    return submit({
      kind: "budget",
      sessionId: entry.sessionId,
      name: ADD_BUDGET,
      data: { sessionId: entry.sessionId, usd: BUDGET_STEP_USD },
    });
  }
  /** Borrowed calls of a session that wait for the user on Agency's own approval card in Q's chat (the server's `approvals`). */
  function pendingApprovals(entry) {
    const list = Array.isArray(entry.session.approvals)
      ? entry.session.approvals
      : [];
    return stopped(entry)
      ? []
      : list.filter((a) => a && isString(a.tool)).slice(0, 6);
  }
  function cancelHeld() {
    if (!held) return;
    const item = held;
    held = null;
    drop(item, "Cancelled.");
    if (item.kind === "stop") ui(item.sessionId).stopping = false;
    else restoreDraft(item);
    ui(item.sessionId).notice = undefined;
    render();
  }
  // ---- files: Agency's attach flow, in pieces through Q ------------------------------------------------------------
  /** Files picked in the device's picker: each is shown at once and uploads in order; one over the limit is shown as refused and never sent. */
  function addFiles(list) {
    const entry = current();
    if (!entry || stopped(entry)) return;
    for (const f of list) {
      const a = {
        id: `f${++uploadSeq}-${clock()}`,
        name: String(f.name ?? "file").slice(0, 255),
        size: Number(f.size) || 0,
        mimeType: String(f.type || "application/octet-stream").slice(0, 200),
        state: "uploading",
        loaded: 0,
        file: f,
        sessionId: entry.sessionId,
      };
      if (a.size > FILE_MAX_BYTES) {
        a.state = "failed";
        a.reason = `Over ${byteSize(FILE_MAX_BYTES)}`;
        delete a.file;
      }
      attachments.push(a);
    }
    renderFiles();
    syncSend();
    pump();
  }
  const b64 = (bytes) => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return (deps.btoa ?? globalThis.btoa)(s);
  };
  /** One upload at a time, one piece at a time; a piece Agency refuses because Q is busy is sent again shortly, anything else fails the file. */
  async function pump() {
    if (uploading) return;
    const a = attachments.find(
      (x) => x.state === "uploading" && x.file && !x.sent,
    );
    if (!a) return;
    uploading = a;
    try {
      const bytes = new Uint8Array(await a.file.arrayBuffer());
      const count = Math.max(1, Math.ceil(bytes.length / PIECE_BYTES));
      for (let index = 0; index < count; index++) {
        if (!attachments.includes(a)) return; // removed while uploading: stop sending
        const piece = bytes.subarray(
          index * PIECE_BYTES,
          (index + 1) * PIECE_BYTES,
        );
        const data = {
          sessionId: a.sessionId,
          uploadId: a.id,
          name: a.name,
          mimeType: a.mimeType,
          size: bytes.length,
          index,
          count,
          b64: b64(piece),
        };
        for (;;) {
          try {
            await Promise.resolve(deps.send(FILE, data));
            break;
          } catch (e) {
            if (!isBusyError(e)) throw e;
            await new Promise((r) => timers.setTimeout(r, RETRY_MS));
            if (!attachments.includes(a)) return;
          }
        }
        a.loaded = Math.min(bytes.length, (index + 1) * PIECE_BYTES);
        renderFiles();
      }
      a.sent = true;
      delete a.file; // the stored path arrives with the session's status (fileStored)
    } catch {
      a.state = "failed";
      a.reason = "Couldn’t add the file";
      delete a.file;
    } finally {
      uploading = null;
      renderFiles();
      syncSend();
      pump();
    }
  }
  /** The session's status names a file it stored (or refused): the chip becomes ready with its path, or failed with the reason. */
  function fileStored(u, sessionId) {
    const a = attachments.find((x) => x.id === u.uploadId);
    // Removed after its last piece went out: the session stored it anyway, so take it back out.
    if (!a && cancelled.has(u.uploadId) && isString(u.path)) {
      cancelled.delete(u.uploadId);
      sendRemove({ sessionId, path: u.path });
      return;
    }
    if (!a || a.state !== "uploading") return;
    if (isString(u.failed)) {
      a.state = "failed";
      a.reason = clip(u.failed, 120);
    } else if (isString(u.path)) {
      a.state = "ready";
      a.path = u.path;
      a.loaded = a.size;
    }
    renderFiles();
    syncSend();
  }
  /** `removeFile`, sent again shortly while Q is busy. */
  function sendRemove(data) {
    const send = () => {
      try {
        Promise.resolve(deps.send(REMOVE_FILE, data)).catch((e) => {
          if (isBusyError(e)) timers.setTimeout(send, RETRY_MS);
        });
      } catch {}
    };
    send();
  }
  // Uploads the user removed before they finished, by upload id: if the session stores one anyway, it is removed when its path arrives.
  const cancelled = new Set();
  /** Remove: a ready file is taken out of the session (`removeFile`); one still uploading stops sending pieces and the session drops what it staged. */
  function removeAttachment(id) {
    const a = attachments.find((x) => x.id === id);
    if (!a) return;
    attachments = attachments.filter((x) => x !== a);
    if (a.state === "ready" && a.path)
      sendRemove({ sessionId: a.sessionId, path: a.path });
    else if (a.state === "uploading") {
      cancelled.add(a.id);
      while (cancelled.size > 50)
        cancelled.delete(cancelled.values().next().value);
      sendRemove({ sessionId: a.sessionId, uploadId: a.id });
    }
    renderFiles();
    syncSend();
    parts.input?.focus?.({ preventScroll: true });
  }
  function renderFiles() {
    const row = parts.filesRow;
    if (!row) return;
    const e = current();
    attachments = attachments.filter((x) => e && x.sessionId === e.sessionId);
    row.textContent = "";
    row.hidden = attachments.length === 0;
    for (const a of attachments) {
      const li = el("li", "fw-file");
      li.dataset.state = a.state;
      const icon = el("span", "fw-file-icon");
      setPathIcon(icon, FILE_ICONS.clip, 14);
      const textBox = el("span", "fw-file-text"),
        nameEl = el("span", "fw-file-name", a.name),
        cap = el("span", "fw-file-caption", fileCaption(a));
      cap.setAttribute("role", a.state === "failed" ? "alert" : "status");
      textBox.append(nameEl, cap);
      const rm = button("fw-file-remove", undefined, `Remove ${a.name}`);
      setPathIcon(rm, FILE_ICONS.close, 12);
      rm.addEventListener("click", () => removeAttachment(a.id));
      li.append(icon, textBox, rm);
      row.append(li);
    }
  }
  function setPathIcon(node, d, size) {
    if (!doc.createElementNS) return;
    const ns = "http://www.w3.org/2000/svg",
      svg = doc.createElementNS(ns, "svg"),
      path = doc.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    node.append(svg);
  }
  /** The fork page called scene.send: forwarded to Q as that session's input, and the page's promise settles with the outcome. */
  function forwardInput(sessionId, message) {
    const reply = (ok, error) =>
      hub?.post(
        sessionId,
        (() => {
          const output = { type: "result", id: message.id, ok };
          if (error) Object.assign(output, { error });
          return output;
        })(),
      );
    if (message.oversize) {
      reply(false, "The input was too large to forward.");
      return;
    }
    // A page can call scene.send as fast as it likes, and each forward is a turn in Q's chat. At most one a second; and a page nobody is using
    // is paused after a few until the user clicks or types in it (a gesture seen by the shim while the frame has focus).
    const u = ui(sessionId),
      now = clock();
    const gestured =
      u.lastGestureAt !== undefined &&
      now - u.lastGestureAt <= GESTURE_WINDOW_MS;
    if (u.lastForwardAt !== undefined && now - u.lastForwardAt < INPUT_MIN_MS) {
      reply(false, "The page is sending input too fast; this one was ignored.");
      return;
    }
    if (!gestured && (u.unprompted ?? 0) >= UNPROMPTED_BURST) {
      u.notice =
        "The fork’s page keeps sending input nobody asked for, so forwarding is paused until you click or type in the page.";
      render();
      reply(false, "Input from the page is paused until you use the page.");
      return;
    }
    u.lastForwardAt = now;
    if (!gestured) u.unprompted = (u.unprompted ?? 0) + 1;
    submit({
      kind: "input",
      sessionId,
      name: SCENE_INPUT,
      data: {
        sessionId,
        name: message.name,
        data: message.data ?? null,
        gesture: gestured,
      },
      label: message.name,
      ok: (r) => reply(true, undefined, r),
      fail: (e) => reply(false, e.message),
    });
  }

  // ---- the layer ---------------------------------------------------------------------------------------------------
  /** The agent under test when this session runs another agent, else undefined. Plain data from the server; shown as text only. */
  function targetOf(s) {
    const t = s && s.target;
    return t && isObjectValue(t) && isString(t.displayName) && t.displayName
      ? {
          displayName: t.displayName.slice(0, 80),
          summary: isString(t.summary) ? t.summary.slice(0, 600) : "",
          refused: Array.isArray(t.refusedCalls)
            ? t.refusedCalls.filter((x) => isString(x)).slice(0, 6)
            : [],
        }
      : undefined;
  }
  const testWord = (s) => (targetOf(s) ? "Live agent test" : "Live fork test");
  /** What it runs without, how its models map, and what it asked for and was refused. */
  function targetLine(t) {
    if (!t) return "";
    return [
      t.summary,
      t.refused.length ? `Asked for and refused: ${t.refused.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }
  function ensureLayer() {
    if (layer) return;
    layer = el("section", "fork-window");
    layer.setAttribute("role", "region");
    layer.setAttribute("aria-label", "Live fork test window");
    layer.hidden = true;
    const head = el("div", "fw-head"),
      grip = el("div", "fw-grip");
    // One row: a status dot, the fork's name and its muted spend; the amber marks appear only when they matter.
    const dot = el("span", "fw-dot"),
      name = el("div", "fw-name"),
      label = el("span", "fw-state");
    label.setAttribute("role", "status");
    const spend = el("span", "fw-spend"),
      stale = el("span", "fw-stale", "Out of date"),
      iso = el("span", "fw-isolation");
    // Everything else the window has to say, one message at a time, right after the state word.
    const say = el("span", "fw-say");
    say.hidden = true;
    dot.setAttribute("aria-hidden", "true");
    grip.append(dot, name, label, say, spend, stale, iso);
    const actions = el("div", "fw-actions");
    const move = iconButton(
        "fw-btn fw-move",
        "move",
        "Move the minimized test window",
      ),
      toggle = iconButton(
        "fw-btn fw-toggle",
        "expand",
        "Expand the test window",
      ),
      min = iconButton("fw-btn fw-min", "minimize", "Minimize the test window"),
      end = iconButton("fw-btn fw-end", "stop", "Stop test session"),
      endText = el("span", "fw-end-text", "Stop");
    end.append(endText);
    move.setAttribute(
      "aria-label",
      "Move the minimized test window. Use the arrow keys.",
    );
    // With a page, Agency's header Chat button opens the messages beside it (in place of it when the window is docked).
    const chatBtn = iconButton("fw-btn fw-chat-btn", "chat", "Show the chat");
    chatBtn.hidden = true;
    actions.append(move, chatBtn, toggle, min, end);
    head.append(grip, actions);
    // A held message can be taken back from the header, next to the status that says it is held.
    const cancel = button(
      "fw-btn fw-cancel",
      "Cancel",
      "Cancel the held message",
    );
    cancel.hidden = true;
    // A session that used its budget waits for the user: one click adds $1 (the server caps a session at $10).
    const more = button(
      "fw-btn fw-cancel fw-more",
      "Add $1",
      "Add $1 to the test session’s budget",
    );
    more.hidden = true;
    grip.append(cancel, more);
    // Below the header, the window is an Agency session: the page in Agency's scene card, Agency's input bar, and its disclaimer line. Nothing else.
    // No Models picker: the fork runs on main Q's models (its aliases go through Q's own), and the platform serves only the models pinned for Q.
    const stage = el("div", "fw-stage");
    const body = el("div", "fw-body"),
      empty = el("p", "fw-empty");
    // The preview's click target (mouse and touch only; the Restore button is the keyboard path). Sits over the scaled iframe.
    const hit = button("fw-preview-hit", "", "Restore the test window");
    hit.setAttribute("tabindex", "-1");
    // The fork's chat, drawn as Agency draws one: the whole card when the fork has no page, else behind the Chat button.
    const chatLog = el("div", "fw-chat");
    chatLog.setAttribute("role", "log");
    chatLog.setAttribute("aria-label", "The test session’s chat");
    chatLog.hidden = true;
    const working = el("div", "fw-working");
    working.setAttribute("aria-label", "Working");
    working.append(el("span"), el("span"), el("span"));
    working.hidden = true;
    const chatNote = el("p", "fw-chat-note");
    chatNote.hidden = true;
    chatLog.append(working, chatNote);
    body.append(empty, chatLog, hit);
    const composer = el("div", "fw-composer"),
      input = el("textarea", "fw-input");
    const add = agencyButton("fw-ag fw-add", "add", "Add", 20),
      dictate = agencyButton("fw-ag fw-dictate", "dictate", "Dictate", 16),
      submit = agencyButton("fw-ag fw-send", "send", "Send message", 20);
    // A test window cannot take dictation: Agency's microphone is shown as it is, and stays off. Add opens the device's file picker, as Agency's does.
    dictate.disabled = true;
    dictate.setAttribute("title", "Not available in a test window");
    const picker = el("input", "fw-picker");
    picker.type = "file";
    picker.multiple = true;
    picker.hidden = true;
    picker.setAttribute("tabindex", "-1");
    picker.setAttribute("aria-hidden", "true");
    // Agency's row of attached files, above the bar.
    const filesRow = el("ul", "fw-files");
    filesRow.setAttribute("aria-label", "Attached files");
    filesRow.hidden = true;
    input.setAttribute("rows", "1");
    input.setAttribute("aria-label", "Message the test session");
    input.setAttribute("maxlength", String(MAX_TEXT));
    input.setAttribute("autocomplete", "off");
    input.setAttribute("enterkeyhint", "send");
    const tools = el("span", "fw-tools");
    tools.append(dictate, submit);
    composer.append(filesRow, add, input, tools, picker);
    const foot = el("div", "fw-foot"),
      disclaimer = el("span", "fw-disclaimer"),
      aiLine = el("span", "fw-ai"),
      checkLine = el("span", "fw-check", "Check requests before you act.");
    disclaimer.append(
      aiLine,
      doc.createTextNode ? doc.createTextNode(" ") : el("span", "", " "),
      checkLine,
    );
    foot.append(disclaimer);
    stage.append(body, composer, foot);
    layer.append(head, stage);
    parts = {
      endText,
      hit,
      head,
      grip,
      dot,
      name,
      label,
      say,
      spend,
      stale,
      iso,
      more,
      move,
      chatBtn,
      toggle,
      min,
      end,
      stage,
      body,
      empty,
      chatLog,
      working,
      chatNote,
      cancel,
      composer,
      input,
      add,
      dictate,
      submit,
      foot,
      aiLine,
      picker,
      filesRow,
    };
    doc.body.append(layer);

    // Focus moves only for a keyboard activation (a click with no pointer: `detail` 0). After a tap, script focus would draw the keyboard ring on a button nobody navigated to.
    const byKey = (e) => !e || e.detail === 0;
    toggle.addEventListener("click", (e) => {
      const id = currentId();
      if (!id) return;
      const u = ui(id);
      if (u.mode === "minimized") restore(byKey(e));
      else setMode(u.mode === "docked" ? "expanded" : "docked", byKey(e));
    });
    hit.addEventListener("click", (e) => {
      if (layer.dataset.mode === "minimized") restore(byKey(e));
    });
    min.addEventListener("click", (e) => setMode("minimized", byKey(e)));
    chatBtn.addEventListener("click", () => {
      const id = currentId();
      if (!id) return;
      const u = ui(id);
      u.chatOpen = !u.chatOpen;
      render();
    });
    end.addEventListener("click", () => {
      const entry = current();
      if (!entry) return;
      if (stopped(entry)) {
        dismiss();
        return;
      }
      const u = ui(entry.sessionId);
      // One extra click: the first arms Stop (and says so), the second stops. The arm lapses on its own.
      if (!u.confirmStop) {
        u.confirmStop = true;
        clearTimeout_(u);
        u.confirmTimer = timers.setTimeout(() => {
          u.confirmTimer = null;
          u.confirmStop = false;
          render();
        }, CONFIRM_MS);
        render();
        return;
      }
      disarm(u);
      stop();
    });
    end.addEventListener("blur", () => {
      const id = currentId();
      if (id) disarm(ui(id), true);
    });
    cancel.addEventListener("click", cancelHeld);
    more.addEventListener("click", () => {
      addBudget();
      render();
    });
    const submitInput = () => {
      const id = layer.dataset.session;
      if (!id || id !== currentId()) return;
      const u = ui(id);
      if (sendMessage(input.value)) {
        u.draft = "";
        if (layer.dataset.session === id) {
          input.value = "";
          syncSend();
          grow();
        }
      }
    };
    input.addEventListener("input", () => {
      const id = layer.dataset.session;
      if (id) ui(id).draft = input.value;
      syncSend();
      grow();
    });
    add.addEventListener("click", () => {
      if (!add.disabled) picker.click?.();
    });
    picker.addEventListener("change", () => {
      const list = [...(picker.files ?? [])];
      picker.value = "";
      addFiles(list);
    });
    submit.addEventListener("click", submitInput);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault?.();
        submitInput();
      }
    });
    layer.addEventListener("keydown", (e) => {
      const id = currentId();
      if (e.key === "Escape" && id && ui(id).mode === "expanded") {
        setMode("docked", true);
        return;
      }
      if (e.key === "Tab" && layer.dataset.mode === "docked") {
        // Leaving the window at either end returns to the transcript's focus stops beside the slot.
        const list = focusables(),
          at = e.target ?? doc.activeElement;
        if (
          !e.shiftKey &&
          list.length &&
          at === list[list.length - 1] &&
          docks.exit
        ) {
          e.preventDefault?.();
          docks.exit.focus?.();
        } else if (e.shiftKey && list.length && at === list[0] && docks.entry) {
          e.preventDefault?.();
          docks.entry.focus?.();
        }
      }
    });
    // Dragging works on the title area of the minimized card; the Move button gives the keyboard the same control.
    // The grip dots (the Move button) are a drag handle too, not only the title.
    for (const handle of [parts.grip, parts.move]) {
      handle.addEventListener("pointerdown", (e) => {
        const id = currentId();
        if (
          !id ||
          layer.dataset.mode !== "minimized" ||
          (e.button !== undefined && e.button > 0)
        )
          return;
        const r = layer.getBoundingClientRect(),
          v = viewport(),
          pos = ui(id).pos ?? { right: v.pad, bottom: v.pad };
        drag = {
          x: e.clientX,
          y: e.clientY,
          start: { ...pos },
          w: r.width,
          h: r.height,
        };
        try {
          handle.setPointerCapture?.(e.pointerId);
        } catch {}
      });
      handle.addEventListener("pointermove", (e) => {
        if (!drag) return;
        const id = currentId();
        if (!id) return;
        moveTo(
          id,
          {
            right: drag.start.right - (e.clientX - drag.x),
            bottom: drag.start.bottom - (e.clientY - drag.y),
          },
          drag.w,
          drag.h,
        );
      });
      const end2 = () => {
        drag = null;
      };
      handle.addEventListener("pointerup", end2);
      handle.addEventListener("pointercancel", end2);
    }
    parts.move.addEventListener("keydown", (e) => {
      const id = currentId();
      if (!id) return;
      const step = e.shiftKey ? 64 : 16,
        d = {
          ArrowLeft: [step, 0],
          ArrowRight: [-step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        }[e.key];
      if (!d) return;
      e.preventDefault?.();
      const r = layer.getBoundingClientRect(),
        v = viewport(),
        pos = ui(id).pos ?? { right: v.pad, bottom: v.pad };
      moveTo(
        id,
        { right: pos.right + d[0], bottom: pos.bottom + d[1] },
        r.width,
        r.height,
      );
    });
    // Focus moving into a frame blurs this window: seen here, never by the page. Only counts when the frame is what took focus.
    win?.addEventListener?.("blur", () => {
      if (frame && doc.activeElement === frame.iframe)
        frameSeen.focusAt = clock();
    });
    hub = createFrameHub({ onMessage: onFrameMessage });
    // As in Agency's composer, every resize of the bar places it again (the wrapped style changes its height after the text does).
    if (deps.observe) deps.observe(composer, rise);
    if (deps.getRoot?.() && deps.observe)
      disconnectRoot = deps.observe(deps.getRoot(), place);
  }
  /** Keep the minimized card fully inside the viewport, one gutter from every edge. */
  function moveTo(id, pos, w, h) {
    const v = viewport(),
      u = ui(id);
    const right = Math.min(
      Math.max(pos.right, v.pad),
      Math.max(v.pad, v.w - w - v.pad),
    );
    const bottom = Math.min(
      Math.max(pos.bottom, v.pad),
      Math.max(v.pad, v.h - h - v.pad),
    );
    u.pos = { right: Math.round(right), bottom: Math.round(bottom) };
    applyPos(u);
  }
  function applyPos(u) {
    if (!layer) return;
    if (layer.dataset.mode === "minimized" && u.pos) {
      layer.style.setProperty("right", `${u.pos.right}px`);
      layer.style.setProperty(
        "bottom",
        `calc(${u.pos.bottom}px + var(--scene-safe-area-inset-bottom, 0px))`,
      );
    } else {
      layer.style.removeProperty("right");
      layer.style.removeProperty("bottom");
    }
  }
  /** The window's controls that can take focus now, in tab order. */
  function focusables() {
    if (!layer) return [];
    const shown = (n) => {
      for (let x = n; x && x !== layer.parentNode; x = x.parentNode)
        if (x.hidden) return false;
      return true;
    };
    return [
      parts.move,
      parts.chatBtn,
      parts.toggle,
      parts.min,
      parts.end,
      parts.cancel,
      ...(parts.filesRow?.querySelectorAll?.(".fw-file-remove") ?? []),
      parts.add,
      parts.input,
      parts.submit,
    ].filter((n) => n && !n.disabled && shown(n));
  }
  function restore(focus = true) {
    const id = currentId();
    if (!id) return;
    setMode(ui(id).restore === "expanded" ? "expanded" : "docked", focus);
  }
  function setMode(mode, focus) {
    const id = currentId();
    if (!id) return;
    const u = ui(id);
    if (mode === "minimized" && u.mode !== "minimized") u.restore = u.mode;
    if (mode === "docked" && u.mode !== "docked") {
      u.pending = true;
      u.from = u.mode;
    }
    u.mode = mode;
    render();
    place();
    // The placeholder in the transcript changes with the mode (a slot when docked, a one-line row otherwise).
    deps.redraw?.();
    // The focused button changes meaning with the mode (or is hidden): keep keyboard focus inside the window.
    if (focus) parts.toggle.focus?.({ preventScroll: true });
  }
  function dismiss() {
    const id = currentId();
    if (!id) return;
    ui(id).dismissed = true;
    drop(held, "The test window was closed.");
    held = null;
    render();
    // The transcript still holds this session's slot (a window-sized gap): redraw so it becomes the one-line "ended" row and the layout closes up.
    deps.redraw?.();
  }

  // ---- boot: the strands stand in for the page until it is really there ----------------------------------------------
  /** Why a session has no page and never will, in words; undefined while it is still on its way. */
  function failureText(entry) {
    const s = entry.session;
    if (s.bootFailed)
      return `Couldn’t build the fork: ${clip(s.bootFailed, 160)}`;
    if (entry.sceneTooLarge) return "The fork’s page was too large to relay.";
    if (s.state === "stopped" && entry.html === undefined)
      return entry.scenePending
        ? "The fork’s page arrived incomplete."
        : `${stopReasonText(s.stopReason, s)} before the fork’s page arrived.`;
    return undefined;
  }
  function phaseOf(entry) {
    if (entry.session.state === "booting") return "building";
    return entry.html === undefined && !entry.scenePending
      ? "starting"
      : "loading";
  }
  function endBoot() {
    if (!boot) return;
    if (boot.timer !== null && boot.timer !== undefined)
      timers.clearTimeout(boot.timer);
    boot.node?.destroy();
    boot = null;
    if (layer) delete layer.dataset.boot;
  }
  /** The boot belonging to this session: carried over from the build placeholder to the real session, else a new one for a session still coming up. */
  function bootFor(entry) {
    const id = entry.sessionId;
    if (boot && boot.id === id) return;
    if (
      boot &&
      boot.state === "wait" &&
      boot.id.startsWith(BOOT_PREFIX) &&
      !id.startsWith(BOOT_PREFIX) &&
      boot.owner === entry.ownerTurnId
    ) {
      boot.id = id;
      return;
    }
    endBoot();
    const comingUp =
      !replaying &&
      entry.session.state !== "stopped" &&
      entry.html === undefined;
    boot = {
      id,
      owner: entry.ownerTurnId,
      state: comingUp ? "wait" : "done",
      t0: clock(),
      timer: null,
      reduced: reduced(),
    };
    if (!comingUp) return;
    boot.node = createBootNode(doc, { reduced: boot.reduced });
    parts.body.append(boot.node.root);
  }
  function bootStep(entry) {
    if (!boot || boot.id !== entry.sessionId) return;
    if (boot.state === "done") {
      delete layer.dataset.boot;
      return;
    }
    if (boot.state !== "wait") {
      layer.dataset.boot = boot.state;
      return;
    }
    const bad = failureText(entry);
    if (bad) {
      failBoot(bad);
      return;
    }
    // Up and with no page: its chat is what there is to see, so the strands give way at once.
    if (noPage(entry)) {
      if (boot.timer !== null) timers.clearTimeout(boot.timer);
      boot.timer = null;
      boot.state = "done";
      boot.node.destroy();
      delete layer.dataset.boot;
      return;
    }
    layer.dataset.boot = "wait";
    boot.node.phase(PHASE_TEXT[phaseOf(entry)]);
    if (
      entry.html !== undefined &&
      frame?.sessionId === entry.sessionId &&
      frame.loaded &&
      boot.revealAt === undefined
    ) {
      // Fully arrived and loaded: now, and not before the minimum, and at the strands' next settled moment.
      const elapsed = clock() - boot.t0;
      boot.revealAt = revealAt(elapsed, boot.reduced);
      boot.timer = timers.setTimeout(
        () => {
          boot.timer = null;
          revealBoot();
        },
        Math.max(0, boot.revealAt - elapsed),
      );
    }
  }
  function failBoot(text) {
    if (boot.timer !== null) {
      timers.clearTimeout(boot.timer);
      boot.timer = null;
    }
    boot.state = "fail";
    boot.node.fail(text);
    layer.dataset.boot = "fail";
  }
  function revealBoot() {
    const e = current();
    if (!boot || boot.state !== "wait" || !e || e.sessionId !== boot.id) return;
    const bad = failureText(e);
    if (bad) {
      failBoot(bad);
      return;
    }
    boot.state = "reveal";
    layer.dataset.boot = "reveal";
    boot.node.reveal();
    const done = () => {
      if (!boot || boot.state !== "reveal") return;
      boot.state = "done";
      boot.timer = null;
      boot.node.destroy();
      delete layer.dataset.boot;
    };
    if (boot.reduced) done();
    else boot.timer = timers.setTimeout(done, FADE_MS);
  }

  // ---- rendering ---------------------------------------------------------------------------------------------------
  function slotFor(id) {
    const root = deps.getRoot?.();
    if (!root || !id) return undefined;
    return [...root.querySelectorAll(".fork-window-slot")].find(
      (s) => s.dataset.forkWindowSlot === id,
    );
  }
  /** A docked window with no slot to sit on (its turn is gone) floats as the corner card instead. */
  function effectiveMode(id) {
    const u = ui(id);
    if (u.mode !== "docked" || slotFor(id)) return u.mode;
    // Just docked: the transcript has not redrawn its slot yet, so stay where it was for that moment instead of jumping to the corner.
    return u.pending ? u.from : "minimized";
  }
  function render() {
    const entry = current();
    if (!layer) {
      if (!entry) return;
      ensureLayer();
    }
    if (!entry) {
      // Nothing to show: drop the iframe so a dismissed or evicted session leaves nothing running in the page.
      endBoot();
      layer.hidden = true;
      delete layer.dataset.session;
      if (parts.input.value) {
        parts.input.value = "";
        grow();
      }
      syncSend();
      removeFrame();
      return;
    }
    const s = entry.session,
      u = ui(entry.sessionId),
      isStopped = s.state === "stopped",
      isBoot = s.state === "booting";
    // What the user did counts at once: after a confirmed Stop the window says Stopping until the server's own status arrives (or the stop fails and `stopping` clears).
    const shown = u.stopping === true && !isStopped ? "stopping" : s.state;
    layer.hidden = false;
    layer.dataset.state = shown;
    layer.dataset.session = entry.sessionId;
    layer.dataset.mode = effectiveMode(entry.sessionId);
    if (s.state === "ready" || s.state === "busy") u.wasReady = true;
    bootFor(entry);
    const [, stateLabel] = STATE_LABEL[shown] ?? STATE_LABEL.starting;
    const sname = isString(s.name) && s.name ? s.name : "Fork under test";
    // Another agent under test is named as such; Q's own fork keeps its wording.
    const tgt = targetOf(s);
    parts.name.textContent = tgt ? `Testing ${tgt.displayName}` : sname;
    layer.setAttribute(
      "aria-label",
      tgt
        ? `Live agent test window: ${tgt.displayName}`
        : "Live fork test window",
    );
    // What the agent under test runs without and asked for: the name's tooltip, never a line in the window.
    const stamp =
      isString(s.sourceStamp) && s.sourceStamp
        ? `Source ${s.sourceStamp.slice(0, 8)}`
        : "";
    const nameTip = [targetLine(tgt), stamp].filter(Boolean).join(" ");
    if (nameTip) parts.name.setAttribute("title", nameTip);
    else parts.name.removeAttribute?.("title");
    parts.stale.hidden = s.stale !== true;
    parts.stale.setAttribute(
      "title",
      "The fork’s files changed after this session started. Stop it and start a new one to test the current source.",
    );
    parts.spend.textContent = spendText(s);
    parts.spend.hidden = !parts.spend.textContent;
    if (s.costComplete === false)
      parts.spend.setAttribute(
        "title",
        "Some model usage is unknown, so the real spend may be higher.",
      );
    else parts.spend.removeAttribute?.("title");
    // Isolation is mentioned only when it is missing.
    parts.iso.hidden = s.isolation !== "none";
    parts.iso.textContent = "Not isolated";
    parts.iso.setAttribute("title", "The fork could read Q’s credentials.");
    // Buttons: the toggle follows the mode; Stop becomes Dismiss once the session has stopped. All are icon-only with a name and a tooltip.
    const mode = layer.dataset.mode;
    const toggleLabel =
      mode === "docked" ? "Expand" : mode === "expanded" ? "Dock" : "Restore";
    setIcon(parts.toggle, mode === "expanded" ? "dock" : "expand");
    label(parts.toggle, `${toggleLabel} the test window`);
    parts.hit.hidden = mode !== "minimized";
    parts.min.hidden = mode === "minimized";
    parts.move.hidden = mode !== "minimized";
    if (isStopped || u.stopping || isBoot || s.state === "stopping") disarm(u);
    const armed = u.confirmStop === true && !isStopped;
    const endName = isStopped
      ? "Dismiss the test window"
      : u.stopping
        ? "Stopping test session"
        : armed
          ? "Confirm: stop the test session"
          : "Stop test session";
    const endWord = isStopped
      ? "Dismiss"
      : u.stopping || s.state === "stopping"
        ? "Stopping"
        : armed
          ? "Confirm stop"
          : "Stop";
    setIcon(parts.end, isStopped ? "close" : "stop");
    label(parts.end, endName);
    parts.endText.textContent = endWord;
    parts.end.dataset.armed = String(armed);
    parts.end.disabled =
      !isStopped && (u.stopping === true || isBoot || s.state === "stopping");
    parts.end.dataset.kind = isStopped ? "dismiss" : "stop";
    parts.toggle.setAttribute("aria-expanded", String(mode === "expanded"));
    // The page (or the boot animation standing in for it).
    renderFrame(entry);
    renderChat(entry, u, mode);
    // The header's status says everything the window has to say, one message at a time; the full text is its tooltip.
    const h = held && held.sessionId === entry.sessionId ? held : null;
    parts.label.textContent = stateLabel;
    const said = headerStatus(entry, u, h);
    parts.say.textContent = said.text;
    parts.say.hidden = !said.text;
    parts.say.dataset.tone = said.tone;
    parts.say.setAttribute("role", said.tone === "error" ? "alert" : "status");
    if (said.text) parts.say.setAttribute("title", said.text);
    else parts.say.removeAttribute?.("title");
    parts.cancel.hidden = !h;
    parts.more.hidden = !(
      s.outOfBudget === true &&
      !isStopped &&
      u.stopping !== true &&
      h?.kind !== "budget"
    );
    if (h)
      label(
        parts.cancel,
        h.kind === "stop"
          ? "Cancel the held stop"
          : h.kind === "budget"
            ? "Cancel adding $1"
            : "Cancel the held message",
      );
    const readOnly = status.mode === "readOnly";
    const who = tgt ? tgt.displayName : sname;
    // As in Agency, the bar stays where it is once the session ends; it is only switched off.
    parts.input.disabled = composerDisabled(entry);
    parts.add.disabled = parts.input.disabled || s.state === "starting";
    if (s.upload && isObjectValue(s.upload))
      fileStored(s.upload, entry.sessionId);
    renderFiles();
    parts.input.placeholder = readOnly
      ? "Input is unavailable in this view"
      : `Message ${who}...`;
    parts.aiLine.textContent = `${who} is AI.`;
    const draft = u.draft ?? "";
    if (parts.input.value !== draft) {
      parts.input.value = draft;
      grow();
    }
    syncSend();
    applyPos(u);
    bootStep(entry);
    scheduleSync();
  }
  /** The send arrow is off while there is nothing to send (or nowhere to send it). */
  function syncSend() {
    if (!parts.submit) return;
    parts.submit.disabled =
      composerDisabled(current()) ||
      !String(parts.input.value ?? "").trim() ||
      attachments.some((x) => x.state === "uploading");
  }
  /**
   * The one message the header shows, most urgent first: a failure of ours, a held message, a notice, the page's latest error or uncarried call,
   * the tool the fork is using, why it stopped, else nothing. `tone`: error (red), warn (amber) or state (the state colour).
   */
  function headerStatus(entry, u, h) {
    const s = entry.session,
      isStopped = s.state === "stopped";
    if (u.error) return { text: u.error, tone: "error" };
    // A held item that replaced an earlier one says so in the same message.
    if (h)
      return {
        text:
          (u.notice ? `${u.notice} ` : "") +
          (h.kind === "stop"
            ? "Held: stops when Q is free"
            : h.kind === "budget"
              ? "Held: adds $1 when Q is free"
              : `${HELD_TEXT} · ${h.kind === "send" ? `“${clip(h.text, 120)}”` : `page input ${clip(String(h.label), 60)}`}`),
        tone: "warn",
      };
    const notice =
      u.notice ??
      (s.pageReplaced === true && !isStopped
        ? "The fork shows a newer page than this window; input from this page is off. Stop the session to test the new one."
        : isString(s.pageNotShown) && !isStopped
          ? s.pageNotShown
          : "");
    if (notice) return { text: notice, tone: "warn" };
    const pageError = entry.errors[entry.errors.length - 1];
    if (pageError && !isStopped)
      return {
        text:
          pageError.name === "flood"
            ? pageError.text
            : `Page error: ${pageError.text}`,
        tone: "error",
      };
    const call = entry.captured[entry.captured.length - 1];
    if (call && !isStopped)
      return {
        text: `Not performed: the page called ${call.name} ${call.text}`,
        tone: "warn",
      };
    if (isString(s.budgetRefused) && !isStopped)
      return { text: s.budgetRefused, tone: "error" };
    // Agency's approval card is in Q's chat, never in the window: the window only points at it.
    const approval = pendingApprovals(entry)[0];
    if (approval)
      return {
        text: `Approve in Q’s chat: ${clip(approval.title ?? approval.tool, 80)}${layer?.dataset.mode === "expanded" ? " (shrink the window to see it)" : ""}`,
        tone: "warn",
      };
    if (s.outOfBudget === true && !isStopped)
      return {
        text: `Out of budget at ${spendText(s)}. Add $1 to keep going.`,
        tone: "warn",
      };
    if (s.state === "busy") return { text: progressText(entry), tone: "state" };
    if (isStopped && !s.bootFailed) {
      const c = cleanupText(s.cleanup);
      return {
        text: `${stopReasonText(s.stopReason, s)}. ${c.text}`,
        tone: c.warn ? "warn" : "state",
      };
    }
    return { text: "", tone: "state" };
  }
  /**
   * Agency's composer resizing, matched rule for rule. The field sizes itself
   * (CSS `field-sizing: content`, 34px to five lines, then it scrolls); script only decides two things:
   * - wraps: a draft that runs past one row (`scrollHeight` above ONE_ROW + 2) puts the controls at the top, beside the first line;
   * - grow up (over a scene: unlimited room): as the bar gets taller than it is empty, it rises over the scene card by that much, so the card keeps its size.
   */
  function grow() {
    const t = parts.input,
      bar = parts.composer;
    if (!t || !bar) return;
    const wraps = Boolean(
      t.value && isNumber(t.scrollHeight) && t.scrollHeight > ONE_ROW + 2,
    );
    bar.dataset.wraps = String(wraps);
    rise();
  }
  /** Grow up: the bar's empty height is measured whenever the draft is empty; any extra height lifts it over the card. */
  function rise() {
    const t = parts.input,
      bar = parts.composer;
    if (!t || !bar?.style) return;
    const height = isNumber(bar.offsetHeight) ? bar.offsetHeight : 0;
    if (!t.value || emptyBar === null) emptyBar = height;
    const eat = Math.max(height - emptyBar, 0);
    if (eat) bar.style.setProperty("--fw-rise", `${eat}px`);
    else bar.style.removeProperty("--fw-rise");
  }
  // ---- the fork's chat ----------------------------------------------------------------------------------------------
  const hasPage = (entry) =>
    entry.html !== undefined || entry.scenePending !== undefined;
  /** The fork is up (or was, and stopped) and sent no page: Agency shows such a chat as its messages. */
  function noPage(entry) {
    if (hasPage(entry) || entry.sceneTooLarge) return false;
    const st = entry.session.state;
    return (
      st === "ready" ||
      st === "busy" ||
      st === "stopping" ||
      (st === "stopped" && ui(entry.sessionId).wasReady === true)
    );
  }
  const textOf = (content) =>
    Array.isArray(content)
      ? content
          .filter(
            (b) =>
              b &&
              isString(b.text) &&
              (b.type === undefined || b.type === "text"),
          )
          .map((b) => b.text)
          .join("\n\n")
          .trim()
      : "";
  const TOOL_WORD = {
    pending: "running",
    inProgress: "running",
    failed: "failed",
    cancelled: "cancelled",
  };
  /** One durable fork event as Agency draws it: your messages on the right, the fork's on the left, one row per tool call, errors in red. */
  function chatItem(event) {
    const p = event?.payload;
    if (!p || !isObjectValue(p)) return;
    const add = (n) => parts.chatLog.insertBefore(n, parts.working);
    if (
      p.type === "echoCommand" &&
      p.command?.type === "prompt" &&
      event.sender?.kind !== "system"
    ) {
      const text = textOf(p.command.content);
      if (!text) return;
      const m = el("div", "fw-msg fw-msg-user");
      m.textContent = text;
      add(m);
    } else if (p.type === "messageEnd") {
      const text = textOf(p.content);
      if (!text) return;
      const row = el("div", "fw-msg-row"),
        avatar = el("span", "fw-avatar"),
        m = el("div", "fw-msg fw-msg-agent");
      avatar.setAttribute("aria-hidden", "true");
      (deps.markdown ?? renderMarkdown)(m, text);
      row.append(avatar, m);
      add(row);
    } else if (p.type === "toolCall" && isString(p.toolCallId)) {
      let row = chat.tools.get(p.toolCallId);
      if (!row) {
        row = el("div", "fw-tool");
        row.append(el("span", "fw-tool-name"), el("span", "fw-tool-state"));
        chat.tools.set(p.toolCallId, row);
        add(row);
      }
      const name =
        isString(p.title) && p.title ? p.title : String(p.toolName ?? "tool");
      const arg =
        p.input && isObjectValue(p.input)
          ? Object.values(p.input).find((v) => isString(v))
          : undefined;
      row.children[0].textContent = clip(arg ? `${name}: ${arg}` : name, 140);
      const word = p.isError === true ? "failed" : (TOOL_WORD[p.status] ?? "");
      row.children[1].textContent = word;
      row.dataset.status = word || "done";
    } else if (p.type === "errorEvent" && isString(p.message)) {
      add(el("div", "fw-chat-error", clip(p.message, 400)));
    } else if (p.type === "clipped" && p.originalType === "messageEnd") {
      add(
        el(
          "div",
          "fw-chat-error",
          "A message was too long to show in the test window.",
        ),
      );
    }
  }
  function renderChat(entry, u, mode) {
    const page = hasPage(entry),
      show = page ? u.chatOpen === true && mode !== "minimized" : noPage(entry);
    parts.chatBtn.hidden = !page || mode === "minimized";
    parts.chatBtn.setAttribute(
      "aria-pressed",
      String(page && u.chatOpen === true),
    );
    label(parts.chatBtn, u.chatOpen ? "Hide the chat" : "Show the chat");
    layer.dataset.chat = show ? (page ? "open" : "only") : "none";
    parts.chatLog.hidden = !show;
    if (
      !chat ||
      chat.sessionId !== entry.sessionId ||
      entry.events.length < chat.done
    ) {
      for (const n of [...parts.chatLog.children])
        if (n !== parts.working && n !== parts.chatNote) n.remove();
      chat = { sessionId: entry.sessionId, done: 0, tools: new Map() };
    }
    const log = parts.chatLog,
      atEnd =
        !(log.scrollHeight > 0) ||
        log.scrollHeight - log.scrollTop - log.clientHeight < 48;
    const before = chat.done;
    for (; chat.done < entry.events.length; chat.done++)
      chatItem(entry.events[chat.done]);
    parts.working.hidden = entry.session.state !== "busy";
    const capped =
      entry.omitted > 0 ||
      entry.events.length >= RELAY_EVENTS ||
      entry.eventChars > RELAY_EVENT_CHARS - RELAY_EVENT_BYTES;
    parts.chatNote.hidden = !capped;
    parts.chatNote.textContent = capped
      ? "Newer messages aren’t shown: this session passed the test window’s limit. Stop it and start a new one to keep testing here."
      : "";
    // Opened at the latest message, then following new ones only while the reader is at the end, as Agency does. Once more after layout: a just-shown log has no height yet.
    if (!show) chat.shown = false;
    else if (!chat.shown || (chat.done > before && atEnd)) {
      chat.shown = true;
      const end = () => {
        log.scrollTop = log.scrollHeight;
      };
      end();
      if (isFunction(globalThis.requestAnimationFrame))
        requestAnimationFrame(end);
    }
  }
  /**
   * What a page that reads files may read: the fork's own files folder in Q's chat and nothing else (not its saved copies, not another fork's).
   * A path with an empty, `.` or `..` segment, or a backslash, is refused. Undefined when the page reads no files or the fork has no folder.
   */
  function fileReader(entry) {
    const folder = entry.session.filesFolder;
    if (
      !entry.sceneFileAccess ||
      !isString(folder) ||
      !/^forks\/[0-9a-f-]{36}\/files\/$/.test(folder)
    )
      return undefined;
    const read = deps.fetch ?? ((url, init) => fetch(url, init));
    return async (path) => {
      const parts = String(path).split("/");
      if (
        path.includes("\\") ||
        parts.some((p) => !p || p === "." || p === "..")
      )
        throw new Error(`Not a file the fork made: ${clip(String(path), 120)}`);
      const response = await read(
        `files/${folder}${parts.map(encodeURIComponent).join("/")}`,
        { signal: AbortSignal.timeout(60000) },
      );
      if (!response.ok)
        throw new Error(
          `The fork's file ${clip(String(path), 120)} is not there (${response.status}).`,
        );
      return response.blob();
    };
  }
  /** The iframe is created once per page and only ever removed, never moved or recreated for a redraw or a state change. */
  function renderFrame(entry) {
    const id = entry.sessionId;
    const booting = boot && boot.id === id && boot.state !== "done";
    if (entry.html === undefined) {
      removeFrame();
      if (booting || noPage(entry)) {
        parts.empty.hidden = true;
        return;
      }
      parts.empty.hidden = false;
      parts.empty.textContent = failureText(entry) ?? "Starting the fork…";
      return;
    }
    parts.empty.hidden = true;
    if (!frame || frame.sessionId !== id || frame.html !== entry.html) {
      removeFrame();
      const iframe = doc.createElement("iframe");
      iframe.className = "fw-iframe";
      iframe.setAttribute("sandbox", "allow-scripts");
      iframe.setAttribute(
        "title",
        targetOf(entry.session)
          ? `${targetOf(entry.session).displayName}’s live scene (hands-on test session)`
          : "The fork’s live scene (hands-on test session)",
      );
      iframe.setAttribute("loading", "eager");
      const mine = { iframe, html: entry.html, sessionId: id, loaded: false };
      // The page counts as loaded only when its frame says so; the boot waits for that before it reveals.
      iframe.addEventListener("load", () => {
        if (frame === mine) {
          mine.loaded = true;
          const e = current();
          if (e) bootStep(e);
        }
      });
      // A page that reads session files is served the fork's copies in Q's chat, read here (Q's page reads `forks/`); the frame itself reads nothing.
      iframe.srcdoc = frameDocument(entry.html, {
        live: true,
        files: fileReader(entry) !== undefined,
      });
      frameSeen.over = false;
      frameSeen.focusAt = undefined;
      iframe.addEventListener("pointerenter", () => {
        frameSeen.over = true;
        frameSeen.focusAt = clock();
      });
      iframe.addEventListener("pointerleave", () => {
        frameSeen.over = false;
      });
      iframe.addEventListener("focus", () => {
        frameSeen.focusAt = clock();
      });
      parts.body.append(iframe);
      frame = mine;
    }
    hub.register(
      id,
      frame.iframe,
      () => entry.events,
      () => entry.files ?? [],
      fileReader(entry),
    );
    hub.sync(id);
  }
  function removeFrame() {
    if (!frame) return;
    hub?.unregister(frame.sessionId);
    frame.iframe.remove();
    frame = null;
  }
  function onFrameMessage(sessionId, message) {
    const entry = entryOf(sessionId);
    if (!entry) return;
    if (message.type === "gesture") {
      // The page's own word is not enough (it can post this message at will). A gesture counts only while the frame has focus AND this window itself saw
      // the user arrive: the pointer is over the frame, or focus moved into it a moment ago (events the page cannot produce).
      if (
        frame &&
        frame.sessionId === sessionId &&
        doc.activeElement === frame.iframe
      ) {
        const u = ui(sessionId),
          seen =
            frameSeen.over ||
            (frameSeen.focusAt !== undefined &&
              clock() - frameSeen.focusAt <= GESTURE_WINDOW_MS);
        if (seen) {
          u.lastGestureAt = clock();
          u.unprompted = 0;
        }
      }
      return;
    }
    if (message.type === "send" && message.id !== undefined) {
      if (stopped(entry)) {
        hub.post(sessionId, {
          type: "result",
          id: message.id,
          ok: false,
          error: "The test session has stopped.",
        });
        return;
      }
      forwardInput(sessionId, message);
      return;
    }
    if (applyFrameMessage(entry, message)) render();
  }

  // ---- geometry: docked follows its slot --------------------------------------------------------------------------
  function place() {
    if (!layer || layer.hidden) return;
    const id = currentId();
    if (!id) return;
    const u = ui(id);
    const mode = effectiveMode(id),
      slot = mode === "docked" ? slotFor(id) : undefined;
    if (layer.dataset.mode !== mode) render();
    if (mode === "docked") {
      const r = slot.getBoundingClientRect(),
        rr = deps.getRoot().getBoundingClientRect();
      // A new live session's window can start below the fold (phones): bring it into view once, never for a replay and never again after the user moves.
      if (!u.revealed && !replaying && r.height > 0) {
        u.revealed = true;
        if (r.bottom > viewport().h)
          slot.scrollIntoView?.({
            block: "start",
            behavior: reduced() ? "auto" : "smooth",
          });
      }
      const top = Math.max(0, rr.top - r.top),
        bottom = Math.max(0, r.bottom - rr.bottom),
        left = Math.max(0, rr.left - r.left),
        right = Math.max(0, r.right - rr.right);
      const set = (k, v) => layer.style.setProperty(k, v);
      set("--fw-x", `${r.left}px`);
      set("--fw-y", `${r.top}px`);
      set("--fw-w", `${r.width}px`);
      set("--fw-h", `${r.height}px`);
      set("clip-path", `inset(${top}px ${right}px ${bottom}px ${left}px)`);
      // Wholly outside the scene's viewport: hidden, not unloaded.
      layer.dataset.offscreen = String(
        top + bottom >= r.height || r.height <= 0,
      );
    } else {
      for (const k of ["--fw-x", "--fw-y", "--fw-w", "--fw-h", "clip-path"])
        layer.style.removeProperty(k);
      delete layer.dataset.offscreen;
    }
    // Expanded sits one gutter below whatever is pinned above it (the fork button), measured, never less than the band.
    if (mode === "expanded") {
      const v = viewport();
      let bottom = 0;
      for (const n of doc.querySelectorAll?.(".fork-dock") ?? []) {
        if (n.hidden || layer.contains?.(n)) continue;
        const b = n.getBoundingClientRect();
        if (b && b.height > 0) bottom = Math.max(bottom, b.bottom);
      }
      if (bottom > 0)
        layer.style.setProperty("--fw-top", `${Math.ceil(bottom + v.pad)}px`);
      else layer.style.removeProperty("--fw-top");
    } else layer.style.removeProperty("--fw-top");
    if (mode === "minimized") {
      const r = layer.getBoundingClientRect();
      if (u.pos && r.width > 0) moveTo(id, u.pos, r.width, r.height);
      else applyPos(u);
    } else applyPos(u);
  }
  /** After each transcript redraw the slot is a new element: watch it, then place the layer on it. */
  function sync() {
    if (!layer) return;
    const slot = slotFor(currentId());
    if (slot !== observed) {
      disconnect?.();
      disconnect = null;
      observed = slot;
      if (slot && deps.observe) disconnect = deps.observe(slot, place);
    }
    {
      const cid = currentId();
      if (cid) ui(cid).pending = false;
    }
    place();
  }

  // ---- the transcript's side: placeholders ------------------------------------------------------------------------
  /** What a turn shows for the sessions it started: the slot the live window sits on, or a one-line summary. */
  function placeholders(state, turn) {
    sessions = state.forkSessions ?? sessions;
    const out = [];
    const last = state.turns[state.turns.length - 1];
    for (const id of sessions.order) {
      const entry = sessions.byId[id];
      if (!entry) continue;
      const owner = state.turns.some((t) => t.id === entry.ownerTurnId)
        ? entry.ownerTurnId
        : last?.id;
      if (owner !== turn.id) continue;
      const u = ui(id),
        isCurrent = id === currentId(),
        s = entry.session;
      if (isCurrent && u.mode === "docked") {
        const slot = el("div", "fork-window-slot");
        slot.dataset.forkWindowSlot = id;
        // The layer is fixed and last in the DOM; these two stops stand in for it where it sits, and send Tab into and out of it.
        const stopIn = button(
            "fw-entry",
            "",
            "Live fork test window. Press Tab or Enter to go into it.",
          ),
          stopOut = button(
            "fw-exit",
            "",
            "End of the live fork test window. Shift Tab goes back into it.",
          );
        stopIn.dataset.control = "fork-window-entry";
        stopOut.dataset.control = "fork-window-exit";
        const into = (last) => {
          const list = focusables();
          (last ? list[list.length - 1] : list[0])?.focus?.({
            preventScroll: true,
          });
        };
        stopIn.addEventListener("keydown", (e) => {
          if (e.key === "Tab" && !e.shiftKey) {
            e.preventDefault?.();
            into(false);
          }
        });
        stopIn.addEventListener("click", () => into(false));
        stopOut.addEventListener("keydown", (e) => {
          if (e.key === "Tab" && e.shiftKey) {
            e.preventDefault?.();
            into(true);
          }
        });
        stopIn.addEventListener("focus", () => {
          if (layer) layer.dataset.ring = "true";
        });
        stopIn.addEventListener("blur", () => {
          if (layer) delete layer.dataset.ring;
        });
        stopOut.addEventListener("focus", () => {
          if (layer) layer.dataset.ring = "true";
        });
        stopOut.addEventListener("blur", () => {
          if (layer) delete layer.dataset.ring;
        });
        slot.append(stopIn, stopOut);
        docks = { entry: stopIn, exit: stopOut };
        out.push(slot);
      } else if (isCurrent && u.mode === "minimized") {
        // The minimized card is a corner player with its own Restore: nothing is left in the transcript for it to cover.
      } else if (isCurrent) {
        const row = el("div", "fork-window-parked");
        row.dataset.forkWindowParked = id;
        row.append(el("span", "", `${testWord(s)} · expanded`));
        const back = button(
          "fw-btn fw-dock",
          "Dock",
          "Dock the test window here",
        );
        back.addEventListener("click", (e) => {
          setMode("docked", !e || e.detail === 0);
        });
        row.append(back);
        out.push(row);
      } else {
        const row = el("div", "fork-window-parked");
        row.dataset.forkWindowEnded = id;
        row.append(
          el(
            "span",
            "",
            [
              `${testWord(s)} ended`,
              s.bootFailed
                ? "The fork could not be built"
                : s.state === "stopped"
                  ? stopReasonText(s.stopReason, s)
                  : STATE_LABEL[s.state]?.[1],
              spendText(s),
            ]
              .filter(Boolean)
              .join(" · "),
          ),
        );
        out.push(row);
      }
    }
    return out;
  }

  // ---- entry points ------------------------------------------------------------------------------------------------
  /** Call after the scene state may have changed (an event reduced). `replay` marks recorded events: a session that ends during a replay is not reopened. */

  function update(state, { replay = false } = {}) {
    replaying = replay;
    sessions = state.forkSessions ?? { order: [], byId: {} };
    for (const id of sessions.order) {
      const entry = sessions.byId[id];
      if (!entry) continue;
      const u = ui(id),
        was = u.lastState,
        now = entry.session.state;
      if (was !== now) {
        u.lastState = now;
        if (now === "stopped") {
          u.stopping = false;
          clearStopWatch(u);
          // Whatever was waiting can never be delivered now.
          if (held?.sessionId === id) {
            // Give a held message back: it was never sent, and the window says why.
            const item = held;
            drop(item, "The test session has stopped.");
            held = null;
            if (item.kind === "send") {
              restoreDraft(item);
              u.error = `The session stopped, so your message wasn’t sent: “${clip(item.text ?? "", 120)}”`;
            }
          }
          if (replay) u.dismissed = true;
        }
      }
    }
    if (!replay)
      for (const id of sessions.order) giveBackRefused(sessions.byId[id]);
    if (held && held.sessionId !== currentId()) {
      const item = held;
      held = null;
      restoreDraft(item);
      drop(item, "The test window moved to another session.");
    }
    for (const id of Object.keys(uis)) if (!entryOf(id)) delete uis[id];
    for (const [inputId, item] of sentSends)
      if (!entryOf(item.sessionId)) sentSends.delete(inputId);
    refused = false;
    render();
    if (layer && !layer.hidden) flush();
    place();
  }
  /** A status that names a refused input (the session stopped, was busy or had its page replaced): the typed message comes back, and the user is told. */
  function giveBackRefused(entry) {
    const r = entry?.session?.refusedInput;
    if (!r || !isString(r.inputId) || restored.has(r.inputId)) return;
    const item = sentSends.get(r.inputId);
    if (!item || item.sessionId !== entry.sessionId || r.kind !== "send")
      return;
    restored.add(r.inputId);
    sentSends.delete(r.inputId);
    const u = ui(entry.sessionId),
      why =
        r.reason === "stopped"
          ? "The session had stopped"
          : r.reason === "interrupted"
            ? "The session stopped before answering"
            : r.reason === "busy"
              ? "The fork was still answering"
              : "The fork was not ready";
    restoreDraft(item);
    if (entry.session.state !== "stopped") giveBackChips(item);
    u.error = `${why}, so your message ${r.reason === "interrupted" ? "wasn’t answered" : "wasn’t sent"}${entry.session.state === "stopped" ? `: “${clip(item.text ?? "", 120)}”` : ". It’s back in the box."}`;
  }
  function setStatus(next) {
    status = {
      mode: next?.mode ?? status.mode,
      busy: next?.busy === true,
      visible: next?.visible,
    };
    refused = false;
    if (layer) render();
    flush();
  }
  function handleMessage(event) {
    return hub ? hub.handle(event) : false;
  }
  function destroy() {
    if (retryTimer !== null) timers.clearTimeout(retryTimer);
    if (syncTimer !== null) {
      timers.clearTimeout(syncTimer);
      syncTimer = null;
    }
    endBoot();
    disconnect?.();
    disconnectRoot?.();
    removeFrame();
    layer?.remove();
    layer = null;
  }
  return {
    update,
    setStatus,
    sync,
    place,
    placeholders,
    handleMessage,
    destroy,
    sendMessage,
    stop,
    cancelHeld,
    setMode,
    dismiss,
    /** For tests and the preview: what the window is showing now. */
    view: () => ({
      sessionId: currentId(),
      mode: layer?.dataset.mode,
      hidden: layer ? layer.hidden : true,
      held: held
        ? { kind: held.kind, text: held.text, label: held.label }
        : null,
      sending: !!sending,
      pos: currentId() ? ui(currentId()).pos : null,
      iframe: frame?.iframe ?? null,
      layer,
    }),
  };
}
