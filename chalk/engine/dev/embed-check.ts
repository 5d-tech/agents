// Checks the board component in a real browser, on the demo pages, against
// the built chalk.js (run `bun run build` first):
//   bun dev/embed-check.ts [outDir]
// Prints one line per check and saves a screenshot of each state to outDir.
import type { Page } from "playwright-core";
import type { ChalkData, SceneEventLike } from "../src/embed/attach.ts";
import { launchChrome } from "./chrome.ts";

type Payload = SceneEventLike["payload"];

const out = process.argv[2] ?? "dev/shots";
const demo = (name: string) => `file://${process.cwd()}/dev/demo/${name}.html`;
const HOUSE = [
  '<rect id="house" x="550" y="420" width="500" height="350"/>',
  '<polygon id="house.roof" points="510,420 800,220 1090,420" stroke="red"/>',
  '<rect id="house.door" x="745" y="620" width="110" height="150" stroke="yellow"/>',
  '<circle id="sun" cx="1350" cy="160" r="70" stroke="yellow" fill="yellow"/>',
].join("\n");
const SMILE = [
  '<circle id="face" cx="800" cy="450" r="220" stroke="yellow"/>',
  '<circle id="face.eyel" cx="720" cy="390" r="14" fill="white"/>',
  '<circle id="face.eyer" cx="880" cy="390" r="14" fill="white"/>',
  '<path id="face.mouth" d="M 680 500 Q 800 610 920 500"/>',
].join("\n");
const LONG =
  '<text id="l1" x="100" y="300" font-size="80">The quick brown fox jumps</text>\n<text id="l2" x="100" y="500" font-size="80">over the lazy dog again</text>';

const browser = await launchChrome();
const errors: string[] = [];
let failed = 0;
const check = (what: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` (${detail})` : ""}`);
};

async function open(name: string, width = 1280, height = 800): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("pageerror", (e) => errors.push(`${name}: ${e}`));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(demo(name));
  return page;
}

const emit = (
  page: Page,
  payload: Payload,
  replay = false,
  commandId?: string,
) =>
  // As JSON text: the page parses it back (a typed JSON argument is too deep
  // for Playwright's types).
  page.evaluate(
    (a) => window.__emit(JSON.parse(a.json), a.replay, a.commandId),
    { json: JSON.stringify(payload), replay, commandId: commandId ?? "" },
  );
const chalk = (svg: string, extra: ChalkData = {}): Payload => ({
  type: "custom",
  name: "chalk",
  data: { svg, ...extra },
});
const prompt = (text: string): Payload => ({
  type: "echoCommand",
  command: { type: "prompt", content: [{ type: "text", text }] },
});
const view = (page: Page) => page.evaluate(() => window.Chalk.view);
const idle = (page: Page) => page.evaluate(() => window.Chalk.board.idle());
/** Chalk pixels on the board's canvas (anything brighter than the board). */
const ink = (page: Page) =>
  page.evaluate(() => {
    // In the overlay the board is inside the overlay's shadow root.
    const canvas = window.Chalk.board.host.shadowRoot?.querySelector("canvas");
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !canvas.width) return 0;
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4)
      if ((px[i] ?? 0) + (px[i + 1] ?? 0) + (px[i + 2] ?? 0) > 120) n++;
    return n;
  });
const box = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const r = document.querySelector(s)?.getBoundingClientRect();
    return r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : "";
  }, sel);
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${out}/${name}.png` });
const button = (page: Page, label: string) =>
  page.locator(`chalk-overlay button[aria-label="${label}"]`);

