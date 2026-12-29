// The break (onboarding/stage/break/) in the built welcome-scene stage, in
// Chrome, at a Retina pixel ratio: break.arm, a tap on a bubble, and they
// fall (part.fallen); crack.arm, five taps on the crack, part.broken at the
// last, the wormhole, and Break.through; then arrive, with the blob and its
// words. And arrive skipped or replayed lands on its end state at once.
// Build first: bun scripts/build.ts welcome-scene. Chrome not installed: skipped.
//
// BREAK_SHOTS=<dir> also saves screenshots (at the crack, in the wormhole,
// on arrival). BREAK_FRAMES=1 prints the frame times in the break: the kit's
// meter (perf.js) and every frame over 25 ms (run it without BREAK_SHOTS: a
// screenshot stalls a frame). Headless numbers are only indicative: measure
// on a real Mac.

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
import "./scene.ts";
import { OPENING } from "../parts/1-chat/part.ts";
import { ARRIVAL, boxed, CRACK } from "../parts/2-scene/lines.ts";
import { defined } from "./json.ts";

setDefaultTimeout(120_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-scene");
const SHOTS = process.env.BREAK_SHOTS;
const FRAMES = !!process.env.BREAK_FRAMES;
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the break's scene tests");
});
afterAll(() => close(browser));

const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );
const says = (page: Page, text: string, replay = true) =>
  deliver(
    page,
    { payload: { type: "messageEnd", content: [{ type: "text", text }] } },
    replay,
  );
const sent = (page: Page, name: string, timeout = 5000) =>
  page.waitForFunction((n) => window.__sent.some((x) => x.name === n), name, {
    timeout,
  });
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
type Probe = {
  state: string;
  taps: number;
  arrive: string;
  shown: boolean;
  sx: number;
  sy: number;
  gl: boolean;
};
const probe = (page: Page): Promise<Probe> =>
  page.evaluate(() => {
    const w = window;
    return {
      state: w.Break.state,
      taps: w.Break.taps,
      arrive: w.Arrive.state,
      shown: w.Pr.shown,
      sx: w.Pr.sx / innerWidth,
      sy: w.Pr.sy / innerHeight,
      gl: !!document.getElementById("gl"),
    };
  });
async function until(page: Page, ok: (p: Probe) => boolean, ms: number) {
  const t0 = Date.now();
  for (;;) {
    const p = await probe(page);
    if (ok(p)) return p;
    if (Date.now() - t0 > ms)
      throw new Error(`timed out; ${JSON.stringify(p)}`);
    await Bun.sleep(50);
  }
}
const perf = (page: Page, on: boolean) =>
  page.evaluate((v) => window.Perf.show(v), on);
const report = (page: Page) => page.evaluate(() => window.Perf.report());

/** The agent's lines in the scene's chat, in order. */
const bubbles = (page: Page) =>
  page.locator("#column .bubble.agent").allTextContents();
/** Waits for the chat to show `text`. */
const shown = (page: Page, text: string, timeout = 8000) =>
  page.waitForFunction(
    (t) =>
      [...document.querySelectorAll("#column .bubble.agent")].some(
        (b) => b.textContent === t,
      ),
    text,
    { timeout },
  );
/** The ask's `i`th line's reply to an early tap. */
const early = (i: number) => CRACK.ask[i]?.early ?? "";

/** The scene live, with the scene's own chat as the agent left it, boxed in. */
async function chatUp(page: Page) {
  await status(page, false);
  await ops(
    page,
    [{ op: "chat.carry", messages: OPENING }, { op: "chat.dress" }],
    true,
  );
  for (const line of boxed()) await says(page, line);
  await deliver(
    page,
    {
      payload: {
        type: "echoCommand",
        command: {
          type: "prompt",
          content: [{ type: "text", text: "yeah, kind of" }],
        },
      },
    },
    true,
  );
  await says(page, "Right? It feels boxed in.");
  await says(page, "Let's give ourselves some room");
  await says(page, "Could you tap on any of the chat boxes?");
  await takeSent(page);
}

