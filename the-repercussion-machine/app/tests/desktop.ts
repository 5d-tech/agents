// Guards the desktop layout. It takes the same desktop frames every run (a
// fixed clock, seeded randomness, animations finished) and compares them
// with frames taken earlier, byte for byte, with a record of each element's
// box and style to say what moved.
//
//   pnpm build && bun tests/desktop.ts --write DIR   # record, e.g. on main
//   pnpm build && bun tests/desktop.ts DIR           # compare with DIR
//
// The frames depend on the machine's fonts and Chrome, so DIR stays local
// (../docs/ is ignored). Needs Google Chrome installed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Frame, type Page } from "playwright-core";
import { CHROME, serveHost } from "./host.ts";

const write = process.argv.includes("--write");
const dir = process.argv.filter((a) => !a.startsWith("--")).at(2);
if (!dir) {
  console.error("usage: bun tests/desktop.ts [--write] DIR");
  process.exit(2);
}

// Replay only: a red book, the report on the lore shelf, and one line. No
// live cue runs, so nothing moves on its own.
const HOST_SCRIPT = `
const IRON = { shelf: "repercussion", book: 1, title: "The Iron League",
  pages: [{ title: "The Iron League", body: "Seven mining towns hold the only iron." },
    { title: "The River Toll", body: "Every barge that passes Kessel Ford pays a tenth." }] };
const REPORT = { shelf: "lore", book: 1, title: "Cohesion Report",
  pages: [{ title: "Verdict", body: "**Strained.** The iron cannot serve both masters: $$\\\\frac{a}{b}$$" }] };
frame.addEventListener("load", () => {
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = ({ data: m }) => {
    log.push(m);
    if (m.type === "ready") {
      post({ type: "init", sceneId: "s1", initialState: null });
      custom("study.shelf", { shelf: "repercussion", books: [{ book: 1, title: IRON.title }] }, true);
      custom("study.book", IRON, true);
      custom("study.shelf", { shelf: "lore", books: [{ book: 1, title: REPORT.title }] }, true);
      custom("study.book", REPORT, true);
      post({ type: "event", replay: true, event: { sequence: ++seq, commandId: "c1",
        payload: { type: "echoCommand", command: { type: "custom", sceneId: "s1", name: "chat.ask", data: { text: "What if the iron runs out?" } } } } });
      cues([{ expression: "neutral", say: "State the addition." }], true);
      post({ type: "replayEnd" });
      status(false);
    }
  };
  frame.contentWindow.postMessage({ type: "connect", generation }, "*", [channel.port2]);
});
`;

// The same random numbers every run (mulberry32).
// `__reseed` starts the sequence again before each frame.
const SEEDED = `{
  let a = 1;
  window.__reseed = () => { a = 1; };
  Math.random = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}`;

/** Each element's box and the styles that place it, keyed by its path. */
const FINGERPRINT = `(() => {
  const keys = ["display", "position", "fontSize", "fontFamily", "lineHeight",
    "padding", "margin", "color", "backgroundColor", "boxShadow", "visibility", "opacity"];
  const out = {};
  const walk = (el, path) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    out[path] = [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10,
      Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10,
      ...keys.map((k) => cs[k])].join(" | ");
    [...el.children].forEach((c, i) => {
      const cls = typeof c.className === "string" && c.className ? "." + c.className.trim().split(/\\s+/).join(".") : "";
      walk(c, path + " > " + c.tagName.toLowerCase() + cls + ":" + i);
    });
  };
  walk(document.body, "body");
  return out;
})()`;

const VIEWPORTS = [
  { width: 1440, height: 860 },
  { width: 1280, height: 720 },
];

const browser = await chromium.launch({ executablePath: CHROME });
const host = serveHost(HOST_SCRIPT);
const failures: string[] = [];
const problems: string[] = [];

/** Moves the paused clock, so timers and frames advance the same way. */
const run = (page: Page, ms: number) => page.clock.runFor(ms);

async function capture(page: Page, frame: Frame, name: string) {
  // Long enough for every mote he gives off to have been reborn since.
  await frame.evaluate("window.__reseed()");
  await run(page, 6000);
  const png = await page.screenshot({ animations: "disabled", caret: "hide" });
  const boxes = JSON.stringify(await frame.evaluate(FINGERPRINT), null, 1);
  const base = `${dir}/${name}`;
  if (write) {
    writeFileSync(`${base}.png`, png);
    writeFileSync(`${base}.json`, boxes);
    console.log(`wrote ${name}`);
    return;
  }
  if (!existsSync(`${base}.png`)) {
    failures.push(`${name}: no baseline`);
    console.log(`FAIL ${name}: no baseline in ${dir}`);
    return;
  }
  const samePixels = readFileSync(`${base}.png`).equals(png);
  const was: Record<string, string> = JSON.parse(
    readFileSync(`${base}.json`, "utf8"),
  );
  const now: Record<string, string> = JSON.parse(boxes);
  const moved = [...new Set([...Object.keys(was), ...Object.keys(now)])]
    .filter((k) => was[k] !== now[k])
    .slice(0, 8);
  const ok = samePixels && moved.length === 0;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) {
    failures.push(name);
    writeFileSync(`${base}.actual.png`, png);
    if (!samePixels) console.log("     pixels differ");
    for (const k of moved)
      console.log(`     ${k}\n       was ${was[k]}\n       now ${now[k]}`);
  }
}

try {
  if (write) mkdirSync(dir, { recursive: true });
  for (const viewport of VIEWPORTS) {
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));
    await page.addInitScript(SEEDED);
    // Time moves only when `run` moves it.
    await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T12:00:01Z"));
    await page.goto(host.url);
    const scene = page.frameLocator("iframe");
    await scene.locator(".study-book-filled").waitFor();
    const frame = page.frames()[1];
    const at = `${viewport.width}x${viewport.height}`;

    // The first frames depend on how the load fell against the clock, so
    // the shelf is taken after a book has opened and closed.
    await run(page, 4000);
    await scene.locator(".study-book").nth(0).click();
    await capture(page, frame, `${at}-book`);
    await scene.getByRole("button", { name: "Close the book" }).click();
    await capture(page, frame, `${at}-shelf`);

    await scene
      .getByRole("button", { name: "Open the full conversation" })
      .click();
    await capture(page, frame, `${at}-chat`);
    await scene
      .getByRole("button", { name: "Shrink the conversation" })
      .click();

    // Let the scene take its new size before the swap: a resize during the
    // swap restarts the scene's loop.
    await run(page, 2000);
    await scene.locator(".app-lever").click();
    await run(page, 4000);
    await scene.locator(".study-book").nth(0).click();
    await capture(page, frame, `${at}-report`);
    await page.close();
  }
  if (problems.length) failures.push(`console errors ${problems.join("; ")}`);
} finally {
  await browser.close();
  host.stop();
}

if (failures.length) {
  console.error(`${failures.length} check(s) failed: ${failures.join(", ")}`);
  process.exit(1);
}
