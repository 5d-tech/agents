// Live sessions in FORK-TEST-RULES.md: the real reducer, window, and frame relay use a fake DOM,
// clock, and scene sender. Active sessions accept input; stopped and removed sessions keep
// their input out of subsequent sessions. Covers status, queueing, Stop, layout, and drag.
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  FRAME_TAG,
  frameDocument,
  LIVE_SHIM_SOURCE,
  SHIM_SOURCE,
} from "../scene/fork-frame.js";
import { reduceForkSession } from "../scene/fork-test-state.js";
import {
  CONFIRM_MS,
  cleanupText,
  createForkWindow,
  HELD_TEXT,
  RETRY_MS,
  STOP_CHECK_MS,
  SYNC_MS,
  stopReasonText,
} from "../scene/fork-window.js";
import { createTerminalState, reduceEvent } from "../scene/terminal.js";
import { makeDoc, rect, WNode } from "./fork-window-dom.js";

const ID = "sess-1";
const base = {
  sessionId: ID,
  sourceStamp: "abcdef0123456789",
  stale: false,
  spentUsd: 0.0148,
  budgetUsd: 0.2,
  isolation: "namespace",
  name: "Formal Q",
};
const tick = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

let previousDocument;
beforeEach(() => {
  previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
});

/** Restore the global needed by the Markdown renderer. */
function restoreDocument(descriptor) {
  if (descriptor) Object.defineProperty(globalThis, "document", descriptor);
  else Reflect.deleteProperty(globalThis, "document");
}

afterEach(() => restoreDocument(previousDocument));

function setup({
  send,
  status = { mode: "live", busy: false },
  reduced = false,
  fetch,
} = {}) {
  const doc = makeDoc(),
    root = new WNode("main", doc);
  // Markdown renders the fork's answers against the page's document.
  Object.defineProperty(globalThis, "document", {
    value: doc,
    configurable: true,
    writable: true,
  });
  const sends = [];
  const h = { impl: send ?? (async () => ({ sequence: 1 })) };
  // An injected clock: timers fire only when a test advances it, in due order, so nothing here waits for real time.
  const clock = { now: 1000 };
  const timers = {
    list: [],
    setTimeout(f, ms) {
      const t = { f, ms, due: clock.now + ms, live: true };
      this.list.push(t);
      return t;
    },
    clearTimeout(t) {
      if (t) t.live = false;
    },
  };
  const advance = (ms) => {
    const end = clock.now + ms;
    for (;;) {
      const next = timers.list
        .filter((x) => x.live && x.due <= end)
        .sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      next.live = false;
      clock.now = next.due;
      next.f();
    }
    clock.now = end;
  };
  let redrawRef = () => {};
  const win = createForkWindow(
    (() => {
      const output = {
        document: doc,
        redraw: () => redrawRef(),
        send: (n, d) => {
          sends.push([n, d]);
          return h.impl(n, d);
        },
        now: () => clock.now,
        reducedMotion: () => reduced,
        getRoot: () => root,
        viewport: () => ({ w: 1000, h: 800, pad: 20 }),
        observe: () => () => {},
        timers,
      };
      if (fetch) Object.assign(output, { fetch });
      return output;
    })(),
  );
  const state = createTerminalState();
  let seq = 0;
  reduceEvent(state, {
    sequence: ++seq,
    createdAt: new Date().toISOString(),
    payload: {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "T1",
        content: [{ type: "text", text: "start a test" }],
      },
    },
  });
  const feed = (name, data, opts) => {
    reduceEvent(state, {
      sequence: ++seq,
      createdAt: new Date().toISOString(),
      payload: { type: "custom", turnId: "T1", name, data },
    });
    win.update(state, opts);
  };
  // A redraw: the transcript is rebuilt, its placeholder with it; the window layer is not touched.
  const redraw = () => {
    root.children = [];
    root.append(...win.placeholders(state, state.turns[0]));
    win.sync();
  };
  redrawRef = redraw;
  win.setStatus(status);
  const session = (over = {}) =>
    feed("q.forkSession", { ...base, state: "ready", ...over });
  const page = (html = "<p>fork page</p>", sessionId = ID) => {
    feed("q.forkScene", {
      sessionId,
      sceneId: "s1",
      index: 0,
      count: 1,
      text: html,
    });
  };
  const fe = (i, event = { payload: { type: "turnEnd" } }) =>
    feed("q.forkEvent", { sessionId: ID, seq: i, event });
  const layer = () => doc.body.children[0];
  const q = (cls) => layer().all(cls)[0];
  const boot = (data) => feed("q.forkSessionBoot", data);
  const iframe = () => layer().all("fw-iframe")[0];
  return {
    doc,
    root,
    sends,
    h,
    timers,
    clock,
    advance,
    boot,
    iframe,
    win,
    state,
    feed,
    redraw,
    session,
    page,
    fe,
    layer,
    q,
    status: (s) => win.setStatus(s),
  };
}

test.each([
  ["an existing document descriptor", { configurable: true, get: () => null }],
  ["the absence of a document", undefined],
])("the fork window fixture restores %s", (_label, descriptor) => {
  if (descriptor) Object.defineProperty(globalThis, "document", descriptor);
  else Reflect.deleteProperty(globalThis, "document");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  expect(globalThis.document).toBe(descriptor ? null : undefined);
  const t = setup();
  expect(globalThis.document).toBe(t.doc);
  restoreDocument(previous);
  expect(Object.getOwnPropertyDescriptor(globalThis, "document")).toEqual(
    previous,
  );
});

test("state moves through starting, ready, answering and stopped; the header, buttons and composer follow", () => {
  const t = setup();
  t.session({ state: "starting", spentUsd: 0 });
  expect(t.q("fw-state").text()).toBe("Starting");
  expect(t.q("fw-name").text()).toBe("Formal Q");
  t.session({ state: "ready" });
  expect(t.q("fw-state").text()).toBe("Ready");
  expect(t.q("fw-name").attrs.title).toBe("Source abcdef01"); // the stamp is a tooltip, never a line
  expect(t.q("fw-spend").text()).toBe("$0.0148 of $0.20");
  expect(t.q("fw-isolation").hidden).toBe(true); // isolation is mentioned only when it is missing
  expect(t.q("fw-stale").hidden).toBe(true);
  expect(t.q("fw-end").attrs["aria-label"]).toBe("Stop test session");
  expect(t.q("fw-end").attrs.title).toBe("Stop test session");
  expect(t.q("fw-end").text()).toBe("Stop"); // a visible label, not just a square
  t.session({ state: "busy" });
  expect(t.q("fw-state").text()).toBe("Answering");
  expect(t.q("fw-say").hidden).toBe(true); // the state word says it; only a tool in use is added after it
  t.session({ state: "ready", stale: true, isolation: "none" });
  expect(t.q("fw-stale").hidden).toBe(false);
  expect(t.q("fw-stale").text()).toBe("Out of date");
  expect(t.q("fw-isolation").text()).toBe("Not isolated");
  expect(t.q("fw-isolation").hidden).toBe(false);
  t.session({
    state: "stopped",
    stopReason: "idle_timeout",
    cleanup: { processesLeft: 0, dirRemoved: true },
    spentUsd: 0.04,
  });
  expect(t.q("fw-state").text()).toBe("Stopped");
  expect(t.q("fw-end").attrs["aria-label"]).toBe("Dismiss the test window");
  // As in Agency, the input bar stays once the session ends, switched off.
  expect(t.q("fw-composer").hidden).toBe(false);
  expect(t.q("fw-input").disabled).toBe(true);
  expect(t.q("fw-say").text()).toContain("10 minutes");
  expect(t.q("fw-say").text()).toContain("no processes left");
  // A stopped session never comes back.
  t.session({ state: "ready" });
  expect(t.q("fw-state").text()).toBe("Stopped");
});

test("a stopped session keeps its draft and a new session starts with an empty composer", () => {
  const t = setup();
  t.session();
  const input = t.q("fw-input");
  input.value = "draft for the first session";
  input.fire("input");
  t.redraw();
  expect(input.value).toBe("draft for the first session");
  t.session({ state: "stopped" });
  expect(input.value).toBe("draft for the first session");
  expect(t.q("fw-send").disabled).toBe(true);
  input.fire("keydown", { key: "Enter" });
  expect(t.sends).toEqual([]);

  t.session({ sessionId: "sess-2" });
  expect(input.value).toBe("");
  expect(t.q("fw-send").disabled).toBe(true);
  t.win.dismiss();
  expect(input.value).toBe("draft for the first session");
  expect(t.q("fw-send").disabled).toBe(true);
});

test("a session without a page removes the old frame and ignores its messages", () => {
  const t = setup();
  t.session();
  t.page();
  const oldFrame = t.iframe();
  t.session({ state: "stopped" });
  t.session({ sessionId: "sess-2", state: "starting" });
  expect(t.win.view().iframe === null).toBe(true);
  expect(oldFrame.parentNode === null).toBe(true);
  expect(
    t.win.handleMessage({
      source: oldFrame.contentWindow,
      data: { q: FRAME_TAG, v: 1, type: "ready" },
    }),
  ).toBe(false);
  t.session({ sessionId: "sess-2" });
  expect(t.q("fw-chat").hidden).toBe(false);
  t.page("<p>new test page</p>", "sess-2");
  expect(t.iframe()).not.toBe(oldFrame);
  expect(t.iframe().srcdoc).toContain("new test page");
});

test("a refusal that arrives after a session switch restores the message only to its session", async () => {
  const t = setup();
  t.session();
  t.win.sendMessage("first session message");
  await tick();
  const { inputId } = t.sends[0][1];
  t.session({ sessionId: "sess-2" });
  t.session({
    state: "stopped",
    refusedInput: { inputId, kind: "send", reason: "interrupted" },
  });
  expect(t.q("fw-input").value).toBe("");
  t.win.dismiss();
  expect(t.q("fw-input").value).toBe("first session message");
  expect(t.q("fw-send").disabled).toBe(true);
});

test("a rejected send restores to its own session after another session opens", async () => {
  const rejected = Promise.withResolvers();
  const t = setup({ send: () => rejected.promise });
  t.session();
  t.win.sendMessage("first session message");
  t.session({ state: "stopped" });
  t.session({ sessionId: "sess-2" });
  rejected.reject(new Error("not-visible"));
  await tick();
  expect(t.q("fw-input").value).toBe("");
  t.win.dismiss();
  expect(t.q("fw-input").value).toBe("first session message");
  expect(t.q("fw-send").disabled).toBe(true);
});

test("reset discards drafts and pending sends whose session is gone", async () => {
  const rejected = Promise.withResolvers();
  const t = setup({ send: () => rejected.promise });
  t.session();
  t.win.sendMessage("in flight when removed");
  t.win.sendMessage("held when removed");
  const input = t.q("fw-input");
  input.value = "draft\nwhen removed";
  input.scrollHeight = 60;
  input.fire("input");
  expect(t.q("fw-composer").dataset.wraps).toBe("true");
  t.state.forkSessions = { order: [], byId: {} };
  t.win.update(t.state);
  t.session({ sessionId: "sess-2" });
  expect(t.win.view().held).toBe(null);
  expect(input.value).toBe("");
  expect(t.q("fw-composer").dataset.wraps).toBe("false");
  rejected.reject(new Error("not-visible"));
  await tick();
  expect(input.value).toBe("");
  expect(t.q("fw-say").hidden).toBe(true);
});

test("stop reasons and cleanup results read plainly; an incomplete cleanup is a warning", () => {
  expect(stopReasonText("budget_exhausted")).toContain("spend limit");
  expect(stopReasonText("q_restarted")).toContain("restarted");
  expect(cleanupText({ processesLeft: 0, dirRemoved: true }).warn).toBe(false);
  expect(cleanupText({ processesLeft: 2, dirRemoved: false })).toEqual({
    text: "Cleanup incomplete: 2 processes are still running; files were not removed.",
    warn: true,
  });
  expect(cleanupText(undefined).warn).toBe(true);
  const t = setup();
  t.session({
    state: "stopped",
    stopReason: "crash",
    cleanup: { processesLeft: 1, dirRemoved: true },
  });
  expect(t.q("fw-say").dataset.tone).toBe("warn");
});

test("the iframe is created once and survives redraws, mode changes and state changes", () => {
  const t = setup();
  t.session({ state: "starting" });
  t.redraw();
  t.page();
  expect(t.doc.created.iframe).toBe(1);
  const frame = t.q("fw-iframe"),
    src = frame.srcdoc;
  expect(frame.attrs.sandbox).toBe("allow-scripts");
  for (let i = 0; i < 4; i++) {
    t.redraw();
    t.session({ state: i % 2 ? "ready" : "busy", spentUsd: 0.02 + i / 100 });
    t.fe(i);
  }
  t.win.setMode("expanded");
  t.redraw();
  t.win.setMode("minimized");
  t.redraw();
  t.win.setMode("docked");
  t.redraw();
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(t.doc.created.iframe).toBe(1);
  expect(t.q("fw-iframe")).toBe(frame);
  expect(frame.srcdoc).toBe(src);
  // The layer lives under the body, never inside the transcript root that redraws empty.
  expect(t.layer().parentNode).toBe(t.doc.body);
  expect(t.root.contains(frame)).toBe(false);
  expect(src).toContain("fork page");
  expect(src).toContain("LIVE=true");
});

