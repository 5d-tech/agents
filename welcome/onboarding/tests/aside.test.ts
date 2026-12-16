// Asides in the built scene, in Chrome (onboarding/stage/aside/aside.js):
// typing while the welcome plays pauses it at once, the blob thinking while
// its answer is written, then saying it, then it goes on where it was;
// after that, only a small note. What they type is never drawn on the
// stage.
// Build first: bun scripts/build.ts welcome-push. Chrome not installed: skipped.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import type { JsonObject } from "@portal-protocol/core/v1";
import type { Browser, Page } from "playwright-core";
import {
  close,
  deliver,
  launchWithGpu,
  openScene,
  sceneHtml,
  status,
  takeSent,
} from "../../engine/harness/tests/browser.ts";
import { ASIDE, ASIDE_UNUSED } from "../aside.ts";
import { ARRIVAL, REEL } from "../parts/2-scene/lines.ts";

setDefaultTimeout(90_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the aside's scene tests");
});
afterAll(() => close(browser));

const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );
/** What the person typed, as the log echoes it to the scene. */
const typed = (page: Page, text: string) =>
  deliver(page, {
    payload: {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "t",
        content: [{ type: "text", text }],
      },
    },
    sender: { kind: "user" },
  });
const hockey = (page: Page) => page.evaluate(() => window.Hockey.state);
const aside = (page: Page) =>
  page.evaluate(() => ({
    playing: window.Aside.playing,
    note: window.Aside.note,
    held: window.E?.held() ?? false,
    shown: window.Pr.shown,
  }));
async function until<T>(
  read: () => Promise<T>,
  ok: (v: T) => boolean,
  ms = 8000,
) {
  const t0 = Date.now();
  for (;;) {
    const v = await read();
    if (ok(v)) return v;
    if (Date.now() - t0 > ms)
      throw new Error(`timed out at ${JSON.stringify(v)}`);
    await Bun.sleep(40);
  }
}

/** The world open, the blob out in it. */
async function stage(page: Page) {
  await status(page, false);
  await ops(page, [
    { op: "world", open: true },
    { op: "presence", x: 0.5, y: 0.5, d: 1.5, size: 150, show: true },
  ]);
}

test("in the rally, the aside stops it where it is while the blob says it, then it plays on", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await stage(page);
    await ops(page, [{ op: "hockey", speed: 0.55, faster: 1.22, top: 2.8 }]);
    await until(
      () => hockey(page),
      (s) => s?.phase === "ready",
      6000,
    );
    const b = await page.evaluate(() => ({ x: window.Pr.sx, y: window.Pr.sy }));
    await page.mouse.move(40, 780);
    await page.mouse.click(b.x, b.y);
    await page.mouse.move(40, 780);
    await until(
      () => hockey(page),
      (s) => s?.phase === "play",
      2000,
    );
    await Bun.sleep(150);
    await ops(page, [{ op: "aside", text: ASIDE.first }]);
    await Bun.sleep(120);
    expect(await aside(page)).toMatchObject({ playing: true, held: true });
    // (each word is its own span, set free beside the blob)
    expect(
      (await page.locator(".mline").last().innerText()).replace(/\s+/g, " "),
    ).toBe(ASIDE.first);
    const a = await hockey(page);
    await Bun.sleep(700);
    const b2 = await hockey(page);
    expect(b2?.u).toBe(a?.u ?? -1);
    expect(b2?.v).toBe(a?.v ?? -1);
    // Then it goes on from there.
    await until(
      () => aside(page),
      (s) => !s.playing && !s.held,
      8000,
    );
    await Bun.sleep(300);
    const c = await hockey(page);
    expect(c?.phase === "over" || c?.u !== b2?.u || c?.v !== b2?.v).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("the aside holds the queue and every wait: what came before it plays on after, its timing intact", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await stage(page);
    // A paced wait, running when the aside comes.
    const sleeping = page.evaluate(async () => {
      const t0 = performance.now();
      await window.E?.sleep(400);
      return performance.now() - t0;
    });
    // Queued ops: a wait, then a change the test can see.
    await ops(page, [
      { op: "wait", s: 0.3 },
      { op: "listen", on: true },
    ]);
    await ops(page, [{ op: "aside", text: ASIDE.first }]);
    await Bun.sleep(900);
    expect(await page.evaluate(() => window.E?.listening)).toBe(false);
    await until(
      () => aside(page),
      (s) => !s.playing,
      8000,
    );
    await until(
      () => page.evaluate(() => window.E?.listening === true),
      (on) => on,
      2000,
    );
    const slept = await sleeping;
    // 0.4 s of stage time, and the whole aside on top.
    expect(slept).toBeGreaterThan(2000);
  } finally {
    await page.close();
  }
});

