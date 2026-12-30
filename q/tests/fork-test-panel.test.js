// The nested "Fork test" panel: every state renders its label, estimated costs are marked, the frame is sandboxed, and replay shows the recorded run.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createForkTestHub, FRAME_TAG } from "../scene/fork-frame.js";
import {
  forkIsolationLine,
  forkTestTotals,
  forkTestView,
  mountForkFrames,
  parkForkFrames,
  plainPromptError,
  promptQueueFull,
  renderForkReview,
  renderForkTest,
  skipReason,
} from "../scene/fork-review.js";
import { forkTestEntry } from "../scene/fork-test-state.js";
import { createTerminalState, reduceEvent } from "../scene/terminal.js";
import { sceneChunks } from "../src/fork-relay.ts";
import { FakeNode, fakeDocument, textOf } from "./fake-dom.js";

beforeAll(() => {
  globalThis.document = fakeDocument;
});
afterAll(() => {
  delete globalThis.document;
});

const prompt = (status, extra = {}) => ({
  kind: "change",
  text: "Say hi.",
  expect: "A greeting.",
  status,
  answer: status === "completed" ? "Hi there." : "",
  toolCalls: 0,
  durationMs: 1200,
  ...extra,
});
const done = {
  outcome: "passed",
  testId: "A",
  automatic: true,
  budgetUsd: 0.2,
  prompts: [prompt("completed", { kind: "smoke" })],
  cost: { usd: 0.0148, source: "reported", complete: true, overshootUsd: 0 },
  requests: 3,
  missingUsage: 0,
  durationMs: 4200,
};
const STATES = {
  running: [
    {
      ...done,
      outcome: "running",
      prompts: [prompt("running")],
      cost: undefined,
    },
    "Running",
  ],
  passed: [done, "Answers recorded"],
  failed: [
    {
      ...done,
      outcome: "failed",
      prompts: [prompt("errored", { errors: ["modelError: x"] })],
    },
    "Failed",
  ],
  "stopped budget": [
    { ...done, outcome: "stopped_at_budget" },
    "Stopped · budget",
  ],
  "stopped deadline": [
    { ...done, outcome: "stopped_at_deadline" },
    "Stopped · deadline",
  ],
  "stopped usage": [
    { ...done, outcome: "stopped_unknown_usage" },
    "Stopped · usage unknown",
  ],
  error: [
    {
      ...done,
      outcome: "error",
      error: "The fork exited with code 1 before it was ready.",
      stderrTail: "Cannot find module './x'",
    },
    "Error",
  ],
  skipped: [
    {
      outcome: "skipped",
      reason: "The test was skipped because skipTest was set.",
      testId: "A",
    },
    "Skipped",
  ],
  unavailable: [
    {
      outcome: "unavailable",
      reason:
        "This runtime gives Q no broker model access, so the nested test cannot run.",
      testId: "A",
    },
    "Unavailable",
  ],
};
const tests = (over = {}) => ({
  hub: undefined,
  frames: {},
  support: false,
  holder: undefined,
  state: () => ({}),
  entry: () => undefined,
  ...over,
});
const entryOf = (test, over = {}) => ({
  test,
  events: [],
  captured: [],
  errors: [],
  ...over,
});

test("each state renders its own label, state marker and a short explanation", () => {
  for (const [name, [result, label]] of Object.entries(STATES)) {
    const panel = renderForkTest(entryOf(result), tests());
    expect(panel.dataset.state).toBe(forkTestView(result).state);
    const text = textOf(panel);
    expect(text, name).toContain(label);
    expect(text, name).toContain("Fork test");
    expect(forkTestView(result).note.length, name).toBeGreaterThan(10);
  }
  expect(textOf(renderForkTest(entryOf(STATES.error[0]), tests()))).toContain(
    "Cannot find module",
  );
  expect(
    textOf(renderForkTest(entryOf(STATES.unavailable[0]), tests())),
  ).toContain("no broker model access");
  expect(forkTestView({ outcome: "mystery" }).label).toBe("Unavailable");
  // Stopped is never presented as a pass or a fail.
  for (const k of ["stopped budget", "stopped deadline", "stopped usage"])
    expect(forkTestView(STATES[k][0]).note).toContain(
      "Neither a pass nor a fail",
    );
});