test("docked: the layer follows its slot, is clipped to the scene's viewport, and floats as a corner card when its turn is gone", () => {
  const t = setup();
  t.root.rect = rect(0, 0, 1000, 700);
  t.session();
  t.redraw();
  const slot = t.root.all("fork-window-slot")[0];
  expect(slot.dataset.forkWindowSlot).toBe(ID);
  slot.rect = rect(100, 200, 600, 400);
  t.win.place();
  expect(t.layer().dataset.mode).toBe("docked");
  expect(t.layer().style.props).toMatchObject({
    "--fw-x": "100px",
    "--fw-y": "200px",
    "--fw-w": "600px",
    "--fw-h": "400px",
    "clip-path": "inset(0px 0px 0px 0px)",
  });
  slot.rect = rect(100, -150, 600, 400);
  t.win.place();
  expect(t.layer().style.props["clip-path"]).toBe("inset(150px 0px 0px 0px)");
  slot.rect = rect(100, -500, 600, 400);
  t.win.place();
  expect(t.layer().dataset.offscreen).toBe("true");
  t.root.children = [];
  t.win.sync();
  expect(t.layer().dataset.mode).toBe("minimized");
});

test("a message typed while Q is busy is held, then sent once Q is idle; a newer one replaces it and the window says so", async () => {
  const t = setup({ status: { mode: "live", busy: true } });
  t.session();
  expect(t.win.sendMessage("first")).toBe(true);
  expect(t.sends).toEqual([]);
  expect(t.q("fw-say").hidden).toBe(false);
  expect(t.q("fw-say").text()).toContain(HELD_TEXT);
  expect(t.q("fw-say").text()).toContain("first");
  t.win.sendMessage("second");
  expect(t.q("fw-say").text()).toStartWith(
    "Replaced your earlier held message. Held: sends when Q is free",
  );
  expect(t.q("fw-say").text()).toContain("second");
  expect(t.sends).toEqual([]);
  t.status({ mode: "live", busy: false });
  await tick();
  expect(t.sends).toEqual([
    [
      "q.forkSession.send",
      { sessionId: ID, text: "second", inputId: expect.any(String) },
    ],
  ]);
  expect(t.q("fw-say").hidden).toBe(true);
  // Sent exactly once, however often the status flaps afterwards.
  t.status({ mode: "live", busy: true });
  t.status({ mode: "live", busy: false });
  await tick();
  expect(t.sends.length).toBe(1);
});

test("while Q is busy the message waits for it too; Cancel takes the held text back", async () => {
  const t = setup({ status: { mode: "live", busy: true } });
  t.session({ state: "ready" });
  t.win.sendMessage("hello");
  expect(t.sends).toEqual([]);
  t.status({ mode: "live", busy: false });
  await tick();
  expect(t.sends.length).toBe(1);
  t.status({ mode: "live", busy: true });
  t.q("fw-input").value = "";
  t.win.sendMessage("later");
  t.q("fw-cancel").fire("click");
  expect(t.q("fw-say").hidden).toBe(true);
  expect(t.q("fw-input").value).toBe("later");
  t.session({ state: "ready" });
  await tick();
  expect(t.sends.length).toBe(1);
});

test("a send Agency refuses as not-ready-or-busy keeps the text and retries; other refusals give the text back with an error", async () => {
  const t = setup();
  t.session();
  let refuse = true;
  t.h.impl = async () => {
    if (refuse) throw new Error("not-ready-or-busy");
    return { sequence: 2 };
  };
  t.q("fw-input").value = "hi";
  t.q("fw-send").fire("click");
  await tick();
  expect(t.q("fw-input").value).toBe("");
  expect(t.q("fw-say").hidden).toBe(false);
  expect(t.q("fw-say").text()).toContain("hi");
  const retry = t.timers.list.find((x) => x.live && x.ms === RETRY_MS);
  expect(retry).toBeDefined();
  refuse = false;
  retry.f();
  await tick();
  expect(t.sends.length).toBe(2);
  expect(t.q("fw-say").hidden).toBe(true);
  // Another refusal is a failure, not a wait.
  t.h.impl = async () => {
    throw new Error("not-visible");
  };
  t.win.sendMessage("again");
  await tick();
  expect(t.q("fw-input").value).toBe("again");
  expect(t.q("fw-say").text()).toBe("Couldn’t send. Try again."); // the error, not the held line
  expect(t.q("fw-say").dataset.tone).toBe("error");
});

test("Stop sends q.forkSession.stop, outranks a held message, and waits for an idle Q", async () => {
  const t = setup({ status: { mode: "live", busy: true } });
  t.session();
  t.win.sendMessage("never sent");
  t.q("fw-end").fire("click"); // the first click only arms Stop
  t.q("fw-end").fire("click");
  expect(t.q("fw-end").attrs["aria-label"]).toBe("Stopping test session");
  expect(t.q("fw-end").disabled).toBe(true);
  expect(t.q("fw-say").text()).toContain("stops when Q is free");
  t.status({ mode: "live", busy: false });
  await tick();
  expect(t.sends).toEqual([["q.forkSession.stop", { sessionId: ID }]]);
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(t.q("fw-end").attrs["aria-label"]).toBe("Dismiss the test window");
});

test("a stopped window is dismissed by the user, takes its iframe with it, and a session that ends during replay does not reopen", () => {
  const t = setup();
  t.session();
  t.page();
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  const frame = t.q("fw-iframe");
  t.q("fw-end").fire("click");
  expect(t.layer().hidden).toBe(true);
  expect(frame.parentNode).toBe(null);
  // Replay: starting then stopped, recorded.
  const r = setup();
  r.feed("q.forkSession", { ...base, state: "starting" }, { replay: true });
  r.feed(
    "q.forkSession",
    {
      ...base,
      state: "stopped",
      stopReason: "user",
      cleanup: { processesLeft: 0, dirRemoved: true },
    },
    { replay: true },
  );
  expect(r.layer().hidden).toBe(true);
  r.redraw();
  expect(r.root.all("fork-window-parked")[0].text()).toContain("ended");
});

test("the fork page's scene.send is forwarded as q.forkSession.sceneInput and its promise settles with the outcome", async () => {
  const t = setup();
  t.session();
  t.page();
  const iframe = t.q("fw-iframe");
  const fromPage = (m) =>
    t.win.handleMessage({
      source: iframe.contentWindow,
      data: { q: FRAME_TAG, v: 1, ...m },
    });
  // The user pressed something in the page (the frame has focus): its inputs now count as the user's.
  t.doc.activeElement = iframe;
  iframe.fire("pointerenter"); // this window sees the pointer arrive on the frame
  fromPage({ type: "gesture" });
  expect(
    fromPage({ type: "send", id: 7, name: "x.click", data: { n: 1 } }),
  ).toBe(true);
  await tick();
  expect(t.sends).toEqual([
    [
      "q.forkSession.sceneInput",
      { sessionId: ID, name: "x.click", data: { n: 1 }, gesture: true },
    ],
  ]);
  expect(iframe.contentWindow.posted.at(-1)).toMatchObject({
    q: FRAME_TAG,
    type: "result",
    id: 7,
    ok: true,
  });
  t.advance(1100); // at most one forward a second
  t.h.impl = async () => {
    throw new Error("not-visible");
  };
  fromPage({ type: "send", id: 8, name: "x.click", data: null });
  await tick();
  expect(iframe.contentWindow.posted.at(-1)).toMatchObject({
    type: "result",
    id: 8,
    ok: false,
  });
  // A page's input waits for an idle Q like a typed message, and a newer one replaces it (the older promise is rejected).
  t.advance(1100);
  t.h.impl = async () => ({ sequence: 3 });
  t.status({ mode: "live", busy: true });
  fromPage({ type: "send", id: 9, name: "a", data: 1 });
  t.advance(1100);
  fromPage({ type: "send", id: 10, name: "b", data: 2 });
  expect(iframe.contentWindow.posted.at(-1)).toMatchObject({
    id: 9,
    ok: false,
  });
  t.status({ mode: "live", busy: false });
  await tick();
  expect(t.sends.at(-1)).toEqual([
    "q.forkSession.sceneInput",
    { sessionId: ID, name: "b", data: 2, gesture: false },
  ]); // the gesture was over 3 s ago
  expect(iframe.contentWindow.posted.at(-1)).toMatchObject({
    id: 10,
    ok: true,
  });
  // Too large to forward: refused to the page, nothing sent.
  const before = t.sends.length;
  fromPage({ type: "send", id: 11, name: "big", data: "x".repeat(20000) });
  expect(t.sends.length).toBe(before);
  expect(iframe.contentWindow.posted.at(-1)).toMatchObject({
    id: 11,
    ok: false,
  });
});

test("a page that sends in a loop is held to one forward a second, and paused after a few with nobody using the page", async () => {
  const t = setup();
  t.session();
  t.page();
  const iframe = t.q("fw-iframe");
  const fromPage = (m) =>
    t.win.handleMessage({
      source: iframe.contentWindow,
      data: { q: FRAME_TAG, v: 1, ...m },
    });
  const result = (id) =>
    iframe.contentWindow.posted.findLast(
      (m) => m.type === "result" && m.id === id,
    );
  // A burst inside one second: only the first goes through.
  for (let i = 1; i <= 5; i++)
    fromPage({ type: "send", id: i, name: "tick", data: i });
  await tick();
  expect(t.sends).toHaveLength(1);
  expect(result(2)).toMatchObject({ ok: false });
  expect(result(2).error).toContain("too fast");
  // Spaced out but with no user in the page: three go through, then forwarding is paused and the user is told.
  let id = 10;
  for (let i = 0; i < 6; i++) {
    t.advance(1100);
    fromPage({ type: "send", id: ++id, name: "tick", data: i });
    await tick();
  }
  expect(t.sends).toHaveLength(3);
  expect(t.sends.every((x) => x[1].gesture === false)).toBe(true);
  expect(result(id)).toMatchObject({ ok: false });
  expect(result(id).error).toContain("paused");
  expect(t.q("fw-say").text()).toContain("paused");
  // A gesture the page cannot fake (the frame is not focused): ignored.
  fromPage({ type: "gesture" });
  t.advance(1100);
  fromPage({ type: "send", id: ++id, name: "tick", data: 0 });
  await tick();
  expect(t.sends).toHaveLength(3);
  // The user clicks into the page: forwarding resumes, and the input says so.
  t.doc.activeElement = iframe;
  iframe.fire("pointerenter");
  fromPage({ type: "gesture" });
  t.advance(1100);
  fromPage({ type: "send", id: ++id, name: "tick", data: 0 });
  await tick();
  expect(t.sends).toHaveLength(4);
  expect(t.sends.at(-1)[1].gesture).toBe(true);
});

test("openLink and saveFile from a live page are shown, never forwarded; a stopped session refuses the page's input", async () => {
  const t = setup();
  t.session();
  t.page();
  const iframe = t.q("fw-iframe");
  t.win.handleMessage({
    source: iframe.contentWindow,
    data: {
      q: FRAME_TAG,
      v: 1,
      type: "send",
      name: "openLink",
      data: { url: "https://example.com" },
    },
  });
  expect(t.sends).toEqual([]);
  expect(t.layer().text()).toContain("Not performed: the page called openLink");
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  t.win.handleMessage({
    source: iframe.contentWindow,
    data: { q: FRAME_TAG, v: 1, type: "send", id: 1, name: "x", data: 1 },
  });
  expect(t.sends).toEqual([]);
  expect(iframe.contentWindow.posted.at(-1)).toMatchObject({
    id: 1,
    ok: false,
  });
});

test("scripted fork tests keep the captured-only shim; only a live session's page waits for the parent's answer", async () => {
  const run = (source, win, parent, setT = (f) => 0) =>
    new Function(
      "window",
      "parent",
      "document",
      "setTimeout",
      "clearTimeout",
      source,
    )(
      win,
      parent,
      {
        readyState: "complete",
        addEventListener() {},
        body: { children: [1] },
      },
      setT,
      () => {},
    );
  const make = (source) => {
    const posted = [],
      handlers = {},
      win = { addEventListener: (t, f) => (handlers[t] = f) };
    const parent = { postMessage: (m) => posted.push(m) };
    run(source, win, parent);
    return { win, posted, handlers, parent };
  };
  const scripted = make(SHIM_SOURCE);
  expect(await scripted.win.scene.send("x", { a: 1 })).toEqual({
    captured: true,
    sequence: 0,
  });
  expect(scripted.posted.at(-1)).toMatchObject({ type: "send", name: "x" });
  expect(scripted.posted.at(-1).id).toBeUndefined();
  const live = make(LIVE_SHIM_SOURCE);
  let outcome;
  const p = live.win.scene.send("x", { a: 1 }).then(
    (v) => (outcome = ["ok", v]),
    (e) => (outcome = ["err", e.message]),
  );
  const sent = live.posted.find((m) => m.type === "send");
  expect(sent.id).toBe(1);
  await tick();
  expect(outcome).toBeUndefined();
  live.handlers.message({
    source: live.parent,
    data: {
      q: FRAME_TAG,
      v: 1,
      type: "result",
      id: 1,
      ok: false,
      error: "not-ready-or-busy",
    },
  });
  await p;
  expect(outcome).toEqual(["err", "not-ready-or-busy"]);
  expect(frameDocument("<html><head></head></html>", { live: true })).toContain(
    "LIVE=true",
  );
  expect(frameDocument("<html><head></head></html>")).toContain("LIVE=false");
});