// 1. The overlay over a busy form.
{
  const page = await open("form");
  const formBefore = await box(page, "#form");
  check("closed until a drawing arrives", (await view(page)).open === false);

  await emit(page, chalk(HOUSE, { open: "small" }), true);
  let v = await view(page);
  check(
    "replay opens it where the agent left it",
    v.open && v.size === "small",
  );
  check(
    "replay draws at once",
    (await ink(page)) > 500,
    `${await ink(page)} px`,
  );
  await shot(page, "1-replay-small");

  await emit(page, { type: "turnStart" });
  await emit(page, chalk(SMILE, { open: "large" }));
  await page.waitForTimeout(400);
  const mid = await page.evaluate(() => window.Chalk.board.busy);
  check("a live drawing animates", mid);
  await shot(page, "2-live-large-mid");
  await idle(page);
  await shot(page, "3-live-large-done");
  check(
    "a redraw by id replaces, new ids add",
    (await page.evaluate(() => window.Chalk.board.ids().join(" "))) ===
      "house house.roof house.door sun face face.eyel face.eyer face.mouth",
  );

  await button(page, "Full-page board").click();
  v = await view(page);
  check("the person can make it full", v.open && v.size === "full");
  await shot(page, "4-full");

  await page.locator("#name").focus();
  await button(page, "Small board").click();
  check("and small again", (await view(page)).size === "small");
  await page.keyboard.press("Escape");
  v = await view(page);
  check("Escape closes it from inside", !v.open);
  check(
    "focus goes back to the form",
    (await page.evaluate(() => document.activeElement?.id)) === "name",
  );
  check(
    "the form's layout is untouched",
    (await box(page, "#form")) === formBefore,
  );
  await page.locator("#where").fill("Lower back, left side, and the hip");
  check(
    "the form still takes input",
    (await page.inputValue("#where")).endsWith("hip"),
  );

  await emit(
    page,
    chalk('<circle id="dot" cx="800" cy="450" r="40" stroke="green"/>'),
  );
  v = await view(page);
  check(
    "the next drawing reopens it at its last size",
    v.open && v.size === "small",
  );
  await idle(page);

  await emit(page, chalk(LONG));
  await page.waitForTimeout(300);
  await emit(page, prompt("stop"));
  check(
    "'stop' in the chat pauses the pen",
    await page.evaluate(() => window.Chalk.board.paused),
  );
  await emit(page, prompt("resume"));
  check(
    "'resume' carries on",
    !(await page.evaluate(() => window.Chalk.board.paused)),
  );
  await emit(page, prompt("faster"));
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(200);
  await shot(page, "5-resized-mid-stroke");
  await idle(page);
  check(
    "resizing mid-stroke keeps drawing to the end",
    (await ink(page)) > 500,
  );

  await emit(page, chalk("", { open: "closed" }));
  check("the agent can put it away", !(await view(page)).open);
  await emit(page, chalk("", { open: "small", at: "left" }));
  await shot(page, "6-small-left");
  await emit(page, chalk('<erase id="face"/>'), false, "c1");
  check(
    "a scene's own send named chalk draws nothing",
    await page.evaluate(() => window.Chalk.board.ids().includes("face")),
  );
  await page.close();
}

// 2. A narrow screen: small is a strip along the bottom.
{
  const page = await open("form", 390, 800);
  await emit(page, chalk(HOUSE), true);
  await shot(page, "7-narrow-small");
  const frame = await page.evaluate(() => {
    const f = document
      .querySelector("chalk-overlay")
      ?.shadowRoot?.querySelector(".frame")
      ?.getBoundingClientRect();
    const w = document.documentElement.clientWidth;
    return f ? [f.left, w - f.right].map(Math.round) : [];
  });
  check(
    "narrow: the strip spans the width",
    frame[0] === 8 && frame[1] === 8,
    frame.join(","),
  );
  await page.close();
}

// 3. A board in the scene's own layout, mounted late like a framework would.
{
  const page = await open("panel");
  await emit(page, chalk(HOUSE), true);
  await page.evaluate(() => window.__mountLater(50));
  await page.waitForTimeout(150);
  const v = await view(page);
  check(
    "mounted late, it still has the replayed drawing",
    v.mounted && (await ink(page)) > 500,
  );
  check(
    "the overlay's element doesn't change a grid body's layout",
    (await box(page, "#panel")).endsWith(",800"),
    await box(page, "#panel"),
  );
  check(
    "mounted, the overlay stays closed",
    !(await page.evaluate(() =>
      document
        .querySelector("chalk-overlay")
        ?.shadowRoot?.querySelector(".layer:not([hidden])"),
    )),
  );
  await shot(page, "8-panel");
  await page.evaluate(() => {
    window.Chalk.unmount();
    const panel = document.getElementById("panel");
    if (panel) window.Chalk.mount(panel);
  });
  await page.waitForTimeout(100);
  check(
    "unmount and mount again (a re-render) keeps the drawing",
    (await ink(page)) > 500,
  );
  await emit(page, chalk(SMILE, { open: "full" }));
  check("mounted, the agent's open is ignored", (await view(page)).mounted);
  await idle(page);
  await shot(page, "9-panel-live");
  await page.close();
}