test("prompts show status, expectation and duration; the budget reads as $0.20", () => {
  const panel = renderForkTest(
    entryOf({ ...done, outcome: "stopped_at_budget" }),
    tests(),
  );
  const text = textOf(panel);
  expect(text).toContain("Expected: A greeting.");
  expect(text).toContain("Answered");
  expect(text).toContain("1.2s");
  expect(text).toContain("$0.20 budget");
  expect(text).not.toContain("0.2000");
});

test("cost is marked estimated or partial, and unknown usage is never shown as zero", () => {
  expect(forkTestTotals(done)).toBe("3 requests · $0.0148 · 4.2s");
  expect(
    forkTestTotals({
      ...done,
      cost: { usd: 0.01, source: "estimated", complete: true },
    }),
  ).toContain("$0.0100 (estimated)");
  expect(
    forkTestTotals({
      ...done,
      cost: { usd: 0.01, source: "mixed", complete: true },
    }),
  ).toContain("(partly estimated)");
  const partial = forkTestTotals({
    ...done,
    cost: { usd: 0.01, source: "reported", complete: false },
    missingUsage: 2,
  });
  expect(partial).toContain("at least $0.0100");
  expect(partial).toContain("usage missing for 2");
  expect(
    forkTestTotals({
      ...done,
      requests: 0,
      cost: { usd: 0, source: "none", complete: true },
    }),
  ).toContain("cost unknown");
});

test("the frame is sandboxed to scripts only, carries the shim and the fork's page, and is created once per page", () => {
  const hub = createForkTestHub({ entryFor: () => undefined, redraw() {} });
  const t = tests({ hub, support: true });
  const entry = entryOf(done, {
    html: "<!doctype html><html><head></head><body><p>FORK PAGE</p></body></html>",
  });
  const panel = renderForkTest(entry, t);
  const frame = t.frames.A.iframe;
  expect(frame.attrs.sandbox).toBe("allow-scripts");
  expect(frame.attrs.sandbox).not.toContain("same-origin");
  expect(frame.srcdoc).toContain("FORK PAGE");
  expect(frame.srcdoc).toContain(FRAME_TAG);
  expect(panel.querySelector("[data-fork-frame]")).not.toBeNull();
  expect(textOf(panel)).toContain("read-only");
  renderForkTest(entry, t);
  expect(t.frames.A.iframe).toBe(frame);
  // A different page replaces the frame.
  renderForkTest({ ...entry, html: "<p>NEW</p>" }, t);
  expect(t.frames.A.iframe).not.toBe(frame);
});

test("without a page or without frame support the panel says so and keeps the results", () => {
  const noPage = renderForkTest(
    entryOf(done),
    tests({
      hub: createForkTestHub({ entryFor() {}, redraw() {} }),
      support: true,
    }),
  );
  expect(textOf(noPage)).toContain("No page was received from the fork");
  expect(textOf(noPage)).toContain("Answers recorded");
  const noSupport = renderForkTest(
    entryOf(done, { html: "<p>x</p>" }),
    tests({ hub: undefined, support: false }),
  );
  expect(textOf(noSupport)).toContain("cannot show the fork’s page");
  expect(noSupport.querySelector("[data-fork-frame]")).toBeNull();
  const waiting = renderForkTest(
    entryOf({ ...done, outcome: "running" }),
    tests({
      hub: createForkTestHub({ entryFor() {}, redraw() {} }),
      support: true,
    }),
  );
  expect(textOf(waiting)).toContain("Waiting for the fork’s page");
  const tooBig = renderForkTest(
    entryOf(done, { sceneTooLarge: true }),
    tests({
      hub: createForkTestHub({ entryFor() {}, redraw() {} }),
      support: true,
    }),
  );
  expect(textOf(tooBig)).toContain("too large");
});

