// The beatmaker in the built welcome-push stage, in Chrome: it opens
// over the 3D sunset with its console in 3D; every pad is the button under
// its centre (the 3D keys are drawn under the tilted page); a few kicks bring
// the instruments; Amplify sends their beat and takes the agent's recipe;
// two presses, each the robot's, reach the finale, the song plays out and it
// says it's done.
// Replayed (a reopened chat), it opens with their beat at the level it had,
// quietly, and Play asks to be pressed; reopened as the song played out, it
// says it's done.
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
import { defined } from "./json.ts";
import "./scene.ts";
import "../beat/arrange.js";

setDefaultTimeout(90_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the beatmaker's scene tests");
});
afterAll(() => close(browser));

const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );
const LINES = {
  start: "Press some pads!",
  add: "Here, add an instrument.",
  amp: "Let me add to your beat!",
  max: "Now let's max it out!",
  nudge: "Want me to max it out?",
  end: "That is the end",
};
const OPEN = {
  op: "beat.open",
  intro: false,
  done: "part.beat.done",
  amplify: "part.beat.amplify",
  lines: LINES,
  play: { idle: 60, nudge: 120, finale: 180 },
};
const state = async (page: Page) =>
  defined(
    (await page.evaluate(() => window.Beat.state)) ?? undefined,
    "the beatmaker",
  );
/** Amplify has landed at a level (its music is set a moment before). */
const landedAt = (level: number) =>
  window.Beat.state?.level === level && !window.Beat.state.busy;
const cell = (page: Page, r: number, s: number) =>
  page.click(`.bm .grid .cell[data-r="${r}"][data-s="${s}"]`, { force: true });

async function scene(): Promise<Page> {
  if (!browser) throw new Error("no browser");
  const page = await openScene(browser, await sceneHtml(ROOT), 1440, 900, 1);
  await status(page, false);
  await page.waitForFunction(() => !!window.THREE, null, { timeout: 20_000 });
  // The beatmaker comes after the arrival, with the chat gone.
  await ops(page, [{ op: "arrive", skip: true }]);
  return page;
}

test("it opens deep, every pad is under its own centre, and two Amplifies reach the end", async () => {
  if (!browser) return;
  const page = await scene();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await ops(page, [OPEN]);
  await page.waitForFunction(() => window.Beat.state?.deep === true);
  await page.waitForTimeout(1500);
  // The hand that points at the first pad shows whole: nothing it's in
  // scrolls or cuts it off.
  const hand = await page.evaluate(() => {
    const el = document.querySelector(".bm .hand");
    if (!el) return "no hand";
    const r = el.getBoundingClientRect();
    for (let n = el.parentElement; n; n = n.parentElement) {
      const b = n.getBoundingClientRect();
      const cuts = getComputedStyle(n).overflowY !== "visible";
      if (cuts && (r.bottom > b.bottom || r.right > b.right))
        return `cut off by ${n.className}`;
    }
    return "whole";
  });
  expect(hand).toBe("whole");
  // A few kicks: the agent offers instruments.
  for (const s of [0, 6, 8]) await cell(page, 0, s);
  await page.waitForSelector(".bm .picker.on", { timeout: 6000 });
  expect(await page.evaluate(() => window.Beat.lines)).toContain(
    "Here, add an instrument.",
  );
  // While it talks, its face stays in its bubble, beside its words: no style
  // elsewhere on the page that names "talk" may take it out of the layout.
  expect(
    await page.evaluate(() => {
      const spk = document.querySelector(".bm .bm-chat .spk");
      if (!spk) return "no face";
      const was = spk.classList.contains("talk");
      spk.classList.add("talk");
      const at = getComputedStyle(spk).position;
      if (!was) spk.classList.remove("talk");
      return at;
    }),
  ).toBe("static");
  for (const id of ["snare", "hat", "bass"])
    await page.click(`.bm .tile[data-id="${id}"]`);
  await page.click('.bm [data-bm="pick-add"]');
  await page.waitForTimeout(900);
  // Each pad is the button under its centre, through the tilt.
  const misses = await page.evaluate(
    () =>
      [...document.querySelectorAll(".bm .grid .cell")].filter((c) => {
        const r = c.getBoundingClientRect();
        return (
          document.elementFromPoint(
            r.left + r.width / 2,
            r.top + r.height / 2,
          ) !== c
        );
      }).length,
  );
  expect(misses).toBe(0);
  await cell(page, 1, 4);
  await cell(page, 2, 2);
  await page.waitForSelector('.bm [data-bm="amp"].on', { timeout: 4000 });
  for (const level of globalThis.BeatArrange.PRESSES) {
    await page.click('.bm [data-bm="amp"]', { force: true });
    // The robot does it.
    await page.waitForFunction(() => window.BeatBot.state?.mode === "fly");
    const sent = await takeSent(page);
    const amp = sent.find((x) => x.name === "part.beat.amplify");
    expect(amp?.data).toMatchObject({
      level,
      rows: expect.arrayContaining([{ id: "kick", cells: "y.....y.y......." }]),
    });
    await ops(page, [
      {
        op: "beat.amp",
        recipe: { level, moves: globalThis.BeatArrange.movesFor(level) },
      },
    ]);
    await page.waitForFunction(landedAt, level, {
      timeout: 8000,
    });
    expect((await page.evaluate(() => window.Beat.lines)).at(-1)).toBe(
      level === 5 ? LINES.max : LINES.amp,
    );
    await page.waitForTimeout(level === 5 ? 300 : 2500);
  }
  const s = await state(page);
  expect(s).toMatchObject({ level: 5, final: true, stage: "amped" });
  expect(s.rowsShown.length).toBeGreaterThan(10);
  expect(
    await page.evaluate(() =>
      document.querySelector(".bm .maker")?.classList.contains("finale"),
    ),
  ).toBe(true);
  // The song plays once through (four bars, 10 s) and ends on its last hit.
  const landed = Date.now();
  await page.waitForFunction(
    () => document.querySelector(".bm .maker")?.classList.contains("done"),
    null,
    { timeout: 25_000 },
  );
  expect(Date.now() - landed).toBeGreaterThan(9000);
  await page.waitForTimeout(2000);
  expect((await takeSent(page)).map((x) => x.name)).toContain("part.beat.done");
  expect(await page.evaluate(() => window.Beat.lines)).toContain(
    "That is the end",
  );
  // The way out is the way in, backwards: the page never fades, and the
  // console lifts off it.
  await ops(page, [{ op: "beat.close" }]);
  await page.waitForTimeout(1200);
  const leaving = await page.evaluate(() => ({
    faded: getComputedStyle(document.querySelector(".bm") ?? document.body)
      .opacity,
    world: getComputedStyle(
      document.querySelector(".bm-world") ?? document.body,
    ).opacity,
    console:
      document.querySelector(".bm .maker")?.getBoundingClientRect().bottom ?? 0,
  }));
  expect(leaving.faded).toBe("1");
  expect(leaving.world).toBe("1");
  expect(leaving.console).toBeLessThan(0);
  await page.waitForFunction(
    () =>
      !document.querySelector(".bm") && !document.querySelector(".bm-world"),
    null,
    { timeout: 8000 },
  );
  expect(await page.evaluate(() => !!document.querySelector(".bm"))).toBe(
    false,
  );
  expect(errors).toEqual([]);
  await page.close();
});

