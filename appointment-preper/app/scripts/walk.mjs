// Dev helper: click through the whole flow against the dev stub, screenshot each screen.
// usage: [CHROME_PATH=...] node scripts/walk.mjs <baseUrl> <outDir> [width]
import { chromium } from "playwright-core";

const [base, out, width = "900"] = process.argv.slice(2);
const browser = await chromium.launch({
  // CHROME_PATH picks the browser; the default is Chrome on macOS.
  executablePath:
    process.env.CHROME_PATH ??
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
const page = await browser.newPage({
  viewport: { width: +width, height: 1300 },
});
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
let n = 0;
const shot = async (name) =>
  page.screenshot({
    path: `${out}/${String(++n).padStart(2, "0")}-${name}.png`,
    fullPage: true,
  });
const click = (name) =>
  page.getByRole("button", { name, exact: true }).first().click();
const waitIdle = () =>
  page.waitForFunction(() => !document.querySelector(".guide__dots"), null, {
    timeout: 5000,
  });

await page.goto(base);
await page.waitForTimeout(500);
await shot("welcome");
await click("Let's start");
await waitIdle();
await click("New problem");
await page
  .getByLabel("Who are you seeing?")
  .fill("Dr. Patel, my family doctor");
await page.getByLabel("What day?").fill("Tuesday, Oct 14");
await page
  .getByLabel("What's the main reason for the visit?")
  .fill("headaches");
await shot("visit");
await click("Next");
await waitIdle();
await shot("symptom-1");
await page.getByLabel("Give it a short name").fill("Headache behind left eye");
await page.getByLabel(/How does it feel/).fill("throbbing, like a heartbeat");
await click("Next");
// Click the drawn area, as a person does; the label toggles its checkbox.
await page.locator('label[title="Head"] .bodymap__layer > *').click();
if (!(await page.getByRole("checkbox", { name: "Head" }).isChecked()))
  errors.push("clicking the head did not check it");
await shot("symptom-2");
await click("Next");
await page.getByLabel("When did it start?").fill("about 3 weeks ago");
await click("Next");
await page.getByRole("button", { name: /^6/ }).click();
await shot("symptom-4");
await click("Save this");
await shot("symptoms-overview");
await click("That's everything");
await waitIdle();
await page.locator(".rows__row input").first().fill("Lisinopril");
await shot("meds");
await click("Next");
await waitIdle();
await shot("questions");
await click("Next");
await waitIdle();
await page.locator(".checkcard").first().click();
await shot("prep");
await click("Show my summary");
await waitIdle();
await shot("summary");
await page.evaluate(() => window.__dev.urgent());
await page.waitForTimeout(200);
await page.screenshot({
  path: `${out}/${String(++n).padStart(2, "0")}-urgent.png`,
});
console.log(errors.length ? errors.join("\n") : "no errors");
await browser.close();