test("the minimized card is draggable, stays inside one gutter of the viewport, and keeps its position across modes", () => {
  const t = setup();
  t.session();
  t.win.setMode("minimized");
  t.layer().rect = rect(680, 600, 300, 180);
  const grip = t.q("fw-grip");
  grip.fire("pointerdown", {
    clientX: 800,
    clientY: 700,
    pointerId: 1,
    button: 0,
  });
  grip.fire("pointermove", { clientX: 700, clientY: 650 });
  expect(t.win.view().pos).toEqual({ right: 120, bottom: 70 });
  expect(t.layer().style.props.right).toBe("120px");
  // Dragged far off the edge: clamped to the gutter.
  grip.fire("pointermove", { clientX: 5000, clientY: 5000 });
  expect(t.win.view().pos).toEqual({ right: 20, bottom: 20 });
  grip.fire("pointermove", { clientX: -5000, clientY: -5000 });
  expect(t.win.view().pos).toEqual({ right: 680, bottom: 600 });
  grip.fire("pointerup");
  grip.fire("pointermove", { clientX: 0, clientY: 0 });
  expect(t.win.view().pos).toEqual({ right: 680, bottom: 600 });
  // Expand, dock, minimize again: the position is the same.
  t.win.setMode("expanded");
  t.win.setMode("docked");
  t.win.setMode("minimized");
  t.win.setMode("docked");
  expect(t.layer().style.props.right).toBeUndefined();
  t.win.setMode("minimized");
  expect(t.win.view().pos).toEqual({ right: 680, bottom: 600 });
  expect(t.layer().style.props.right).toBe("680px");
  // Keyboard: the Move button nudges it by arrow keys.
  t.q("fw-move").fire("keydown", { key: "ArrowRight" });
  expect(t.win.view().pos.right).toBe(664);
  t.win.setMode("docked");
  expect(t.layer().style.props.right).toBeUndefined();
});

test("buttons: Expand/Dock/Restore follow the mode, Minimize hides itself, focus stays in the window, Escape docks", () => {
  const t = setup();
  t.session();
  t.redraw();
  expect(t.q("fw-toggle").attrs["aria-label"]).toBe("Expand the test window");
  t.q("fw-toggle").fire("click");
  expect(t.layer().dataset.mode).toBe("expanded");
  expect(t.q("fw-toggle").attrs["aria-label"]).toBe("Dock the test window");
  t.layer().fire("keydown", { key: "Escape" });
  expect(t.layer().dataset.mode).toBe("docked");
  t.q("fw-toggle").fire("click");
  t.q("fw-min").fire("click");
  expect(t.layer().dataset.mode).toBe("minimized");
  expect(t.q("fw-min").hidden).toBe(true);
  expect(t.q("fw-toggle").attrs["aria-label"]).toBe("Restore the test window");
  expect(t.doc.activeElement).toBe(t.q("fw-toggle"));
  // Restore returns to where it was before minimizing.
  t.q("fw-toggle").fire("click");
  expect(t.layer().dataset.mode).toBe("expanded");
  // The parked placeholder in the transcript offers the way back.
  t.redraw();
  t.root.all("fw-dock")[0].fire("click");
  expect(t.layer().dataset.mode).toBe("docked");
  expect(t.layer().attrs.role).toBe("region");
  expect(t.q("fw-input").attrs["aria-label"]).toBe("Message the test session");
});

test("session events live on state.forkSessions: pages reassemble, foreign or stale data is ignored, and the commands are not turns in Q's transcript", () => {
  const s = createTerminalState();
  let seq = 0;
  const ev = (payload) => reduceEvent(s, { sequence: ++seq, payload });
  ev({
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "T1",
      content: [{ type: "text", text: "go" }],
    },
  });
  // Data for a session that has not started is ignored.
  expect(
    ev({
      type: "custom",
      turnId: "T1",
      name: "q.forkScene",
      data: { sessionId: ID, sceneId: "s", index: 0, count: 1, text: "x" },
    }),
  ).toBe(false);
  expect(
    ev({
      type: "custom",
      turnId: "T1",
      name: "q.forkSession",
      data: { ...base, state: "starting" },
    }),
  ).toBe(true);
  expect(
    ev({
      type: "custom",
      turnId: "T1",
      name: "q.forkSession",
      data: { ...base, state: "nonsense" },
    }),
  ).toBe(false);
  ev({
    type: "custom",
    turnId: "T1",
    name: "q.forkScene",
    data: { sessionId: ID, sceneId: "s", index: 0, count: 2, text: "<p>a" },
  });
  ev({
    type: "custom",
    turnId: "T1",
    name: "q.forkScene",
    data: { sessionId: ID, sceneId: "s", index: 1, count: 2, text: "b</p>" },
  });
  ev({
    type: "custom",
    turnId: "T1",
    name: "q.forkEvent",
    data: { sessionId: ID, seq: 0, event: { payload: { type: "turnEnd" } } },
  });
  ev({
    type: "custom",
    turnId: "T1",
    name: "q.forkEvent",
    data: { sessionId: ID, seq: 5, event: {} },
  });
  const entry = s.forkSessions.byId[ID];
  expect(entry.html).toBe("<p>ab</p>");
  expect(entry.events.length).toBe(1);
  expect(entry.ownerTurnId).toBe("T1");
  // The window's own scene commands, and the custom turns they start, never become prompts.
  for (const name of [
    "q.forkSession.send",
    "q.forkSession.sceneInput",
    "q.forkSession.stop",
  ])
    ev({
      type: "echoCommand",
      command: {
        type: "custom",
        turnId: "C-" + name,
        name,
        data: { sessionId: ID },
      },
    });
  ev({
    type: "turnEnd",
    turnId: "C-q.forkSession.send",
    stopReason: "endTurn",
  });
  expect(s.turns.map((x) => x.id)).toEqual(["T1"]);
  expect(s.turns[0].forkTests).toBeUndefined();
  // Never more than three sessions are kept.
  for (const id of ["a", "b", "c", "d"])
    reduceForkSession(
      s,
      "q.forkSession",
      { ...base, sessionId: id, state: "ready" },
      "T1",
    );
  expect(s.forkSessions.order).toEqual(["b", "c", "d"]);
});

test("minimized: the same iframe stays in the card as a live preview; its click restores, and the template scales it", async () => {
  const t = setup();
  t.session();
  t.redraw();
  t.page();
  const frame = t.q("fw-iframe"),
    hit = t.q("fw-preview-hit");
  expect(hit.hidden).toBe(true);
  t.q("fw-toggle").fire("click"); // expanded
  t.win.setMode("minimized");
  t.redraw();
  expect(t.layer().dataset.mode).toBe("minimized");
  // The preview is present and not replaced: same element, same parent, never reloaded.
  expect(t.q("fw-iframe")).toBe(frame);
  expect(frame.parentNode).toBe(t.q("fw-body"));
  expect(hit.hidden).toBe(false);
  expect(hit.attrs["aria-label"]).toBe("Restore the test window");
  expect(t.q("fw-name").text()).toBe("Formal Q");
  expect(t.q("fw-spend").hidden).toBe(false);
  expect(t.q("fw-end").hidden).toBe(false);
  expect(t.doc.created.iframe).toBe(1);
  // Clicking the preview restores to where the window was before (expanded here).
  hit.fire("click");
  expect(t.layer().dataset.mode).toBe("expanded");
  expect(hit.hidden).toBe(true);
  expect(t.q("fw-iframe")).toBe(frame);
  t.win.setMode("minimized");
  t.win.setMode("docked");
  expect(t.q("fw-iframe")).toBe(frame);
  expect(t.doc.created.iframe).toBe(1);
  // The CSS shows the body and scales the iframe in the minimized card, and keeps the card one gutter from the corner.
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  expect(css).not.toMatch(/data-mode=minimized\] :is\([^)]*\.fw-body/);
  expect(css).toMatch(
    /data-mode=minimized\] \.fw-iframe\{[^}]*transform:scale\(var\(--fw-scale\)\)/,
  );
  expect(css).toMatch(
    /data-mode=minimized\]\{--fw-scale:\.3;[^}]*right:var\(--pad\);bottom:calc\(var\(--pad\)/,
  );
  expect(css).toMatch(
    /data-mode=minimized\]\{width:calc\(100vw - 2 \* var\(--pad\)\)\}/,
  ); // a phone: a full-width bar, no preview
});

test("the message input is 16px on coarse pointers so iOS does not zoom on focus", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  expect(css).toMatch(/--fs-input:16px;/);
  const start = css.indexOf("@media(pointer:coarse){");
  const block = css.slice(start, css.indexOf("\n}\n", start));
  expect(block).toMatch(/\.fw-input\{[^}]*font-size:var\(--fs-input\)\}/);
  // The base rule is Agency's own input size for fine pointers.
  expect(css).toMatch(/\.fw-input\{[^}]*font-size:var\(--ag-fs\);/);
});

test("focus order: Tab goes from the docked slot into the window and back out after the slot; Shift+Tab mirrors it", () => {
  const t = setup();
  t.session();
  t.redraw();
  const slot = t.root.all("fork-window-slot")[0];
  const entry = slot.all("fw-entry")[0],
    exit = slot.all("fw-exit")[0];
  expect(slot.attrs["aria-hidden"]).toBeUndefined();
  expect(entry.dataset.control).toBe("fork-window-entry");
  let prevented = 0;
  const pd = () => prevented++;
  // Tab on the entry stop enters the window at its first control.
  entry.fire("keydown", { key: "Tab", preventDefault: pd });
  expect(prevented).toBe(1);
  const first = t.doc.activeElement;
  expect(first).toBe(t.q("fw-move").hidden ? t.q("fw-toggle") : t.q("fw-move"));
  // The send arrow is off while the field is empty, so the field is the last stop; with text the arrow is.
  t.layer().fire("keydown", {
    key: "Tab",
    target: t.q("fw-input"),
    preventDefault: pd,
  });
  expect(t.doc.activeElement).toBe(exit);
  prevented = 1;
  t.q("fw-input").value = "hi";
  t.q("fw-input").fire("input");
  expect(t.q("fw-send").disabled).toBe(false);
  // Tab from the last control (the send arrow) leaves to the exit stop; the next Tab then reaches the transcript's following content.
  t.layer().fire("keydown", {
    key: "Tab",
    target: t.q("fw-send"),
    preventDefault: pd,
  });
  expect(t.doc.activeElement).toBe(exit);
  expect(prevented).toBe(2);
  // A Tab from a middle control is left to the browser.
  t.layer().fire("keydown", {
    key: "Tab",
    target: t.q("fw-input"),
    preventDefault: pd,
  });
  expect(prevented).toBe(2);
  t.q("fw-input").value = "";
  t.q("fw-input").fire("input");
  // Shift+Tab from the first control goes back to the entry stop; from the exit stop it goes into the window's last control.
  t.layer().fire("keydown", {
    key: "Tab",
    shiftKey: true,
    target: first,
    preventDefault: pd,
  });
  expect(t.doc.activeElement).toBe(entry);
  exit.fire("keydown", { key: "Tab", shiftKey: true, preventDefault: pd });
  expect(t.doc.activeElement).toBe(t.q("fw-input"));
  // Once stopped the composer is disabled, so the last control is Dismiss.
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  t.layer().fire("keydown", {
    key: "Tab",
    target: t.q("fw-end"),
    preventDefault: pd,
  });
  expect(t.doc.activeElement).toBe(exit);
  // Outside docked mode the window does not redirect Tab, and Escape still docks.
  t.win.setMode("expanded");
  const before = prevented;
  t.layer().fire("keydown", {
    key: "Tab",
    target: t.q("fw-end"),
    preventDefault: pd,
  });
  expect(prevented).toBe(before);
  t.layer().fire("keydown", { key: "Escape" });
  expect(t.layer().dataset.mode).toBe("docked");
});

// ---- the boot animation: its timing follows real events, never fixed delays ---------------------------------------------------
import {
  CYCLE_MS,
  FADE_MS,
  MIN_MS,
  OPEN_MS,
  PHASE_TEXT,
  revealAt,
  SETTLE_MS,
} from "../scene/fork-boot.js";

const chunks = (t, n, html = "<p>fork page</p>") => {
  for (let i = 0; i < n; i++)
    t.feed("q.forkScene", {
      sessionId: ID,
      sceneId: "s1",
      index: i,
      count: n,
      text: i === n - 1 ? html : "<!-- part -->",
    });
};
const phase = (t) => t.q("fw-phase").text();

test("revealAt: never before the minimum, always at the strands' next settled moment, and with no wait for strands in reduced motion", () => {
  expect(revealAt(0, false)).toBe(SETTLE_MS); // a fast start waits for the first drawn moment (after the 700 ms minimum)
  expect(revealAt(0, false)).toBeGreaterThanOrEqual(MIN_MS);
  expect(revealAt(SETTLE_MS - 1, false)).toBe(SETTLE_MS);
  expect(revealAt(SETTLE_MS + 1, false)).toBe(SETTLE_MS + CYCLE_MS); // just missed it: finish the loop in progress
  expect(revealAt(5000, false) % CYCLE_MS).toBe(SETTLE_MS);
  expect(revealAt(5000, false) - 5000).toBeLessThan(CYCLE_MS);
  expect(revealAt(0, true)).toBe(MIN_MS);
  expect(revealAt(3000, true)).toBe(3000);
});

