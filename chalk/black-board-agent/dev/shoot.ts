// Screenshots of the board in dev mode, for checking drawing by eye.
//   bun dev/shoot.ts <outDir> [sample | file.ops ...]
// Each sample: "Instant" (final frame) plus frames mid-"Draw" (the motion).
// A .ops file (op lines, e.g. saved by dev/bench.ts) is drawn the same way.
import { launchChrome } from "@agency/chalk/dev/chrome";

const out = process.argv[2] ?? "dev/shots";
const samples = process.argv.slice(3).length
  ? process.argv.slice(3)
  : ["circle", "hello world", "smiley", "house", "apple"];
const page = await (await launchChrome()).newPage({
  viewport: { width: 1280, height: 720 },
});
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(`file://${process.cwd()}/dist/board.dev.html`);
const click = (text: string) =>
  page.locator("#dev button", { hasText: new RegExp(`^${text}$`) }).click();
for (const s of samples) {
  const isFile = s.endsWith(".ops");
  const slug = (
    isFile ? (s.split("/").pop() ?? s).replace(/\.ops$/, "") : s
  ).replace(/\s+/g, "-");
  if (isFile) await page.locator("#dev-text").fill(await Bun.file(s).text());
  else await click(s);
  await click("Clear");
  await click("Draw");
  for (const ms of [250, 700]) {
    await page.waitForTimeout(ms === 250 ? 250 : 450);
    await page.keyboard.press("`");
    await page.screenshot({ path: `${out}/${slug}-mid${ms}.png` });
    await page.keyboard.press("`");
  }
  await click("Clear");
  await click("Instant");
  await page.keyboard.press("`");
  await page.screenshot({ path: `${out}/${slug}-final.png` });
  await page.keyboard.press("`");
}
console.log(errors.length ? `errors:\n${errors.join("\n")}` : "no page errors");
process.exit(0);
