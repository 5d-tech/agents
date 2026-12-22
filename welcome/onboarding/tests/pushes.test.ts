// The three interactive agents with their choreography (pushes.ts and
// onboarding/stage/look/), in the built welcome-push stage, in Chrome: the
// ops and lines of pushes.ts played in order, as the agent sends them.
// Air hockey to its result, with the blob's lines above the rink; the globe,
// the waves dimmed, and the blob dissolving into its atmosphere (no words
// while it's particles); Continue, and the blob gathering back out of it;
// then the blob drifting off and the waves going into the beatmaker, and
// both coming back after it. No page errors. The globe's place look-up (network and model) is left out:
// the test just delivers the ops either side of it.
// Set PUSHES_SHOTS to a folder to save screenshots (device scale 2) mid-
// dissolve and mid-gather.
// Build first: bun scripts/build.ts welcome-push. Chrome not installed: skipped.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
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
import type { Outcome } from "../part.ts";
import {
  afterHockey,
  beatOpen,
  globeOpen,
  hockeyOpen,
  leaveBeat,
  leaveGlobe,
} from "../parts/2-scene/pushes.ts";
import { toJsonObject } from "./json.ts";
import "./scene.ts";

setDefaultTimeout(120_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
const SHOTS = process.env.PUSHES_SHOTS;
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the interactive agents' scene tests");
});
afterAll(() => close(browser));

/** Delivers an outcome as the agent sends it: lines as messages, ops as stage events. */
async function play(page: Page, outcome: Outcome, replay = false) {
  for (const it of outcome) {
    if ("say" in it && it.say)
      await deliver(
        page,
        {
          payload: {
            type: "messageEnd",
            content: [{ type: "text", text: it.say }],
          },
        },
        replay,
      );
    if ("ops" in it && it.ops)
      await deliver(
        page,
        {
          payload: {
            type: "custom",
            name: "stage",
            data: { ops: it.ops.map(toJsonObject) },
          },
        },
        replay,
      );
  }
}
/** Waits until `ok` is true in the page. (The scene's CSP has no eval, so
 * no string predicates.) */