test("boot phases follow real events: building, starting, loading its page; the same boot node carries on across them", () => {
  const t = setup();
  t.boot({ phase: "building" });
  t.redraw();
  expect(t.layer().dataset.mode).toBe("docked");
  expect(t.layer().dataset.boot).toBe("wait");
  expect(phase(t)).toBe(PHASE_TEXT.building);
  expect(t.layer().all("fw-strand").length).toBe(56); // 28 strands, each drawn from the centre as two halves
  expect(t.q("fw-end").disabled).toBe(true); // nothing to stop yet
  expect(t.q("fw-input").disabled).toBe(true);
  const node = t.q("fw-boot");
  // The manager's own `starting` replaces the build placeholder; the boot (and its clock) continue.
  t.advance(300);
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  expect(t.q("fw-boot")).toBe(node);
  expect(phase(t)).toBe(PHASE_TEXT.starting);
  expect(t.layer().dataset.session).toBe(ID);
  // The first chunk of the page: "loading its page"; the frame does not exist until the whole page is there.
  t.feed("q.forkScene", {
    sessionId: ID,
    sceneId: "s1",
    index: 0,
    count: 2,
    text: "<p>a",
  });
  expect(phase(t)).toBe(PHASE_TEXT.loading);
  expect(t.doc.created.iframe).toBe(0);
  // Never an empty frame: the placeholder text of the old window is not shown, and the strands stay.
  expect(t.q("fw-empty").hidden).toBe(true);
  expect(t.q("fw-boot")).toBe(node);
});

test("the page is revealed only when it has fully arrived AND its frame has loaded, then at the strands' settled moment, then crossfaded", () => {
  const t = setup();
  t.boot({ phase: "building" });
  t.redraw();
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  // Half a page: nothing to reveal, however long it takes.
  t.feed("q.forkScene", {
    sessionId: ID,
    sceneId: "s1",
    index: 0,
    count: 2,
    text: "<p>a",
  });
  t.advance(20_000);
  expect(t.layer().dataset.boot).toBe("wait");
  expect(t.doc.created.iframe).toBe(0);
  // The whole page, but the frame has not loaded: still waiting, and the frame is created hidden behind the boot.
  t.feed("q.forkScene", {
    sessionId: ID,
    sceneId: "s1",
    index: 1,
    count: 2,
    text: "b</p>",
  });
  expect(t.doc.created.iframe).toBe(1);
  t.advance(20_000);
  expect(t.layer().dataset.boot).toBe("wait");
  const frame = t.iframe();
  // It loads at an arbitrary moment (well after the minimum): the reveal waits for the next settled moment of the strand loop.
  const bootStart = 1000,
    loadedAt = t.clock.now;
  frame.fire("load");
  const due = bootStart + revealAt(loadedAt - bootStart, false);
  expect(due).toBeGreaterThan(t.clock.now);
  t.advance(due - t.clock.now - 1);
  expect(t.layer().dataset.boot).toBe("wait");
  expect(t.q("fw-boot").dataset.state).toBeUndefined();
  t.advance(1);
  expect(t.clock.now).toBe(due);
  expect(t.layer().dataset.boot).toBe("reveal"); // the page crossfades in while the strands converge and fade
  expect(t.q("fw-boot").dataset.state).toBe("reveal");
  expect(t.iframe()).toBe(frame); // the same iframe; never recreated
  t.advance(FADE_MS - 1);
  expect(t.layer().dataset.boot).toBe("reveal");
  t.advance(1);
  expect(t.layer().dataset.boot).toBeUndefined();
  expect(t.layer().all("fw-boot").length).toBe(0);
  expect(t.doc.created.iframe).toBe(1);
});

test("a fast start still keeps the boot up for the minimum time", () => {
  const t = setup();
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  chunks(t, 1);
  t.iframe().fire("load"); // everything is there at 0 ms
  t.advance(MIN_MS - 1);
  expect(t.layer().dataset.boot).toBe("wait");
  t.advance(SETTLE_MS - MIN_MS + 1); // the first settled moment after the minimum
  expect(t.layer().dataset.boot).toBe("reveal");
});

test("reduced motion: no strands, a static phase line, the minimum still holds, then an instant reveal with no fade", () => {
  const t = setup({ reduced: true });
  t.boot({ phase: "building" });
  t.redraw();
  expect(t.layer().all("fw-strand").length).toBe(0);
  expect(t.layer().all("fw-strands").length).toBe(0);
  expect(phase(t)).toBe(PHASE_TEXT.building);
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  chunks(t, 1);
  t.advance(50);
  t.iframe().fire("load");
  t.advance(MIN_MS - 50 - 1);
  expect(t.layer().dataset.boot).toBe("wait");
  t.advance(1); // no strand loop to finish, no fade to wait for
  expect(t.layer().dataset.boot).toBeUndefined();
  expect(t.layer().all("fw-boot").length).toBe(0);
  // And no opening animation on the slot.
  t.redraw();
  expect(t.root.all("fork-window-slot")[0].className).toBe("fork-window-slot");
});

test("a failed build or a stop before the page shows the reason in place, fades the strands, and never reveals", () => {
  const t = setup();
  t.boot({ phase: "building" });
  t.redraw();
  t.boot({ phase: "failed", reason: "bun run build exited with 1" });
  expect(t.layer().dataset.boot).toBe("fail");
  expect(t.q("fw-boot").dataset.state).toBe("fail");
  expect(phase(t)).toBe("Couldn’t build the fork: bun run build exited with 1");
  expect(t.q("fw-end").attrs["aria-label"]).toBe("Dismiss the test window");
  expect(t.q("fw-say").hidden).toBe(true); // the reason is shown once, in place
  t.advance(30_000);
  expect(t.layer().dataset.boot).toBe("fail");
  // Dismissing closes the window.
  t.q("fw-end").fire("click");
  expect(t.layer().hidden).toBe(true);

  const v = setup();
  v.session({ state: "starting", spentUsd: 0 });
  v.redraw();
  v.feed("q.forkScene", {
    sessionId: ID,
    sceneId: "s1",
    index: 0,
    count: 2,
    text: "<p>a",
  });
  v.session({
    state: "stopped",
    stopReason: "crash",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(v.layer().dataset.boot).toBe("fail");
  expect(phase(v)).toBe("The fork’s page arrived incomplete.");
  v.advance(30_000);
  expect(v.layer().dataset.boot).toBe("fail");
  expect(v.layer().all("fw-boot")[0].dataset.state).toBe("fail");
  const w = setup();
  w.session({ state: "starting", spentUsd: 0 });
  w.redraw();
  w.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(phase(w)).toContain(
    "Stopped on request before the fork’s page arrived",
  );
});

test("a session that stops with its page loaded but not yet revealed keeps the page (no boot failure once the page is there)", () => {
  const t = setup();
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  chunks(t, 1);
  t.iframe().fire("load");
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  t.advance(5000);
  expect(t.layer().dataset.boot).toBeUndefined();
  expect(t.iframe()).toBeDefined();
});

test("a replayed session never boots: recorded events show the window whole", () => {
  const t = setup();
  t.feed(
    "q.forkSession",
    { ...base, state: "starting", spentUsd: 0 },
    { replay: true },
  );
  t.redraw();
  expect(t.layer().dataset.boot).toBeUndefined();
  expect(t.layer().all("fw-boot").length).toBe(0);
});

test("the card opens over 180 ms by itself; the boot placeholder handing over to the real session does not restart it, and the slot is never animated", () => {
  const t = setup();
  t.boot({ phase: "building" });
  t.redraw();
  const layer = t.layer();
  t.advance(60);
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  expect(t.layer()).toBe(layer); // one card from the build through the session: it opens once
  expect(t.root.all("fork-window-slot")[0].className).toBe("fork-window-slot"); // a growing slot would move the transcript's scroll position
});

test("the CSS keeps the page hidden until the reveal, draws the strands with the shared loop length, and turns motion off for reduced motion", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  expect(css).toMatch(/\.fork-window\[data-boot\] \.fw-iframe\{opacity:0\}/);
  expect(css).toMatch(
    /\.fork-window\[data-boot=reveal\] \.fw-iframe\{opacity:1\}/,
  );
  expect(css).toMatch(new RegExp(`--fw-cycle:${CYCLE_MS}ms`));
  expect(css).toMatch(new RegExp(`--fw-fade:${FADE_MS}ms`));
  expect(css).toMatch(new RegExp(`--fw-open:${OPEN_MS}ms`));
  expect(css).toMatch(
    /\.fork-window\{[^}]*animation:fw-open var\(--fw-open\) ease-out\}/,
  );
  expect(css).not.toMatch(/fw-slot-open/);
  const reduced = css.slice(
    css.indexOf("@media(prefers-reduced-motion:reduce)"),
  );
  expect(reduced).toMatch(/\.fw-strands,\.fork-window\{animation:none\}/);
});

test("the strands are the fork button's: pulse and boot draw from one shared helper", async () => {
  const pulse = await Bun.file(
    new URL("../scene/fork-pulse.js", import.meta.url),
  ).text();
  const bootSrc = await Bun.file(
    new URL("../scene/fork-boot.js", import.meta.url),
  ).text();
  expect(pulse).toMatch(/export function strandPaths/);
  expect(pulse.match(/strandPaths\(/g).length).toBeGreaterThanOrEqual(2); // defined, and used by the pulse
  expect(bootSrc).toMatch(
    /import\s+\{\s*strandPaths\s*,?\s*\}\s+from\s+["']\.\/fork-pulse\.js["']/,
  );
});

test("q.forkSessionBoot stands in for the build: one placeholder per turn, replaced by the real session, ignored once a session exists or when malformed", () => {
  const s = createTerminalState();
  expect(
    reduceForkSession(s, "q.forkSessionBoot", { phase: "nonsense" }, "T1"),
  ).toBe(false);
  expect(reduceForkSession(s, "q.forkSessionBoot", "x", "T1")).toBe(false);
  expect(
    reduceForkSession(s, "q.forkSessionBoot", { phase: "building" }, "T1"),
  ).toBe(true);
  expect(s.forkSessions.order).toEqual(["boot:T1"]);
  expect(s.forkSessions.byId["boot:T1"].session).toMatchObject({
    state: "booting",
    phase: "building",
  });
  expect(
    reduceForkSession(
      s,
      "q.forkSessionBoot",
      { phase: "failed", reason: "broken" },
      "T1",
    ),
  ).toBe(true);
  expect(s.forkSessions.byId["boot:T1"].session).toMatchObject({
    state: "stopped",
    bootFailed: "broken",
  });
  expect(
    reduceForkSession(s, "q.forkSessionBoot", { phase: "building" }, "T1"),
  ).toBe(false); // a failure is final
  const r = createTerminalState();
  reduceForkSession(r, "q.forkSessionBoot", { phase: "building" }, "T1");
  expect(
    reduceForkSession(r, "q.forkSession", { ...base, state: "starting" }, "T1"),
  ).toBe(true);
  expect(r.forkSessions.order).toEqual([ID]); // the placeholder is gone
  expect(
    reduceForkSession(r, "q.forkSessionBoot", { phase: "building" }, "T1"),
  ).toBe(false); // late or repeated: nothing
  expect(r.forkSessions.order).toEqual([ID]);
});

// ---- the boot figure, the minimized card and the stop icon (review pass) -------------------------------------------------------
const pointsOf = (d) =>
  [...d.matchAll(/[ML] ([-\d.]+) ([-\d.]+)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);

test("the boot figure is one centred, symmetric form inside a margin: both ends taper to points, nothing reaches the box's edge", () => {
  const t = setup();
  t.boot({ phase: "building" });
  t.redraw();
  const paths = t
    .layer()
    .all("fw-strand")
    .map((p) => pointsOf(p.attrs.d));
  expect(paths.length).toBe(56);
  const all = paths.flat();
  const xs = all.map((p) => p[0]),
    ys = all.map((p) => p[1]);
  expect(Math.min(...xs)).toBeGreaterThanOrEqual(30); // a margin left and right inside the 400-wide box
  expect(Math.max(...xs)).toBeLessThanOrEqual(370);
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(24); // and above and below inside the 240-high box
  expect(Math.max(...ys)).toBeLessThanOrEqual(216);
  expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(200, 0); // centred
  // Both tips taper to a point on the centre line.
  for (const p of all.filter(
    (q) => q[0] === Math.min(...xs) || q[0] === Math.max(...xs),
  ))
    expect(p[1]).toBeCloseTo(120, 1);
  // Mirror symmetry: every point has a partner at the mirrored x with the same y, or its reflection across the centre line.
  const near = (a, b) => Math.abs(a - b) < 0.02;
  for (const [x, y] of all.filter((_, i) => i % 7 === 0))
    expect(
      all.some(
        ([x2, y2]) => near(x2, 400 - x) && (near(y2, y) || near(y2, 240 - y)),
      ),
    ).toBe(true);
  // A strand is drawn from the centre out: each half starts at the centre.
  for (const p of paths) expect(p[0][0]).toBeCloseTo(200, 0);
  // The svg scales to its frame without stretching, at any width.
  expect(t.q("fw-strands").attrs.preserveAspectRatio).toBe("xMidYMid meet");
});

test("minimized: no placeholder is left in the transcript for the card to cover; expanded keeps its Dock row", () => {
  const t = setup();
  t.session();
  t.redraw();
  t.win.setMode("minimized");
  t.redraw();
  expect(t.root.all("fork-window-slot").length).toBe(0);
  expect(t.root.all("fork-window-parked").length).toBe(0);
  t.q("fw-toggle").fire("click"); // restore: docked again, the slot comes back
  t.redraw();
  expect(t.root.all("fork-window-slot").length).toBe(1);
  t.win.setMode("expanded");
  t.redraw();
  expect(t.root.all("fork-window-parked")[0].text()).toContain("expanded");
});

test("minimized card CSS: one header row (no spend or stale mark on a phone), a 16:10 preview, a floating shadow; the stop icon turns red on hover and focus", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  expect(css).toMatch(
    /data-mode=minimized\] \.fw-body\{flex:none;aspect-ratio:16\/10\}/,
  );
  expect(css).not.toMatch(/aspect-ratio:3\/4/);
  expect(css).toMatch(/data-mode=minimized\] \.fw-stale\{display:none\}/); // the spend stays; only the stale mark goes
  expect(css).not.toMatch(
    /data-mode=minimized\] \.fw-name\{[^}]*text-overflow:ellipsis/,
  ); // the name is never cut to "Fork und…"
  expect(css).toMatch(/data-mode=minimized\]\{[^}]*box-shadow:0 8px 24px/);
  expect(css).toMatch(
    /\.fw-end\[data-kind=stop\]:is\(:hover,:focus-visible\):not\(:disabled\)\{color:var\(--red\)/,
  );
  // The strands sit inside the frame with a margin, above the phase line.
  expect(css).toMatch(
    /\.fw-strands\{[^}]*inset:var\(--pad\) var\(--pad\) calc\(var\(--pad\) \+ 2em\)/,
  );
});

