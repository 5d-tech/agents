// Checks live control in a real browser (dev mode): during a long drawing,
// "faster" shortens what's left, "stop" freezes the cursor, "resume" carries on.
//   bun dev/live-check.ts
import { launchChrome } from "@agency/chalk/dev/chrome";

const browser = await launchChrome();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`file://${process.cwd()}/dist/board.dev.html`);
const LONG =
  '<text id="l1" x="100" y="300" font-size="80">The quick brown fox jumps</text>\n<text id="l2" x="100" y="500" font-size="80">over the lazy dog again</text>';
const click = (t: string) =>
  page.locator("#dev button", { hasText: new RegExp(`^${t}$`) }).click();
const busy = () => page.evaluate(() => window.__animator?.busy ?? false);
const command = async (c: string) => {
  await page.locator("#dev-cmd").fill(c);
  await page.locator("#dev-cmd").press("Enter");
};
const cursorAt = () =>
  page.evaluate(() => document.getElementById("cursor")?.style.transform ?? "");

async function drawTime(midCommand?: string): Promise<number> {
  await click("Clear");
  await page.locator("#dev-text").fill(LONG);
  const t0 = Date.now();
  await click("Draw");
  if (midCommand) {
    await page.waitForTimeout(800);
    await command(midCommand);
  }
  while (await busy()) await page.waitForTimeout(20);
  return Date.now() - t0;
}

const normal = await drawTime();
const faster = await drawTime("faster");
await command("normal speed");
const textFast = await drawTime("text fast");
await command("normal speed");
const figuresSlow = await drawTime("shapes slower"); // text only: should not change
await command("normal speed");
console.log(
  `normal ${normal} ms · "faster" at 0.8 s ${faster} ms · "text fast" ${textFast} ms · "shapes slower" ${figuresSlow} ms`,
);

// Pause freezes the cursor mid-drawing; resume finishes it.
await click("Clear");
await page.locator("#dev-text").fill(LONG);
await click("Draw");
await page.waitForTimeout(700);
await command("stop");
await page.waitForTimeout(100);
const a = await cursorAt();
await page.waitForTimeout(600);
const b = await cursorAt();
await page.screenshot({ path: "dev/shots/live-paused.png" });
await command("resume");
const t1 = Date.now();
while (await busy()) await page.waitForTimeout(20);
console.log(
  `paused cursor still: ${a === b} · resumed and finished in ${Date.now() - t1} ms`,
);

// The info button lists the instant commands.
await page.keyboard.press("`");
await page.locator("#info").click();
await page.screenshot({ path: "dev/shots/info-panel.png" });
console.log(errors.length ? `errors:\n${errors.join("\n")}` : "no page errors");
await browser.close();
process.exit(0);
