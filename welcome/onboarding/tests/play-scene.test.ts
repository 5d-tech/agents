// Playing again after the welcome (onboarding/stage/play/, and air hockey's
// and the beatmaker's free play), in the built welcome-finale stage, in
// Chrome: the talk steps aside, "Back to chat" closes the moment here and
// tells the agent, air hockey keeps a score and plays rally after rally, a
// reload brings back what was up, and the agent's words show over it.
// Build first: bun scripts/build.ts welcome-finale. Chrome not installed: skipped.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import type { JsonObject } from "@portal-protocol/core/v1";
import {
  close,
  deliver,
  launchWithGpu,
  openScene,
  sceneHtml,
  status,
  takeSent,
} from "../../engine/harness/tests/browser.ts";
import { TALK } from "../parts/2-scene/lines.ts";
import { PLAY } from "../play/play.ts";
import "./scene.ts";

setDefaultTimeout(150_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-finale");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the play-again scene tests");
});
afterAll(() => close(browser));

const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );
const says = (page: Page, text: string, replay = false) =>
  deliver(
    page,
    { payload: { type: "messageEnd", content: [{ type: "text", text }] } },
    replay,
  );
const echo = (page: Page, name: string, replay = false) =>
  deliver(
    page,
    {
      payload: {
        type: "echoCommand",
        command: { type: "custom", name, data: {} },
      },
    },
    replay,
  );

/** What the agent sends to open air hockey again (play/play.ts). */
const HOCKEY_CLOSE = [{ op: "hockey.close" }, { op: "words" }];
const openHockey = (you = 0, blob = 0): JsonObject[] => [
  { op: "play.open", moment: "hockey", back: PLAY.back, close: HOCKEY_CLOSE },
  { op: "presence", x: 0.5, y: 0.47, d: 1, size: 130, form: "blob" },
  {
    op: "hockey",
    speed: 0.55,
    faster: 1.22,
    top: 2.8,
    mood: { tone: "excited", from: 0.3, to: 0.92, hits: 8 },
    free: { input: PLAY.hockey, you, blob },
  },
];