test("the strand loop's CSS timing leaves a settled moment at SETTLE_MS, with only a few strands mid-draw at any time", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  const stagger = Number(
    /animation-delay:calc\(var\(--i\) \* (\d+)ms\)/.exec(css)[1],
  );
  const frames =
    /@keyframes fw-draw\{0%\{[^}]*\}3%\{[^}]*\}([\d.]+)%\{[^}]*\}([\d.]+)%\{[^}]*\}100%/.exec(
      css,
    );
  const drawMs = (Number(frames[1]) / 100) * CYCLE_MS,
    fadeAt = (Number(frames[2]) / 100) * CYCLE_MS;
  const lastDrawn = stagger * 27 + drawMs; // the 28th strand is complete
  expect(lastDrawn).toBeLessThan(SETTLE_MS);
  expect(SETTLE_MS).toBeLessThan(fadeAt); // and the first strand has not begun to fade
  expect(drawMs / stagger).toBeLessThan(8); // few strands in progress at once: the rest are whole, tapered strands
  expect(css).not.toMatch(/fw-move:not\(:focus-visible\)\{position:absolute/); // the dots stay visible as a drag handle
});

test("the strands are dashed in path-length units, so no vector-effect that would measure dashes in screen pixels (it cut the figure at a size-dependent edge)", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  const rule = /\.fw-strand\{[^}]*\}/.exec(css)[0];
  expect(rule).toContain("stroke-dasharray:1");
  expect(rule).not.toContain("vector-effect");
});

// ---- review fixes (Dec 2) ----

test("a message refused because the session stopped comes back, named by its input id, and a replayed refusal restores nothing", async () => {
  const t = setup();
  t.session();
  const input = t.q("fw-input");
  input.value = "my long question";
  t.win.sendMessage(input.value);
  input.value = "";
  await tick();
  const sent = t.sends.at(-1)[1];
  expect(sent.inputId).toEqual(expect.any(String));
  // The scene learns of the stop only now, in a status that names the refused input.
  t.session({
    state: "stopped",
    stopReason: "idle",
    cleanup: { processesLeft: 0, dirRemoved: true },
    refusedInput: { inputId: sent.inputId, kind: "send", reason: "stopped" },
  });
  expect(input.value).toBe("my long question");
  expect(t.q("fw-say").text()).toContain("my long question");
  expect(t.q("fw-say").text()).toContain("wasn’t sent");
  // A busy refusal on a live session puts it back with its own words.
  const u = setup();
  u.session();
  const box = u.q("fw-input");
  u.win.sendMessage("second try");
  await tick();
  const id2 = u.sends.at(-1)[1].inputId;
  u.session({
    state: "ready",
    refusedInput: { inputId: id2, kind: "send", reason: "busy" },
  });
  expect(box.value).toBe("second try");
  expect(u.q("fw-say").text()).toContain("still answering");
  // An id this window never sent, or a replay, restores nothing.
  box.value = "";
  box.fire("input");
  u.session({
    state: "ready",
    refusedInput: { inputId: "other", kind: "send", reason: "busy" },
  });
  expect(box.value).toBe("");
  const r = setup();
  r.session();
  r.win.sendMessage("replayed");
  await tick();
  r.feed(
    "q.forkSession",
    {
      ...base,
      state: "stopped",
      stopReason: "idle",
      refusedInput: {
        inputId: r.sends.at(-1)[1].inputId,
        kind: "send",
        reason: "stopped",
      },
    },
    { replay: true },
  );
  expect(r.q("fw-input").value).toBe("");
});