test("captured sends and page errors are shown with their text; clipped and omitted events are admitted", () => {
  const panel = renderForkTest(
    entryOf(done, {
      captured: [{ name: "q.fork.invite", text: '{"prompt":"x"}' }],
      errors: [{ name: "render", text: "renderBanner is not defined" }],
      clipped: 2,
      omitted: 3,
    }),
    tests(),
  );
  const text = textOf(panel);
  expect(text).toContain("Captured, not sent · 1");
  expect(text).toContain("Nothing was forwarded to Agency");
  expect(text).toContain("q.fork.invite");
  expect(text).toContain("Page errors in the fork’s scene");
  expect(text).toContain("renderBanner is not defined");
  expect(text).toContain("2 oversized fork events were clipped");
  expect(text).toContain("3 fork events were not shown");
  expect(panel.querySelector(".fork-test-page-errors").attrs.role).toBe(
    "alert",
  );
});

test("the review card embeds the panel for its test, and the panel travels with the review", () => {
  const t = tests();
  const card = renderForkReview(
    {
      id: "r",
      name: "Q Fork",
      visibility: "private",
      changes: [],
      checks: [],
      test: done,
    },
    {},
    { ...t, entry: () => undefined },
  );
  expect(textOf(card)).toContain("Answers recorded");
  expect(card.querySelector(".fork-test")).not.toBeNull();
  const none = renderForkReview(
    { id: "r", name: "Q Fork", visibility: "private", changes: [], checks: [] },
    {},
    t,
  );
  expect(none.querySelector(".fork-test")).toBeNull();
});

test("replaying history shows the recorded run in the frame and sends nothing", () => {
  const sentToAgency = [];
  globalThis.window = { scene: { send: (...a) => sentToAgency.push(a) } };
  try {
    const html =
      "<!doctype html><html><head></head><body><p>RECORDED PAGE</p>" +
      "z".repeat(30_000) +
      "</body></html>";
    const parts = sceneChunks(html);
    const s = createTerminalState();
    let seq = 0;
    const send = (payload) =>
      reduceEvent(s, {
        sequence: ++seq,
        sender: { kind: "agent" },
        createdAt: "2026-01-01T00:00:00Z",
        payload,
      });
    send({
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "r",
        content: [{ type: "text", text: "review" }],
      },
    });
    send({
      type: "custom",
      turnId: "r",
      name: "q.forkTest",
      data: { testId: "A", test: done },
    });
    parts.forEach((text, index) => {
      send({
        type: "custom",
        turnId: "r",
        name: "q.forkScene",
        data: { testId: "A", sceneId: "s", index, count: parts.length, text },
      });
    });
    const recorded = [
      { sequence: 1, payload: { type: "messageEnd", text: "Hi there." } },
      { sequence: 2, payload: { type: "turnEnd" } },
    ];
    recorded.forEach((event, i) => {
      send({
        type: "custom",
        turnId: "r",
        name: "q.forkEvent",
        data: { testId: "A", seq: i, event },
      });
    });

    const entry = forkTestEntry(s.turns[0], "A");
    const hub = createForkTestHub({ entryFor: () => entry, redraw() {} });
    const t = tests({ hub, support: true, entry: () => entry });
    const panel = renderForkTest(entry, t);
    const frame = t.frames.A.iframe;
    expect(frame.srcdoc).toContain("RECORDED PAGE");
    // The page loads, announces itself, and receives exactly the recorded events marked as replay.
    const win = {
      posted: [],
      postMessage(m) {
        this.posted.push(m);
      },
    };
    frame.contentWindow = win;
    hub.handle({ source: win, data: { q: FRAME_TAG, v: 1, type: "ready" } });
    expect(win.posted.length).toBe(1);
    expect(win.posted[0]).toMatchObject({
      type: "events",
      replay: true,
      events: recorded,
    });
    expect(sentToAgency).toEqual([]);
    expect(textOf(panel)).toContain("Answers recorded");
  } finally {
    delete globalThis.window;
  }
});

