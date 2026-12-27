// Scene-side state for nested fork tests: `q.forkTest`, `q.forkScene` chunks and `q.forkEvent`. Pure data, no DOM. Everything here is
// display state rebuilt from durable events on replay; nothing is sent anywhere.
import { isObjectValue, isString } from "../src/runtime-value.ts";
export const LIMITS = {
  maxChunks: 128,
  maxChunkChars: 40000,
  maxSceneChars: 2_200_000,
  maxEvents: 2000,
  maxEventChars: 1_500_000,
  maxCaptured: 20,
  maxErrors: 6,
  maxFiles: 4096,
};
const isObject = (v) => v !== null && isObjectValue(v) && !Array.isArray(v);
const ids = (v) => isString(v) && v.length > 0 && v.length <= 120;

export function forkTestEntry(turn, testId) {
  return turn.forkTests?.find((t) => t.testId === testId);
}

/** Returns true when the event changed state. Chunks and events for an unknown test, out of order, repeated or foreign are ignored. */
export function reduceForkTest(turn, name, d) {
  if (!isObject(d) || !ids(d.testId)) return false;
  if (name === "q.forkTest") {
    if (!isObject(d.test) || !isString(d.test.outcome)) return false;
    turn.forkTests ??= [];
    let entry = forkTestEntry(turn, d.testId);
    if (!entry) {
      entry = {
        testId: d.testId,
        test: d.test,
        events: [],
        eventChars: 0,
        clipped: 0,
        omitted: 0,
        captured: [],
        errors: [],
      };
      turn.forkTests.push(entry);
    }
    // A late "running" snapshot never overwrites a finished result.
    else if (entry.test.outcome !== "running" && d.test.outcome === "running")
      return false;
    else {
      entry.test = d.test;
      if (d.test.outcome !== "running") delete entry.interrupted;
    }
    if (ids(d.reviewId)) entry.reviewId = d.reviewId;
    if (isObject(d.relay)) entry.relay = d.relay;
    return true;
  }
  const entry = forkTestEntry(turn, d.testId);
  if (!entry) return false;
  return reduceRelay(entry, name, d);
}

/** The relayed page (`q.forkScene` chunks) and events (`q.forkEvent`) of one fork, for a test entry or a live session entry alike. */
export function reduceRelay(entry, name, d) {
  if (name === "q.forkScene") {
    if (
      entry.html !== undefined ||
      !ids(d.sceneId) ||
      !Number.isInteger(d.count) ||
      d.count < 1 ||
      d.count > LIMITS.maxChunks ||
      !Number.isInteger(d.index) ||
      d.index < 0 ||
      d.index >= d.count ||
      !isString(d.text) ||
      d.text.length > LIMITS.maxChunkChars
    )
      return false;
    if (d.index === 0) {
      if (entry.scenePending) return false;
      entry.scenePending = (() => {
        const output = {
          sceneId: d.sceneId,
          count: d.count,
          parts: [],
          chars: 0,
        };
        if (Array.isArray(d.fileAccess))
          Object.assign(output, {
            fileAccess: d.fileAccess
              .filter((x) => isString(x) && x.length <= 1024)
              .slice(0, 16),
          });
        return output;
      })();
    }
    const pending = entry.scenePending;
    if (
      !pending ||
      pending.sceneId !== d.sceneId ||
      pending.count !== d.count ||
      pending.parts.length !== d.index
    )
      return false;
    pending.chars += d.text.length;
    if (pending.chars > LIMITS.maxSceneChars) {
      delete entry.scenePending;
      entry.sceneTooLarge = true;
      return true;
    }
    pending.parts.push(d.text);
    if (pending.parts.length === pending.count) {
      entry.html = pending.parts.join("");
      entry.sceneId = pending.sceneId;
      if (pending.fileAccess?.length)
        entry.sceneFileAccess = pending.fileAccess;
      delete entry.scenePending;
    }
    return true;
  }
  // A fork's file, copied into its folder in Q's chat: the window passes it to the page's `scene.onFileAdded`, under the fork's own path.
  if (name === "q.forkFile") {
    if (
      !isString(d.path) ||
      !d.path ||
      d.path.length > 1024 ||
      !isString(d.sha256) ||
      !/^[0-9a-f]{64}$/.test(d.sha256)
    )
      return false;
    entry.files ??= [];
    const files = entry.files;
    if (files.length >= LIMITS.maxFiles) return false;
    files.push({
      path: d.path,
      sha256: d.sha256,
      size: Number.isFinite(d.size) ? d.size : 0,
    });
    return true;
  }
  if (name === "q.forkEvent") {
    if (
      !Number.isInteger(d.seq) ||
      d.seq !== entry.events.length + entry.omitted ||
      !isObject(d.event)
    )
      return false;
    const size = JSON.stringify(d.event).length;
    if (
      entry.events.length >= LIMITS.maxEvents ||
      entry.eventChars + size > LIMITS.maxEventChars
    ) {
      entry.omitted++;
      return true;
    }
    entry.eventChars += size;
    if (d.clipped === true || d.event.payload?.type === "clipped")
      entry.clipped++;
    entry.events.push(d.event);
    return true;
  }
  return false;
}

