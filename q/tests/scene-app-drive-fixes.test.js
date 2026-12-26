// Found in the final app drive (Dec 2, 2026): long lines hard-cut with no fade, a review card that hid the generated file holding the visible edit,
// a turn that stopped to ask the user shown as a failure, "Partial" wrapping mid-word at 375px, and a turn chip that left the final answer's tokens out.
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  isGenerated,
  orderedChanges,
  renderForkReview,
  sourceChanges,
} from "../scene/fork-review.js";
import { turnUsage, workUsage } from "../scene/request-usage.js";
import {
  edges,
  FADE_SELECTOR,
  updateFade,
  watchFades,
} from "../scene/scroll-fade.js";
import {
  AWAITING_USER,
  awaitsUser,
  createTerminalState,
  reduceEvent,
  turnPresentation,
} from "../scene/terminal.js";
import { fakeDocument, textOf } from "./fake-dom.js";

const template = await Bun.file(
  new URL("../scene/terminal.template", import.meta.url),
).text();
const terminalJs = await Bun.file(
  new URL("../scene/terminal.js", import.meta.url),
).text();
const rule = (css, selector) => {
  const at = css.indexOf(selector + "{");
  expect(at).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at) + 1);
};
beforeAll(() => {
  globalThis.document = fakeDocument;
});
afterAll(() => {
  delete globalThis.document;
});

test("a block shows a fade on each edge that has more content behind it", () => {
  const m = {
    scrollLeft: 0,
    clientWidth: 300,
    scrollWidth: 900,
    scrollTop: 0,
    clientHeight: 100,
    scrollHeight: 100,
  };
  expect(edges(m)).toEqual({ x: "end", y: "" });
  expect(edges({ ...m, scrollLeft: 200 })).toEqual({ x: "both", y: "" });
  expect(edges({ ...m, scrollLeft: 600 })).toEqual({ x: "start", y: "" });
  expect(edges({ ...m, scrollWidth: 300 })).toEqual({ x: "", y: "" }); // fits: no fade
  expect(
    edges({ ...m, scrollWidth: 300, scrollHeight: 400, scrollTop: 50 }),
  ).toEqual({ x: "", y: "both" });
  const el = { dataset: {}, ...m };
  updateFade(el);
  expect(el.dataset.fadeX).toBe("end");
  el.scrollWidth = 300;
  updateFade(el);
  expect(el.dataset.fadeX).toBeUndefined();
});

test("a long result line in an expanded tool call is a fading block: result output, code, saved previews and the other scrollers are all covered", () => {
  const covered = FADE_SELECTOR.split(",");
  for (const s of [
    ".result-content",
    ".code-content",
    ".saved-preview",
    ".markdown pre",
    ".table-scroll",
    ".fork-test-stderr pre",
    ".fork-test-capture-list",
  ])
    expect(covered).toContain(s);
  // Every rule in the scene's CSS that scrolls is covered, or is exempt for a stated reason.
  const exempt = {
    main: "the page itself",
    ".fw-input":
      "the test window copies Agency's input field, which scrolls past five lines with no fade",
    ".fw-chat":
      "the test window copies Agency's chat, which scrolls with no fade",
  };
  const rules = [
    ...template.matchAll(/(^|\n)([^{}\n@][^{}\n]*)\{([^{}]*)\}/g),
  ].filter((m) => /overflow(-x|-y)?:\s*(auto|scroll)/.test(m[3]));
  expect(rules.length).toBeGreaterThan(4);
  for (const m of rules)
    for (const sel of m[2].split(",").map((x) => x.trim()))
      if (!covered.includes(sel) && !exempt[sel] && !(sel in exempt))
        throw new Error(
          `a scrolling block is not covered by the edge fade: ${sel}`,
        );
  // The mask itself: both axes, each edge state.
  for (const state of ["end", "start", "both"])
    for (const axis of ["x", "y"])
      expect(template).toContain(`[data-fade-${axis}=${state}]`);
  expect(template).toMatch(/\[data-fade-x\],\[data-fade-y\]\{[^}]*mask-image:/);
});

