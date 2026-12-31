// Architecture, “Answers and cost”: real scene startup, reducer, pacing and rendering, with a fake DOM, clock and host.
// Checks live opt-in and paused deltas, durable fallback, final correction, Work visibility and expansion, grapheme boundaries, bounded catch-up and instant replay/reduced motion.
import { expect, test } from "bun:test";
import {
  createReveal,
  nextShown,
  PACE,
  planReveal,
} from "../scene/answer-reveal.js";
import {
  createTerminalState,
  reduceEvent,
  turnPresentation,
} from "../scene/terminal.js";

import { FakeNode, fakeDocument, textOf } from "./fake-dom.js";

const long = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" "); // ~2,000 chars
/** Advances a synthetic frame clock until a burst is shown. */
const run = (target, start = 0, deadline = PACE.capMs, frame = 16) => {
  let shown = start,
    t = 0,
    frames = 0;
  while (shown < target.length && t < 10000) {
    t += frame;
    frames++;
    shown = nextShown(shown, target, frame, {
      deadlineMs: deadline - t + frame,
    });
  }
  return { shown, t, frames };
};

test("a burst reveals progressively and finishes within the cap", () => {
  const first = nextShown(0, long, 16);
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(long.length);
  const { shown, t, frames } = run(long);
  expect(shown).toBe(long.length);
  expect(t).toBeLessThanOrEqual(PACE.capMs + 32);
  expect(frames).toBeGreaterThan(10);
});

test("long text speeds up to meet the cap smoothly instead of snapping at the end", () => {
  let shown = 0,
    t = 0,
    biggest = 0;
  while (shown < long.length && t < 5000) {
    t += 16;
    const next = nextShown(shown, long, 16, {
      deadlineMs: PACE.capMs - t + 16,
    });
    biggest = Math.max(biggest, next - shown);
    shown = next;
    if (t === 1008) expect(shown).toBeGreaterThan(long.length * 0.4);
  }
  expect(biggest).toBeLessThan(long.length * 0.1);
});

test("short live growth starts at the visible prefix and advances a letter at a time", () => {
  const first = planReveal(undefined, "hi", { now: 5 });
  expect(first).toEqual({
    target: "hi",
    shown: 0,
    deadline: 5 + PACE.capMs,
    last: 5,
  });
  expect(nextShown(0, first.target, 24)).toBe(0);
  expect(nextShown(0, first.target, 25)).toBe(1);
  const idle = { ...first, shown: 2 };
  expect(planReveal(idle, "hi there", { now: 200 })).toEqual({
    target: "hi there",
    shown: 2,
    deadline: 200 + PACE.capMs,
    last: 200,
  });
});

test("each reveal cut keeps a visible Unicode character whole", () => {
  const glyphs = ["😀", "e\u0301", "👩‍💻", "🇰🇷"];
  const text = glyphs.join("");
  let cut = 0;
  for (const glyph of glyphs) {
    expect(nextShown(cut, text, 25, { cps: 40 })).toBe(cut + glyph.length);
    cut += glyph.length;
  }
  const beforeAccent = { target: "e", shown: 1, last: 0, deadline: 0 };
  expect(planReveal(beforeAccent, "e\u0301t", { now: 10 }).shown).toBe(2);
});

test("continued bursts keep the pending catch-up deadline", () => {
  const active = planReveal(undefined, long, { now: 100 });
  const appended = planReveal(active, long + long, { now: 1700 });
  expect(appended.deadline).toBe(100 + PACE.capMs);
  expect(nextShown(appended.shown, appended.target, PACE.capMs)).toBe(
    appended.target.length,
  );
});

test("a replaced body shows immediately; an extension continues the reveal", () => {
  const mid = { target: long, shown: 100, deadline: 2000, last: 0 };
  expect(
    planReveal(mid, "Revised draft text, different from the start.", {
      animate: true,
    }).shown,
  ).toBe(45);
  const finalSame = planReveal(mid, long + " tail", { animate: true, now: 10 });
  expect(finalSame.shown).toBe(100);
  expect(finalSame.target).toBe(long + " tail");
});