/** A validated message from the nested frame becomes display state: captured `send` calls and page errors. Never forwarded anywhere. */
export function applyFrameMessage(entry, message) {
  const push = (list, item, max) => {
    if (
      list.some((x) => x.name === item.name && x.text === item.text) ||
      list.length >= max
    )
      return false;
    list.push(item);
    return true;
  };
  if (message.type === "send") {
    const item = { name: message.name, text: message.preview };
    if (
      entry.captured.some((x) => x.name === item.name && x.text === item.text)
    )
      return false;
    // Past the cap the rest are not listed; say so once instead of letting the count look complete.
    if (entry.captured.length >= LIMITS.maxCaptured) {
      if (entry.capturedMore) return false;
      entry.capturedMore = true;
      return true;
    }
    entry.captured.push(item);
    return true;
  }
  if (message.type === "flood")
    return push(
      entry.errors,
      {
        name: "flood",
        text: "The fork’s page sent messages faster than the panel accepts. The extra messages were ignored.",
      },
      LIMITS.maxErrors,
    );
  if (message.type === "error")
    return push(
      entry.errors,
      { name: message.kind, text: message.message },
      LIMITS.maxErrors,
    );
  return false;
}

// Live fork test sessions (`q.forkSession`): kept on `state.forkSessions`, never inside a turn, because the session outlives the turn that started it.
export const SESSION_STATES = [
  "starting",
  "ready",
  "busy",
  "stopping",
  "stopped",
];
const MAX_SESSIONS = 3;
export function forkSessionEntry(state, sessionId) {
  return state.forkSessions?.byId[sessionId];
}
/** Returns true when the event changed state. A stopped session never comes back; relay data for an unknown session is ignored. `turnId` names the turn that started it. */
export function reduceForkSession(state, name, d, turnId) {
  if (name === "q.forkSessionBoot") return reduceForkBoot(state, d, turnId);
  if (!isObject(d) || !ids(d.sessionId)) return false;
  state.forkSessions ??= { order: [], byId: {} };
  const sessions = state.forkSessions;
  if (name === "q.forkSession") {
    if (!SESSION_STATES.includes(d.state)) return false;
    let entry = sessions.byId[d.sessionId];
    if (!entry) {
      entry = {
        sessionId: d.sessionId,
        ownerTurnId: isString(turnId) ? turnId : undefined,
        session: d,
        events: [],
        eventChars: 0,
        clipped: 0,
        omitted: 0,
        captured: [],
        errors: [],
      };
      // The real session replaces the placeholder that stood for its build.
      for (const id of [...sessions.order])
        if (
          id.startsWith(BOOT_PREFIX) &&
          (sessions.byId[id]?.ownerTurnId ?? undefined) === entry.ownerTurnId
        ) {
          delete sessions.byId[id];
          sessions.order.splice(sessions.order.indexOf(id), 1);
        }
      sessions.byId[d.sessionId] = entry;
      sessions.order.push(d.sessionId);
      while (sessions.order.length > MAX_SESSIONS)
        delete sessions.byId[sessions.order.shift()];
    } else if (entry.session.state === "stopped") return false;
    else entry.session = d;
    return true;
  }
  const entry = sessions.byId[d.sessionId];
  return entry ? reduceRelay(entry, name, d) : false;
}

// A session's build runs before the manager knows it: `q.forkSessionBoot` {phase:'building'|'failed', reason?} stands in for it, as an entry
// whose id starts with `boot:` and whose state is `booting` (or `stopped` with `bootFailed` after a failed build). The real session replaces it.
export const BOOT_PREFIX = "boot:";
export const BOOT_PHASES = ["building", "failed"];
function reduceForkBoot(state, d, turnId) {
  if (!isObject(d) || !BOOT_PHASES.includes(d.phase)) return false;
  state.forkSessions ??= { order: [], byId: {} };
  const sessions = state.forkSessions;
  const owner = isString(turnId) ? turnId : undefined,
    id = `${BOOT_PREFIX}${owner ?? "turn"}`;
  // A session of this turn already exists: a late or repeated boot event changes nothing.
  if (
    sessions.order.some(
      (x) =>
        !x.startsWith(BOOT_PREFIX) && sessions.byId[x]?.ownerTurnId === owner,
    )
  )
    return false;
  let entry = sessions.byId[id];
  if (entry && entry.session.bootFailed) return false;
  const session =
    d.phase === "failed"
      ? {
          sessionId: id,
          state: "stopped",
          bootFailed:
            isString(d.reason) && d.reason
              ? d.reason.slice(0, 300)
              : "The fork could not be built.",
        }
      : { sessionId: id, state: "booting", phase: "building" };
  if (!entry) {
    entry = {
      sessionId: id,
      ownerTurnId: owner,
      session,
      events: [],
      eventChars: 0,
      clipped: 0,
      omitted: 0,
      captured: [],
      errors: [],
    };
    sessions.byId[id] = entry;
    sessions.order.push(id);
    while (sessions.order.length > MAX_SESSIONS)
      delete sessions.byId[sessions.order.shift()];
  } else entry.session = session;
  return true;
}