/** A page after the welcome, the talk open; live unless `replay`. */
async function talking(replay: JsonObject[] = []) {
  if (!browser) throw new Error("no browser");
  const page = await openScene(
    browser,
    await sceneHtml(ROOT),
    1280,
    800,
    1,
    join(ROOT, "dist", "scene"),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await status(page, false, "replay");
  await ops(page, [{ op: "arrive", skip: true }], true);
  await ops(page, [{ op: "talk", ...TALK }], true);
  await echo(page, "part.talk", true);
  for (const op of replay) await ops(page, [op], true);
  await status(page, false);
  await Bun.sleep(600);
  await takeSent(page);
  return { page, errors };
}
const hockey = (page: Page) => page.evaluate(() => window.Hockey.state);
const aside = (page: Page) => page.evaluate(() => window.Talk.aside);
const sentNamed = async (page: Page, name: string) =>
  (await takeSent(page)).filter((s) => s.name === name);

test("air hockey played again: the talk steps aside, a score, rally after rally; Back closes it and tells the agent", async () => {
  if (!browser) return;
  const { page, errors } = await talking();
  try {
    await ops(page, openHockey());
    await page.waitForFunction(
      () => window.Hockey.state?.phase === "ready",
      null,
      {
        timeout: 10_000,
      },
    );
    expect(await aside(page)).toBe(true);
    expect(await page.locator(".play-back.on").count()).toBe(1);
    expect(await page.locator(".hockey-score .hs-you").innerText()).toBe("0");
    // Launched, with their mallet far to one side: a goal comes.
    const b = await page.evaluate(() => ({ x: window.Pr.sx, y: window.Pr.sy }));
    await page.mouse.click(b.x, b.y);
    const side = await page.evaluate(() => window.Field.screen(0.06, 0.95));
    await page.mouse.move(side.x, side.y, { steps: 3 });
    await page.waitForFunction(
      () => {
        const s = window.Hockey.state?.score;
        return !!s && s.you + s.blob === 1;
      },
      null,
      { timeout: 60_000 },
    );
    const goal = (await sentNamed(page, PLAY.hockey))[0]?.data;
    const score = (await hockey(page))?.score;
    expect(goal).toMatchObject({ ...score });
    // ... and the next rally: back to the middle, ready.
    await page.waitForFunction(
      () => window.Hockey.state?.phase === "ready",
      null,
      {
        timeout: 8000,
      },
    );
    expect(await page.locator(".hockey-hint:not(.out)").count()).toBe(0);
    // Reset: nil all, and the agent hears it.
    await page.locator(".hockey-score .hs-reset").click();
    expect((await hockey(page))?.score).toEqual({ you: 0, blob: 0 });
    expect((await sentNamed(page, PLAY.hockey))[0]?.data).toMatchObject({
      reset: true,
    });
    // Back to chat: closed here at once, and the agent told.
    await page.locator(".play-back").click();
    await page.waitForFunction(() => window.Hockey.state === null, null, {
      timeout: 3000,
    });
    expect(await aside(page)).toBe(false);
    expect(await sentNamed(page, PLAY.back)).toHaveLength(1);
    await page.waitForFunction(() => !document.querySelector(".play-back"));
    // The agent's play.close after it changes nothing.
    await ops(page, [{ op: "play.close" }]);
    await Bun.sleep(300);
    expect(await aside(page)).toBe(false);
    // Esc does the same.
    await ops(page, openHockey());
    await page.waitForFunction(
      () => window.Hockey.state?.phase === "ready",
      null,
      {
        timeout: 10_000,
      },
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => window.Hockey.state === null, null, {
      timeout: 3000,
    });
    expect(await sentNamed(page, PLAY.back)).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("reopened with air hockey up, it's up again with the score; reopened after it closed, it's the talk", async () => {
  if (!browser) return;
  {
    const { page, errors } = await talking([
      ...openHockey(),
      { op: "hockey.score", you: 2, blob: 1 },
    ]);
    try {
      await page.waitForFunction(
        () => window.Hockey.state?.phase === "ready",
        null,
        {
          timeout: 10_000,
        },
      );
      expect((await hockey(page))?.score).toEqual({ you: 2, blob: 1 });
      expect(await aside(page)).toBe(true);
      expect(await page.locator(".play-back.on").count()).toBe(1);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }
  {
    const { page, errors } = await talking([
      ...openHockey(),
      { op: "play.close" },
    ]);
    try {
      await Bun.sleep(1500);
      expect(await hockey(page)).toBeNull();
      expect(await aside(page)).toBe(false);
      expect(await page.locator(".play-back").count()).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }
});

test("while a moment is up, the agent's words show over it and join the trail; a code block never shows", async () => {
  if (!browser) return;
  const { page, errors } = await talking();
  try {
    await ops(page, openHockey());
    await page.waitForFunction(
      () => window.Hockey.state?.phase === "ready",
      null,
      {
        timeout: 10_000,
      },
    );
    await says(page, "Here it is, go for it!");
    await page.waitForFunction(
      () => window.Words.current()?.text === "Here it is, go for it!",
      null,
      { timeout: 3000 },
    );
    expect((await page.evaluate(() => window.Talk.items))[0]?.text).toBe(
      "Here it is, go for it!",
    );
    await says(
      page,
      "Sure, here's a page:\n```html\n<!doctype html><title>x</title>\n```\nSave it as `pad.html`.",
    );
    await page.waitForFunction(
      () => window.Talk.items[0]?.text.includes("pad.html"),
      null,
      { timeout: 8000 },
    );
    const text = (await page.evaluate(() => window.Talk.items))[0]?.text ?? "";
    expect(text).toContain("(code left out)");
    expect(text).not.toContain("doctype");
    expect(text).toContain("pad.html");
    expect(text).not.toContain("`");
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("the beatmaker played again starts from their beat, ready to amplify", async () => {
  if (!browser) return;
  const { page, errors } = await talking();
  try {
    const rows = [
      { id: "kick", cells: "y...y...y...y..." },
      { id: "conga", cells: "..y...y...y...y." },
    ];
    await ops(page, [
      {
        op: "play.open",
        moment: "beat",
        back: PLAY.back,
        close: [{ op: "beat.close" }],
      },
      {
        op: "beat.open",
        intro: false,
        done: PLAY.done,
        amplify: PLAY.amplify,
        rows,
        free: true,
      },
    ]);
    await page.waitForFunction(() => !!window.Beat.state, null, {
      timeout: 10_000,
    });
    const s = await page.evaluate(() => window.Beat.state);
    expect(s?.rows).toEqual(rows);
    expect(s?.stage).toBe("ready");
    await page.locator(".play-back").click();
    await page.waitForFunction(() => !window.Beat.state, null, {
      timeout: 5000,
    });
    expect(await aside(page)).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