test("spend is shown as 'at least' while some usage is unknown, and a cancelled or timed-out turn is told apart from unknown usage", () => {
  const t = setup();
  t.session({ costComplete: true, missingUsage: 0 });
  expect(t.q("fw-spend").text()).toBe("$0.0148 of $0.20");
  t.session({ costComplete: false, missingUsage: 1 });
  expect(t.q("fw-spend").text()).toBe("at least $0.0148 of $0.20");
  t.session({
    state: "stopped",
    stopReason: "turn_timeout",
    costComplete: false,
    missingUsage: 1,
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(t.q("fw-say").text()).toContain("took longer than 2 minutes");
  expect(stopReasonText("turn_cancelled")).toContain("cancelled");
  expect(stopReasonText("turn_timeout")).not.toContain("10 minutes"); // "timeout" must not read as the idle stop
  expect(stopReasonText("unknown_usage")).toContain("no usage");
  t.redraw();
  // The ended row in the transcript keeps the bound too.
  const r = setup();
  r.session({ costComplete: false, missingUsage: 2 });
  r.session({
    state: "stopped",
    stopReason: "user",
    costComplete: false,
    missingUsage: 2,
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  r.session(); // ignored: stopped never comes back
  expect(r.q("fw-spend").text()).toContain("at least");
});

test("while a stop is in progress the window shows Stopping and takes no input", () => {
  const t = setup();
  t.session({ state: "ready" });
  t.session({ state: "stopping", stopReason: "user" });
  expect(t.q("fw-state").text()).toBe("Stopping");
  expect(t.q("fw-input").disabled).toBe(true);
  expect(t.q("fw-send").disabled).toBe(true);
  expect(t.q("fw-end").disabled).toBe(true);
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(t.q("fw-state").text()).toBe("Stopped");
});

test("a page replaced behind the window is said so", () => {
  const t = setup();
  t.session({ pageReplaced: true });
  expect(t.q("fw-say").text()).toContain("newer page");
  t.session({ pageReplaced: undefined });
  expect(t.q("fw-say").hidden).toBe(true);
});

test("a tap on the minimized preview restores without moving focus (no keyboard ring); a keyboard activation does move it", () => {
  const t = setup();
  t.session();
  t.page();
  t.redraw();
  t.win.setMode("minimized", false);
  const hit = t.q("fw-preview-hit"),
    toggle = t.q("fw-toggle");
  t.doc.activeElement = null;
  hit.fire("click", { detail: 1 }); // a tap or mouse click
  expect(t.layer().dataset.mode).toBe("docked");
  expect(t.doc.activeElement).toBe(null);
  t.win.setMode("minimized", false);
  toggle.fire("click", { detail: 1 });
  expect(t.doc.activeElement).toBe(null);
  t.win.setMode("minimized", false);
  toggle.fire("click", { detail: 0 }); // Enter or Space on the button
  expect(t.doc.activeElement).toBe(toggle);
  // Minimizing by tap does not focus anything either.
  t.doc.activeElement = null;
  t.q("fw-min").fire("click", { detail: 1 });
  expect(t.layer().dataset.mode).toBe("minimized");
  expect(t.doc.activeElement).toBe(null);
});

test("the live shim reports trusted gestures only, and only for a live page", () => {
  expect(LIVE_SHIM_SOURCE).toContain("'gesture'");
  expect(LIVE_SHIM_SOURCE).toContain("e.isTrusted");
  const run = (source) => {
    const posted = [],
      handlers = {};
    new Function(
      "window",
      "parent",
      "document",
      "setTimeout",
      "clearTimeout",
      source,
    )(
      { addEventListener: (t, f) => (handlers[t] = f) },
      { postMessage: (m) => posted.push(m) },
      {
        readyState: "complete",
        addEventListener() {},
        body: { children: [1] },
      },
      () => 0,
      () => {},
    );
    return { posted, handlers };
  };
  const live = run(LIVE_SHIM_SOURCE);
  live.handlers.pointerdown({ isTrusted: false });
  expect(live.posted.some((m) => m.type === "gesture")).toBe(false); // a script-made event is not a gesture
  live.handlers.pointerdown({ isTrusted: true });
  expect(live.posted.some((m) => m.type === "gesture")).toBe(true);
  expect(run(SHIM_SOURCE).handlers.pointerdown).toBeUndefined();
});

test("Stop needs a second click: the first arms it and says so, the arm lapses, and only the second sends", async () => {
  const t = setup();
  t.session();
  t.q("fw-end").fire("click");
  expect(t.sends).toEqual([]);
  expect(t.q("fw-end").text()).toBe("Confirm stop");
  expect(t.q("fw-end").dataset.armed).toBe("true");
  t.advance(CONFIRM_MS + 1);
  expect(t.q("fw-end").text()).toBe("Stop");
  t.q("fw-end").fire("click");
  t.q("fw-end").fire("blur"); // focus leaving disarms
  expect(t.q("fw-end").text()).toBe("Stop");
  t.q("fw-end").fire("click");
  t.q("fw-end").fire("click");
  await tick();
  expect(t.sends).toEqual([["q.forkSession.stop", { sessionId: ID }]]);
});

test("every state the server sends has a visible text label next to the dot", () => {
  const t = setup();
  const seen = {};
  for (const state of ["starting", "ready", "busy", "stopping", "stopped"]) {
    t.session({ state });
    seen[state] = t.q("fw-state").text();
  }
  expect(seen).toEqual({
    starting: "Starting",
    ready: "Ready",
    busy: "Answering",
    stopping: "Stopping",
    stopped: "Stopped",
  });
  const css = Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  return css.then((c) =>
    expect(/\.fw-state\{[^}]*(clip-path|width:1px)/.test(c)).toBe(false),
  ); // no longer visually hidden
});

test("the grip dots drag the minimized card like the title does", () => {
  const t = setup();
  t.session();
  t.win.setMode("minimized");
  t.layer().rect = rect(680, 600, 300, 180);
  const dots = t.q("fw-move");
  dots.fire("pointerdown", {
    clientX: 800,
    clientY: 700,
    pointerId: 1,
    button: 0,
  });
  dots.fire("pointermove", { clientX: 700, clientY: 650 });
  expect(t.win.view().pos).toEqual({ right: 120, bottom: 70 });
  dots.fire("pointerup");
  dots.fire("pointermove", { clientX: 0, clientY: 0 });
  expect(t.win.view().pos).toEqual({ right: 120, bottom: 70 });
});

test("expanded sits one gutter below the pinned controls (the fork button), measured, and never below the band default alone", () => {
  const t = setup();
  const chip = new WNode("button", t.doc);
  chip.className = "fork-dock";
  chip.rect = rect(300, 73, 44, 44);
  t.doc.querySelectorAll = (sel) => (sel.includes(".fork-dock") ? [chip] : []);
  t.session();
  t.win.setMode("expanded");
  expect(t.layer().style.props["--fw-top"]).toBe("137px"); // 117 + one 20px gutter
  chip.rect = rect(300, 20, 250, 44);
  t.win.place();
  expect(t.layer().style.props["--fw-top"]).toBe("84px");
  t.win.setMode("docked");
  expect(t.layer().style.props["--fw-top"]).toBeUndefined();
});

test("a new live session whose window starts below the fold is scrolled into view once; a replay never scrolls", () => {
  for (const replay of [false, true]) {
    const t = setup();
    let scrolls = 0;
    t.feed("q.forkSession", { ...base, state: "ready" }, { replay });
    const slot = () => t.root.querySelector(".fork-window-slot");
    t.redraw();
    const s = slot();
    s.rect = rect(20, 900, 300, 500);
    s.scrollIntoView = () => {
      scrolls++;
    };
    t.win.place();
    t.win.place();
    expect(scrolls).toBe(replay ? 0 : 1);
  }
});

test("after a confirmed Stop the window says Stopping at once, though the server still reports ready; a failed stop goes back to the real state", async () => {
  const t = setup({
    send: async () => {
      throw new Error("boom");
    },
  });
  t.session({ state: "ready" });
  t.q("fw-end").fire("click");
  t.q("fw-end").fire("click");
  // The server's own `stopping` status has not arrived (its view is still "ready"): the window does not wait for it.
  expect(t.q("fw-state").text()).toBe("Stopping");
  expect(t.layer().dataset.state).toBe("stopping");
  expect(t.q("fw-end").text()).toBe("Stopping");
  await tick();
  // The stop command failed: back to Ready, with the error shown and Stop usable again.
  expect(t.q("fw-state").text()).toBe("Ready");
  expect(t.q("fw-end").disabled).toBe(false);
  expect(t.q("fw-say").text()).toBe("Couldn’t stop the session. Try again.");
  const ok = setup();
  ok.session({ state: "ready" });
  ok.q("fw-end").fire("click");
  ok.q("fw-end").fire("click");
  await tick();
  expect(ok.q("fw-state").text()).toBe("Stopping"); // still stopping while the server has not said "stopped"
  ok.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(ok.q("fw-state").text()).toBe("Stopped");
});

test("armed Stop on a touch screen keeps its text (the 44px icon box is only a minimum), is a solid red fill, and the minimized card is wide enough for the spend on one line", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  expect(css).toMatch(/\.fw-icon\.fw-end\{width:auto;min-width:var\(--ctl\)\}/);
  expect(css).toMatch(
    /\.fw-end\[data-armed=true\]:not\(:disabled\)\{color:var\(--bg\);background:var\(--red\)/,
  );
  expect(css).toMatch(/data-mode=minimized\]\{[^}]*width:min\(420px,/);
  expect(css).toMatch(
    /@media\(max-width:600px\)[\s\S]*\n\.fw-head\{flex-wrap:wrap\}\n\.fw-actions\{margin-left:auto\}/,
  ); // actions drop under the title on a phone
  expect(css).toMatch(
    /\.fw-spend,\.fw-stale,\.fw-isolation\{[^}]*white-space:nowrap/,
  );
});

test("a window that shows Answering sends anyway (its status may be stale); a refusal as busy gives the text back and updates the state", async () => {
  const t = setup();
  t.session({ state: "busy" });
  t.win.sendMessage("hello");
  await tick();
  expect(t.sends.map((x) => x[0])).toEqual(["q.forkSession.send"]); // not held for a state that may no longer be true
  const inputId = t.sends[0][1].inputId;
  // The server refused it as busy: its fresh status names the input, and says what the fork is really doing.
  t.session({
    state: "ready",
    refusedInput: { inputId, kind: "send", reason: "busy" },
  });
  expect(t.q("fw-state").text()).toBe("Ready");
  expect(t.q("fw-input").value).toBe("hello");
  expect(t.q("fw-say").text()).toContain("still answering");
});

test("a gesture the page posts counts only when this window saw the user arrive on the frame", async () => {
  const t = setup();
  t.session();
  t.page();
  const iframe = t.q("fw-iframe");
  const fromPage = (m) =>
    t.win.handleMessage({
      source: iframe.contentWindow,
      data: { q: FRAME_TAG, v: 1, ...m },
    });
  t.doc.activeElement = iframe; // focused, but nothing observed by the parent
  fromPage({ type: "gesture" });
  fromPage({ type: "send", id: 1, name: "x", data: 1 });
  await tick();
  expect(t.sends.at(-1)[1].gesture).toBe(false);
  iframe.fire("pointerenter"); // the pointer really arrives
  t.advance(1100);
  fromPage({ type: "gesture" });
  fromPage({ type: "send", id: 2, name: "x", data: 2 });
  await tick();
  expect(t.sends.at(-1)[1].gesture).toBe(true);
  iframe.fire("pointerleave"); // it leaves and the focus signal is old: a posted gesture no longer counts
  t.advance(5000);
  fromPage({ type: "gesture" });
  fromPage({ type: "send", id: 3, name: "x", data: 3 });
  await tick();
  expect(t.sends.at(-1)[1].gesture).toBe(false);
});

test("a stop that succeeds with no stopped status is checked after a few seconds: Stopping clears and the server is asked for the state", async () => {
  const t = setup();
  t.session({ state: "ready" });
  t.q("fw-end").fire("click");
  t.q("fw-end").fire("click");
  await tick();
  expect(t.q("fw-state").text()).toBe("Stopping");
  expect(t.sends.map((x) => x[0])).toEqual(["q.forkSession.stop"]);
  t.advance(STOP_CHECK_MS - 100);
  expect(t.q("fw-state").text()).toBe("Stopping"); // not yet
  t.advance(200);
  await tick();
  expect(t.q("fw-state").text()).toBe("Ready"); // the real state again, Stop usable
  expect(t.q("fw-end").disabled).toBe(false);
  expect(t.sends.map((x) => x[0])).toEqual([
    "q.forkSession.stop",
    "q.forkSession.stop",
  ]); // the repeat is the status request
  // A stopped status in time cancels the check.
  const u = setup();
  u.session({ state: "ready" });
  u.q("fw-end").fire("click");
  u.q("fw-end").fire("click");
  await tick();
  u.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  u.advance(STOP_CHECK_MS * 2);
  await tick();
  expect(u.sends).toHaveLength(1);
});

test("dismissing a window releases the space its slot held in the transcript (and minimizing first changes nothing)", () => {
  for (const minimizeFirst of [false, true]) {
    const t = setup();
    t.session();
    t.page();
    t.redraw();
    if (minimizeFirst) {
      t.win.setMode("minimized");
      t.win.setMode("docked");
    }
    expect(t.root.all("fork-window-slot")).toHaveLength(1); // the window-sized gap exists while docked
    t.session({
      state: "stopped",
      stopReason: "user",
      cleanup: { processesLeft: 0, dirRemoved: true },
    });
    t.q("fw-end").fire("click"); // Dismiss
    expect(t.layer().hidden).toBe(true);
    expect(t.root.all("fork-window-slot")).toHaveLength(0); // the gap is gone with no other event to trigger a redraw
    expect(t.root.all("fork-window-parked")).toHaveLength(1); // one line says it ended
  }
});

test("A: a stop the server began on its own (budget, idle, crash) is not left on Stopping: the window syncs until the stopped status arrives", async () => {
  const t = setup({
    send: async (n) => {
      if (n === "q.forkSession.sync")
        t.session({
          state: "stopped",
          stopReason: "budget",
          cleanup: { processesLeft: 0, dirRemoved: true },
        });
      return {};
    },
  });
  t.session({ state: "busy" });
  t.session({ state: "stopping" }); // what the server sent when the budget stop began; the stopped status is buffered there
  expect(t.q("fw-end").disabled).toBe(true);
  t.advance(SYNC_MS - 100);
  expect(t.sends).toHaveLength(0); // rate-limited
  t.advance(200);
  await tick();
  expect(t.sends.map((x) => x[0])).toEqual(["q.forkSession.sync"]);
  expect(t.q("fw-state").text()).toBe("Stopped");
  expect(t.q("fw-end").attrs["aria-label"]).toBe("Dismiss the test window");
  expect(t.q("fw-end").disabled).toBe(false);
  t.advance(SYNC_MS * 5);
  await tick();
  expect(t.sends).toHaveLength(1); // stopped: no more syncs
});

test("A: a held message that meets a stop goes back to the box with the reason", async () => {
  const t = setup({ status: { mode: "live", busy: true } });
  t.session({ state: "ready" });
  t.win.sendMessage("my second message");
  await tick();
  expect(t.win.view().held?.text).toBe("my second message");
  t.session({
    state: "stopped",
    stopReason: "budget",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(t.win.view().held).toBeNull();
  expect(t.q("fw-input").value).toBe("my second message");
  expect(t.q("fw-say").text()).toContain("my second message");
  expect(t.q("fw-say").text()).toContain("wasn’t sent");
});

test("A: a message whose answer was cut off by a stop comes back as interrupted", async () => {
  const t = setup();
  t.session();
  t.win.sendMessage("what is up");
  await tick();
  const id = t.sends.at(-1)[1].inputId;
  t.session({
    state: "stopped",
    stopReason: "budget",
    cleanup: { processesLeft: 0, dirRemoved: true },
    refusedInput: { inputId: id, kind: "send", reason: "interrupted" },
  });
  expect(t.q("fw-input").value).toBe("what is up");
  expect(t.q("fw-say").text()).toContain(
    "The session stopped before answering",
  );
  expect(t.q("fw-say").text()).toContain("wasn’t answered");
});

test("B: an answer that outlived Q's turn is not left on Answering: after Q is idle the window syncs and shows the fork ready", async () => {
  const t = setup({
    send: async (n) => {
      if (n === "q.forkSession.sync") t.session({ state: "ready" });
      return {};
    },
  });
  t.session({ state: "busy" });
  t.status({ mode: "live", busy: true }); // Q's turn is running: the server would refuse a command, so none is sent
  t.advance(SYNC_MS * 3);
  await tick();
  expect(t.sends).toHaveLength(0);
  t.status({ mode: "live", busy: false }); // Q's turn ended; the fork finished after it, so the ready status is only buffered on the server
  expect(t.q("fw-state").text()).toBe("Answering");
  t.advance(SYNC_MS + 100);
  await tick();
  expect(t.sends.map((x) => x[0])).toEqual(["q.forkSession.sync"]);
  expect(t.q("fw-state").text()).toBe("Ready");
  t.advance(SYNC_MS * 5);
  await tick();
  expect(t.sends).toHaveLength(1); // ready: the sync stops
});

test("sync: a refused sync (Q began a turn) is harmless and asked again later; at most one in flight", async () => {
  let calls = 0;
  const t = setup({
    send: async (n) => {
      if (n === "q.forkSession.sync") {
        calls++;
        throw new Error("not-ready-or-busy");
      }
      return {};
    },
  });
  t.session({ state: "busy" });
  t.advance(SYNC_MS + 10);
  await tick();
  expect(calls).toBe(1);
  expect(t.q("fw-say").hidden).toBe(true);
  t.advance(SYNC_MS + 10);
  await tick();
  expect(calls).toBe(2);
});

test("when the session runs another agent the window says Testing <name>, what it runs without, how its models map, and what it asked for and was refused; Q's own fork keeps its wording", () => {
  const target = {
    displayName: "Tool Agent",
    summary: "Runs without: web search. Default runs as Sonnet 5.5.",
    refusedCalls: ["memory_search"],
    missing: ["web search"],
    models: [],
  };
  const t = setup();
  t.session({ state: "ready", target, isolationProfile: "third-party" });
  expect(t.q("fw-name").text()).toBe("Testing Tool Agent");
  expect(t.layer().attrs["aria-label"]).toBe(
    "Live agent test window: Tool Agent",
  );
  // What it runs without and asked for is the name's tooltip, never a line in the window.
  expect(t.q("fw-name").attrs.title).toBe(
    "Runs without: web search. Default runs as Sonnet 5.5. Asked for and refused: memory_search. Source abcdef01",
  );
  expect(t.layer().all("fw-target").length).toBe(0);
  expect(t.q("fw-input").placeholder ?? t.q("fw-input").attrs.placeholder).toBe(
    "Message Tool Agent...",
  );
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
    target,
  });
  t.redraw();
  const own = setup();
  own.session({ state: "ready" });
  expect(own.q("fw-name").text()).toBe("Formal Q");
  expect(own.q("fw-name").attrs.title).toBe("Source abcdef01");
  expect(own.layer().attrs["aria-label"]).toBe("Live fork test window");
});

test("below the header the window is an Agency session: the scene card, Agency's input bar and its disclaimer, and no other text", () => {
  const t = setup();
  t.session({ state: "ready" });
  t.page();
  const stage = t.q("fw-stage");
  expect(stage.children.map((c) => c.className)).toEqual([
    "fw-body",
    "fw-composer",
    "fw-foot",
  ]);
  // None of the old note lines exist; the header carries every message.
  for (const gone of [
    "fw-note",
    "fw-target",
    "fw-info",
    "fw-progress",
    "fw-held",
    "fw-notice",
    "fw-error",
    "fw-notes",
  ])
    expect(t.layer().all(gone).length).toBe(0);
  expect(t.q("fw-say").hidden).toBe(true); // a ready session has nothing to add to its state word
  // Agency's bar: its row of attached files (empty, hidden), Add, a one-row textarea, Dictate and Send, with Agency's own icons, and the hidden file picker.
  const bar = t.q("fw-composer");
  expect(bar.children.map((c) => c.className)).toEqual([
    "fw-files",
    "fw-ag fw-add",
    "fw-input",
    "fw-tools",
    "fw-picker",
  ]);
  expect(t.q("fw-files").hidden).toBe(true);
  expect(t.q("fw-input").tag).toBe("textarea");
  expect(t.q("fw-input").attrs.rows).toBe("1");
  expect(t.q("fw-input").placeholder ?? t.q("fw-input").attrs.placeholder).toBe(
    "Message Formal Q...",
  );
  expect(t.q("fw-add").disabled).toBe(false); // Add opens the device's file picker
  expect(t.q("fw-dictate").disabled).toBe(true); // a test window cannot dictate
  expect(t.q("fw-send").attrs["aria-label"]).toBe("Send message");
  expect(t.q("fw-send").children[0].children[0].attrs.d).toBe(
    "M9.5 9.5 5 14l4.5 4.5m-4-4.5H16a2 2 0 0 0 2-2V5",
  );
  // The footer: Agency's disclaimer with the agent's name. No Models picker: the fork runs on main Q's models.
  expect(t.q("fw-foot").children.map((c) => c.className)).toEqual([
    "fw-disclaimer",
  ]);
  expect(t.q("fw-disclaimer").text()).toBe(
    "Formal Q is AI. Check requests before you act.",
  );
  expect(t.layer().all("fw-models").length).toBe(0);
});

test("Enter sends from Agency's textarea; Shift+Enter is a new line", () => {
  const t = setup();
  t.session({ state: "ready" });
  const input = t.q("fw-input");
  input.value = "line one";
  input.fire("keydown", { key: "Enter", shiftKey: true, preventDefault() {} });
  expect(t.sends).toEqual([]);
  input.fire("keydown", { key: "Enter", preventDefault() {} });
  expect(t.sends).toEqual([
    [
      "q.forkSession.send",
      { sessionId: ID, text: "line one", inputId: expect.any(String) },
    ],
  ]);
  expect(input.value).toBe("");
});

test("a tool the fork is using is named after the state word, and a page error outranks it", () => {
  const t = setup();
  t.session({ state: "busy" });
  t.fe(0, {
    payload: { type: "toolCall", status: "inProgress", toolName: "web_search" },
  });
  expect(t.q("fw-state").text()).toBe("Answering");
  expect(t.q("fw-say").text()).toBe("using web_search");
  expect(t.q("fw-say").dataset.tone).toBe("state");
});

test("expanded, the input bar and disclaimer row cap at Agency's 800px column, and the focused input shows only the caret (app.agency, Dec 4, 2026)", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  expect(css).toContain(
    ":is(.fw-composer,.fw-foot){width:100%;max-width:800px;align-self:center}",
  );
  expect(css).toContain(
    ".fw-input:focus,.fw-input:focus-visible{outline:none}",
  );
  expect(css).not.toMatch(/\.fw-input:focus-visible[^{]*\{outline:2px/);
});

test("the input bar and footer keep Agency's measured sizes (app.agency, Dec 4, 2026): 44px bar, 34px row, 116px max, 38px footer row", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  const rule = (sel) => {
    const i = css.indexOf(`${sel}{`);
    expect(i, sel).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf("}", i) + 1);
  };
  expect(rule(".fw-composer")).toMatch(
    /align-items:center;gap:var\(--gap\);margin-top:calc\(-21px - var\(--fw-rise, 0px\)\);padding:var\(--pad-s\);border:1px solid/,
  );
  // Agency's resizing: the field sizes itself; a wrapped draft puts the controls at the top.
  expect(rule(".fw-input")).toMatch(
    /field-sizing:content;min-height:34px;max-height:116px;overflow-y:auto;/,
  );
  expect(css).toContain(
    ".fw-composer[data-wraps=true]{align-items:flex-start}",
  );
  expect(rule(".fw-input")).toMatch(
    /min-height:34px;max-height:116px;[^}]*padding:7px 0;[^}]*font-size:var\(--ag-fs\);line-height:var\(--ag-lh\)/,
  );
  expect(rule(".fw-add")).toMatch(/width:38px;height:38px;margin:-2px 0;/);
  expect(rule(".fw-tools")).toMatch(/height:34px/);
  expect(rule(".fw-tools")).not.toMatch(/gap/);
  expect(rule(".fw-dictate")).toMatch(/width:32px;height:32px/);
  expect(rule(".fw-send")).toMatch(
    /width:32px;height:32px;border-radius:var\(--ag-r-s\)/,
  );
  expect(rule(".fw-foot")).toMatch(
    /gap:16px;height:38px;[^}]*line-height:var\(--ag-lh-s\)/,
  );
  expect(css).not.toContain(".fw-models");
  expect(css).toMatch(
    /--ag-fs:14px;--ag-lh:20px;--ag-lh-s:16px;--ag-r:16px;--ag-r-s:8px;/,
  );
});

