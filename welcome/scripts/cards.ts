// Renders the wall's cards (onboarding/stage/finale/cards/*.js) to a contact
// sheet, to look at them: each at a size you'd see up close, and again
// small, as the wall shows most of them.
//
//   bun scripts/cards.ts <cards module> <out.png>
//
// e.g. bun scripts/cards.ts onboarding/stage/finale/cards/science.js /tmp/s.png

import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const [mod, out] = process.argv.slice(2);
if (!mod || !out) {
  console.error("usage: bun scripts/cards.ts <cards module> <out.png>");
  process.exit(1);
}
const dir = await mkdtemp(join(tmpdir(), "cards-"));
const entry = join(dir, "entry.js");
await writeFile(
  entry,
  `import cards from ${JSON.stringify(resolve(mod))};
import { kit } from ${JSON.stringify(resolve("onboarding/stage/finale/cardkit.js"))};
window.render = (big, small) => {
  const H = Math.round(640 / 1.6);
  const errors = [];
  const grid = document.getElementById("grid");
  for (const c of cards) {
    const fig = document.createElement("figure");
    for (const [cw, cls] of [[big, "big"], [small, "small"]]) {
      const cv = document.createElement("canvas");
      cv.width = cw;
      cv.height = Math.round(cw / 1.6);
      cv.className = cls;
      const g = cv.getContext("2d");
      const s = cv.width / 640;
      g.setTransform(s, 0, 0, s, 0, 0);
      try {
        c.draw(g, kit(g, 640, H, [...c.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0));
      } catch (e) {
        errors.push(c.id + ": " + e.message);
      }
      fig.append(cv);
    }
    const cap = document.createElement("figcaption");
    cap.textContent = c.cat + " · " + c.id;
    fig.append(cap);
    grid.append(fig);
  }
  return { n: cards.length, errors };
};`,
);
const built = await Bun.build({
  entrypoints: [entry],
  target: "browser",
  format: "iife",
});
if (!built.success) {
  console.error(built.logs.join("\n"));
  process.exit(1);
}
const js = await built.outputs[0].text();
// the stage's fonts, as the scene has them
const faces: string[] = [];
for (const [d, fam] of [
  ["onboarding/stage/fonts", null],
  ["onboarding/stage/finale/fonts", null],
] as const) {
  for (const f of await readdir(d).catch(() => [] as string[])) {
    if (!f.endsWith(".woff2")) continue;
    const b64 = (await readFile(join(d, f))).toString("base64");
    const name = {
      "inter.woff2": "Inter Variable",
      "cormorant-garamond.woff2": "Cormorant Garamond",
      "cormorant-garamond-italic.woff2": "Cormorant Garamond",
      "roboto-flex.woff2": "Roboto Flex",
      "caveat.woff2": "Caveat",
      "bebas-neue.woff2": "Bebas Neue",
      "fraunces.woff2": "Fraunces",
      "fraunces-italic.woff2": "Fraunces",
    }[f];
    if (!name) continue;
    const style = f.includes("italic") ? "italic" : "normal";
    faces.push(
      `@font-face{font-family:"${name}";src:url(data:font/woff2;base64,${b64}) format("woff2");font-weight:100 1000;font-style:${style}}`,
    );
  }
  void fam;
}
const html = `<!doctype html><html><head><style>${faces.join("")}
body{margin:0;background:#111;color:#aaa;font:12px system-ui}
#grid{display:grid;grid-template-columns:repeat(3,auto);gap:14px;padding:14px;width:max-content}
figure{margin:0;display:grid;grid-template-columns:auto auto;gap:6px;align-items:end}
figcaption{grid-column:1/3}
canvas.big{width:480px;height:300px}
canvas.small{width:96px;height:60px}
</style></head><body><div id="grid"></div></body></html>`;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(js);
  await page.evaluate(() =>
    Promise.all([...document.fonts].map((f) => f.load().catch(() => null))),
  );
  const r = await page.evaluate(() =>
    (
      window as unknown as {
        render: (a: number, b: number) => { n: number; errors: string[] };
      }
    ).render(960, 96),
  );
  console.log(
    `${r.n} cards${r.errors.length ? `; errors: ${r.errors.join("; ")}` : ""}`,
  );
  await page.locator("#grid").screenshot({ path: out });
  console.log(out);
} finally {
  await browser.close();
}