test("history, restore, replay, older turns and reduced motion show immediately", () => {
  expect(planReveal(undefined, long, { animate: false })).toMatchObject({
    shown: long.length,
  });
  const state = createTerminalState();
  const ev = (sequence, payload) => ({
    sequence,
    sender: { kind: "user" },
    payload,
  });
  reduceEvent(
    state,
    ev(1, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "a", content: [] },
    }),
  );
  reduceEvent(
    state,
    ev(2, {
      type: "messageEnd",
      turnId: "a",
      messageId: "m1",
      content: [{ type: "text", text: long }],
    }),
  );
  reduceEvent(
    state,
    ev(3, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "b", content: [] },
    }),
  );
  reduceEvent(
    state,
    ev(4, {
      type: "messageEnd",
      turnId: "b",
      messageId: "m2",
      content: [{ type: "text", text: long }],
    }),
  );
  const reveal = createReveal();
  reveal.observe(state, { animate: true, now: 0 });
  const [older, current] = state.turns.map((t) => t.rows[0]);
  expect(reveal.text(older)).toBe(long); // older turn
  expect(reveal.text(current)).toBe(""); // current turn animates
  const replayed = createReveal();
  replayed.observe(state, { animate: false, now: 0 }); // replay / bootstrap / reduced motion
  expect(replayed.text(current)).toBe(long);
});

test("rows that exist before the first live event are seeded as fully shown", () => {
  const state = createTerminalState();
  const ev = (sequence, payload) => ({
    sequence,
    sender: { kind: "user" },
    payload,
  });
  reduceEvent(
    state,
    ev(1, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "a", content: [] },
    }),
  );
  reduceEvent(
    state,
    ev(2, {
      type: "custom",
      name: "q.answerProgress",
      turnId: "a",
      data: { messageId: "m", seq: 0, mode: "writing", text: long },
    }),
  );
  const reveal = createReveal();
  reveal.seed(state);
  reveal.observe(state, { animate: true, now: 0 });
  expect(reveal.text(state.turns[0].rows[0])).toBe(long);
});

test("reveal state stays out of the reducer: body is whole while the shown text grows, and the label holds until done", () => {
  const state = createTerminalState();
  const ev = (sequence, payload) => ({
    sequence,
    sender: { kind: "user" },
    payload,
  });
  reduceEvent(
    state,
    ev(1, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "a", content: [] },
    }),
  );
  reduceEvent(
    state,
    ev(2, {
      type: "messageEnd",
      turnId: "a",
      messageId: "m",
      content: [{ type: "text", text: long }],
    }),
  );
  reduceEvent(
    state,
    ev(3, { type: "turnEnd", turnId: "a", stopReason: "endTurn" }),
  );
  const reveal = createReveal();
  reveal.observe(state, { animate: true, now: 0 });
  const turn = state.turns[0],
    row = turn.rows[0];
  expect(row.body).toBe(long);
  expect(Object.keys(row).sort()).toEqual([
    "body",
    "id",
    "kind",
    "label",
    "live",
  ]);
  expect(reveal.revealing(turn)).toBe(true);
  expect(turnPresentation(turn, true).label).toBe("Writing answer");
  expect(turnPresentation(turn, false).kind).toBe("complete");
  expect(reveal.advance(state, 500)).toBe(true);
  expect(reveal.text(row).length).toBeGreaterThan(0);
  expect(reveal.text(row).length).toBeLessThan(long.length);
  expect(reveal.advance(state, 2100)).toBe(false);
  expect(reveal.text(row)).toBe(long);
  expect(reveal.revealing(turn)).toBe(false);
});

/** Mounts the actual scene entry with an opt-in host and a manually advanced animation clock. */
function mountTerminal(source, { transient = true, reduced = false } = {}) {
  const frames = [];
  let now = 0,
    onEvent,
    options;
  const win = {
    addEventListener() {},
    matchMedia: () => ({ matches: reduced }),
    scene: {
      onEvent(fn, opts) {
        onEvent = fn;
        options = opts;
      },
      onStatus() {},
    },
  };
  class SceneNode extends FakeNode {
    style = { setProperty() {} };
    get childNodes() {
      return this.children;
    }
    get childElementCount() {
      return this.children.length;
    }
    prepend(node) {
      node.parentNode = this;
      this.children.unshift(node);
    }
    replaceChildren() {
      this.children = [];
    }
    replaceWith(node) {
      const parent = this.parentNode;
      parent.children[parent.children.indexOf(this)] = node;
      node.parentNode = parent;
    }
  }
  const nodes = Object.fromEntries(
    ["terminal", "new-activity", "connection"].map((id) => [
      id,
      new SceneNode("div"),
    ]),
  );
  nodes.terminal.dataset.fadeWatch = "true";
  const doc = {
    ...fakeDocument,
    body: new SceneNode("body"),
    documentElement: new SceneNode("html"),
    createElement: (tag) => new SceneNode(tag),
    createElementNS: (_ns, tag) => new SceneNode(tag),
    createDocumentFragment: () => new SceneNode("#fragment"),
    defaultView: { matchMedia: () => ({ matches: true }) }, // Skip the unrelated welcome animation.
    getElementById: (id) => nodes[id],
  };
  nodes.terminal.ownerDocument = doc;
  // Simulate the browser's global window as well as the window binding, without
  // changing any global seen by the other tests.
  const globals = Object.assign(Object.create(globalThis), { window: win });
  new Function(
    "globalThis",
    "window",
    "document",
    "performance",
    "requestAnimationFrame",
    "setInterval",
    "getComputedStyle",
    source,
  )(
    globals,
    win,
    doc,
    { now: () => now },
    (fn) => frames.push(fn),
    () => 0,
    () => ({ lineHeight: "20px" }),
  );
  return {
    deliver(payload, sequence, replay = false) {
      if (
        sequence !== undefined ||
        (transient && options?.transient === true)
      ) {
        onEvent({ sequence, sender: { kind: "user" }, payload }, replay);
      }
    },
    draw(ms) {
      now = ms;
      for (const fn of frames.splice(0)) fn();
    },
    answers: () => nodes.terminal.querySelectorAll(".answer").map(textOf),
    mainAnswers: () =>
      nodes.terminal
        .querySelector(".turn")
        .children.filter((node) => node.matches(".answer"))
        .map(textOf),
    workAnswers: () =>
      nodes.terminal
        .querySelector(".work-body")
        .querySelectorAll(".answer")
        .map(textOf),
    workInert: () =>
      nodes.terminal.querySelector(".work").querySelector(".cell-drawer").inert,
    toggleWork: () =>
      nodes.terminal.querySelector(".work-toggle").listeners.click[0](),
    control: (id) =>
      nodes.terminal
        .querySelectorAll("[data-control]")
        .find((node) => node.dataset.control === id),
    status: () => nodes.terminal.querySelector(".work-status").textContent,
  };
}