test("frames are moved into their slots after a redraw and dropped when no longer shown", () => {
  const hub = createForkTestHub({ entryFor() {}, redraw() {} });
  const holder = new FakeNode("div");
  const t = tests({ hub, support: true, holder });
  const entry = entryOf(done, { html: "<p>x</p>" });
  const root = new FakeNode("main");
  root.append(renderForkTest(entry, t));
  mountForkFrames(root, t);
  const slot = root.querySelector("[data-fork-frame]");
  expect(slot.children[0]).toBe(t.frames.A.iframe);
  // Redraw without the test: the frame is removed and unregistered.
  parkForkFrames(t);
  const root2 = new FakeNode("main");
  mountForkFrames(root2, t);
  expect(t.frames.A).toBeUndefined();
  expect(hub.has("A")).toBe(false);
});

test("the built scene bundle can be inlined in a script element", async () => {
  const bundle = await Bun.file(
    new URL("../scene/terminal.bundle.js", import.meta.url),
  ).text();
  expect(bundle).not.toContain("</script");
});

test("answers: a short one opens by default, a long one stays closed with a one-line preview, and the user's choice wins", () => {
  const long = "word ".repeat(80);
  const entry = entryOf({
    ...done,
    prompts: [
      prompt("completed", { answer: "Hi there." }),
      prompt("completed", { answer: long }),
      prompt("completed", { answer: "a\nb\nc\nd\ne" }),
    ],
  });
  const panel = renderForkTest(entry, tests());
  const answers = panel.querySelectorAll(".fork-test-answer");
  expect(answers.map((a) => a.open)).toEqual([true, false, false]);
  const previews = panel.querySelectorAll(".fork-test-answer-preview");
  expect(previews[1].textContent.length).toBeLessThanOrEqual(73);
  expect(previews[1].textContent.endsWith("…")).toBe(true);
  // Every answer has a visible chevron so it reads as a disclosure.
  expect(panel.querySelectorAll(".fork-test-chevron").length).toBe(3);
  const chosen = renderForkTest(
    entry,
    tests({ state: () => ({ answers: { 0: false, 1: true } }) }),
  ).querySelectorAll(".fork-test-answer");
  expect(chosen.map((a) => a.open)).toEqual([false, true, false]);
});

test("without moveBefore a running test waits for its page (it would reload on every event); a finished one shows it; with moveBefore it is live", () => {
  const hub = () => createForkTestHub({ entryFor() {}, redraw() {} });
  const running = { ...done, outcome: "running", cost: undefined };
  const noMove = tests({ hub: hub(), support: true, moves: false });
  const waiting = renderForkTest(
    entryOf(running, { html: "<p>x</p>" }),
    noMove,
  );
  expect(waiting.querySelector("[data-fork-frame]")).toBeNull();
  expect(Object.keys(noMove.frames)).toEqual([]);
  expect(textOf(waiting)).toContain("appears here when the test ends");
  const finished = renderForkTest(entryOf(done, { html: "<p>x</p>" }), noMove);
  expect(finished.querySelector("[data-fork-frame]")).not.toBeNull();
  const live = renderForkTest(
    entryOf(running, { html: "<p>x</p>" }),
    tests({ hub: hub(), support: true, moves: true }),
  );
  expect(live.querySelector("[data-fork-frame]")).not.toBeNull();
});

test("the captured list says when more were sent than it shows", () => {
  const captured = [{ name: "q.fork.invite", text: "{}" }];
  const some = renderForkTest(
    entryOf(done, { captured, capturedMore: true }),
    tests(),
  );
  expect(textOf(some)).toContain("Captured, not sent · 1+");
  expect(textOf(some)).toContain("More were sent than are listed");
  expect(
    textOf(renderForkTest(entryOf(done, { captured }), tests())),
  ).not.toContain("1+");
});