test("a tap on a bubble drops them all and cracks the glass; five taps on the crack break it open; the blob arrives", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1440, 900, 2);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await chatUp(page);
    // break.arm: the bubbles fidget; a tap on one, and they all fall.
    await ops(page, [{ op: "break.arm" }]);
    await page.waitForSelector("#column.fidget .bubble");
    await settled(page);
    await page.locator("#column .bubble").nth(1).click({ force: true });
    await sent(page, "part.fallen", 6000);
    expect(await page.locator("#column .bubble").count()).toBe(0);
    await shot(page, "1-falling");
    // They fall out of the scene, and each is gone once it's out of frame.
    await page.waitForFunction(
      () => document.querySelectorAll("#chat .falls").length === 0,
      undefined,
      { timeout: 6000 },
    );
    await shot(page, "1-fallen");

    // crack.arm: "Huh...", and a tap on the crack before it's asked for.
    // It counts, the rest of the ask is cut, and the blob replies at once.
    await ops(page, [{ op: "crack.arm", ...CRACK }]);
    await shown(page, "Huh...");
    const c = await page.evaluate(() => window.Crack.center);
    await page.mouse.click(c.x - 6, c.y + 4);
    expect((await probe(page)).taps).toBe(1);
    await shown(page, early(1), 1200);
    await page.waitForTimeout(1500);
    expect(await bubbles(page)).toEqual(["Huh...", early(1)]);
    // A tap that misses doesn't count.
    await page.mouse.click(60, 60);
    expect((await probe(page)).taps).toBe(1);
    await takeSent(page);
    for (let i = 2; i <= 4; i++) {
      await page.mouse.click(c.x + (i % 2 ? 6 : -6), c.y + 4);
      await page.waitForTimeout(i === 4 ? 1400 : 700);
      expect((await probe(page)).taps).toBe(i);
      if (i === 3) await shot(page, "2-crack");
    }
    // The cheers, the agent's words, as quick bubbles; and the chat coming
    // apart: every line since the fall is loose by now, cheers and all.
    const cheers = CRACK.cheers.slice(1);
    const lines = await bubbles(page);
    for (const cheer of cheers) expect(lines).toContain(cheer);
    expect(lines).not.toContain(CRACK.cheers[0]);
    const loose = await page
      .locator("#chat .falls.loose .bubble")
      .allTextContents();
    expect(loose).toContain("Huh...");
    for (const cheer of cheers) expect(loose).toContain(cheer);
    expect((await takeSent(page)).map((s) => s.name)).not.toContain(
      "part.broken",
    );
    await shot(page, "3-crack-ready");

    // The fifth: part.broken at once, and the break.
    await perf(page, true);
    if (FRAMES)
      await page.evaluate(() => {
        const w = window;
        w.__long = [];
        const t0 = performance.now();
        let last = t0;
        const f = (t: number) => {
          if (t - last > 25)
            w.__long.push([Math.round(last - t0), Math.round(t - last)]);
          last = t;
          if (t - t0 < 9000) requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      });
    await page.mouse.click(c.x, c.y);
    await sent(page, "part.broken", 400);
    // The agent's next op waits for the view to be through.
    await ops(page, [{ op: "arrive", lines: ARRIVAL }]);
    await page.waitForTimeout(1200);
    await shot(page, "4-shatter");
    await page.waitForTimeout(1400);
    await shot(page, "5-wormhole");
    await page.waitForTimeout(2300);
    await shot(page, "6-dive");
    await page.evaluate(() => window.Break.through);
    const frames = await report(page);
    await perf(page, false);
    if (FRAMES) {
      console.log("break frames:", JSON.stringify(frames));
      console.log(
        "long frames [ms after the tap, length]:",
        JSON.stringify(await page.evaluate(() => window.__long)),
      );
      console.log(
        "gl:",
        await page.evaluate(() => {
          const g = document.createElement("canvas").getContext("webgl2");
          const i = g?.getExtension("WEBGL_debug_renderer_info");
          return g && i
            ? String(g.getParameter(i.UNMASKED_RENDERER_WEBGL))
            : "?";
        }),
      );
    }
    expect((await probe(page)).state).toBe("through");
    await page.waitForTimeout(600);
    expect((await probe(page)).gl).toBe(false);
    await shot(page, "7-through");

    // The other side: the blob comes out of the far dark and talks.
    await until(page, (p) => p.shown, 4000);
    await page.waitForTimeout(3000);
    await shot(page, "8-there");
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".mline .strong")].some((s) =>
          /scene/.test(s.textContent ?? ""),
        ),
      undefined,
      {
        timeout: 20000,
      },
    );
    await page.waitForTimeout(1200);
    await shot(page, "9-scene");
    const end = await until(page, (p) => p.arrive === "done", 15000);
    expect(end.shown).toBe(true);
    expect(end.sx).toBeCloseTo(0.5, 1);
    expect(Math.abs(end.sy - 0.44)).toBeLessThan(0.06);
    expect(
      await page.evaluate(() =>
        document.getElementById("room")?.classList.contains("dim"),
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

/** The chat has stopped sliding up. A click aimed while it moves can land
 * between two bubbles, where there's nothing to tap. */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        let last = Number.NaN,
          still = 0;
        const look = () => {
          // (its turn's place, as the bubble itself fidgets)
          const top =
            document.querySelector("#column .turn")?.getBoundingClientRect()
              .top ?? 0;
          still = Math.abs(top - last) < 0.5 ? still + 1 : 0;
          last = top;
          if (still > 12) done();
          else requestAnimationFrame(look);
        };
        look();
      }),
  );

