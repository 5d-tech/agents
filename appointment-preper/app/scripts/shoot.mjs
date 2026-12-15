// Dev helper: screenshot a page of the dev server with system Chrome.
// usage: [CHROME_PATH=...] node scripts/shoot.mjs <url> <outPrefix> [width] [sliceHeight] [script.js]

import { chromium } from "playwright-core";

const [url, out, width = "900", slice = "1400", script] = process.argv.slice(2);
const browser = await chromium.launch({
  // CHROME_PATH picks the browser; the default is Chrome on macOS.
  executablePath:
    process.env.CHROME_PATH ??
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
const page = await browser.newPage({
  viewport: { width: +width, height: +slice },
});
page.on(
  "console",
  (m) => m.type() === "error" && console.log("console:", m.text()),
);
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto(url);
await page.waitForTimeout(600);
if (script) {
  const steps = (await import(new URL(`file://${process.cwd()}/${script}`)))
    .default;
  await steps(page);
}
const h = await page.evaluate(() => document.documentElement.scrollHeight);
const n = Math.min(Math.ceil(h / +slice), 8);
for (let i = 0; i < n; i++) {
  await page.screenshot({
    path: `${out}-${i}.png`,
    clip: {
      x: 0,
      y: i * +slice,
      width: +width,
      height: Math.min(+slice, h - i * +slice),
    },
    fullPage: true,
  });
}
console.log(`height ${h}, ${n} slices`);
await browser.close();