test("an interrupted test says so, stops pulsing, and is neither a pass nor a fail; the review's own result wins over a stuck running panel", () => {
  const running = {
    ...done,
    outcome: "running",
    cost: undefined,
    prompts: [prompt("completed"), prompt("running"), prompt("pending")],
  };
  const panel = renderForkTest(
    entryOf(running, { interrupted: true }),
    tests(),
  );
  const text = textOf(panel);
  expect(text).toContain("Interrupted");
  expect(text).toContain("Neither a pass nor a fail");
  expect(text).toContain("Not finished");
  expect(text).not.toContain("Running");
  expect(panel.dataset.state).toBe("stopped");
  expect(
    panel.querySelectorAll(".fork-test-prompt").map((p) => p.dataset.status),
  ).toEqual(["completed", "stopped", "stopped"]);
  // The review carries the final result although the panel's own status event never arrived.
  const stuck = {
    test: running,
    events: [],
    captured: [],
    errors: [],
    interrupted: true,
  };
  const card = renderForkReview(
    { id: "r", name: "F", test: done, checks: [], changes: [] },
    {},
    tests({ entry: () => stuck }),
  );
  expect(textOf(card)).toContain("Answers recorded");
  expect(textOf(card)).not.toContain("Interrupted");
});

test("a page that arrived with a missing part says so instead of claiming nothing was received", () => {
  const hub = createForkTestHub({ entryFor() {}, redraw() {} });
  const partial = renderForkTest(
    entryOf(done, {
      scenePending: { sceneId: "s", count: 3, parts: ["a"], chars: 1 },
    }),
    tests({ hub, support: true }),
  );
  expect(textOf(partial)).toContain("arrived incomplete");
  expect(textOf(partial)).not.toContain("No page was received");
});

test("a quiet line says whether the fork could see Q's process, and shows nothing when the result does not say", () => {
  expect(
    forkIsolationLine({
      ...done,
      isolation: "namespace",
      isolationTool: "bwrap",
    }),
  ).toEqual({ state: "namespace", text: "Isolated" });
  expect(forkIsolationLine({ ...done, isolation: "none" })).toEqual({
    state: "none",
    text: "Not isolated: the fork could read Q’s credentials",
  });
  expect(forkIsolationLine(done)).toBeUndefined();
  const find = (node, pred, out = []) => {
    if (pred(node)) out.push(node);
    for (const child of node.children ?? []) find(child, pred, out);
    return out;
  };
  for (const [test, want, state] of [
    [
      { ...done, isolation: "namespace", isolationTool: "unshare" },
      "Isolated",
      "namespace",
    ],
    [
      { ...done, outcome: "failed", isolation: "none" },
      "Not isolated: the fork could read Q’s credentials",
      "none",
    ],
  ]) {
    const panel = renderForkTest(entryOf(test), tests());
    const lines = find(panel, (n) => n.className === "fork-test-isolation");
    expect(lines).toHaveLength(1);
    expect(textOf(lines[0])).toBe(want);
    expect(lines[0].dataset.isolation).toBe(state);
  }
  expect(textOf(renderForkTest(entryOf(done), tests()))).not.toContain(
    "solated",
  );
  // A skipped test explains itself in plain words, with a next step; an unknown reason is shown as it came.
  const skipped = textOf(
    renderForkTest(
      entryOf({
        outcome: "skipped",
        reason:
          "not enough time left in this run; run q.fork({action:'test'}) separately",
        testId: "A",
      }),
      tests(),
    ),
  );
  expect(skipped).toContain(
    "Not enough time left in this turn. Ask Q to test the fork on its own. A skipped test never blocks publishing.",
  );
  expect(skipped).not.toContain("q.fork");
  expect(
    forkTestView({ outcome: "skipped", reason: "Already done.", testId: "A" })
      .note,
  ).toBe("Already done. A skipped test never blocks publishing.");
});

const textsOf = (panel, cls) =>
  panel.querySelectorAll(cls).map((n) => textOf(n));

test("each stopped outcome says what to do next", () => {
  const note = (outcome, over = {}) =>
    forkTestView({ ...done, outcome, ...over }).note;
  expect(note("stopped_at_budget")).toContain(
    "Ask Q to run the test again with a higher budget.",
  );
  expect(note("stopped_at_budget")).toContain("Reached the $0.20 budget");
  expect(note("stopped_at_deadline")).toContain(
    "Ask Q to run the test again on its own",
  );
  const usage = note("stopped_unknown_usage");
  expect(usage).toBe(
    "The model route sent no cost data, so the budget couldn’t be checked. Neither a pass nor a fail. Try again later.",
  );
  expect(usage).not.toContain("usage");
  // Still neither a pass nor a fail.
  for (const o of [
    "stopped_at_budget",
    "stopped_at_deadline",
    "stopped_unknown_usage",
  ])
    expect(note(o)).toContain("Neither a pass nor a fail");
});