/** A fresh page, at the crack: the bubbles have fallen, crack.arm sent. */
async function atCrack(): Promise<{ page: Page; c: { x: number; y: number } }> {
  if (!browser) throw new Error("no browser");
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800, 1);
  await chatUp(page);
  await ops(page, [{ op: "break.arm" }]);
  await page.waitForSelector("#column.fidget .bubble");
  await settled(page);
  await page.locator("#column .bubble").nth(1).click({ force: true });
  await sent(page, "part.fallen", 6000);
  await ops(page, [{ op: "crack.arm", ...CRACK }]);
  return { page, c: await page.evaluate(() => window.Crack.center) };
}

test("the ask: said through with no tap; cut short by a tap, with the reply for where it got to", async () => {
  if (!browser) return;
  const say = CRACK.ask.map((l) => l.say);
  // No tap: every line, then the first tap's cheer.
  {
    const { page, c } = await atCrack();
    try {
      await shown(page, defined(say.at(-1)), 15_000);
      await page.waitForFunction(
        () => document.body.classList.contains("cracking"),
        null,
        { timeout: 5000 },
      );
      await page.mouse.click(c.x, c.y);
      await shown(page, defined(CRACK.cheers[0]), 1500);
      expect(await bubbles(page)).toEqual([...say, defined(CRACK.cheers[0])]);
    } finally {
      await page.close();
    }
  }
  // Tapped once the "more room" line is on screen: that line stays, the
  // rest is cut, and the reply says to keep tapping the crack.
  {
    const { page, c } = await atCrack();
    try {
      await shown(page, defined(say[1]));
      await page.mouse.click(c.x, c.y);
      await shown(page, early(2), 1200);
      await page.waitForTimeout(2500);
      expect(await bubbles(page)).toEqual([say[0], say[1], early(2)]);
      // Then the cheers, from the second tap's.
      await page.mouse.click(c.x + 6, c.y + 4);
      await shown(page, defined(CRACK.cheers[1]), 1500);
      expect((await probe(page)).taps).toBe(2);
    } finally {
      await page.close();
    }
  }
}, 120_000);

test("reopened during the ask, the ask is there at once and the crack is armed", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800, 1);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await ops(
      page,
      [{ op: "chat.carry", messages: OPENING }, { op: "chat.dress" }],
      true,
    );
    for (const line of boxed()) await says(page, line);
    await ops(page, [{ op: "break.arm" }], true);
    await ops(page, [{ op: "crack.arm", ...CRACK }], true);
    await status(page, false);
    await page.waitForFunction(
      () => document.body.classList.contains("cracking"),
      null,
      { timeout: 5000 },
    );
    expect(await bubbles(page)).toEqual(CRACK.ask.map((l) => l.say));
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("arrive skipped, or replayed, lands on its end state at once", async () => {
  if (!browser) return;
  for (const replay of [false, true]) {
    const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800, 1);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    try {
      if (replay) {
        await ops(
          page,
          [
            { op: "break.arm" },
            { op: "crack.arm", cheers: CRACK.cheers },
            { op: "arrive", lines: ARRIVAL },
          ],
          true,
        );
        await status(page, false);
      } else {
        await status(page, false);
        await ops(page, [{ op: "arrive", lines: ARRIVAL, skip: true }]);
      }
      const p = await until(page, (x) => x.arrive === "done", 3000);
      expect(p.shown).toBe(true);
      expect(p.gl).toBe(false);
      await page.waitForTimeout(400);
      const q = await probe(page);
      expect(q.sx).toBeCloseTo(0.5, 1);
      expect(Math.abs(q.sy - 0.44)).toBeLessThan(0.06);
      // Nothing was left armed by the replay.
      expect(q.state).toBe("through");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }
});