// 4. A clear surface: marks over the page itself, pinned to its elements.
{
  /** The box of the ink on the canvas, in CSS px: [x0, y0, x1, y1]. */
  const inkBox = (page: Page) =>
    page.evaluate(() => {
      const canvas =
        window.Chalk.board.host.shadowRoot?.querySelector("canvas");
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx || !canvas.width) return [];
      const { width: w, height: h } = canvas;
      const px = ctx.getImageData(0, 0, w, h).data;
      let [x0, y0, x1, y1] = [w, h, -1, -1];
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if ((px[(y * w + x) * 4 + 3] ?? 0) > 100) {
            x0 = Math.min(x0, x);
            y0 = Math.min(y0, y);
            x1 = Math.max(x1, x);
            y1 = Math.max(y1, y);
          }
      const k = window.devicePixelRatio || 1;
      return x1 < 0 ? [] : [x0, y0, x1, y1].map((v) => Math.round(v / k));
    });
  const rect = (page: Page, sel: string) =>
    page.evaluate((s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r ? [r.left, r.top, r.right, r.bottom].map(Math.round) : [];
    }, sel);
  const around = (ink: number[], r: number[]) =>
    ink.length === 4 &&
    r.length === 4 &&
    (ink[0] ?? 0) < (r[0] ?? 0) &&
    (ink[1] ?? 0) < (r[1] ?? 0) &&
    (ink[2] ?? 0) > (r[2] ?? 0) &&
    (ink[3] ?? 0) > (r[3] ?? 0);

  const page = await open("form", 1000, 420);
  await emit(
    page,
    chalk('<ellipse id="hl" target="#since"/>', { surface: "clear" }),
  );
  const v = await view(page);
  check("clear: open over the page", v.open && v.surface === "clear");
  await idle(page);
  await shot(page, "10-clear-loop");
  const since = await rect(page, "#since");
  const loop = await inkBox(page);
  check(
    "clear: the loop goes around its element",
    around(loop, since),
    `ink ${loop.join(",")} vs ${since.join(",")}`,
  );
  check(
    "clear: no board color under the page",
    await page
      .evaluate(() => getComputedStyle(window.Chalk.board.host).backgroundColor)
      .then((c) => c === "rgba(0, 0, 0, 0)"),
  );
  await page.locator("#name").click({ timeout: 2000 });
  await page.keyboard.type("!");
  check(
    "clear: clicks and typing reach the page under it",
    (await page.inputValue("#name")) === "Sam!",
  );

  const by = await page.evaluate(() => {
    window.scrollBy(0, 120);
    return window.scrollY;
  });
  await page.waitForTimeout(100);
  const scrolled = await inkBox(page);
  check(
    "clear: the mark moves with its element when the page scrolls",
    by > 10 &&
      around(scrolled, await rect(page, "#since")) &&
      Math.abs((loop[1] ?? 0) - (scrolled[1] ?? 0) - by) <= 2,
    `scrolled ${by}: ${loop[1]} -> ${scrolled[1]}`,
  );

  await emit(
    page,
    chalk(
      '<line id="u" target="#where" stroke="blue"/>\n<text id="n" target="#where" origin="top-right" x="-4" y="-8" font-size="20" text-anchor="end" fill="purple">say where</text>',
    ),
  );
  await idle(page);
  await shot(page, "11-clear-underline-note");
  await page.evaluate(() => document.querySelector("#since")?.remove());
  await page.waitForTimeout(100);
  check(
    "clear: a mark hides when its element leaves the page",
    !around(await inkBox(page), since),
  );
  await button(page, "Hide the marks").click();
  check("clear: the person can hide the marks", !(await view(page)).open);
  await page.close();
}

// 4b. A mark on an element under a fixed footer scrolls it into view first.
{
  const page = await open("form", 1000, 420);
  await page.evaluate(() => {
    document.body.style.paddingBottom = "500px";
    const bar = document.createElement("footer");
    bar.style.cssText =
      "position:fixed;left:0;right:0;bottom:0;height:160px;background:#333";
    document.body.append(bar);
  });
  const covered = () =>
    page.evaluate(() => {
      const r = document.querySelector("#since")?.getBoundingClientRect();
      if (!r) return true;
      const top = document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2,
      );
      return top?.id !== "since";
    });
  check("reveal: the field starts under the footer", await covered());
  await emit(
    page,
    chalk('<rect id="hl" target="#since"/>', { surface: "clear" }),
  );
  await page.waitForTimeout(900);
  await idle(page);
  check("reveal: marking it scrolls it into view", !(await covered()));
  await shot(page, "10b-clear-revealed");
  await page.close();
}

// 5. Replay on a clear surface comes before the app renders.
{
  const page = await open("form");
  await emit(
    page,
    chalk('<rect id="late" target="#late" stroke="green"/>', {
      surface: "clear",
    }),
    true,
  );
  check(
    "clear: nothing drawn while its element isn't there",
    (await ink(page)) === 0,
  );
  await page.evaluate(() => {
    const b = document.createElement("button");
    b.id = "late";
    b.textContent = "Rendered later";
    document.querySelector("main")?.append(b);
  });
  await page.waitForTimeout(100);
  check(
    "clear: a replayed mark is drawn at once when its element shows up",
    (await ink(page)) > 100 &&
      !(await page.evaluate(() => window.Chalk.board.busy)),
  );
  await shot(page, "12-clear-replayed-late");

  await emit(
    page,
    chalk(`<clear/>\n${HOUSE}`, { surface: "green", open: "large" }),
  );
  await idle(page);
  check(
    "a green board",
    (await view(page)).surface === "green" &&
      (await page.evaluate(
        () => getComputedStyle(window.Chalk.board.host).backgroundColor,
      )) === "rgb(43, 69, 54)",
  );
  await shot(page, "13-green");
  await emit(page, chalk("", { surface: "white" }));
  await shot(page, "14-white");
  check(
    "a white board keeps the drawing, in marker",
    (await page.evaluate(() => window.Chalk.board.ids().length)) === 4,
  );
  await page.close();
}

await browser.close();
console.log(
  errors.length ? `page errors:\n${errors.join("\n")}` : "no page errors",
);
process.exit(failed || errors.length ? 1 : 0);

declare global {
  interface Window {
    __emit(payload: Payload, replay?: boolean, commandId?: string): void;
    __mountLater(ms: number): void;
  }
}