test("the fade is kept current: the render hooks it once, and it listens for scroll and content changes", () => {
  expect(terminalJs).toMatch(
    /if\s*\(\s*!root\.dataset\.fadeWatch\s*\)\s*\{\s*root\.dataset\.fadeWatch\s*=\s*["']true["']\s*;\s*watchFades\(root\)\s*;\s*\}/,
  );
  const seen = [];
  const root = {
    querySelectorAll: () => [
      {
        dataset: {},
        scrollLeft: 0,
        clientWidth: 10,
        scrollWidth: 50,
        scrollTop: 0,
        clientHeight: 5,
        scrollHeight: 5,
        tag: "a",
      },
    ],
    addEventListener: (n, f, capture) => seen.push([n, capture]),
  };
  const run = watchFades(root);
  expect(seen).toContainEqual(["scroll", true]);
  run();
});

const row = (over) => ({ id: "r", kind: "code", status: "completed", ...over });
const turn = (rows) => ({ id: "t", status: "complete", rows, saved: [] });

test("a turn that stops on purpose to ask the user is waiting for the reply, not a failure", () => {
  const ask =
    "A test session with internet access needs the user's confirmation. Show the user the plan.";
  expect(awaitsUser(ask)).toBe(true);
  expect(
    awaitsUser(
      "Discarding this fork (X) needs the user's confirmation: it throws away unpublished edits",
    ),
  ).toBe(true);
  expect(awaitsUser("The agent’s own checks failed")).toBe(false);
  const waiting = turnPresentation(
    turn([
      row({ status: "failed", error: ask, awaitsUser: true }),
      { id: "a", kind: "answer", body: "Reply yes to continue." },
    ]),
  );
  expect(waiting).toMatchObject({
    kind: "waiting",
    label: "Waiting for your reply",
  });
  // A real failure beside it is still a failure.
  const failed = turnPresentation(
    turn([
      row({ status: "failed", error: "boom" }),
      { id: "a", kind: "answer", body: "x" },
    ]),
  );
  expect(failed.kind).toBe("partial");
  expect(terminalJs).toMatch(
    /const\s+asking\s*=\s*row\.awaitsUser\s*\|\|\s*nested\.some\(\s*\(?r\)?\s*=>\s*r\.awaitsUser\s*\)\s*;\s*const\s+failed\s*=\s*!asking\s*&&/,
  );
  expect(
    rule(template, ".work-status.complete,.work-status.waiting"),
  ).toContain("var(--muted)");
});

test("the messages Q's fork code raises when it asks match what the scene recognises", async () => {
  const src = await Bun.file(new URL("../src/fork.ts", import.meta.url)).text();
  expect(src).toContain("needs the user's confirmation. Show the user");
  expect(src).toContain(
    "needs the user's confirmation: it deletes the fork for good",
  );
  expect(AWAITING_USER.test("needs the user's confirmation")).toBe(true);
});

test("a status label never breaks inside a word", () => {
  const label = rule(template, ".work-status");
  expect(label).not.toContain("anywhere");
  expect(label).toContain("overflow-wrap:break-word");
  expect(label).toContain("word-break:normal");
});

test("the turn chip counts every request of the turn, the final answer's included", () => {
  const records = [
    {
      request: 1,
      kind: "tools",
      status: "received",
      inputTokens: 10_000,
      outputTokens: 100,
    },
    {
      request: 2,
      kind: "tools",
      status: "received",
      inputTokens: 10_846,
      outputTokens: 400,
    },
    {
      request: 3,
      kind: "answer",
      status: "received",
      inputTokens: 14_569,
      outputTokens: 143,
    },
  ];
  expect(turnUsage({ usage: { records } })).toEqual({
    inputTokens: 35_415,
    outputTokens: 643,
  });
  expect(workUsage({ usage: { records } })).toEqual({
    inputTokens: 20_846,
    outputTokens: 500,
  }); // the Work subtotal still leaves the answer out
  expect(
    turnUsage({
      usage: { records: [...records, { kind: "answer", status: "pending" }] },
    }),
  ).toBeNull();
  expect(
    turnUsage({
      usage: { records: [...records, { kind: "tools", status: "received" }] },
    }),
  ).toBeNull(); // unknown is hidden, never estimated
  expect(turnUsage({ usage: { records: [] } })).toBeNull();
  expect(terminalJs).toMatch(
    /\bconst\s+usage\s*=\s*turnUsage\(\s*state\.metricsLedger\?\.turns\.get\(turn\.id\)\s*,?\s*\)\s*;/,
  );
});

test("the review card shows every changed file and marks the generated ones", () => {
  const changes = [
    { path: "agent.json", diff: "+a" },
    { path: "dist/stage.html", diff: "+Your beats", generated: true },
    { path: "scene/terminal.bundle.js", diff: "+x" },
  ];
  expect(
    orderedChanges([changes[1], changes[0], changes[2]]).map((c) => c.path),
  ).toEqual(["agent.json", "dist/stage.html", "scene/terminal.bundle.js"]);
  expect(changes.map(isGenerated)).toEqual([false, true, true]);
  expect(sourceChanges(changes).length).toBe(1); // the old helper is unchanged
  const tests = { entry: () => undefined };
  const card = renderForkReview(
    {
      id: "r",
      name: "Studio Beats",
      visibility: "private",
      changes: changes.slice(0, 2),
      checks: [],
    },
    {},
    tests,
  );
  const text = textOf(card);
  expect(text).toContain("Changes · 2 files · 1 generated");
  expect(text).toContain("agent.json");
  expect(text).toContain("dist/stage.html");
  const marks = [];
  const walk = (n) => {
    if (String(n.className ?? "").includes("diff-generated"))
      marks.push(textOf(n));
    for (const c of n.children ?? []) walk(c);
  };
  walk(card);
  expect(marks).toEqual(["generated"]); // only the generated file carries the mark
  const plain = textOf(
    renderForkReview(
      {
        id: "r",
        name: "N",
        visibility: "private",
        changes: [changes[0]],
        checks: [],
      },
      {},
      tests,
    ),
  );
  expect(plain).toContain("Changes · 1 file");
  expect(plain).not.toContain("generated");
});

test("through the real reducer: a code call that ends on a user-confirmation error marks its turn as waiting, an ordinary error does not", () => {
  const run = (error) => {
    const state = createTerminalState();
    let sequence = 0;
    const send = (payload) =>
      reduceEvent(state, {
        sequence: ++sequence,
        createdAt: new Date(1000 * sequence).toISOString(),
        sender: { kind: "agent" },
        payload,
      });
    send({
      type: "echoCommand",
      command: { type: "prompt", turnId: "t", content: [] },
    });
    send({
      type: "toolCall",
      turnId: "t",
      toolCallId: "c",
      toolName: "execute_code",
      title: "Code mode: execute_code",
      status: "inProgress",
      input: { code: "return 1;" },
    });
    send({
      type: "toolCall",
      turnId: "t",
      toolCallId: "c",
      toolName: "execute_code",
      title: "Code mode: execute_code",
      status: "failed",
      output: { text: JSON.stringify({ error }) },
    });
    send({
      type: "messageEnd",
      turnId: "t",
      messageId: "m",
      content: [{ type: "text", text: "Reply yes to continue." }],
    });
    send({ type: "turnEnd", turnId: "t", stopReason: "endTurn" });
    const t = state.turns.find((x) => x.id === "t");
    return {
      row: t.rows.find((r) => r.id === "c"),
      presentation: turnPresentation(t),
    };
  };
  const ask = run(
    "A test session with internet access needs the user's confirmation. Show the user the plan.",
  );
  expect(ask.row.awaitsUser).toBe(true);
  expect(ask.presentation.kind).toBe("waiting");
  const bad = run("TypeError: x is not a function");
  expect(bad.row.awaitsUser).toBeUndefined();
  expect(bad.presentation.kind).not.toBe("waiting");
});