test("the scene types opted-in deltas during a paused stream and reconciles missed text with the final record", async () => {
  const bundle = await Bun.build({
    entrypoints: [new URL("../scene/terminal.js", import.meta.url).pathname],
    format: "iife",
  });
  expect(bundle.success).toBe(true);
  const source = await bundle.outputs[0].text();
  const prompt = {
    type: "echoCommand",
    command: { type: "prompt", turnId: "t", content: [] },
  };
  const delta = (text) => ({
    type: "textDelta",
    turnId: "t",
    messageId: "m",
    contentIndex: 0,
    text,
  });
  const chunk = (text, mode = "writing") => ({
    type: "custom",
    name: "q.answerProgress",
    turnId: "t",
    data: { messageId: "m", seq: 0, mode, text },
  });
  const end = (text) => ({
    type: "messageEnd",
    turnId: "t",
    messageId: "m",
    content: [{ type: "text", text }],
  });

  const live = mountTerminal(source);
  live.deliver(prompt, 1);
  live.deliver(delta("Hello"));
  // The model pauses here. Neither a durable progress chunk nor messageEnd has arrived.
  live.draw(32);
  expect(live.answers()).toEqual(["H"]);
  live.draw(64);
  expect(live.answers()).toEqual(["He"]);
  live.deliver(chunk("Hello"), 2);
  live.draw(160);
  expect(live.answers()).toEqual(["Hello"]);
  // A missed delta leaves a gap in the live text, which the authoritative message replaces.
  live.deliver(delta("!"));
  live.draw(192);
  expect(live.answers()).toEqual(["Hello!"]);
  live.deliver(end("Hello world!"), 3);
  live.deliver(delta(" late"));
  live.draw(224);
  expect(live.answers()).toEqual(["Hello world!"]);

  const older = mountTerminal(source, { transient: false });
  older.deliver(prompt, 1);
  older.deliver(delta("Permanently dropped"));
  older.deliver(chunk("Draft", "drafting"), 2);
  older.draw(32);
  expect(older.answers()).toEqual(["D"]);
  older.deliver(end("Revised"), 3);
  older.draw(64);
  expect(older.answers()).toEqual(["Revised"]);

  const replay = mountTerminal(source);
  replay.deliver(prompt, 1, true);
  replay.deliver(end("Restored"), 2, true);
  replay.draw(32);
  expect(replay.answers()).toEqual(["Restored"]);

  const reduced = mountTerminal(source, { reduced: true });
  reduced.deliver(prompt, 1);
  reduced.deliver(delta("Hello"));
  reduced.draw(32);
  expect(reduced.answers()).toEqual(["Hello"]);
});

