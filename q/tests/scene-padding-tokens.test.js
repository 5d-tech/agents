// The scene's raw padding values became the two padding tokens (--pad, --pad-s), and the capture line no longer clamps to three lines (the list scrolls and fades instead).
import { expect, test } from "bun:test";

const template = await Bun.file(
  new URL("../scene/terminal.template", import.meta.url),
).text();
const rule = (selector) => {
  const at = template.indexOf(selector + "{");
  expect(at).toBeGreaterThanOrEqual(0);
  return template.slice(at, template.indexOf("}", at) + 1);
};

test("the turn gap, review, prompt, totals, list-item and capture paddings use --pad and --pad-s, not raw pixels", () => {
  expect(rule(".turn")).toContain("padding-bottom:var(--pad)");
  expect(rule(".turn+.turn")).toContain("padding-top:var(--pad)");
  expect(rule(".fork-review-next")).toContain(
    "padding-top:var(--pad);margin:var(--pad) 0 0",
  );
  expect(rule(".fork-test-prompt")).toContain("padding:var(--pad) 0");
  expect(rule(".fork-test-totals")).toContain("padding-top:var(--pad)");
  expect(template).toContain(".markdown li{padding-left:var(--pad-s);");
  expect(rule(".fork-test-capture")).toContain(
    "padding:var(--pad-s) 0 var(--pad-s) var(--nest)",
  );
  for (const sel of [
    ".turn",
    ".turn+.turn",
    ".fork-review-next",
    ".fork-test-prompt",
    ".fork-test-totals",
  ])
    expect(rule(sel)).not.toMatch(/(padding[^;}]*|margin[^;}]*)\b(28|12)px/);
  expect(template).not.toContain("padding-left:3px");
  expect(rule(".fork-test-capture")).not.toMatch(/padding:6px/);
});

test("two tokens, not one: the small padding (--pad-s) and the large one (--pad) are both used by these rules", () => {
  expect(template).toContain(".markdown li{padding-left:var(--pad-s);");
  expect(rule(".turn")).toContain("--pad)");
  expect(rule(".turn")).not.toContain("--pad-s");
  expect(template).toContain("--pad:20px;--pad-s:4px;");
});

test("the captured-line code is not line-clamped: the list already scrolls and fades", () => {
  expect(template).not.toContain("-webkit-line-clamp");
  expect(rule(".fork-test-capture code")).not.toContain("-webkit-box");
  expect(rule(".fork-test-capture code")).toContain("white-space:pre-wrap");
  expect(rule(".fork-test-capture-list")).toContain("overflow:auto");
});
