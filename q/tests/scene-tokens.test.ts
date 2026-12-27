// The scene's CSS keeps one gutter, one component padding, a small size scale and themed diff colors.
import { expect, test } from "bun:test";

const read = (p: string) => Bun.file(new URL(p, import.meta.url)).text();
const template = await read("../scene/terminal.template");
const css = template;

test("one outer gutter at every width, used by the pinned controls", () => {
  expect(template.match(/--pad:[^;]+;/g)).toEqual(["--pad:20px;"]);
  expect(template).toMatch(
    /\.fork-dock\{position:fixed;top:var\(--pad\);right:var\(--edge\)/,
  );
  // The fading band sits under the controls (z-index 9 < 10) and lets clicks through.
  expect(template).toMatch(
    /body::before\{[^}]*pointer-events:none;z-index:9\}/,
  );
  expect(template).toMatch(/main\{padding:var\(--band\)/);
});

test("text is never smaller than 11px and sizes come from the three font tokens", () => {
  // The Agency tokens are exactly Agency's measurements and appear only in the test window's body.
  expect(
    template.match(
      /--ag-fs:[^;]+;--ag-lh:[^;]+;--ag-lh-s:[^;]+;--ag-r:[^;]+;--ag-r-s:[^;]+;/g,
    ),
  ).toEqual([
    "--ag-fs:14px;--ag-lh:20px;--ag-lh-s:16px;--ag-r:16px;--ag-r-s:8px;",
  ]);
  for (const m of template.matchAll(
    /([^{}]+)\{[^{}]*var\(--ag-(?:fs|lh|lh-s|r|r-s)\)/g,
  ))
    expect(m[1].trim(), m[1]).toMatch(/fw-/);
  const sizes = [...css.matchAll(/font-size:([^;}]+)/g)].map((m) => m[1]);
  expect(sizes.length).toBeGreaterThan(20);
  // One documented exception, --fs-input: see the next test.
  // --ag-fs is the input text of the test window, copied from Agency's own input bar (--ag-* tokens, used only under .fw-stage).
  for (const s of sizes)
    expect(
      [
        "var(--fs-s)",
        "var(--fs-m)",
        "var(--fs-l)",
        "var(--fs-input)",
        "var(--ag-fs)",
      ],
      s,
    ).toContain(s);
  const px = Number(/--fs-s:(\d+)px/.exec(template)![1]);
  expect(px).toBeGreaterThanOrEqual(11);
});

test("diff colors and radii are tokens, and the diff-add color has a dark override", () => {
  expect(css).not.toMatch(/#277045.*#277045/s);
  expect(template).not.toContain("#ad3b35");
  expect(template).toMatch(/:root\[data-scheme=dark\]\{--add:/);
  const radii = new Set(
    [...css.matchAll(/border-radius:([^;}]+)/g)]
      .map((m) => m[1])
      .filter((r) => r !== "50%"),
  );
  for (const r of radii)
    expect(
      [
        "var(--r)",
        "var(--r-lg)",
        "var(--r-pill)",
        "var(--ag-r)",
        "var(--ag-r-s)",
      ],
      r,
    ).toContain(r);
});

// iOS zooms the page when an input under 16px takes focus. --fs-l shrinks to 15px on phones, so form inputs get their own token, and only on coarse pointers.
test("--fs-input is 16px and is used only for form inputs inside the coarse-pointer media query", () => {
  expect(template.match(/--fs-input:[^;]+;/g)).toEqual(["--fs-input:16px;"]);
  const start = template.indexOf("@media(pointer:coarse){");
  expect(start).toBeGreaterThan(-1);
  const block = template.slice(start, template.indexOf("\n}\n", start));
  const uses = [
    ...css.matchAll(/([^{}]+)\{[^{}]*font-size:var\(--fs-input\)/g),
  ].map((m) => m[1].trim());
  expect(uses).toEqual([".fw-input"]);
  expect(block).toMatch(/\.fw-input\{[^}]*font-size:var\(--fs-input\)\}/);
  expect(template.match(/var\(--fs-input\)/g)?.length).toBe(1);
});

// Type rules: two weights (regular and one strong), one line height (plus 1 for icon boxes), and muted text is never dimmed further.
test("font weights come from one token, and the only line heights are --lh and 1 (icon boxes)", () => {
  expect(template.match(/--fw-strong:[^;]+;/g)).toEqual(["--fw-strong:600;"]);
  const weights = [...css.matchAll(/font-weight:([^;}]+)/g)].map((m) => m[1]);
  expect(weights.length).toBeGreaterThan(10);
  for (const w of weights) expect(["var(--fw-strong)", "400"], w).toContain(w);
  const heights = [...css.matchAll(/line-height:([^;}]+)/g)].map((m) => m[1]);
  for (const h of heights)
    expect(
      ["var(--lh)", "1", "var(--ag-lh)", "var(--ag-lh-s)", "var(--ag-lh-m)"],
      h,
    ).toContain(h); // --ag-lh-m: Agency's chat message line (24px, Dec 4, 2026)
  // Shorthand `font:` declarations name the size and line height only through tokens.
  for (const f of css.matchAll(/[;{\s]font:([^;}]+)/g))
    if (f[1] !== "inherit")
      expect(f[1], f[1]).toMatch(/var\(--fs-[sml]\)\/var\(--lh\)/);
});

test("muted text is not dimmed below 4.5:1: no opacity on the line numbers, and headings that share one size step by space", () => {
  const rule = (sel: string) =>
    template.slice(
      template.indexOf(sel + "{"),
      template.indexOf("}", template.indexOf(sel + "{")) + 1,
    );
  expect(rule(".diff-number")).not.toMatch(/opacity/);
  expect(rule(".markdown h1,.markdown h2")).toMatch(
    /margin-top:calc\(2 \* var\(--pad\)\)/,
  );
  expect(template).toMatch(/\.markdown p,\.markdown li\{text-wrap:pretty\}/);
  expect(template).toMatch(/\.markdown h1,[^{]*h6\{[^}]*text-wrap:balance/);
});

test("table headers set their weight explicitly (the browser's default for th is bold, a third weight)", () => {
  expect(template).toMatch(/\.markdown th\{[^}]*font-weight:400\}/);
});

test("receipt separators trail their item, so a wrapped line never begins with a stray dot", () => {
  expect(template).toMatch(
    /\.receipt>span:not\(:first-child\):not\(:last-child\)::after\{content:"·"/,
  );
  expect(template).not.toMatch(/\.receipt>span\+span:before/);
});