test("a test stopped at its budget names the budget when the amount is unavailable", () => {
  // A missing budget amount used to produce "Reached the the budget".
  const note =
    "Reached the budget before finishing. Neither a pass nor a fail. Ask Q to run the test again with a higher budget.";
  expect(
    forkTestView({
      ...done,
      outcome: "stopped_at_budget",
      budgetUsd: undefined,
    }).note,
  ).toBe(note);
});

test("skipped reasons are plain words, and an unknown reason is the fallback", () => {
  expect(
    skipReason(
      "not enough time left in this run; run q.fork({action:'test'}) separately",
    ),
  ).toBe(
    "Not enough time left in this turn. Ask Q to test the fork on its own.",
  );
  expect(
    skipReason("The test was skipped because skipTest was set."),
  ).toContain("skipped on request");
  expect(
    skipReason("The test was skipped because skipTest was set."),
  ).not.toContain("skipTest");
  expect(skipReason("Something new happened")).toBe("Something new happened");
  expect(skipReason(undefined)).toBe("The test was skipped.");
  expect(skipReason("   ")).toBe("The test was skipped.");
});

test("a pass that was not isolated is a warning: amber badge, a warning glyph, and a smoke-test line; an isolated pass stays plain", () => {
  const warned = renderForkTest(
    entryOf({ ...done, isolation: "none" }),
    tests(),
  );
  expect(warned.dataset.state).toBe("answered");
  expect(warned.dataset.warn).toBe("true");
  const badge = textOf(warned.querySelector(".fork-test-badge"));
  expect(badge).toContain("Answers recorded · not isolated");
  expect(badge).toContain("⚠");
  expect(textOf(warned)).toContain(
    "Treat this as a smoke test: the fork could read Q’s credentials. Run on Linux to isolate it.",
  );
  for (const clean of [
    { ...done, isolation: "namespace", isolationTool: "unshare" },
    done,
  ]) {
    const panel = renderForkTest(entryOf(clean), tests());
    expect(panel.dataset.warn).toBeUndefined();
    expect(textOf(panel.querySelector(".fork-test-badge"))).not.toContain(
      "not isolated",
    );
    expect(textOf(panel)).not.toContain("smoke test");
  }
  // A failed test without isolation keeps the plain isolation line, not the pass warning.
  expect(
    textOf(
      renderForkTest(
        entryOf({ ...done, outcome: "failed", isolation: "none" }),
        tests(),
      ),
    ),
  ).not.toContain("smoke test");
});

test("a prompt's error shows without its internal code, and a human sentence is left alone", () => {
  expect(
    plainPromptError("modelError: the model service answered HTTP 500"),
  ).toBe("the model service answered HTTP 500");
  expect(plainPromptError("model_error: boom")).toBe("boom");
  expect(plainPromptError("Error: kept")).toBe("Error: kept");
  expect(plainPromptError("Note: kept too")).toBe("Note: kept too");
  const panel = renderForkTest(
    entryOf({
      ...done,
      outcome: "failed",
      prompts: [
        prompt("errored", {
          errors: [
            "modelError: the model service answered HTTP 500",
            "turnError: cut off",
          ],
        }),
      ],
    }),
    tests(),
  );
  const lines = textsOf(panel, ".fork-test-error-line");
  expect(lines).toEqual(["the model service answered HTTP 500 · cut off"]);
  expect(lines.join()).not.toContain("modelError");
});

