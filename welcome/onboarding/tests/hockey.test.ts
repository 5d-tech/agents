// Air hockey (onboarding/stage/expanse/airhockey.js) in the built
// welcome-push stage, in Chrome: the blob scans the table into being and
// waits in the middle; a click on it launches it; the mouse is their mallet;
// every hit is faster; a goal flashes the blob and sends the result.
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
import type { SceneHockey } from "./scene.ts";

setDefaultTimeout(90_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("air hockey's scene tests");
});
afterAll(() => close(browser));

type State = SceneHockey;
const state = (page: Page): Promise<State | null> =>
  page.evaluate(() => window.Hockey.state);
const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );
const screen = (page: Page, u: number, v: number) =>
  page.evaluate(([u, v]) => window.Field.screen(u, v), [u, v] as const);
const blob = (page: Page) =>
  page.evaluate(() => {
    const P = window.Pr;
    return { x: P.sx, y: P.sy };
  });
async function until(page: Page, ok: (s: State | null) => boolean, ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    const s = await state(page);
    if (ok(s)) return s;
    if (Date.now() - t0 > ms)
      throw new Error(`timed out; state ${JSON.stringify(s)}`);
    await Bun.sleep(40);
  }
}
const sentHockey = (page: Page) =>
  page.waitForFunction(
    () => window.__sent.some((x) => x.name === "part.hockey"),
    undefined,
    {
      timeout: 5000,
    },
  );

const HOCKEY = {
  op: "hockey",
  speed: 0.55,
  faster: 1.22,
  top: 2.8,
  mood: { tone: "excited", from: 0.3, to: 0.92, hits: 8 },
};

async function table(page: Page) {
  await status(page, false);
  await ops(page, [
    { op: "world", open: true },
    { op: "presence", x: 0.5, y: 0.5, d: 1.5, size: 150, show: true },
    HOCKEY,
  ]);
}

test("the blob scans the table in, waits in the middle, and a click on it launches it; hits get faster; a goal sends the result", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await table(page);
    await until(page, (st) => st?.phase === "scan", 2000);
    // It finishes in the middle of the table and waits, with the finger on it.
    const ready = await until(page, (s) => s?.phase === "ready", 6000);
    expect(ready?.u).toBeCloseTo(0.5, 2);
    expect(ready?.v).toBeCloseTo(0.5, 2);
    expect(await page.locator(".hockey-hint").count()).toBe(1);
    await Bun.sleep(600);
    expect((await state(page))?.phase).toBe("ready");
    expect((await state(page))?.glow).toBe(0);
    // Their mouse is their mallet, on their half.
    const p = await screen(page, 0.3, 0.8);
    await page.mouse.move(p.x, p.y, { steps: 4 });
    // (its light eases in, and it eases to the mouse)
    const s0 = await until(
      page,
      (s) => (s?.glow ?? 0) > 0.6 && Math.abs((s?.you.u ?? 9) - 0.3) < 0.04,
    );
    expect(s0?.you.u).toBeCloseTo(0.3, 1);
    expect(s0?.you.v).toBeCloseTo(0.8, 1);
    // From its first move their mallet is lit.
    expect(s0?.glow).toBeGreaterThan(0.6);
    // Off their half, it stops at the line.
    const q = await screen(page, 0.5, 0.2);
    await page.mouse.move(q.x, q.y, { steps: 4 });
    await Bun.sleep(300);
    expect((await state(page))?.you.v).toBeGreaterThan(0.5);
    // A click on the blob launches it, at the far end.
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await Bun.sleep(200);
    const b = await blob(page);
    await page.mouse.click(b.x, b.y);
    const launched = await until(page, (s) => s?.phase === "play", 2000);
    expect(launched?.v).toBeLessThan(0.5);
    await page.waitForFunction(
      () => !document.querySelector(".hockey-hint:not(.out)"),
    );
    // They play: the mallet goes to meet it on their half.
    await takeSent(page);
    const speeds: number[] = [];
    let s = await state(page);
    const t0 = Date.now();
    while (s && s.phase === "play" && Date.now() - t0 < 60_000) {
      const m = await screen(
        page,
        s.u,
        Math.min(0.92, Math.max(0.6, s.v + 0.08)),
      );
      await page.mouse.move(m.x, m.y);
      if (speeds.at(-1) !== s.speed) speeds.push(s.speed);
      await Bun.sleep(14);
      s = await state(page);
    }
    expect(s?.phase).toBe("over");
    for (let i = 1; i < speeds.length; i++)
      expect(speeds[i] ?? 0).toBeGreaterThanOrEqual(speeds[i - 1] ?? 0);
    expect(speeds.length).toBeGreaterThan(2);
    await sentHockey(page);
    const sent = (await takeSent(page)).filter((x) => x.name === "part.hockey");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.data).toEqual({
      result: s?.result ?? "",
      hits: s?.hits ?? -1,
    });
    console.log(`rally: ${s?.hits} hits, ${s?.result}`);
    // The part closes it.
    await ops(page, [
      { op: "hockey.close" },
      { op: "presence.path", points: [[0.5, 0.5, 1]], s: 1 },
    ]);
    await until(page, (st) => st === null, 3000);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("left alone after the launch, it gets past them: lost", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await table(page);
    await until(page, (s) => s?.phase === "ready", 6000);
    // The mallet out of the way, in a corner.
    const corner = await screen(page, 0.08, 0.95);
    await page.mouse.move(corner.x, corner.y, { steps: 3 });
    const b = await blob(page);
    await page.mouse.click(b.x, b.y);
    await page.mouse.move(corner.x, corner.y);
    const over = await until(page, (st) => st?.phase === "over", 20_000);
    expect(over?.result).toBe("lost");
    await sentHockey(page);
    expect((await takeSent(page)).at(-1)).toMatchObject({
      name: "part.hockey",
      data: { result: "lost" },
    });
  } finally {
    await page.close();
  }
});

test("replayed, it waits for the scene to be live; closed later in the log, it doesn't come back", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await ops(
      page,
      [
        { op: "world", open: true },
        { op: "presence", x: 0.5, y: 0.5, d: 1, size: 140, show: true },
        HOCKEY,
      ],
      true,
    );
    expect(await state(page)).toBeNull();
    await status(page, false);
    await until(page, (s) => s?.phase === "scan");
  } finally {
    await page.close();
  }
  const again = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await ops(
      again,
      [{ op: "world", open: true }, HOCKEY, { op: "hockey.close" }],
      true,
    );
    await status(again, false);
    await Bun.sleep(400);
    expect(await state(again)).toBeNull();
  } finally {
    await again.close();
  }
});
