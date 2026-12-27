// Text must not run into other text or controls. (The pinned Run chip these tests once covered was removed on Dec 4, 2026, at the user's request.)
import { expect, test } from "bun:test";

const rule = (css, selector) => {
  const at = css.indexOf(selector + "{");
  expect(at).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at) + 1);
};

test('the Run panel is gone: nothing mounts it and its module is removed (the user: "remove the Run panel completely")', async () => {
  expect(
    await Bun.file(
      new URL("../scene/context-inspector.js", import.meta.url),
    ).exists(),
  ).toBe(false);
  expect(terminalJs).not.toContain("mountContextInspector");
  expect(terminalJs).not.toContain("context-inspector");
});

import { runCallLabel } from "./fixtures/context-metrics.js";
import { terminalStep, withTerminal } from "./terminal-dom.js";

const template = await Bun.file(
  new URL("../scene/terminal.template", import.meta.url),
).text();
const terminalJs = await Bun.file(
  new URL("../scene/terminal.js", import.meta.url),
).text();

test("the run label says code runs and tool calls separately, so 14 runs with no provider call does not read as '0 calls'", () => {
  expect(runCallLabel(14, 0)).toBe("14 runs · 0 calls");
  expect(runCallLabel(1, 1)).toBe("1 run · 1 call");
});

test("a call header keeps its expand arrow in its own fixed slot beside the text, so a wrapping meta line never orphans it", async () => {
  await withTerminal(terminalStep(), (root) => {
    const toggle = root.querySelector(".cell-toggle");
    const children = [...toggle.children];
    expect(children).toHaveLength(3);
    expect(children[0].classList.contains("activity-icon")).toBe(true);
    expect(children[1].className).toBe("cell-head");
    expect([...children[1].children].map((node) => node.className)).toEqual([
      "cell-title",
      "cell-meta",
    ]);
    expect(children[2].className).toBe("chevron");
    expect(children[2].textContent).toBe("›");

    const doc = root.ownerDocument;
    const stylesheet = doc.createElement("style");
    const cssStart = template.indexOf("<style>") + "<style>".length;
    stylesheet.textContent = template.slice(
      cssStart,
      template.indexOf("</style>"),
    );
    doc.head.append(stylesheet);
    const styleFor = (selector) =>
      [...stylesheet.sheet.cssRules].find(
        (rule) => rule.selectorText === selector,
      ).style;

    const toggleStyle = styleFor(".cell-toggle");
    expect(toggleStyle.getPropertyValue("display")).toBe("flex");
    expect(["", "nowrap"]).toContain(toggleStyle.getPropertyValue("flex-wrap"));
    const head = styleFor(".cell-head");
    expect(head.getPropertyValue("flex")).toBe("1 1 0px");
    expect(head.getPropertyValue("min-width")).toBe("0");
    const arrow = styleFor(".chevron");
    expect(arrow.getPropertyValue("flex")).toBe("0 0 auto");
    expect(arrow.getPropertyValue("width")).toBe("16px");
    expect(arrow.getPropertyValue("height")).toBe("16px");
  });
});

test("output blocks keep their lines and scroll sideways inside themselves (like a terminal); input wraps; scroll boxes reserve room for the scrollbar and the last line", () => {
  const output = rule(template, ".result-content,.saved-preview");
  expect(output).toMatch(/white-space:pre;/);
  expect(output).toMatch(/overflow-x:auto/);
  expect(output).toMatch(/overscroll-behavior-x:contain/); // a sideways swipe in the block never scrolls the page
  expect(output).toMatch(/max-width:100%/);
  expect(rule(template, ".arguments")).toMatch(/white-space:pre-wrap/);
  const box = rule(template, ".code-content,.result-content");
  expect(box).toMatch(/scrollbar-gutter:stable/);
  expect(box).toMatch(/padding:var\(--pad-s\)/); // the shared token, equal on all four sides
  expect(box).toMatch(/white-space:pre-wrap/); // code stays wrapped; output overrides it below
});

test("a scrolling block shows a fade on each edge with more content behind it, from the shared tokens, so nothing is cut without a sign", () => {
  const blocks = rule(template, ".code-content,.result-content,.saved-preview");
  for (const edge of ["to right", "to left", "to bottom", "to top"])
    expect(
      blocks.split(`linear-gradient(${edge},var(--bg) 30%,transparent)`).length,
    ).toBe(2); // one cover per edge, hidden at the scroll end
  expect(blocks.match(/no-repeat local/g)?.length).toBe(4); // the covers move with the content
  expect(blocks.match(/no-repeat scroll/g)?.length).toBe(4); // the fades stay on the edges
  expect(blocks).toMatch(/background-color:var\(--bg\)/);
  expect(blocks).not.toMatch(/\d+px/); // sizes come from the spacing tokens, no new ones
});
