// Plays one scene of the reel on its own, from the built welcome-reel
// stage, to look at it without sitting through the reel before it.
//
//   bun scripts/flash.ts <scene id>              headed Chrome, on a loop
//   bun scripts/flash.ts flurry                  the six flashes in a row,
//                                                 with their cuts, on a loop
//   bun scripts/flash.ts <scene id> --once        headed, once, its frame times
//   bun scripts/flash.ts <scene id> --shots <dir> headless: a still at each
//                                                 fifth of it, and its frame
//                                                 times
//
// Scene ids: flurry-1 … flurry-6 (the flurry's flashes; 1 … 6 for short),
// and lead, coast, ring, crossword, story, house, poster, end. Build first:
// bun scripts/build.ts welcome-reel.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import {
  close,
  deliver,
  openScene,
  sceneHtml,
  status,
} from "../engine/harness/tests/browser.ts";
import { ARRIVAL, REEL } from "../onboarding/parts/2-scene/lines.ts";

const IDS = [
  "lead",
  "coast",
  "ring",
  "crossword",
  "story",
  "house",
  "poster",
  ...[1, 2, 3, 4, 5, 6].map((n) => `flurry-${n}`),
  "end",
];
const [arg = "", flag, dir] = process.argv.slice(2);
const id = /^[1-6]$/.test(arg) ? `flurry-${arg}` : arg;
// what plays: one scene, or the whole flurry
const ids = id === "flurry" ? IDS.filter((i) => i.startsWith("flurry-")) : [id];
if (!IDS.includes(id) && id !== "flurry") {
  console.error(
    `usage: bun scripts/flash.ts <scene> [--once | --shots <dir>]\nscenes: ${IDS.join(", ")}, flurry (all six)`,
  );
  process.exit(1);
}
if (flag === "--shots" && ids.length > 1) {
  console.error("--shots takes one scene");
  process.exit(1);
}
const shots = flag === "--shots" ? dir : undefined;
// headed, played once (for its frame times) rather than on a loop
const once = flag === "--once";
const ROOT = join(import.meta.dir, "..", "agents", "welcome-reel");

/** Plays the scenes once, as the reel would (with the cuts between them),
 * from reel time 0. */
const playOnce = (page: Page) =>
  page.evaluate(
    async ({ ids, words }) => {
      const reel = window.Reel;
      const all = reel.program(JSON.parse(words));
      const segs = ids.map((id) => {
        const seg = all.find((s) => s.scene.id === id);
        if (!seg) throw new Error(`no scene ${id} in the reel`);
        return seg;
      });
      let at = 0;
      for (const seg of segs) {
        seg.start = at;
        at += seg.dur;
        await reel.engine.load(seg.scene);
        if (seg.scene.prime) await seg.scene.prime(reel.engine, seg.text);
      }
      await reel.engine.play(segs);
      return at;
    },
    { ids, words: JSON.stringify(REEL) },
  );

const browser = await chromium.launch({
  channel: "chrome",
  headless: !!shots,
});
try {
  const page = await openScene(
    browser,
    await sceneHtml(ROOT),
    1280,
    800,
    2,
    join(ROOT, "dist", "scene"),
  );
  page.on("pageerror", (e) => console.error("page error:", String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") console.error("console:", m.text().slice(0, 600));
  });
  await status(page, false);
  await page.waitForFunction(() => "Reel" in window);
  await deliver(page, {
    payload: {
      type: "custom",
      name: "stage",
      data: { ops: [{ op: "arrive", lines: ARRIVAL, skip: true }] },
    },
  });
  if (shots) {
    await mkdir(shots, { recursive: true });
    const dur = await page.evaluate(
      ({ id, words }) =>
        window.Reel.program(JSON.parse(words)).find((s) => s.scene.id === id)
          ?.dur ?? 0,
      { id, words: JSON.stringify(REEL) },
    );
    // once straight through, for its frame times; then again for the stills
    await playOnce(page);
    const st = await page.evaluate((id) => {
      const s = window.Reel.stats[id];
      return s && { frames: s.frames, mean: s.sum / s.frames, worst: s.worst };
    }, id);
    console.log("frame times (ms, headless):", JSON.stringify(st));
    const done = playOnce(page);
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const t = dur * f;
      await page.evaluate((t) => {
        window.Reel.engine.holdAt = t;
      }, t);
      // held there: the flag alone can still be the hold before
      await page.waitForFunction(
        (t) =>
          window.Reel.engine.held &&
          Math.abs(window.Reel.engine.now - t) < 1e-6,
        t,
      );
      await page.waitForTimeout(120);
      const file = join(shots, `${id}-${Math.round(f * 100)}.png`);
      await page.screenshot({ path: file });
      console.log(file);
      await page.evaluate(() => window.Reel.engine.resume());
    }
    await done;
  } else {
    console.log(`playing ${id} on a loop; close the window to stop`);
    // its frame times after each play, measured on this machine's GPU
    while (browser.isConnected()) {
      await playOnce(page);
      for (const id of ids) {
        const st = await page.evaluate((id) => {
          const s = window.Reel.stats[id];
          if (!s) return null;
          const d = [...s.dts].sort((a, b) => a - b);
          return {
            frames: s.frames,
            median: d[d.length >> 1],
            p90: d[Math.floor(d.length * 0.9)],
            worst: s.worst,
            slow: s.dts
              .map((v: number, i: number) => [i, Math.round(v)])
              .filter(([, v]: number[]) => v > 40),
          };
        }, id);
        console.log(`${id} frame times (ms):`, JSON.stringify(st));
      }
      if (once) break;
    }
  }
} finally {
  await close(browser);
}