test("the post-tool answer keeps typing outside Work through turn completion", async () => {
  const bundle = await Bun.build({
    entrypoints: [new URL("../scene/terminal.js", import.meta.url).pathname],
    format: "iife",
  });
  expect(bundle.success).toBe(true);
  const source = await bundle.outputs[0].text();
  const answer = "Answer after the tool. ".repeat(60).trim();
  for (const oneFrame of [true, false]) {
    const live = mountTerminal(source);
    live.deliver(
      {
        type: "echoCommand",
        command: { type: "prompt", turnId: "t", content: [] },
      },
      1,
    );
    live.deliver(
      {
        type: "messageEnd",
        turnId: "t",
        messageId: "before",
        content: [{ type: "text", text: "Pre-tool text" }],
      },
      2,
      true,
    );
    live.deliver(
      {
        type: "toolCall",
        turnId: "t",
        toolCallId: "tool",
        toolName: "execute_code",
        status: "completed",
      },
      3,
    );
    live.draw(32);
    expect(live.workAnswers()).toEqual(["Pre-tool text"]);
    expect(live.workInert()).toBe(false);
    if (!oneFrame) live.toggleWork();
    live.deliver({
      type: "textDelta",
      turnId: "t",
      messageId: "after",
      contentIndex: 0,
      text: answer,
    });
    if (!oneFrame) {
      live.draw(96);
      expect(live.workInert()).toBe(true);
      const [prefix] = live.mainAnswers();
      expect(prefix?.length).toBeGreaterThan(0);
      expect(answer.startsWith(prefix)).toBe(true);
    }
    // A small burst may end entirely between draws. turnEnd folds Work while the prefix is still growing.
    live.deliver(
      {
        type: "messageEnd",
        turnId: "t",
        messageId: "after",
        content: [{ type: "text", text: answer }],
      },
      4,
    );
    if (!oneFrame) {
      live.draw(128);
      expect(live.mainAnswers()[0]?.length).toBeGreaterThan(0);
    }
    live.deliver({ type: "turnEnd", turnId: "t", stopReason: "endTurn" }, 5);
    live.draw(160);
    expect(live.workInert()).toBe(true);
    expect(live.status()).toBe("Writing answer");
    const [partial] = live.mainAnswers();
    expect(partial?.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(answer.length);
    expect(answer.startsWith(partial)).toBe(true);
    live.draw(2200);
    expect(live.mainAnswers()).toEqual([answer]);
    expect(live.workAnswers()).toEqual(["Pre-tool text"]);
    expect(live.answers()).toEqual(["Pre-tool text", answer]);
    expect(live.workInert()).toBe(true);
    expect(live.status()).toBe("");
  }
});

test("expanding code, its result, and a nested result keeps the answer typing", async () => {
  const bundle = await Bun.build({
    entrypoints: [new URL("../scene/terminal.js", import.meta.url).pathname],
    format: "iife",
  });
  expect(bundle.success).toBe(true);
  const live = mountTerminal(await bundle.outputs[0].text());
  live.deliver(
    {
      type: "echoCommand",
      command: { type: "prompt", turnId: "t", content: [] },
    },
    1,
  );
  live.deliver(
    {
      type: "toolCall",
      turnId: "t",
      toolCallId: "step",
      toolName: "execute_code",
      title: "Code mode: execute_code",
      status: "completed",
      input: { code: "// First\n// Second\n// Third\n// Fourth\nreturn 5" },
      output: { text: "First line\nSecond line\nThird line" },
    },
    2,
  );
  live.deliver(
    {
      type: "toolCall",
      turnId: "t",
      toolCallId: "nested",
      toolName: "read_file",
      status: "completed",
      output: { runtimeOutcome: { status: "success", value: "file contents" } },
    },
    3,
  );
  live.deliver(
    {
      type: "messageEnd",
      turnId: "t",
      messageId: "answer",
      content: [{ type: "text", text: long }],
    },
    4,
  );
  live.deliver({ type: "turnEnd", turnId: "t", stopReason: "endTurn" }, 5);
  live.draw(96);
  const [prefix] = live.mainAnswers();
  expect(prefix?.length).toBeGreaterThan(0);
  expect(prefix.length).toBeLessThan(long.length);
  expect(long.startsWith(prefix)).toBe(true);
  expect(live.status()).toBe("Writing answer");

  live.toggleWork();
  live.control("toggle:step").listeners.click[0]();
  // Open the native details element so the nested result control is visible.
  const details = live.control("tool:nested").parentNode;
  details.open = true;
  details.listeners.toggle[0]();
  for (const id of ["code:step", "result:step", "result:nested"]) {
    const button = live.control(id);
    expect(button.getAttribute("aria-expanded"), id).toBe("false");
    button.listeners.click[0]();
    expect(live.control(id).getAttribute("aria-expanded"), id).toBe("true");
    // Expansion used to redraw with the full answer and completed status.
    expect(live.mainAnswers(), id).toEqual([prefix]);
    expect(live.status(), id).toBe("Writing answer");
  }

  live.draw(2200);
  expect(live.mainAnswers()).toEqual([long]);
  expect(live.status()).toBe("");
});