test("a blob that's away comes out to say it, then goes again", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await stage(page);
    await ops(page, [{ op: "presence", show: false, fade: 0 }]);
    await until(
      () => aside(page),
      (s) => !s.shown,
      2000,
    );
    await ops(page, [{ op: "aside", text: ASIDE.first }]);
    await until(
      () => aside(page),
      (s) => s.playing && s.shown,
      2000,
    );
    await until(
      () => aside(page),
      (s) => !s.playing,
      8000,
    );
    expect((await aside(page)).shown).toBe(false);
  } finally {
    await page.close();
  }
});

test("what they type is never drawn on the stage; the note shows, small, and a replayed aside plays nothing", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await stage(page);
    await typed(page, "zxqv what is this");
    await Bun.sleep(400);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain(
      "zxqv",
    );
    await ops(page, [{ op: "aside.note", text: ASIDE.note }]);
    await until(
      () => aside(page),
      (s) => s.note === ASIDE.note,
      2000,
    );
    const box = await page.locator(".aside-note").boundingBox();
    // Small, at the bottom.
    expect(box?.height ?? 99).toBeLessThan(40);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(800 - 40);
    await ops(page, [{ op: "aside", text: ASIDE.first }], true);
    await Bun.sleep(200);
    expect((await aside(page)).playing).toBe(false);
  } finally {
    await page.close();
  }
});

test("a hold pauses at once and thinks; its line, when it comes, is said, then it goes on", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await stage(page);
    await ops(page, [{ op: "aside.hold" }]);
    await until(
      () => page.evaluate(() => window.Aside.thinking),
      (t) => t,
      2000,
    );
    expect(await aside(page)).toMatchObject({ playing: true, held: true });
    expect(
      (await page.locator(".mline").last().innerText()).replace(/\s+/g, ""),
    ).toBe("…");
    // A second hold while one plays changes nothing.
    await ops(page, [{ op: "aside.hold" }]);
    const line = "Ha, right. Let's keep going.";
    await ops(page, [{ op: "aside", text: line }]);
    await Bun.sleep(150);
    expect(await page.evaluate(() => window.Aside.thinking)).toBe(false);
    expect(
      (await page.locator(".mline").last().innerText()).replace(/\s+/g, " "),
    ).toBe(line);
    expect(await aside(page)).toMatchObject({ playing: true, held: true });
    await until(
      () => aside(page),
      (s) => !s.playing && !s.held,
      8000,
    );
    expect(await page.evaluate(() => window.Aside.note)).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("a hold whose line never comes lets the welcome go on", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await stage(page);
    await ops(page, [{ op: "aside.hold" }]);
    await until(
      () => aside(page),
      (s) => s.held,
      2000,
    );
    await until(
      () => aside(page),
      (s) => !s.playing && !s.held,
      11_000,
    );
  } finally {
    await page.close();
  }
});

test("while the reel plays, nothing pauses: the reply shows as the note, and the scene says it wasn't used", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await status(page, false);
    await page.waitForFunction(() => "Reel" in window);
    await ops(page, [
      { op: "arrive", lines: ARRIVAL, skip: true },
      { op: "reel", ...REEL },
    ]);
    await page.waitForFunction(() => window.Reel.rolling, undefined, {
      timeout: 20_000,
    });
    await takeSent(page);
    await ops(page, [{ op: "aside.hold" }]);
    await Bun.sleep(150);
    expect(await aside(page)).toMatchObject({ playing: false, held: false });
    await ops(page, [
      {
        op: "aside",
        text: "Glad you like it.",
        note: ASIDE.note,
        typed: "cool",
      },
    ]);
    await until(
      () => aside(page),
      (s) => s.note === ASIDE.note,
      2000,
    );
    expect(await aside(page)).toMatchObject({ playing: false, held: false });
    await page.waitForFunction(() => window.__sent.length > 0);
    expect(await takeSent(page)).toEqual([
      { name: ASIDE_UNUSED, data: { typed: "cool" } },
    ]);
  } finally {
    await page.close();
  }
});
