// How much memory the scene holds on a phone, at each moment from the arrival
// to the talk, in the built welcome-push stage, in Chrome (memory.js counts
// it). An iPhone reloads a page that holds too much, and a computer doesn't,
// so nothing else would show it. MEMORY=1 prints every count.
// Build first: bun scripts/build.ts welcome-push. Chrome not installed: skipped.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import type { JsonObject } from "@portal-protocol/core/v1";
import type { Browser } from "playwright-core";
import {
  close,
  deliver,
  launchWithGpu,
  openScene,
  sceneHtml,
  status,
} from "../../engine/harness/tests/browser.ts";
import { openOps } from "../beat/part.ts";
import { finale, REEL, TALK } from "../parts/2-scene/lines.ts";
import { globeOpen } from "../parts/2-scene/pushes.ts";
import { toJsonObject } from "./json.ts";
import type { Held } from "./scene.ts";

setDefaultTimeout(200_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
/** The most it may hold at each moment (MB), at 393 × 660 and 3 pixels a
 * CSS pixel: about a tenth over what it holds. (With the reel loaded ahead,
 * as on a computer, it's 441 at the globe and 996 in the finale.) */
const MOST = {
  arrived: 110,
  hockey: 120,
  globe: 160,
  beat: 140,
  reel: 500,
  finale: 350,
  talk: 150,
};

let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the memory test");
});
afterAll(() => close(browser));

test("on a phone, no moment holds more memory than it should", async () => {
  if (!browser) return;
  const page = await openScene(
    browser,
    await sceneHtml(ROOT),
    393,
    660,
    3,
    join(ROOT, "dist", "scene"),
    join(import.meta.dir, "memory.js"),
  );
  const ops = (list: JsonObject[]) =>
    deliver(page, {
      payload: { type: "custom", name: "stage", data: { ops: list } },
    });
  type Moment = keyof typeof MOST;
  const most = new Map<Moment, Held>();
  /** Counts now, once what's let go is gone, and keeps a moment's highest. */
  const count = async (moment: Moment) => {
    await page.requestGC();
    const now = await page.evaluate(() => window.__held());
    if (process.env.MEMORY) console.log(moment, JSON.stringify(now));
    if (now.all > (most.get(moment)?.all ?? 0)) most.set(moment, now);
  };
  /** Counts through a moment, until it's over. */
  const through = async (moment: Moment, over: () => Promise<boolean>) => {
    while (!(await over())) {
      await count(moment);
      await page.waitForTimeout(700);
    }
  };
  try {
    await status(page, false);
    await page.waitForFunction(() => !!window.THREE);
    await ops([{ op: "arrive", skip: true }]);
    // (what it gets ready in idle time is done by then)
    await page.waitForTimeout(6000);
    await count("arrived");

    await ops([{ op: "hockey" }]);
    await page.waitForFunction(() => window.Hockey.state?.phase === "ready");
    await count("hockey");
    await ops([{ op: "hockey.close" }]);

    for (const it of globeOpen(() => 0.3))
      if ("ops" in it && it.ops) await ops(it.ops.map(toJsonObject));
    await page.waitForSelector(".globe-pick.on", { timeout: 60_000 });
    await page.waitForTimeout(1500);
    await ops([{ op: "globe.pick.close" }, { op: "globe.orbit", period: 20 }]);
    await page.waitForTimeout(1500);
    await count("globe");
    await ops([
      { op: "globe.close", dissolve: 0.5 },
      { op: "wait", s: 1 },
      { op: "look", step: 3 },
      ...openOps({ intro: true, done: "part.beat.done" }).map(toJsonObject),
    ]);
    await page.waitForFunction(() => window.Beat.state?.deep === true);
    await page.waitForTimeout(2000);
    await count("beat");
    await ops([
      { op: "beat.close" },
      { op: "look", step: 0 },
      { op: "wait", s: 2.5 },
      toJsonObject({ op: "reel", ...REEL }),
      toJsonObject({ op: "finale", ...finale() }),
      toJsonObject({ op: "talk", ...TALK }),
    ]);
    await page.waitForFunction(() => window.Reel.rolling, null, {
      timeout: 60_000,
    });
    await page.evaluate(() => {
      window.Reel.engine.rate = 1.5;
    });
    await through("reel", () => page.evaluate(() => window.Reel.played > 0));
    await through("finale", () => page.evaluate(() => window.Finale.done));
    await page.waitForFunction(() => window.Talk.items.length > 0, null, {
      timeout: 60_000,
    });
    await count("talk");
    for (const [moment, held] of most) {
      if (process.env.MEMORY) console.log("most", moment, JSON.stringify(held));
      expect(held.all, moment).toBeLessThanOrEqual(MOST[moment]);
    }
    expect(most.size).toBe(Object.keys(MOST).length);
  } finally {
    await page.close();
  }
});