test("page errors are labelled once, with no internal kind in front", () => {
  const panel = renderForkTest(
    entryOf(done, {
      errors: [
        { name: "render", text: "renderBanner is not defined" },
        { name: "error", text: "x is not a function" },
        { name: "rejection", text: "nope" },
        { name: "render", text: "The page rendered nothing." },
        {
          name: "flood",
          text: "The fork’s page sent messages faster than the panel accepts. The extra messages were ignored.",
        },
      ],
    }),
    tests(),
  );
  const lines = panel
    .querySelector(".fork-test-page-errors")
    .children.slice(1)
    .map((n) => textOf(n));
  expect(lines).toEqual([
    "The fork’s page threw an error: renderBanner is not defined",
    "The fork’s page threw an error: x is not a function",
    "The fork’s page threw an error: nope",
    "The page rendered nothing.",
    "The fork’s page sent messages faster than the panel accepts. The extra messages were ignored.",
  ]);
  for (const line of lines) expect(line.startsWith("render")).toBe(false);
});

test("a prompt refused because the queue was full reads Queue full; a rate-limit error with no refused request keeps the plain error", () => {
  const limited = prompt("errored", {
    errors: ["modelError: the model service is rate limited right now"],
  });
  const full = renderForkTest(
    entryOf({
      ...done,
      outcome: "failed",
      queueRefused: 2,
      prompts: [limited],
    }),
    tests(),
  );
  expect(textOf(full)).toContain("Queue full");
  expect(textsOf(full, ".fork-test-prompt-status")).toEqual(["✕ Queue full"]);
  expect(textsOf(full, ".fork-test-error-line")[0]).toContain(
    "too many model requests were waiting",
  );
  const upstream = renderForkTest(
    entryOf({ ...done, outcome: "failed", prompts: [limited] }),
    tests(),
  );
  expect(textOf(upstream)).not.toContain("Queue full");
  expect(textsOf(upstream, ".fork-test-error-line")).toEqual([
    "the model service is rate limited right now",
  ]);
  expect(promptQueueFull({ queueRefused: 1 }, prompt("completed"))).toBe(false);
});

test("the fork's answers use the same answer typography as Q's answers (sans, not the panel's monospace)", async () => {
  const panel = renderForkTest(
    entryOf({
      ...done,
      prompts: [prompt("completed", { answer: "Hi there." })],
    }),
    tests(),
  );
  const text = panel.querySelector(".fork-test-answer-text");
  expect(text.textContent).toContain("Hi there.");
  const css = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  // One rule gives .markdown and the fork answer the same font shorthand.
  expect(css).toMatch(
    /\.markdown,\.fork-test-answer-text\{font:var\(--fs-l\)\/var\(--lh\) var\(--sans\)/,
  );
});

test("the review card says plainly when no checks ran, and never counts zero as passed", () => {
  const t = tests();
  const card = (checks) =>
    textOf(
      renderForkReview(
        { id: "r", name: "F", visibility: "private", changes: [], checks },
        {},
        t,
      ),
    );
  expect(card([])).toContain("No checks ran");
  expect(card([])).not.toMatch(/0 checks passed|✓ 0/);
  expect(card(["bun dist/setup.js"])).toContain("✓ 1 check passed");
  expect(card(["a", "b", "c", "d"])).toContain("✓ 4 checks passed");
});

test("only a current review with a confirmed address offers publication in the composer", () => {
  const base = {
    id: "r",
    name: "Q Fork",
    slug: "my-fork",
    visibility: "private",
    changes: [],
    checks: [],
  };
  const card = (extra) =>
    textOf(renderForkReview({ ...base, ...extra }, {}, tests()));
  const draft = card({ slugConfirmed: false });
  expect(draft).toContain("Address not confirmed");
  expect(draft).not.toContain("Reply “publish”");
  for (const [status, label] of [
    ["superseded", "Out of date"],
    ["discarded", "Fork discarded"],
    ["rejected", "Not published"],
  ]) {
    expect(card({ status, slugConfirmed: true })).toContain(label);
    expect(card({ status, slugConfirmed: true })).not.toContain(
      "Reply “publish”",
    );
  }
  expect(card({ slugConfirmed: true })).toContain("Reply “publish”");
  expect(forkTestView(done).note).toContain(
    "Expected behavior was not checked automatically",
  );
});
