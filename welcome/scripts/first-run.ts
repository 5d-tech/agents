// The montage's first moments as a first-time visitor sees them: headed
// Chrome with a fresh profile (so its GPU shader cache is cold, as on a
// person's first run), the built welcome scene, the arrival and the reel.
// It prints the slowest frames of the reel's first seconds, and how many
// screen frames (as Chrome composited them) were near black while the
// frames round them weren't: a flicker.
//
//   bun scripts/first-run.ts [agent]      (default: welcome; build it first)

import { join } from "node:path";
import { chromium } from "playwright-core";
import {
  close,
  deliver,
  openScene,
  sceneHtml,
  status,
} from "../engine/harness/tests/browser.ts";
import { ARRIVAL, REEL } from "../onboarding/parts/2-scene/lines.ts";

const agent = process.argv[2] ?? "welcome";
const ROOT = join(import.meta.dir, "..", "agents", agent);

/** A frame from Chrome's screencast: when, and how bright (0–255). */
type Shot = { t: number; mean: number };

const browser = await chromium.launch({ channel: "chrome", headless: false });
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
  await status(page, false);
  await page.waitForFunction(() => "Reel" in window);
  // the page's idle work (the scenes loading, the cards) as in the opening chat
  await page.waitForTimeout(8000);

  // the screen, frame by frame, as Chrome composites it
  const cdp = await page.context().newCDPSession(page);
  // (decoded in a tab of its own: the scene's CSP allows no data: fetches)
  const lab = await browser.newPage();
  await page.bringToFront();
  const shots: Shot[] = [];
  const frames: Promise<void>[] = [];
  const t0 = Date.now();
  cdp.on("Page.screencastFrame", (f) => {
    const t = Date.now() - t0;
    cdp
      .send("Page.screencastFrameAck", { sessionId: f.sessionId })
      .catch(() => {});
    frames.push(
      lab
        .evaluate(async (b64) => {
          const img = await createImageBitmap(
            await (await fetch(`data:image/jpeg;base64,${b64}`)).blob(),
          );
          const c = new OffscreenCanvas(64, 40);
          const g = c.getContext("2d");
          if (!g) return 0;
          g.drawImage(img, 0, 0, 64, 40);
          const d = g.getImageData(0, 0, 64, 40).data;
          let s = 0;
          for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
          return s / (d.length / 4) / 3;
        }, f.data)
        .then((mean) => {
          shots.push({ t, mean });
        })
        .catch(() => {}),
    );
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 40,
    maxWidth: 640,
    maxHeight: 400,
    everyNthFrame: 1,
  });

  await deliver(page, {
    payload: {
      type: "custom",
      name: "stage",
      data: { ops: [{ op: "arrive", lines: ARRIVAL, skip: true }] },
    },
  });
  const reelAt = Date.now() - t0;
  await deliver(page, {
    payload: {
      type: "custom",
      name: "stage",
      data: { ops: [{ op: "reel", ...REEL }] },
    },
  });
  await page.waitForTimeout(9000);
  await cdp.send("Page.stopScreencast");
  await Promise.all(frames);

  const stats = await page.evaluate(() => {
    const out: Record<string, { worst: number; first: number[] }> = {};
    for (const [id, s] of Object.entries(window.Reel.stats))
      out[id] = { worst: Math.round(s.worst), first: s.dts.slice(0, 6) };
    return out;
  });
  console.log("reel frames (ms): worst, and the first six, per scene");
  for (const [id, s] of Object.entries(stats))
    console.log(
      `  ${id}: worst ${s.worst}; first ${s.first.map(Math.round).join(" ")}`,
    );

  shots.sort((a, b) => a.t - b.t);
  const after = shots.filter((s) => s.t >= reelAt - 300);
  const dark: Shot[] = [];
  for (let i = 1; i < after.length - 1; i++) {
    const [a, b, c] = [after[i - 1], after[i], after[i + 1]];
    if (b.mean < 6 && a.mean > 14 && c.mean > 14) dark.push(b);
  }
  console.log(
    `screen frames after the reel began: ${after.length}; lone dark ones: ${dark.length}`,
  );
  for (const d of dark)
    console.log(`  at ${d.t - reelAt} ms: brightness ${d.mean.toFixed(1)}`);
  console.log(
    "  brightness over the first 2 s:",
    after
      .filter((s) => s.t - reelAt < 2000)
      .map((s) => `${s.t - reelAt}:${s.mean.toFixed(0)}`)
      .join(" "),
  );
} finally {
  await close(browser);
}