/** Amplify's answer at a level, as the agent sends it: with the key of
 * their beat as it was pressed. */
const amp = (level: number, key: string) => ({
  op: "beat.amp",
  recipe: { level, moves: globalThis.BeatArrange.movesFor(level) },
  key,
});
/** Amplify has asked for its recipe: an answer from before that is dropped. */
const asked = (page: Page) =>
  page.waitForFunction(() =>
    window.__sent.some((s) => s.name === "part.beat.amplify"),
  );
const KEY = "kick:y...y...y...y...|conga:..y...........y.";
/** What the beatmaker sent (the page's own `part.opened` aside). */
const beatSent = async (page: Page) =>
  (await takeSent(page)).filter((s) => s.name !== "part.opened");

test("replayed, it opens with their beat at the level it had, without a sound or a splat; live, Play asks to be pressed", async () => {
  if (!browser) return;
  const page = await scene();
  await status(page, false, "replay");
  await ops(page, [OPEN, amp(1, "kick:y..............."), amp(2, KEY)], true);
  await page.waitForTimeout(500);
  expect(await state(page)).toMatchObject({
    level: 2,
    final: false,
    playing: false,
    rows: [
      { id: "kick", cells: "y...y...y...y..." },
      { id: "conga", cells: "..y...........y." },
    ],
  });
  expect(
    await page.evaluate(() => document.querySelectorAll(".bm .splat").length),
  ).toBe(0);
  const nudged = () =>
    page.evaluate(
      () => !!document.querySelector(".bm .play")?.classList.contains("nudge"),
    );
  expect(await nudged()).toBe(false);
  await status(page, false);
  await page.waitForFunction(
    () => !!document.querySelector(".bm .play.nudge"),
    null,
    { timeout: 3000 },
  );
  // Nothing goes to the agent; pressing Play stops the pulse.
  expect(await beatSent(page)).toEqual([]);
  await page.click(".bm .play", { force: true });
  expect(await nudged()).toBe(false);
  await page.close();
});

test("reopened while the song played out, it tells the agent it's done", async () => {
  if (!browser) return;
  const page = await scene();
  await status(page, false, "replay");
  const levels = globalThis.BeatArrange.LEVELS;
  const list: JsonObject[] = [OPEN];
  for (let level = 1; level <= levels; level++) list.push(amp(level, KEY));
  await ops(page, list, true);
  // (under load, the replay can take longer than a moment)
  await page.waitForFunction(() => window.Beat.state?.final === true, null, {
    timeout: 10_000,
  });
  expect(await state(page)).toMatchObject({ level: levels, final: true });
  expect(await beatSent(page)).toEqual([]);
  await status(page, false);
  await page.waitForFunction(
    () => window.__sent.some((s) => s.name === "part.beat.done"),
    null,
    { timeout: 5000 },
  );
  const done = (await takeSent(page)).filter(
    (s) => s.name === "part.beat.done",
  );
  expect(done).toHaveLength(1);
  expect(done[0]?.data).toMatchObject({
    rows: [
      { id: "kick", cells: "y...y...y...y..." },
      { id: "conga", cells: "..y...........y." },
    ],
  });
  await page.close();
});