test("Agency's wrap rule: a draft whose field passes one row (scrollHeight over 40) marks the bar wrapped; an empty one never is; a taller bar rises over the card", () => {
  const t = setup();
  t.session({ state: "ready" });
  const input = t.q("fw-input"),
    bar = t.q("fw-composer");
  bar.offsetHeight = 44;
  input.value = "one line";
  input.scrollHeight = 34;
  input.fire("input");
  expect(bar.dataset.wraps).toBe("false");
  expect(bar.style.props["--fw-rise"]).toBeUndefined();
  input.value = "a draft that wraps";
  input.scrollHeight = 54;
  bar.offsetHeight = 64;
  input.fire("input");
  expect(bar.dataset.wraps).toBe("true");
  expect(bar.style.props["--fw-rise"]).toBe("20px"); // the card keeps its size: the bar rises by its extra 20px
  input.value = "";
  input.scrollHeight = 54;
  bar.offsetHeight = 44;
  input.fire("input");
  expect(bar.dataset.wraps).toBe("false"); // an empty draft is one row whatever is measured
  expect(bar.style.props["--fw-rise"]).toBeUndefined();
});

/** A picked file, as the browser gives it to the picker's change event. */
const pickedFile = (name, size, type = "text/plain") => ({
  name,
  size,
  type,
  arrayBuffer: async () => new Uint8Array(size).map((_, i) => i % 7).buffer,
});
const flushAsync = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

test("Add attaches files as Agency's composer does: pieces go to the session in order, the chip shows progress then its size, Send waits, and the message carries the file", async () => {
  const t = setup();
  t.session({ state: "ready" });
  const picker = t.q("fw-picker");
  picker.files = [
    pickedFile("big.bin", 3 * 1024 * 1024),
    pickedFile("notes.txt", 80_000),
  ];
  picker.fire("change");
  await flushAsync();
  // The file over the limit is shown as refused and never sent.
  const chips = () => t.layer().all("fw-file");
  expect(chips().length).toBe(2);
  expect(chips()[0].dataset.state).toBe("failed");
  expect(chips()[0].text()).toContain("Over 2.0 MiB");
  // The other goes in three 36 KB pieces, one at a time, named by upload id, index and count.
  const pieceSends = () => t.sends.filter(([n]) => n === "q.forkSession.file");
  expect(
    pieceSends().map(([, d]) => [d.index, d.count, d.size, d.name]),
  ).toEqual([
    [0, 3, 80000, "notes.txt"],
    [1, 3, 80000, "notes.txt"],
    [2, 3, 80000, "notes.txt"],
  ]);
  expect(Buffer.from(pieceSends()[0][1].b64, "base64").length).toBe(36000);
  expect(chips()[1].dataset.state).toBe("uploading");
  expect(chips()[1].text()).toContain("Uploading 100%");
  // Send waits while a file uploads.
  t.q("fw-input").value = "read this";
  t.q("fw-input").fire("input");
  expect(t.q("fw-send").disabled).toBe(true);
  expect(t.win.sendMessage("read this")).toBe(false);
  // The session's status names the stored file: the chip is ready and shows its size.
  t.session({
    state: "ready",
    upload: {
      uploadId: pieceSends()[0][1].uploadId,
      path: "uploads/notes.txt",
      size: 80000,
      mimeType: "text/plain",
      sha256: "x".repeat(64),
    },
  });
  expect(chips()[1].dataset.state).toBe("ready");
  expect(chips()[1].text()).toContain("78 KiB");
  expect(t.q("fw-send").disabled).toBe(false);
  // The message carries the ready file; the ready chip leaves the row, the refused one stays until removed.
  expect(t.win.sendMessage("read this")).toBe(true);
  await tick();
  const send = t.sends.find(([n]) => n === "q.forkSession.send");
  expect(send[1]).toMatchObject({
    text: "read this",
    files: ["uploads/notes.txt"],
  });
  expect(chips().length).toBe(1);
  chips()[0].all("fw-file-remove")[0].fire("click");
  expect(t.q("fw-files").hidden).toBe(true);
});

test("a piece Agency refuses because Q is busy is sent again; removing a ready file takes it out of the session; a refusal from the session fails the chip", async () => {
  let busyOnce = true;
  const t = setup({
    send: async (name) => {
      if (name === "q.forkSession.file" && busyOnce) {
        busyOnce = false;
        throw new Error("not-ready-or-busy");
      }
      return { sequence: 1 };
    },
  });
  t.session({ state: "ready" });
  t.q("fw-picker").files = [pickedFile("a.txt", 10)];
  t.q("fw-picker").fire("change");
  await flushAsync();
  expect(t.sends.filter(([n]) => n === "q.forkSession.file").length).toBe(1); // refused, waiting to retry
  t.advance(RETRY_MS);
  await flushAsync();
  const pieces = t.sends.filter(([n]) => n === "q.forkSession.file");
  expect(pieces.length).toBe(2);
  expect(pieces[1][1].index).toBe(0); // the same piece again
  const uploadId = pieces[1][1].uploadId;
  t.session({
    state: "ready",
    upload: {
      uploadId,
      path: "uploads/a.txt",
      size: 10,
      mimeType: "text/plain",
      sha256: "y".repeat(64),
    },
  });
  t.layer().all("fw-file-remove")[0].fire("click");
  await tick();
  expect(t.sends.find(([n]) => n === "q.forkSession.removeFile")[1]).toEqual({
    sessionId: ID,
    path: "uploads/a.txt",
  });
  // A second file the session refuses (its status names the upload as failed) shows the reason.
  t.q("fw-picker").files = [pickedFile("b.txt", 10)];
  t.q("fw-picker").fire("change");
  await flushAsync();
  const second = t.sends
    .filter(([n]) => n === "q.forkSession.file")
    .at(-1)[1].uploadId;
  t.session({
    state: "ready",
    upload: {
      uploadId: second,
      failed: "A test session holds at most 20 added files",
    },
  });
  expect(t.layer().all("fw-file")[0].dataset.state).toBe("failed");
  expect(t.layer().all("fw-file")[0].text()).toContain(
    "at most 20 added files",
  );
});

test("removing a chip that is still uploading tells the session to drop it, and a file stored anyway is taken back out", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const t = setup({
    send: async (name, data) => {
      if (name === "q.forkSession.file" && data.index === 1) await gate;
      return { sequence: 1 };
    },
  });
  t.session({ state: "ready" });
  t.q("fw-picker").files = [pickedFile("a.txt", 80_000)];
  t.q("fw-picker").fire("change");
  await flushAsync();
  const uploadId = t.sends.find(([n]) => n === "q.forkSession.file")[1]
    .uploadId;
  t.layer().all("fw-file-remove")[0].fire("click");
  await tick();
  expect(
    t.sends.filter(([n]) => n === "q.forkSession.removeFile").map(([, d]) => d),
  ).toEqual([{ sessionId: ID, uploadId }]);
  release();
  await flushAsync();
  expect(t.sends.filter(([n]) => n === "q.forkSession.file").length).toBe(2); // no piece after the removal
  // Its last piece had already gone out and the session stored it: the stored path is removed as soon as it is announced.
  t.session({
    state: "ready",
    upload: {
      uploadId,
      path: "uploads/a.txt",
      size: 80000,
      mimeType: "text/plain",
      sha256: "z".repeat(64),
    },
  });
  await tick();
  expect(
    t.sends.filter(([n]) => n === "q.forkSession.removeFile").map(([, d]) => d),
  ).toEqual([
    { sessionId: ID, uploadId },
    { sessionId: ID, path: "uploads/a.txt" },
  ]);
  expect(t.q("fw-files").hidden).toBe(true);
});

test("a message takes at most ten files; one that is replaced while held, or refused as busy, gives its files back to the row", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const t = setup({
    send: async (name) => {
      if (name === "q.forkSession.send") await gate;
      return { sequence: 1 };
    },
  });
  t.session({ state: "ready" });
  t.q("fw-picker").files = Array.from({ length: 12 }, (_, i) =>
    pickedFile(`f${i}.txt`, 10),
  );
  t.q("fw-picker").fire("change");
  await flushAsync();
  const ids = t.sends
    .filter(([n]) => n === "q.forkSession.file")
    .map(([, d]) => d.uploadId);
  for (const [i, uploadId] of ids.entries())
    t.session({
      state: "ready",
      upload: {
        uploadId,
        path: `uploads/f${i}.txt`,
        size: 10,
        mimeType: "text/plain",
        sha256: "w".repeat(64),
      },
    });
  const chips = () => t.layer().all("fw-file");
  expect(chips().length).toBe(12);
  // The first message carries ten files; the other two stay in the row.
  expect(t.win.sendMessage("first")).toBe(true);
  await tick();
  const first = t.sends.find(([n]) => n === "q.forkSession.send")[1];
  expect(first.files.length).toBe(10);
  expect(chips().length).toBe(2);
  // While it is on its way, the next message (with the last two files) is held; a newer one replaces it, and its two files come back.
  expect(t.win.sendMessage("second")).toBe(true);
  expect(chips().length).toBe(0);
  expect(t.win.sendMessage("third")).toBe(true);
  expect(chips().length).toBe(2);
  // The first was refused as busy after all: its ten files come back too.
  release();
  await flushAsync();
  t.session({
    state: "ready",
    refusedInput: { inputId: first.inputId, kind: "send", reason: "busy" },
  });
  expect(chips().length).toBe(12);
});

// ---- The fork's chat, drawn as Agency draws one (Dec 4, 2026: a hosted chat showed "Starting the fork…" over a ready fork with no page) ----
const opening = {
  sender: { kind: "system", handle: "runtime" },
  payload: {
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "opening",
      content: [{ text: "start" }],
    },
  },
};
const said = (text) => ({
  sender: { kind: "agent" },
  payload: {
    type: "messageEnd",
    turnId: "t",
    messageId: "m",
    content: [{ type: "text", text }],
  },
});
const asked = (text) => ({
  sender: { kind: "user" },
  payload: {
    type: "echoCommand",
    command: { type: "prompt", turnId: "u", content: [{ type: "text", text }] },
  },
});
const tool = (status, over = {}) => ({
  sender: { kind: "agent" },
  payload: {
    type: "toolCall",
    turnId: "t",
    toolCallId: "c1",
    toolName: "web_search",
    status,
    input: { query: "mozart beats" },
    ...over,
  },
});
const msgs = (t) =>
  t
    .layer()
    .all("fw-msg")
    .map((n) => [n.className.includes("user") ? "you" : "fork", n.text()]);

test("a fork that is up with no page shows its chat, not 'Starting the fork…': its greeting on the left, nothing from the runtime's opening prompt", () => {
  const t = setup();
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  expect(t.layer().dataset.boot).toBe("wait");
  t.fe(0, opening);
  t.fe(1, said("Who do you want to make a beat with today?"));
  t.session({ state: "ready" });
  expect(t.layer().dataset.boot).toBeUndefined(); // the strands give way: the chat is what there is to see
  expect(t.layer().all("fw-boot").length).toBe(0);
  expect(t.q("fw-empty").hidden).toBe(true);
  expect(t.q("fw-chat").hidden).toBe(false);
  expect(t.layer().dataset.chat).toBe("only");
  expect(msgs(t)).toEqual([
    ["fork", "Who do you want to make a beat with today?"],
  ]);
  expect(t.layer().all("fw-avatar").length).toBe(1);
  expect(t.q("fw-chat-btn").hidden).toBe(true); // no page, nothing to switch to
  // Your messages go on the right; the fork's next answer follows.
  t.fe(2, asked("Mozart please"));
  t.fe(3, said("**Mozart** it is."));
  expect(msgs(t)).toEqual([
    ["fork", "Who do you want to make a beat with today?"],
    ["you", "Mozart please"],
    ["fork", "Mozart it is."],
  ]);
  expect(
    t
      .layer()
      .all("fw-msg-agent")[1]
      .children[0].children.some((n) => n.tag === "strong"),
  ).toBe(true); // the fork's Markdown, through scene/markdown.js
});

