// The reel (onboarding/stage/reel/) in the built welcome-reel stage, in
// Chrome: the `reel` op plays the whole reel (sped up four times here) and
// resolves with the blob back in the middle of its world; Reel.shots() has
// a still of each drawn scene at its display size × devicePixelRatio; no
// page errors; replayed, the op does nothing.
// Build first: bun scripts/build.ts welcome-reel. Chrome not installed: skipped.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { readFile } from "node:fs/promises";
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
import "./scene.ts";
import { ARRIVAL, REEL } from "../parts/2-scene/lines.ts";

setDefaultTimeout(120_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-reel");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the reel's scene tests");
});
afterAll(() => close(browser));

type Shot = { cat: string; w: number; h: number; lit: number };

const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );

/** The scene, with its fonts served as a host serves the bundle's files. */
async function open(b: Browser): Promise<{ page: Page; errors: string[] }> {
  const page = await openScene(b, await sceneHtml(ROOT), 1280, 800, 2);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route("https://scene.test/fonts/**", async (route) => {
    const file = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    await route.fulfill({
      body: await readFile(join(ROOT, "dist", "scene", "fonts", file)),
      contentType: "font/woff2",
    });
  });
  return { page, errors };
}

test("the reel plays to its end, leaves the blob in the middle, and keeps a still of each scene", async () => {
  if (!browser) return;
  const { page, errors } = await open(browser);
  try {
    await status(page, false);
    await page.waitForFunction(() => "Reel" in window);
    await page.evaluate(() => {
      window.Reel.engine.rate = 4;
    });
    await ops(page, [
      { op: "arrive", lines: ARRIVAL, skip: true },
      { op: "reel", ...REEL },
    ]);
    await page.waitForFunction(() => window.Reel.played === 1, undefined, {
      timeout: 60_000,
    });
    // every scene that draws had frames, and left a still at full resolution
    const res = await page.evaluate(async () => {
      const w = window;
      await w.Reel.shotsReady();
      const shots: Shot[] = w.Reel.shots().map(({ cat, image }) => {
        const g = image.getContext("2d");
        if (!g) throw new Error(`no 2D context for the ${cat} still`);
        const d = g.getImageData(0, 0, image.width, image.height).data;
        let lit = 0;
        for (let i = 0; i < d.length; i += 4 * 97)
          if ((d[i] ?? 0) + (d[i + 1] ?? 0) + (d[i + 2] ?? 0) > 30) lit++;
        return {
          cat,
          w: image.width,
          h: image.height,
          lit: lit / (d.length / (4 * 97)),
        };
      });
      return {
        shots,
        stats: Object.keys(w.Reel.engine.stats),
        blob: { x: w.Pr.sx, y: w.Pr.sy, shown: w.Pr.shown },
      };
    });
    expect(res.shots.map((s) => s.cat)).toEqual([
      "Travel",
      "Fitness",
      "Gaming",
      "Story",
      "Architecture",
      "Design",
      "Food",
      "Education",
      "Art",
      "Music",
      "Politics",
      "Culture and society",
    ]);
    for (const s of res.shots) {
      expect(s.w).toBe(2560);
      expect(s.h).toBe(1600);
      expect(s.lit).toBeGreaterThan(0.2); // a scene, not a blank frame
    }
    expect(res.stats).toEqual(
      expect.arrayContaining([
        "lead",
        "coast",
        "ring",
        "crossword",
        "story",
        "house",
        "poster",
        "flurry-1",
        "flurry-2",
        "flurry-3",
        "flurry-4",
        "flurry-5",
        "flurry-6",
        "end",
      ]),
    );
    // back in the middle of its world
    await Bun.sleep(1500);
    const blob = await page.evaluate(() => {
      const P = window.Pr;
      return { x: P.sx, y: P.sy, shown: P.shown };
    });
    expect(blob.shown).toBe(true);
    // (it drifts a little where it rests)
    expect(Math.abs(blob.x - 640)).toBeLessThan(40);
    expect(Math.abs(blob.y - 352)).toBeLessThan(40);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("replayed, the reel does nothing", async () => {
  if (!browser) return;
  const { page, errors } = await open(browser);
  try {
    await status(page, false);
    await page.waitForFunction(() => "Reel" in window);
    await ops(
      page,
      [
        { op: "arrive", lines: ARRIVAL, skip: true },
        { op: "reel", ...REEL },
      ],
      true,
    );
    await Bun.sleep(800);
    const r = await page.evaluate(() => {
      const w = window;
      return {
        played: w.Reel.played,
        frames: Object.keys(w.Reel.engine.stats).length,
      };
    });
    expect(r).toEqual({ played: 0, frames: 0 });
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("reloaded, the blob's old lines aren't read out again: it's at once where it was", async () => {
  if (!browser) return;
  const { page, errors } = await open(browser);
  try {
    await status(page, false);
    await page.waitForFunction(() => "Reel" in window);
    await ops(page, [{ op: "arrive", lines: ARRIVAL, skip: true }], true);
    // the lines it said before the reload, replayed
    for (const text of [
      "And a scene isn't just something you watch...",
      "I'll be the puck!",
    ])
      await deliver(
        page,
        {
          payload: {
            type: "messageEnd",
            content: [{ type: "text", text }],
          },
        },
        true,
      );
    await Bun.sleep(300);
    const shown = await page.evaluate(() => ({
      words: document.querySelectorAll(".mwords .mline").length,
      caption: document.querySelector("#caption")?.textContent ?? "",
    }));
    expect(shown).toEqual({ words: 0, caption: "" });
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