test("after Amplify, a tap on a row it brought makes the row theirs, and they can still add instruments", async () => {
  if (!browser) return;
  const page = await scene();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const rows = [{ id: "kick", cells: "y...y...y...y..." }];
    await ops(page, [{ ...OPEN, rows, free: true }]);
    await page.waitForFunction(() => window.Beat.state?.stage === "ready");
    await page.waitForSelector('.bm [data-bm="amp"].on', { timeout: 4000 });
    await page.click('.bm [data-bm="amp"]', { force: true });
    await asked(page);
    await ops(page, [amp(1, "kick:y...y...y...y...")]);
    await page.waitForFunction(landedAt, 1, {
      timeout: 8000,
    });
    const before = await state(page);
    const brought = before.rowsShown.slice(1);
    expect(brought.length).toBeGreaterThan(0);
    // Add stays: they can bring more instruments.
    expect(
      await page.evaluate(
        () => !!document.querySelector('.bm [data-bm="add"].on'),
      ),
    ).toBe(true);
    // A pad off in the row Amplify brought second (row 2), tapped.
    const r = 2;
    const off = await page.evaluate(
      (ri) =>
        [...document.querySelectorAll(`.bm .grid .cell[data-r="${ri}"]`)]
          .filter((c) => !c.classList.contains("on"))
          .map((c) => Number(c.getAttribute("data-s")))[0] ?? -1,
      r,
    );
    expect(off).toBeGreaterThanOrEqual(0);
    await cell(page, r, off);
    const after = await state(page);
    const id = before.rowsShown[r];
    expect(after.rows.map((x) => x.id)).toEqual(["kick", id]);
    // Theirs now, with the pad they tapped on, still amplified.
    const mine = defined(
      after.rows.find((x) => x.id === id),
      "the adopted row",
    );
    expect(mine.cells[off]).toBe("y");
    expect(after.level).toBe(1);
    expect(after.rowsShown).toContain(id);
    // Tapped again, by its new place, it goes off.
    const at = after.rowsShown.indexOf(id);
    await cell(page, at, off);
    expect(
      defined(
        (await state(page)).rows.find((x) => x.id === id),
        "the adopted row",
      ).cells[off],
    ).toBe(".");
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("the robot circles until the agent answers, then lands on a downbeat", async () => {
  if (!browser) return;
  const page = await scene();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const rows = [{ id: "kick", cells: "y...y...y...y..." }];
    await ops(page, [{ ...OPEN, rows, free: true }]);
    await page.waitForSelector('.bm [data-bm="amp"].on', { timeout: 8000 });
    await page.click('.bm [data-bm="amp"]', { force: true });
    // No answer for longer than any flight it had planned.
    await page.waitForTimeout(4600);
    expect(await state(page)).toMatchObject({ level: 0 });
    expect(await page.evaluate(() => window.BeatBot.state?.mode)).toBe("fly");
    await ops(page, [amp(3, "kick:y...y...y...y...")]);
    await page.waitForFunction(
      () => window.BeatBot.state?.mode === "stand",
      null,
      {
        timeout: 6000,
      },
    );
    // The first thing the amplified beat plays is the first step of its
    // first bar, and nothing of the old beat comes after it.
    const first = await page.evaluate(() =>
      window.Beat.played.find((p) => p.by === "agent"),
    );
    expect(first).toMatchObject({ step: 0, bar: 0 });
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("Amplify lands though the sound starts late, on a page that has been open a while", async () => {
  if (!browser) return;
  const page = await scene();
  try {
    const rows = [{ id: "kick", cells: "y...y...y...y..." }];
    await ops(page, [{ ...OPEN, rows, free: true }]);
    await page.waitForSelector('.bm [data-bm="amp"].on', { timeout: 4000 });
    await page.waitForTimeout(10_000);
    // The sound's clock stands still while the page's runs on, and the sound
    // starts only a while after the press, as with wireless headphones.
    await page.evaluate(async () => {
      const ctx = window.Sfx.context();
      if (!ctx) throw new Error("no sound");
      await ctx.suspend();
      const resume = ctx.resume.bind(ctx);
      ctx.resume = () =>
        new Promise((done) => setTimeout(() => done(resume()), 700));
    });
    expect(await page.evaluate(() => window.Sfx.context()?.state)).toBe(
      "suspended",
    );
    await page.click('.bm [data-bm="amp"]', { force: true });
    await asked(page);
    await ops(page, [amp(1, "kick:y...y...y...y...")]);
    await page.waitForFunction(landedAt, 1, { timeout: 7000 });
  } finally {
    await page.close();
  }
});