async function until(page: Page, ok: () => boolean, ms = 30_000) {
  const t0 = Date.now();
  while (!(await page.evaluate(ok))) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${ok.toString()}`);
    await Bun.sleep(40);
  }
}
/** Reads something off the page. */
const get = <T>(page: Page, f: () => T) => page.evaluate(f);
const look = (page: Page) => get(page, () => window.Look.state);
const words = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".mwords .mline:not(.out)")].map((e) =>
      e.textContent?.trim(),
    ),
  );

test("hockey to its result, the globe's dissolve and gather, and the beatmaker's open, in order", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800, 2);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  try {
    await status(page, false);
    await until(page, () => !!window.THREE, 20_000);
    await play(page, [{ ops: [{ op: "arrive", skip: true }] }]);

    // ── Air hockey: the blob makes the table and waits to be launched ──
    await play(page, hockeyOpen());
    await until(page, () => window.Look.state.step === 1);
    await until(page, () => window.Hockey.state?.phase === "ready");
    // After "I'll be the puck!", its lines keep above the rink.
    await until(page, () => Number.isFinite(window.Words.opts.y));
    const y = await get(page, () => window.Words.opts.y ?? 0);
    expect(y).toBeGreaterThan(0.1 * 800);
    expect(y).toBeLessThan(0.25 * 800);
    // Launched and left alone, it gets past them: the result.
    await page.mouse.move(60, 780);
    const b = await get(page, () => ({
      x: window.Pr.sx,
      y: window.Pr.sy,
    }));
    await page.mouse.click(b.x, b.y);
    await page.mouse.move(60, 780);
    await until(page, () =>
      window.__sent.some((s) => s.name === "part.hockey"),
    );
    const result = (await takeSent(page)).find((s) => s.name === "part.hockey");
    expect(result?.data.result).toBeDefined();
    await play(page, afterHockey(result?.data.result === "won"));
    await until(page, () => window.Hockey.state === null, 15_000);
    expect(await get(page, () => window.Words.opts.y)).toBeUndefined();

    // ── The globe: the waves dim, and the blob dissolves into it ──
    await play(
      page,
      globeOpen(() => 0.3),
    );
    await until(page, () => window.Look.state.effect === "dissolve");
    expect((await look(page)).step).toBe(2);
    expect((await look(page)).particles).toBeGreaterThan(100);
    expect(await get(page, () => window.Pr.shown)).toBe(false);
    // No words while it's particles.
    await until(page, () => window.Look.state.k > 0.35);
    expect(await words(page)).toEqual([]);
    if (SHOTS)
      await page.screenshot({ path: join(SHOTS, "pushes-dissolve.png") });
    await until(page, () => window.Look.state.effect === null);
    await until(page, () => window.Globe.state?.phase === "up");
    expect(await words(page)).toEqual([]);

    // ── Their place is looked up (left out here); then Continue ──
    await play(page, [{ ops: [{ op: "globe.pick.close" }] }]);
    await play(page, leaveGlobe());
    await until(page, () => window.Look.state.effect === "gather");
    await until(page, () => window.Look.state.k > 0.4);
    if (SHOTS)
      await page.screenshot({ path: join(SHOTS, "pushes-gather.png") });
    await until(page, () => window.Pr.shown);
    await until(
      page,
      () => window.Look.state.effect === null && window.Globe.state === null,
    );
    // "We can get creative with an agent!" beside the blob.
    await until(page, () =>
      [...document.querySelectorAll(".mwords .mline")].some((e) =>
        e.textContent?.includes("get creative"),
      ),
    );

    // ── The beatmaker: the blob drifts off, the waves go ──
    await play(page, beatOpen("part.beat.done"));
    await until(page, () => window.Look.state.step === 3);
    await until(page, () => !!window.Beat.state);
    // Out of frame (its body, not just its middle).
    await until(
      page,
      () => window.Pr.sx - window.Pr.sr > window.innerWidth,
      15_000,
    );

    // ── Out of the beatmaker: the waves are back, and so is the blob ──
    await play(page, leaveBeat());
    await until(page, () => window.Look.state.step === 0);
    await until(page, () => window.Look.state.effect === "gather");
    await until(page, () => window.Beat.state === null);
    await until(page, () =>
      [...document.querySelectorAll(".mwords .mline")].some((e) =>
        e.textContent?.includes("no bounds"),
      ),
    );
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "pushes-back.png") });
    const back = await get(page, () => ({
      shown: window.Pr.shown,
      x: window.Pr.sx / window.innerWidth,
      waves: getComputedStyle(document.getElementById("world") ?? document.body)
        .opacity,
    }));
    expect(back.shown).toBe(true);
    expect(back.x).toBeCloseTo(0.5, 1);
    expect(back.waves).toBe("1");
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("on a phone a long line fits, over the blob and not on it", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 390, 700);
  try {
    await status(page, false);
    await play(page, [
      { ops: [{ op: "arrive", skip: true }] },
      {
        say: "A line as long as this one takes a few rows beside the blob, or over it.",
      },
    ]);
    await until(
      page,
      () => document.querySelectorAll(".mline span").length > 9,
    );
    await page.waitForTimeout(2500);
    const at = await get(page, () => {
      const r = [...document.querySelectorAll(".mline:not(.out) span")].map(
        (e) => e.getBoundingClientRect(),
      );
      return {
        left: Math.min(...r.map((b) => b.left)),
        right: Math.max(...r.map((b) => b.right)),
        under: Math.max(...r.map((b) => b.bottom)),
        blob: window.Pr.sy - window.Pr.sr,
      };
    });
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.right).toBeLessThanOrEqual(390);
    expect(at.under).toBeLessThanOrEqual(at.blob + 4);
  } finally {
    await page.close();
  }
});

test("replayed, the blob is simply gone into the globe, and simply back", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await play(page, [{ ops: [{ op: "arrive", skip: true }] }], true);
    await play(
      page,
      [
        {
          ops: [
            { op: "presence", x: 0.5, y: 0.42, size: 90, show: true },
            { op: "presence.dissolve", into: "globe", s: 2.8 },
          ],
        },
      ],
      true,
    );
    expect(await look(page)).toMatchObject({ effect: null });
    expect(await get(page, () => window.Pr.shown)).toBe(false);
    await play(
      page,
      [
        {
          ops: [
            {
              op: "presence.gather",
              from: "globe",
              x: 0.5,
              y: 0.46,
              size: 120,
              s: 2.2,
            },
          ],
        },
      ],
      true,
    );
    expect(await look(page)).toMatchObject({ effect: null });
    expect(await get(page, () => window.Pr.shown)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
