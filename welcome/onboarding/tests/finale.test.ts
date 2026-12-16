// The title drop (onboarding/stage/finale/) in the built welcome-finale
// stage, in Chrome at deviceScaleFactor 2: the world opens (arrive, skipped),
// then the finale op plays the wall, the blob's lines, the categories, the
// way out of the wormhole, the logo and the way back in, and resolves with
// the blob back in the room and its last lines said, the finale's layer
// gone. Replayed, it's simply there.
// Build first: bun scripts/build.ts welcome-finale. Chrome not installed: skipped.
// FINALE_SHOTS=<dir> saves a screenshot of each moment there, and prints
// the frame times by phase (headless Chrome: an indication only).

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir } from "node:fs/promises";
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
} from "../../engine/harness/tests/browser.ts";
import { FINALE } from "../parts/2-scene/lines.ts";
import { WALL_CARDS } from "../stage/finale/cards/index.js";
import type { SceneFinale } from "./scene.ts";

setDefaultTimeout(120_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-finale");
const SHOTS = process.env.FINALE_SHOTS;
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the finale's scene tests");
  if (SHOTS) await mkdir(SHOTS, { recursive: true });
});
afterAll(() => close(browser));

const view = (page: Page): Promise<SceneFinale> =>
  page.evaluate(() => {
    const F = window.Finale;
    return {
      phase: F.phase,
      t: F.t,
      done: F.done,
      times: F.times,
      frames: F.frames,
      wall: F.wall,
    };
  });
const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );

// Waits until `when` (seconds into the finale, from what it reports) has passed.
async function at(
  page: Page,
  when: (v: SceneFinale) => number | null | undefined,
  ms = 60_000,
) {
  const t0 = Date.now();
  for (;;) {
    const v = await view(page);
    const w = when(v);
    if (w != null && v.t >= w) return v;
    if (Date.now() - t0 > ms)
      throw new Error(
        `timed out at ${JSON.stringify({ phase: v.phase, t: v.t, times: v.times })}`,
      );
    await Bun.sleep(30);
  }
}
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0;
};

test("the title drop plays the wall, the categories, out of the wormhole to the logo, and back in to the blob's last line", async () => {
  if (!browser) return;
  const page = await openScene(
    browser,
    await sceneHtml(ROOT),
    1440,
    900,
    2,
    join(ROOT, "dist", "scene"),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    await status(page, false);
    await ops(page, [{ op: "arrive", skip: true }]);
    await Bun.sleep(400);
    // A marker after the finale: the queue reaches it only once the op
    // resolves.
    await ops(page, [
      { op: "finale", ...FINALE },
      { op: "look", step: 1 },
    ]);
    const wall = await at(page, () => 3.2);
    expect(wall.phase).toBe("wall");
    // every card on the wall (cards/), each its own scene
    expect(wall.wall).toMatchObject({ tiles: 759, scenes: WALL_CARDS.length });
    // and no card twice in the part of the wall seen while it rests (here
    // with no reel frames, so the cards alone fill it)
    expect(wall.wall).toMatchObject({ repeats: 0 });
    await shot(page, "01-wall");
    await at(page, () => 6.4);
    await shot(page, "02-lines");
    expect(await page.locator(".mwords .mline").count()).toBeGreaterThan(0);
    const cats = await at(page, (v) =>
      v.times?.catsAt != null ? v.times.catsAt + 2.6 : null,
    );
    expect(cats.phase).toBe("categories");
    await shot(page, "03-categories");
    // each beat after the names, in turn
    const beats: [string, string, (v: SceneFinale) => number | undefined][] = [
      ["04-out", "out", (v) => v.times?.outAt && v.times.outAt + 1.6],
      ["05-out-far", "out", (v) => v.times?.exitAt && v.times.exitAt - 0.4],
      ["06-exit", "exit", (v) => v.times?.exitAt && v.times.exitAt + 1.2],
      ["07-vista", "vista", (v) => v.times?.vistaAt && v.times.vistaAt + 2],
      ["08-logo-trace", "logo", (v) => v.times?.logoAt && v.times.logoAt + 1],
      ["09-logo", "logo", (v) => v.times?.logoEnd && v.times.logoEnd + 0.6],
      ["10-back", "back", (v) => v.times?.backAt && v.times.backAt + 1.4],
    ];
    for (const [name, phase, when] of beats) {
      const v = await at(page, when);
      expect(v.phase).toBe(phase);
      await shot(page, name);
    }
    const frames = (await view(page)).frames;
    // The finale's layer goes, then the blob gathers and says its line, then
    // the op resolves (the marker runs).
    await page.waitForFunction(() => window.Finale.done, undefined, {
      timeout: 15_000,
    });
    // its first line, with Agency lit
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".mwords .mline span.strong")].some(
          (e) => e.textContent === "Agency!",
        ),
      undefined,
      { timeout: 15_000 },
    );
    await Bun.sleep(1200);
    await shot(page, "11-welcome");
    // where to go next: Agency's sidebar, by name (wide: not "the menu")
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".mwords .mline")].some((e) =>
          /sidebar/.test(e.textContent ?? ""),
        ),
      undefined,
      { timeout: 20_000 },
    );
    expect(await page.locator(".mwords").textContent()).not.toContain("{");
    // "Random" lit, and only it: not the "random" after it
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".mwords .mline span.strong")].some(
          (e) => e.textContent === "Random",
        ),
      undefined,
      { timeout: 20_000 },
    );
    const lit = await page
      .locator(".mwords .mline span.strong")
      .allTextContents();
    expect(lit).not.toContain("random");
    await page.waitForFunction(
      () => document.getElementById("room")?.dataset.look === "1",
      undefined,
      { timeout: 20_000 },
    );
    await shot(page, "12-explore");
    const end = await page.evaluate(() => ({
      layer: document.querySelectorAll(".finale").length,
      covered: document.getElementById("room")?.classList.contains("covered"),
      blob: window.Pr.shown,
    }));
    expect(end).toEqual({ layer: 0, covered: false, blob: true });
    if (SHOTS)
      for (const [phase, xs] of Object.entries(frames))
        if (xs.length)
          console.log(
            `${phase}: ${xs.length} frames, median ${pct(xs, 0.5).toFixed(1)} ms, p95 ${pct(xs, 0.95).toFixed(1)} ms, worst ${Math.max(...xs.slice(2)).toFixed(1)} ms`,
          );
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("replayed, it lands at once on its end: the room, the blob, no canvas", async () => {
  if (!browser) return;
  const page = await openScene(
    browser,
    await sceneHtml(ROOT),
    1280,
    800,
    2,
    join(ROOT, "dist", "scene"),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await ops(page, [{ op: "arrive", skip: true }], true);
    await ops(page, [{ op: "finale", ...FINALE }], true);
    await page.waitForFunction(() => window.Finale.done, undefined, {
      timeout: 5000,
    });
    const end = await page.evaluate(() => ({
      layer: document.querySelectorAll(".finale").length,
      covered: document.getElementById("room")?.classList.contains("covered"),
      blob: window.Pr.shown,
    }));
    expect(end).toEqual({ layer: 0, covered: false, blob: true });
    await Bun.sleep(1200);
    await shot(page, "13-replay");
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