test("after a reload the recorded fork chat shows whole, with no boot and no placeholder", () => {
  const t = setup();
  t.feed(
    "q.forkSession",
    { ...base, state: "starting", spentUsd: 0 },
    { replay: true },
  );
  t.feed(
    "q.forkEvent",
    { sessionId: ID, seq: 0, event: said("Hello from the fork") },
    { replay: true },
  );
  t.feed("q.forkSession", { ...base, state: "ready" }, { replay: true });
  t.redraw();
  expect(t.q("fw-empty").hidden).toBe(true); // was "Starting the fork…" (the hosted report)
  expect(msgs(t)).toEqual([["fork", "Hello from the fork"]]);
});

test("one row per tool call, updated in place, with Agency's 'name: argument' and a status word; errors show in the chat", () => {
  const t = setup();
  t.session({ state: "ready" });
  t.fe(0, tool("pending"));
  t.fe(1, tool("inProgress"));
  expect(t.layer().all("fw-tool").length).toBe(1);
  expect(t.q("fw-tool-name").text()).toBe("web_search: mozart beats");
  expect(t.q("fw-tool-state").text()).toBe("running");
  t.fe(2, tool("completed"));
  expect(t.layer().all("fw-tool").length).toBe(1);
  expect(t.q("fw-tool-state").text()).toBe("");
  expect(t.q("fw-tool").dataset.status).toBe("done");
  t.fe(3, tool("failed", { toolCallId: "c2", title: "Fetch page", input: {} }));
  expect(t.layer().all("fw-tool-name")[1].text()).toBe("Fetch page");
  expect(t.layer().all("fw-tool-state")[1].text()).toBe("failed");
  t.fe(4, {
    sender: { kind: "agent" },
    payload: {
      type: "errorEvent",
      code: "model",
      message: "The model provider failed",
    },
  });
  expect(t.q("fw-chat-error").text()).toBe("The model provider failed");
});

test("while the fork answers, a working row ends the chat; it goes when the fork is ready again", () => {
  const t = setup();
  t.session({ state: "ready" });
  t.fe(0, said("hi"));
  t.session({ state: "busy" });
  expect(t.q("fw-working").hidden).toBe(false);
  expect(t.q("fw-chat").children.at(-2)).toBe(t.q("fw-working")); // after every message, before the limit note
  t.fe(1, said("done"));
  expect(t.q("fw-chat").children.at(-2)).toBe(t.q("fw-working"));
  t.session({ state: "ready" });
  expect(t.q("fw-working").hidden).toBe(true);
});

test("a fork that stops after it was up keeps its chat; one that stops before it was up still says why", () => {
  const t = setup();
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  t.fe(0, said("hi"));
  t.session({ state: "ready" });
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(t.q("fw-chat").hidden).toBe(false);
  expect(msgs(t)).toEqual([["fork", "hi"]]);
  expect(t.q("fw-empty").hidden).toBe(true);
  const w = setup();
  w.session({ state: "starting", spentUsd: 0 });
  w.redraw();
  w.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  expect(w.q("fw-chat").hidden).toBe(true);
  expect(w.layer().dataset.boot).toBe("fail");
});

test("with a page, the Chat button opens the messages beside it and closes them again; the page stays", () => {
  const t = setup();
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  t.fe(0, said("Here is your studio"));
  t.page();
  t.session({ state: "ready" });
  expect(t.q("fw-chat").hidden).toBe(true);
  expect(t.layer().dataset.chat).toBe("none");
  const btn = t.q("fw-chat-btn");
  expect(btn.hidden).toBe(false);
  expect(btn.attrs["aria-label"]).toBe("Show the chat");
  btn.fire("click");
  expect(t.q("fw-chat").hidden).toBe(false);
  expect(t.layer().dataset.chat).toBe("open");
  expect(btn.attrs["aria-pressed"]).toBe("true");
  expect(btn.attrs["aria-label"]).toBe("Hide the chat");
  expect(msgs(t)).toEqual([["fork", "Here is your studio"]]);
  expect(t.doc.created.iframe).toBe(1);
  btn.fire("click");
  expect(t.q("fw-chat").hidden).toBe(true);
  expect(t.doc.created.iframe).toBe(1); // never recreated
});

test("past the relay's limit the chat says newer messages are not shown; the window's limit matches the relay's", async () => {
  const relay = await import("../src/fork-relay.ts");
  const { RELAY_EVENTS, RELAY_EVENT_CHARS, RELAY_EVENT_BYTES } = await import(
    "../scene/fork-window.js"
  );
  expect([RELAY_EVENTS, RELAY_EVENT_CHARS, RELAY_EVENT_BYTES]).toEqual([
    relay.MAX_RELAY_EVENTS,
    relay.MAX_RELAY_EVENT_CHARS,
    relay.MAX_EVENT_BYTES,
  ]);
  const t = setup();
  t.session({ state: "ready" });
  t.fe(0, said("hi"));
  expect(t.q("fw-chat-note").hidden).toBe(true);
  for (let i = 1; i < RELAY_EVENTS; i++)
    t.feed("q.forkEvent", {
      sessionId: ID,
      seq: i,
      event: { payload: { type: "turnEnd" } },
    });
  expect(t.q("fw-chat-note").hidden).toBe(false);
  expect(t.q("fw-chat-note").text()).toContain("Newer messages aren’t shown");
});

test("the fork's chat uses Agency's measured bubbles (app.agency, Dec 4, 2026), and the side panel pads its own width, not the card's", async () => {
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  const rule = (sel) => {
    const i = css.indexOf(`${sel}{`);
    expect(i, sel).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf("}", i) + 1);
  };
  expect(rule(".fw-msg")).toMatch(/max-width:72%;padding:12px 16px;/);
  expect(rule(".fw-msg-user")).toMatch(
    /border-radius:var\(--ag-r\);border-bottom-right-radius:var\(--ag-r-tail\);background:var\(--ag-you\)/,
  );
  expect(rule(".fw-msg-agent")).toMatch(
    /border-radius:var\(--ag-r\);border-bottom-left-radius:var\(--ag-r-tail\);background:var\(--ag-bubble\)/,
  );
  expect(css).toContain("--ag-lh-m:24px;--ag-r-tail:2px;");
  expect(rule(".fw-msg-row")).toMatch(/align-items:flex-end;gap:12px/);
  expect(rule(".fw-chat")).toMatch(
    /gap:20px;[^}]*font-size:var\(--ag-fs\);line-height:var\(--ag-lh-m\)/,
  );
  // A percentage padding is taken from the card (the panel's containing block): in a 380px panel it squeezed the messages to a sliver.
  expect(
    rule(".fork-window[data-mode=expanded][data-chat=open] .fw-chat"),
  ).toContain("padding-inline:16px");
  expect(css).toContain(
    "--ag-bubble:#eae5da;--ag-you:linear-gradient(135deg,#1a1714,#3a352f);--ag-you-ink:#fff",
  );
  expect(css).toContain(
    "--ag-bubble:#2b2825;--ag-you:linear-gradient(135deg,#f4f1ea,#ddd8ce);--ag-you-ink:#121110",
  );
});

test("a page that reads files is served only the fork's own files folder, read by Q's page; file notices reach the page; a page that cannot be shown says why", async () => {
  const fetched = [];
  const t = setup({
    fetch: async (url) => (
      fetched.push(url),
      url.endsWith("missing.wav")
        ? new Response("", { status: 404 })
        : new Response("RIFF")
    ),
  });
  const folder = "forks/0b6a1f8e-0000-4000-8000-000000000001/files/";
  t.session({ state: "starting", spentUsd: 0, filesFolder: folder });
  t.redraw();
  t.feed("q.forkScene", {
    sessionId: ID,
    sceneId: "s1",
    index: 0,
    count: 1,
    text: "<p>studio</p>",
    fileAccess: ["samples/"],
  });
  t.session({ state: "ready", filesFolder: folder });
  expect(t.iframe().srcdoc).toContain("FILES=true");
  expect(t.iframe().srcdoc).not.toContain("files/forks/"); // the frame is never told where the files are
  const win = t.iframe().contentWindow;
  const ask = async (id, path) => {
    t.win.handleMessage({
      source: win,
      data: { q: FRAME_TAG, v: 1, type: "file", id, path },
    });
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    return win.posted
      .map((p) => p[0] ?? p)
      .find((m) => m.type === "fileData" && m.id === id);
  };
  expect(await ask(1, "samples/kit 0.wav")).toMatchObject({ ok: true });
  expect(fetched).toEqual([`files/${folder}samples/kit%200.wav`]);
  for (const [id, path] of [
    [2, "../snapshots/x.axe"],
    [3, "samples/../../snapshots/x.axe"],
    [4, "/etc/passwd"],
    [5, "a\\b"],
    [6, "a//b"],
    [7, "./a"],
  ])
    expect(await ask(id, path)).toMatchObject({ ok: false });
  expect(fetched).toHaveLength(1); // none of those reached the network
  expect((await ask(8, "missing.wav")).error).toContain("404");
  t.feed("q.forkFile", {
    sessionId: ID,
    path: "samples/kit-0.wav",
    sha256: "a".repeat(64),
    size: 13,
  });
  t.feed("q.forkFile", {
    sessionId: ID,
    path: "x",
    sha256: "not hex",
    size: 1,
  }); // refused
  expect(t.state.forkSessions.byId[ID].files).toEqual([
    { path: "samples/kit-0.wav", sha256: "a".repeat(64), size: 13 },
  ]);
  // A page with no folders to read keeps the plain shim.
  const v = setup();
  v.session({ state: "starting", spentUsd: 0, filesFolder: folder });
  v.redraw();
  v.page();
  expect(v.iframe().srcdoc).toContain("FILES=false");
  // The fork's page could not be shown: the header says why, and its chat shows meanwhile.
  const w = setup();
  w.session({
    state: "ready",
    pageNotShown:
      "The fork's page has 2 files; the test window shows only a one-file page.",
  });
  expect(w.q("fw-say").text()).toContain("2 files");
  expect(w.q("fw-chat").hidden).toBe(false);
});

test("a session out of budget says so and offers Add $1; the click sends the add for that session; it goes when the budget is raised or the session stops", async () => {
  const t = setup();
  t.session({
    state: "ready",
    spentUsd: 1.0012,
    budgetUsd: 1,
    outOfBudget: true,
  });
  const more = t.q("fw-more");
  expect(more.hidden).toBe(false);
  expect(more.text()).toBe("Add $1");
  expect(t.q("fw-say").text()).toContain("Out of budget");
  expect(t.q("fw-say").dataset.tone).toBe("warn");
  more.fire("click");
  await tick();
  expect(t.sends.at(-1)).toEqual([
    "q.forkSession.addBudget",
    { sessionId: ID, usd: 1 },
  ]);
  t.session({ state: "ready", spentUsd: 1.0012, budgetUsd: 2 });
  expect(t.q("fw-more").hidden).toBe(true);
  t.session({ state: "ready", spentUsd: 2, budgetUsd: 2, outOfBudget: true });
  expect(t.q("fw-more").hidden).toBe(false);
  t.session({
    state: "stopped",
    stopReason: "idle",
    cleanup: { processesLeft: 0, dirRemoved: true },
    outOfBudget: true,
  });
  expect(t.q("fw-more").hidden).toBe(true);
});

test("an Agency approval of a borrowed call is pointed at from the header; Q draws no question or buttons of its own", async () => {
  const t = setup();
  t.session({ state: "starting", spentUsd: 0 });
  t.redraw();
  t.session({
    state: "busy",
    approvals: [
      { tool: "mcp_3p_notion_search", title: "Notion: search pages" },
    ],
    target: { displayName: "Studio Session" },
  });
  t.redraw();
  // Agency shows its own card in Q's chat; the scene adds nothing above the window and sends nothing.
  expect(t.root.all("fork-ask").length).toBe(0);
  expect(t.q("fw-say").text()).toBe(
    "Approve in Q’s chat: Notion: search pages",
  );
  const sends = t.sends.length;
  // Expanded, the window covers the chat, so the header says to shrink it.
  t.q("fw-toggle").fire("click");
  expect(t.layer().dataset.mode).toBe("expanded");
  expect(t.q("fw-say").text()).toBe(
    "Approve in Q’s chat: Notion: search pages (shrink the window to see it)",
  );
  // Without a card title it names the tool.
  t.session({ state: "busy", approvals: [{ tool: "web_fetch" }] });
  expect(t.q("fw-say").text()).toContain("Approve in Q’s chat: web_fetch");
  expect(t.sends.length).toBe(sends);
  // A decided or stopped session points at nothing.
  t.session({ state: "busy" });
  expect(t.q("fw-say").text()).not.toContain("Approve");
  t.session({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
    approvals: [{ tool: "web_fetch" }],
  });
  expect(t.q("fw-say").text()).not.toContain("Approve");
});
