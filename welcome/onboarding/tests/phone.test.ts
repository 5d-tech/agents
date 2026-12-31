// The phone layout (engine/stage/kit/layout.js) in the built welcome-push
// stage, in Chrome, at a phone's size with touch: which widths get it, the
// arrival's quick circle, the globe (whole at every step, pinched, its card
// over it), air hockey (the whole table on screen,
// the mallet dragged with a finger), the beatmaker's pads (swiped both ways, the
// 3D keys with them), the reel's scenes, the wormhole and the logo
// over it, the conversation after it on short screens, and what the host's message box or the
// screen's edge used to cut off. The wide layout's own test is wide.test.ts.
// Set PHONE_SHOTS to a folder to save screenshots.
// Build first: bun scripts/build.ts welcome-push. Chrome not installed: skipped.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import type { JsonObject } from "@portal-protocol/core/v1";
import type { Browser, CDPSession, Page } from "playwright-core";
import {
  close,
  deliver,
  launchWithGpu,
  openScene,
  sceneHtml,
  status,
} from "../../engine/harness/tests/browser.ts";
import { openOps } from "../beat/part.ts";
import { ARRIVAL, finale, GLOBE, REEL, TALK } from "../parts/2-scene/lines.ts";
import { globeOpen } from "../parts/2-scene/pushes.ts";
import { toJsonObject } from "./json.ts";
import "./scene.ts";

setDefaultTimeout(90_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
const SHOTS = process.env.PHONE_SHOTS;
const W = 393;
const H = 745;
/** How far the host's message box reaches over the scene. */
const BOX = 21;

let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the phone layout's tests");
});
afterAll(() => close(browser));

const ops = (page: Page, list: JsonObject[]) =>
  deliver(page, {
    payload: { type: "custom", name: "stage", data: { ops: list } },
  });

/** The scene on a phone, live, past the arrival unless told not to be. */
async function phone(
  b: Browser,
  { width = W, height = H, arrived = true } = {},
): Promise<{ page: Page; touch: CDPSession }> {
  const page = await openScene(
    b,
    await sceneHtml(ROOT),
    width,
    height,
    2,
    join(ROOT, "dist", "scene"),
  );
  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.evaluate((box) => {
    document.documentElement.style.setProperty(
      "--scene-safe-area-inset-bottom",
      `${box}px`,
    );
  }, BOX);
  await status(page, false);
  await page.waitForFunction(() => !!window.THREE);
  if (arrived) await ops(page, [{ op: "arrive", skip: true }]);
  return { page, touch };
}
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

test("a phone's width gets the phone layout; anything a computer gives the scene is wide", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 393, 745);
  const layout = () =>
    page.evaluate(() => document.documentElement.dataset.layout);
  try {
    expect(await layout()).toBe("phone");
    for (const [width, name] of [
      [511, "phone"],
      [512, "wide"],
      [1280, "wide"],
      [360, "phone"],
    ] as const) {
      await page.setViewportSize({ width, height: 745 });
      await page.waitForTimeout(100);
      expect(await layout()).toBe(name);
    }
  } finally {
    await page.close();
  }
});

test("the arrival is one quick round circle, all in view and clear of its line", async () => {
  if (!browser) return;
  const { page } = await phone(browser, { arrived: false });
  try {
    await ops(page, [{ op: "arrive", lines: ARRIVAL }]);
    await page.waitForFunction(() =>
      document.querySelector(".mwords")?.textContent?.includes("freely"),
    );
    // From the line's first word to the end; the flight is what's drawn back.
    const seen = await page.evaluate(
      () =>
        new Promise<{ x: number; y: number; r: number; under: number }[]>(
          (done) => {
            const out: { x: number; y: number; r: number; under: number }[] =
              [];
            const look = () => {
              const P = window.Pr;
              const line = [
                ...document.querySelectorAll(".mline:not(.out) span"),
              ].map((e) => e.getBoundingClientRect().bottom);
              if (P.sr < 60)
                out.push({
                  x: P.sx,
                  y: P.sy,
                  r: P.sr,
                  under: Math.max(0, ...line),
                });
              if (window.Arrive.state === "done") done(out);
              else requestAnimationFrame(look);
            };
            look();
          },
        ),
    );
    const across = seen.map((p) => p.x);
    const down = seen.map((p) => p.y);
    const width = Math.max(...across) - Math.min(...across);
    const height = Math.max(...down) - Math.min(...down);
    expect(width).toBeGreaterThan(W * 0.35);
    expect(height / width).toBeGreaterThan(0.75);
    expect(height / width).toBeLessThan(1.25);
    for (const p of seen) {
      expect(p.x - p.r).toBeGreaterThan(0);
      expect(p.x + p.r).toBeLessThan(W);
      expect(p.y - p.r).toBeGreaterThan(p.under);
      expect(p.y + p.r).toBeLessThan(H - BOX);
    }
  } finally {
    await page.close();
  }
});

for (const [width, height] of [
  [360, 640],
  [393, 745],
  [430, 830],
] as const)
  test(`air hockey at ${width}×${height}: the whole table shows, made all the way across; the mallet is dragged, and only a hit launches the blob`, async () => {
    if (!browser) return;
    const { page, touch } = await phone(browser, { width, height });
    const state = () => page.evaluate(() => window.Hockey.state);
    const at = (u: number, v: number) =>
      page.evaluate(([a, b]) => window.Field.screen(a, b), [u, v] as const);
    const finger = (
      type: "touchStart" | "touchMove" | "touchEnd",
      x = 0,
      y = 0,
    ) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    try {
      await ops(page, [{ op: "hockey", speed: 0.55 }]);
      // How far the blob got before the table was taken as made.
      const reached = await page.evaluate(
        () =>
          new Promise<number>((done) => {
            let x = 0;
            const look = () => {
              if (window.Hockey.state?.phase === "meet") return done(x);
              x = Math.max(x, window.Pr.sx);
              requestAnimationFrame(look);
            };
            look();
          }),
      );
      const right = await at(1.05, 1.03);
      expect(reached).toBeGreaterThan(right.x);
      await page.waitForFunction(() => window.Hockey.state?.phase === "ready");
      await page.waitForTimeout(500);
      await shot(page, `hockey-${width}`);
      for (const [u, v] of [
        [-0.05, -0.03],
        [1.05, -0.03],
        [-0.05, 1.03],
        [1.05, 1.03],
      ] as const) {
        const p = await at(u, v);
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(width);
        expect(p.y).toBeGreaterThan(0);
        expect(p.y).toBeLessThan(height - BOX);
      }
      // The hint: a hand on the mallet, which goes with it to both sides, and
      // never towards the blob.
      const seen = await page.evaluate(
        () =>
          new Promise<{ us: number[]; vs: number[]; off: number }>((done) => {
            const us: number[] = [],
              vs: number[] = [];
            let off = 0;
            const t0 = performance.now();
            const look = () => {
              const you = window.Hockey.state?.you;
              const hint = document.querySelector<HTMLElement>(".hockey-hint");
              if (you && hint) {
                us.push(you.u);
                vs.push(you.v);
                const p = window.Field.screen(you.u, you.v);
                off = Math.max(
                  off,
                  Math.abs(Number.parseFloat(hint.style.left) - p.x),
                );
              }
              if (performance.now() - t0 > 3700) done({ us, vs, off });
              else requestAnimationFrame(look);
            };
            look();
          }),
      );
      expect(Math.min(...seen.us)).toBeLessThan(0.3);
      expect(Math.max(...seen.us)).toBeGreaterThan(0.7);
      expect(Math.min(...seen.vs)).toBeGreaterThan(0.82);
      expect(seen.off).toBeLessThan(2);
      // A tap on the blob does nothing, nor does one away from the mallet.
      const blob = await page.evaluate(() => [window.Pr.sx, window.Pr.sy]);
      await finger("touchStart", blob[0], blob[1]);
      await finger("touchEnd");
      const corner = await at(0.1, 0.95);
      await finger("touchStart", corner.x, corner.y);
      await finger("touchEnd");
      await page.waitForTimeout(250);
      const still = await state();
      expect(still?.phase).toBe("ready");
      expect(await page.locator(".hockey-hint.held").count()).toBe(0);
      // Taken hold of (wherever the hint has it), it's theirs at once: it
      // stays, then goes where the finger goes, for as long as the drag lasts.
      const grabbed = (await state())?.you ?? { u: 0, v: 0 };
      const mallet = await at(grabbed.u, grabbed.v);
      await finger("touchStart", mallet.x, mallet.y);
      expect(await page.locator(".hockey-hint.held").count()).toBe(1);
      expect(await page.locator(".hockey-target").count()).toBe(1);
      const taken = (await state())?.you.u ?? 0;
      await page.waitForTimeout(400);
      // (lit while it's held, and not before)
      expect(still?.glow).toBeLessThan(0.02);
      expect((await state())?.glow).toBeGreaterThan(0.95);
      expect((await state())?.you.u).toBeCloseTo(taken, 2);
      const way = mallet.x < width / 2 ? 1 : -1;
      for (let i = 1; i <= 20; i++) {
        await finger("touchMove", mallet.x + way * i * 4, mallet.y);
        await page.waitForTimeout(16);
      }
      await page.waitForTimeout(250);
      const held = (await state())?.you ?? { u: 0, v: 0 };
      const now = await at(held.u, held.v);
      expect(Math.abs(now.x - (mallet.x + way * 80))).toBeLessThan(16);
      // Up into the blob: that launches it.
      for (let i = 1; i <= 24; i++) {
        const k = i / 24;
        await finger(
          "touchMove",
          mallet.x + way * 80 + ((blob[0] ?? 0) - mallet.x - way * 80) * k,
          mallet.y + ((blob[1] ?? 0) - mallet.y) * k,
        );
        await page.waitForTimeout(16);
      }
      await page.waitForFunction(() => window.Hockey.state?.phase === "play");
      await finger("touchEnd");
      await page.waitForFunction(
        () => !document.querySelector(".hockey-hint, .hockey-target"),
      );
      await page.waitForFunction(
        () => (window.Hockey.state?.glow ?? 1) < 0.05,
        null,
        { timeout: 2000 },
      );
    } finally {
      await page.close();
    }
  });

test("the mute, the globe's big line and Continue, and the beatmaker's picker are all clear", async () => {
  if (!browser) return;
  const { page } = await phone(browser);
  const box = (selector: string) =>
    page.evaluate((s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      if (!r) throw new Error(`no ${s}`);
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }, selector);
  try {
    const mute = await box(".sfx-mute");
    expect(mute.top).toBeLessThan(20);
    expect(mute.right).toBeGreaterThan(W - 20);
    // The big line fits across.
    await ops(page, [
      { op: "globe", form: 0.5 },
      { op: "captions", voice: "globe", label: "GLOBE EXPLORER AGENT" },
      { op: "caption.big" },
    ]);
    await deliver(page, {
      payload: {
        type: "messageEnd",
        content: [{ type: "text", text: "Here is what I found!" }],
      },
    });
    await page.waitForTimeout(1500);
    const words = await page.evaluate(() =>
      [...document.querySelectorAll("#caption .w")].map((e) => {
        const r = e.getBoundingClientRect();
        return [r.left, r.right];
      }),
    );
    expect(words.length).toBeGreaterThan(3);
    for (const [left = -1, right = W + 1] of words) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(W);
    }
    // Its glow is in shadows, never filters (webkit-memory.test.ts has why).
    const glow = await page.evaluate(() => {
      const w = document.querySelector("#caption.big .w");
      const css = w && getComputedStyle(w);
      return css ? [css.filter, css.textShadow] : [];
    });
    expect(glow[0]).toBe("none");
    expect(glow[1]).toContain("42px");
    await ops(page, [{ op: "ask", continue: "Continue", field: false }]);
    await page.waitForSelector(".globe-ask.on");
    const tap = await page.evaluate(() => {
      const b = document.querySelector(".globe-ask .continue button");
      if (!b) return [];
      return [
        getComputedStyle(b).getPropertyValue("-webkit-tap-highlight-color"),
        String(b.getBoundingClientRect().height),
      ];
    });
    expect(tap[0]).toBe("rgba(0, 0, 0, 0)");
    expect(Number(tap[1])).toBeGreaterThanOrEqual(44);
    expect(Number(tap[1])).toBeLessThan(56);
    // The picker's buttons, over the host's message box.
    await ops(page, [
      { op: "ask.close" },
      { op: "globe.close" },
      { op: "look", step: 3 },
      ...openOps({ intro: false, done: "part.beat.done" }).map(toJsonObject),
    ]);
    await page.waitForFunction(() => window.Beat.state?.deep === true);
    await page.waitForTimeout(1500);
    const console = await box(".bm .maker");
    expect(console.top).toBeGreaterThan(mute.bottom);
    for (const s of [0, 6, 8])
      await page.click(`.bm .cell[data-s="${s}"]`, { force: true });
    await page.waitForSelector(".bm .picker.on");
    await page.waitForTimeout(900);
    await shot(page, "picker");
    for (const button of ["pick-cancel", "pick-add"])
      expect((await box(`.bm [data-bm="${button}"]`)).bottom).toBeLessThan(
        H - BOX,
      );
  } finally {
    await page.close();
  }
});

for (const [width, height] of [
  [360, 640],
  [393, 745],
  [430, 830],
] as const)
  test(`the pads at ${width}×${height}: big enough, swiped both ways without a press, and still while the beat plays`, async () => {
    if (!browser) return;
    const { page, touch } = await phone(browser, { width, height });
    const look = () =>
      page.evaluate(() => {
        const q = (s: string) => {
          const e = document.querySelector(s);
          if (!e) throw new Error(`no ${s}`);
          return e;
        };
        const wrap = q(".bm .grid-wrap");
        const cell = q(".bm .cell").getBoundingClientRect();
        return {
          x: wrap.scrollLeft,
          y: wrap.scrollTop,
          tall: wrap.scrollHeight > wrap.clientHeight,
          pad: Math.min(cell.width, cell.height),
          name: q(".bm .label").getBoundingClientRect().left,
          on: document.querySelectorAll(".bm .cell.on").length,
          // Nothing of the console off the screen, or under the message box.
          top: q(".bm .top").scrollWidth - q(".bm .top").clientWidth,
          bottom: q(".bm .maker").getBoundingClientRect().bottom,
          scrolls: q(".bm").scrollHeight - q(".bm").clientHeight,
          // Where the 3D keys are, and where the pads are swiped to.
          keys: [window.BeatSwipe.view.x, window.BeatSwipe.view.y],
        };
      });
    /** A swipe from a pad in the middle. */
    const swipe = async (dx: number, dy: number) => {
      const [x = 0, y = 0] = await page.evaluate(() => {
        const r = document
          .querySelector(".bm .grid-wrap")
          ?.getBoundingClientRect();
        return r ? [r.left + r.width * 0.6, r.top + r.height * 0.5] : [];
      });
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      for (let i = 1; i <= 12; i++) {
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: x + (dx * i) / 12, y: y + (dy * i) / 12 }],
        });
        await page.waitForTimeout(16);
      }
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await page.waitForTimeout(700);
    };
    try {
      const ids = "kick snare hat conga bass clap tom pluck shaker cowbell";
      const rows = ids.split(" ").map((id) => ({
        id,
        cells: id === "kick" ? "y...y...y...y..." : "................",
      }));
      await ops(page, [
        { op: "look", step: 3 },
        ...openOps({ intro: false, done: "part.beat.done" }).map(toJsonObject),
        {
          op: "beat.open",
          intro: false,
          done: "part.beat.done",
          amplify: "part.beat.amplify",
          rows,
          free: true,
        },
      ]);
      await page.waitForFunction(() => window.Beat.state?.deep === true);
      await page.waitForSelector('.bm [data-bm="amp"].on');
      await page.waitForTimeout(1500);
      const first = await look();
      expect(first.pad).toBeGreaterThan(37);
      expect(first.tall).toBe(true);
      expect(first.bottom).toBeLessThan(height - BOX);
      expect(first.scrolls).toBe(0);
      // A tap presses; a swipe that starts on a pad doesn't.
      await page.click('.bm .cell[data-r="0"][data-s="1"]', { force: true });
      expect((await look()).on).toBe(first.on + 1);
      // Left alone, the pads slide a little along the beat, under a hand, and
      // back. A touch stops it, and the pad under the finger is the one
      // pressed.
      const hand = () => page.waitForSelector(".bm .swipe-hand");
      const gone = () =>
        page.waitForFunction(() => !document.querySelector(".bm .swipe-hand"));
      await hand();
      await page.waitForFunction(
        () => (document.querySelector(".bm .grid-wrap")?.scrollLeft ?? 0) > 60,
      );
      await gone();
      expect((await look()).x).toBeLessThan(2);
      await hand();
      await page.waitForFunction(
        () => (document.querySelector(".bm .grid-wrap")?.scrollLeft ?? 0) > 60,
      );
      const under = await page.evaluate(() => {
        const r = document
          .querySelector(".bm .grid-wrap")
          ?.getBoundingClientRect();
        return r ? [r.left + r.width * 0.6, r.top + r.height * 0.45] : [];
      });
      const [ux = 0, uy = 0] = under;
      const lit = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>(".bm .cell")].map((c) =>
            c.classList.contains("on"),
          ),
        );
      const before = await lit();
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: ux, y: uy }],
      });
      const stopped = await look();
      const touched = await page.evaluate(
        ([x, y]) =>
          [...document.querySelectorAll(".bm .cell")].findIndex((c) =>
            c.contains(document.elementFromPoint(x ?? 0, y ?? 0)),
          ),
        under,
      );
      await page.waitForTimeout(300);
      expect((await look()).x).toBe(stopped.x);
      expect(await page.locator(".bm .swipe-hand").count()).toBe(0);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await page.waitForTimeout(200);
      const changes = async (was: boolean[]) =>
        (await lit()).flatMap((on, i) => (on === was[i] ? [] : [i]));
      // the touch that stopped it: its pad at most (it can land between two)
      expect(await changes(before)).toEqual(touched < 0 ? [] : [touched]);
      // and then a tap on a pad: that one, once, and no other
      const pad = await page.evaluate(() => {
        const box = document
          .querySelector(".bm .grid-wrap")
          ?.getBoundingClientRect();
        if (!box) return null;
        const cells = [...document.querySelectorAll(".bm .cell")];
        const i = cells.findIndex((c) => {
          const r = c.getBoundingClientRect();
          return (
            r.left > box.left + box.width * 0.45 &&
            r.right < box.right - 20 &&
            r.top > box.top + 30
          );
        });
        const r = cells[i]?.getBoundingClientRect();
        return r
          ? { i, x: r.left + r.width / 2, y: r.top + r.height / 2 }
          : null;
      });
      if (!pad) throw new Error("no pad in view");
      const was = await lit();
      for (const type of ["touchStart", "touchEnd"] as const)
        await touch.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: type === "touchStart" ? [{ x: pad.x, y: pad.y }] : [],
        });
      await page.waitForTimeout(200);
      expect(await changes(was)).toEqual([pad.i]);
      await page.evaluate(() => {
        const wrap = document.querySelector(".bm .grid-wrap");
        if (wrap) wrap.scrollLeft = 0;
      });
      first.on = (await look()).on - 1;
      await swipe(-150, 0);
      const across = await look();
      expect(across.x).toBeGreaterThan(80);
      expect(across.on).toBe(first.on + 1);
      // (the console leans back: a name's edge is a hair off as it's tilted)
      expect(Math.abs(across.name - first.name)).toBeLessThan(2);
      // Been that way: now it's the instruments below that are shown.
      await hand();
      await page.waitForFunction(
        () => (document.querySelector(".bm .grid-wrap")?.scrollTop ?? 0) > 30,
      );
      expect((await look()).x).toBe(across.x);
      await gone();
      await swipe(0, -110);
      const below = await look();
      expect(below.y).toBeGreaterThan(40);
      expect(below.on).toBe(first.on + 1);
      expect(below.keys).toEqual([below.x, below.y]);
      // The beat plays on, a bar and more: it stays where they left it.
      expect(await page.evaluate(() => window.Beat.state?.playing)).toBe(true);
      // Been both ways: the hand is done, too.
      await page.waitForTimeout(5000);
      expect(await page.locator(".bm .swipe-hand").count()).toBe(0);
      expect(await look()).toMatchObject({ x: below.x, y: below.y });
      // A pad tapped there is the one under the finger.
      const spot = await page.evaluate(() => {
        const r = document
          .querySelector('.bm .cell[data-r="4"][data-s="6"]')
          ?.getBoundingClientRect();
        return r ? [r.left + r.width / 2, r.top + r.height / 2] : [];
      });
      await page.mouse.click(spot[0] ?? 0, spot[1] ?? 0);
      expect(
        await page.evaluate(
          () => window.Beat.state?.rows.find((r) => r.id === "bass")?.cells[6],
        ),
      ).toBe("y");
      // Amplify: it lands on a pad in view, and all of the console still fits.
      for (const level of [1, 2]) {
        await page.click('.bm [data-bm="amp"]', { force: true });
        await page.waitForFunction(
          () => window.BeatBot.state?.mode === "stand",
          null,
          { timeout: 12_000 },
        );
        const bot = await page.evaluate(() => window.BeatBot.state);
        expect(bot?.x).toBeGreaterThan(0);
        expect(bot?.x).toBeLessThan(width);
        await page.waitForFunction(() => window.Beat.state?.busy === false);
        await page.waitForTimeout(1500);
        await shot(page, `pads-${width}-${level}`);
        const after = await look();
        expect(after.x).toBeCloseTo(below.x, -1);
        expect(after.top).toBe(0);
        expect(after.bottom).toBeLessThan(height - BOX);
        if (await page.evaluate(() => window.Beat.state?.final)) break;
      }
    } finally {
      await page.close();
    }
  });

for (const [width, height] of [
  [360, 640],
  [393, 745],
  [430, 830],
] as const)
  test(`the globe at ${width}×${height}: whole at every step, with all that's round it on screen; pinched; then small under its card`, async () => {
    if (!browser) return;
    const { page, touch } = await phone(browser, { width, height });
    /** The globe's outline, from where its dots are drawn. */
    const globe = () =>
      page.evaluate(() => {
        let [left, top, right, bottom] = [1e9, 1e9, -1e9, -1e9];
        for (let i = 0; i < 1500; i++) {
          const y = (i / 1500) * 2 - 1;
          const r = Math.sqrt(1 - y * y);
          const a = i * 2.39996;
          const q = window.Globe.screenOf([
            r * Math.cos(a),
            y,
            r * Math.sin(a),
          ]);
          left = Math.min(left, q.x);
          right = Math.max(right, q.x);
          top = Math.min(top, q.y);
          bottom = Math.max(bottom, q.y);
        }
        return { left, top, right, bottom };
      });
    const box = (selector: string) =>
      page.evaluate((s) => {
        const r = document.querySelector(s)?.getBoundingClientRect();
        if (!r) throw new Error(`no ${s}`);
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }, selector);
    type Box = Awaited<ReturnType<typeof box>>;
    /** On screen, clear of the host's box, and in this order downwards. */
    const stacked = (...boxes: Box[]) => {
      let above = 0;
      for (const b of boxes) {
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(width);
        expect(b.top).toBeGreaterThanOrEqual(above);
        above = b.bottom;
      }
      expect(above).toBeLessThan(height - BOX);
    };
    const state = () => page.evaluate(() => window.Globe.state);
    const fingers = (
      type: "touchStart" | "touchMove" | "touchEnd",
      ...at: [number, number][]
    ) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at.map(([x, y], id) => ({ x, y, id })),
      });
    try {
      for (const it of globeOpen(() => 0.3)) {
        if ("ops" in it && it.ops) await ops(page, it.ops.map(toJsonObject));
      }
      // While it forms, and once it's there.
      await page.waitForFunction(() => window.Globe.state?.formed === 1, null, {
        timeout: 30_000,
      });
      stacked(await globe());
      await page.waitForSelector(".globe-pick.on", { timeout: 30_000 });
      await deliver(page, {
        payload: {
          type: "messageEnd",
          content: [{ type: "text", text: GLOBE.pick }],
        },
      });
      await page.waitForFunction(() =>
        document.querySelector("#caption")?.textContent?.includes("zoom"),
      );
      await page.waitForTimeout(2000);
      const line = await page.evaluate(
        () => document.querySelector("#caption")?.textContent,
      );
      expect(line).toContain("Pinch to zoom in.");
      expect(line).not.toContain("Scroll");
      const whole = await globe();
      expect(whole.right - whole.left).toBeGreaterThan(width * 0.75);
      stacked(whole, await box("#caption"), await box(".globe-pick .chips"));
      const chips = await page.evaluate(() =>
        [...document.querySelectorAll(".globe-pick .chips button")].map((b) => {
          const r = b.getBoundingClientRect();
          return [r.left, r.right];
        }),
      );
      expect(chips.length).toBeGreaterThan(3);
      for (const [left = -1, right = 1e9] of chips) {
        expect(left).toBeGreaterThanOrEqual(0);
        expect(right).toBeLessThanOrEqual(width);
      }
      await shot(page, `globe-${width}-pick`);
      // Two fingers apart: nearer, the spot between them still between them.
      // It picks nothing, nor does letting go one finger at a time.
      const x = width / 2 + 30,
        y = (whole.top + whole.bottom) / 2 - 20;
      const spot = () =>
        page.evaluate(([a, b]) => window.Globe.under(a, b), [x, y] as const);
      const was = await spot();
      await fingers("touchStart", [x - 30, y]);
      await fingers("touchStart", [x - 30, y], [x + 30, y]);
      for (let i = 1; i <= 15; i++) {
        await fingers("touchMove", [x - 30 - i * 2, y], [x + 30 + i * 2, y]);
        await page.waitForTimeout(16);
      }
      await page.waitForTimeout(500);
      expect((await state())?.zoom).toBeCloseTo(2, 1);
      const is = await spot();
      expect(Math.abs((is?.lat ?? 90) - (was?.lat ?? -90))).toBeLessThan(5);
      expect(Math.abs((is?.lon ?? 180) - (was?.lon ?? -180))).toBeLessThan(5);
      await fingers("touchEnd", [x + 60, y]);
      await fingers("touchEnd");
      await page.waitForTimeout(200);
      expect((await state())?.chosen).toBeNull();
      // Together again, past where it started: whole, and no smaller.
      await fingers("touchStart", [x - 80, y]);
      await fingers("touchStart", [x - 80, y], [x + 80, y]);
      for (let i = 1; i <= 15; i++) {
        await fingers("touchMove", [x - 80 + i * 4, y], [x + 80 - i * 4, y]);
        await page.waitForTimeout(16);
      }
      await fingers("touchEnd");
      await page.waitForTimeout(400);
      expect((await state())?.zoom).toBeCloseTo(1, 2);
      expect((await state())?.chosen).toBeNull();
      // One finger, a tap on land: chosen.
      const land = await page.evaluate(
        ([w, top, bottom]) => {
          for (let v = 0.5; v < 0.8; v += 0.02)
            for (let u = 0.3; u < 0.7; u += 0.02) {
              const px = u * w,
                py = top + v * (bottom - top);
              if (window.Globe.under(px, py)?.land) return [px, py];
            }
          return [];
        },
        [width, whole.top, whole.bottom] as const,
      );
      await fingers("touchStart", [land[0] ?? 0, land[1] ?? 0]);
      await fingers("touchEnd");
      await page.waitForSelector(".globe-pick.chosen");
      await page.waitForTimeout(700);
      stacked(
        await box("#caption"),
        await box(".globe-pick .chips"),
        await box(".globe-pick .confirm"),
      );
      // The find: large with its line, then small under the card, still lit.
      await ops(page, [
        { op: "globe.pick.close" },
        { op: "globe.mark", lat: 35.01, lon: 135.77 },
        { op: "globe.fly", lat: 35.01, lon: 135.77, s: 0.5 },
        { op: "caption.big" },
      ]);
      await page.waitForFunction(() => !window.Globe.state?.flying);
      const landed = await globe();
      stacked(landed);
      const text =
        "It was the seat of the imperial court for over a thousand years. ";
      await ops(page, [
        {
          op: "panel",
          name: "Llanfairpwllgwyngyllgogerychwyrndrobwll",
          description: "A place with a long name",
          lat: 35.01,
          lon: 135.77,
          paragraphs: [text.repeat(6), text.repeat(6)],
        },
        { op: "ask", continue: "Continue", field: false },
      ]);
      await page.waitForSelector(".globe-ask.on");
      await page.waitForTimeout(1600);
      const small = await globe();
      expect(small.right - small.left).toBeLessThan(
        (landed.right - landed.left) * 0.65,
      );
      const card = await box(".globe-panel");
      stacked(
        await box(".sfx-mute"),
        card,
        await box(".globe-ask .continue button"),
        small,
      );
      expect(card.right - card.left).toBeGreaterThan(width * 0.9);
      const place = await page.evaluate(() =>
        window.Globe.screenOf(window.Globe.state?.mark?.p ?? [0, 0, 1]),
      );
      const middle = (small.left + small.right) / 2;
      expect(Math.abs(place.x - middle)).toBeLessThan(
        (small.right - small.left) / 4,
      );
      await shot(page, `globe-${width}-card`);
      // It scrolls to its end, and nothing in it is cut off at the side.
      const end = await page.evaluate(() => {
        const s = document.querySelector(".globe-panel .scroll");
        if (!s) return null;
        s.scrollTop = 1e6;
        return { down: s.scrollTop, over: s.scrollWidth - s.clientWidth };
      });
      expect(end?.down).toBeGreaterThan(50);
      expect(end?.over).toBe(0);
      await page.waitForSelector(".globe-panel.end");
      // Continue: the card goes, and it's whole in the middle again.
      await ops(page, [
        { op: "ask.close" },
        { op: "panel.close" },
        { op: "globe.fly", home: true, s: 1 },
      ]);
      await page.waitForTimeout(1500);
      const home = await globe();
      stacked(home);
      expect(home.right - home.left).toBeGreaterThan(width * 0.75);
    } finally {
      await page.close();
    }
  });

/** Seconds into the reel at which its scenes are looked at. */
const REEL_AT = [
  3.6, 4.4, 4.9, 5.8, 7, 8.6, 9.4, 10.4, 11.8, 13.5, 14.6, 15.7, 17, 19, 21, 23,
  24.6, 25.7, 27.9, 29.1, 30.6, 31.6, 33, 34, 35.4, 36.4, 37.8, 39, 40.95, 42.9,
];
/** When all that the board and the score have written is there. */
const WRITTEN = [33, 37.8];
/** When the words must be right by the blob: all but where they'd cover the
 * picture (the crossword, the storybook, the poster) and as it leaves the
 * house for the sky. */
const BY_BLOB = [3.6, 4.4, 4.9, 8.6, 9.4, 29.1, 31.6, 34, 36.4, 40.95];
/** Where they stay still over a blob that darts: only never under it. */
const STILL = [39];
type Box = { what: string; map: boolean; at: number[] };

test("the reel on a phone: every panel and word on screen, none over another, the blob's words by the blob", async () => {
  if (!browser) return;
  const b = browser;
  await Promise.all(
    [
      [360, 640],
      [393, 745],
      [430, 830],
    ].map(async ([width = W, height = H]) => {
      const { page } = await phone(b, { width, height });
      try {
        await ops(page, [toJsonObject({ op: "reel", ...REEL })]);
        await page.waitForFunction(() => window.Reel.engine.now > 0);
        let panels = 0,
          near = 0;
        for (const at of REEL_AT) {
          await page.evaluate((t) => {
            const R = window.Reel.engine;
            if (R.held) R.resume();
            // (the flashes at their own speed: the blob moves on the page's clock)
            R.rate = R.now < 28 && t < 28 ? 2 : 1;
            R.holdAt = t;
          }, at);
          await page.waitForFunction(
            (t) => {
              const R = window.Reel.engine;
              return R.held && Math.abs(R.now - t) < 0.01;
            },
            at,
            { timeout: 60_000 },
          );
          await page.waitForTimeout(500); // what left fades on the page's clock
          await shot(page, `reel-${width}-${at}`);
          const { out: seen, gap } = await page.evaluate(
            (written) => {
              const out: Box[] = [];
              let gap: number | null = null;
              const add = (el: Element, map = false) => {
                const r = el.getBoundingClientRect();
                out.push({
                  what: el.textContent ?? "",
                  map,
                  at: [r.left, r.top, r.right, r.bottom],
                });
              };
              for (const el of document.querySelectorAll(
                ".reel-tag, .reel-label",
              ))
                if (Number(getComputedStyle(el).opacity) > 0.5) {
                  // (a mark in the fridge is a point: its name is what's there)
                  const name = el.matches(".fridge-mark")
                    ? el.querySelector("span")
                    : el;
                  if (name) add(name, el.matches(".place, .water, .river"));
                }
              const line = document.querySelector(".mline:not(.out)");
              for (const el of line?.querySelectorAll("span") ?? []) add(el);
              const mute = document.querySelector(".sfx-mute");
              if (mute) add(mute);
              // the blob's words, as one, and how far they are from the blob
              if (line?.querySelector(".lead")) {
                const r = [...line.querySelectorAll("span")].map((el) =>
                  el.getBoundingClientRect(),
                );
                const l = Math.min(...r.map((b) => b.left)),
                  right = Math.max(...r.map((b) => b.right)),
                  t = Math.min(...r.map((b) => b.top)),
                  bottom = Math.max(...r.map((b) => b.bottom));
                const { sx, sy, sr } = window.Pr;
                const dx = Math.max(l - sx, 0, sx - right),
                  dy = Math.max(t - sy, 0, sy - bottom);
                gap = Math.hypot(dx, dy) - sr;
              }
              // what's drawn, not on the page: the board's and the score's
              // writing, and the blob, which keeps off it
              if (written) {
                const now = window.Reel.engine.now;
                const seg = window.Reel.program(JSON.parse(written)).findLast(
                  (s) => s.start <= now,
                );
                const marks = seg?.scene.marks ?? [];
                if (!marks.length) throw new Error("nothing is written");
                for (const m of marks)
                  out.push({
                    what: m.what,
                    map: false,
                    at: [m.x0, m.y0, m.x1, m.y1],
                  });
                const { sx, sy, sr } = window.Pr;
                out.push({
                  what: "the blob",
                  map: false,
                  at: [sx - sr, sy - sr, sx + sr, sy + sr],
                });
              }
              return { out, gap };
            },
            WRITTEN.includes(at) ? JSON.stringify(REEL) : null,
          );
          if (gap != null && STILL.includes(at))
            expect(gap).toBeGreaterThan(-4);
          if (gap != null && BY_BLOB.includes(at)) {
            near++;
            const where = `${width} at ${at}: the words are ${gap} px off`;
            expect(gap, where).toBeGreaterThan(-4); // not over it
            expect(gap, where).toBeLessThan(60); // (it bobs)
          }
          for (const { what, at: box, map } of seen) {
            const [l = 0, t = 0, r = 0, bottom = 0] = box;
            // a place on the map can be out of view, but not cut
            if (map && (r < 0 || l > width || t > height - BOX)) continue;
            const where = `${width} at ${at}: "${what}" ${box.map(Math.round)}`;
            expect(l, where).toBeGreaterThanOrEqual(map ? -4 : 4);
            expect(r, where).toBeLessThanOrEqual(width + (map ? 4 : -4));
            expect(t, where).toBeGreaterThanOrEqual(0);
            if (!map) expect(bottom, where).toBeLessThanOrEqual(height - BOX);
          }
          // (the map's names lie on the map, under the panels)
          const solid = seen.filter((s) => !s.map);
          panels += solid.length;
          for (const [i, x] of solid.entries())
            for (const y of solid.slice(i + 1)) {
              const [al = 0, at0 = 0, ar = 0, ab = 0] = x.at;
              const [bl = 0, bt = 0, br = 0, bb = 0] = y.at;
              const over =
                Math.min(ar, br) - Math.max(al, bl) > 1 &&
                Math.min(ab, bb) - Math.max(at0, bt) > 1;
              expect(
                over,
                `${width} at ${at}: "${x.what}" over "${y.what}"`,
              ).toBe(false);
            }
        }
        expect(panels).toBeGreaterThan(110);
        expect(near).toBeGreaterThanOrEqual(8);
      } finally {
        await page.close();
      }
    }),
  );
});

test("the logo on a phone: a wormhole with a band of scenes from rim to rim, dark over and under it, the far ones round it, and the wordmark wider than it", async () => {
  if (!browser) return;
  const b = browser;
  await Promise.all(
    [
      [360, 640],
      [393, 745],
      [430, 830],
    ].map(async ([width = W, height = H]) => {
      const { page } = await phone(b, { width, height });
      try {
        await ops(page, [toJsonObject({ op: "finale", ...finale() })]);
        const until = (beat: "vistaAt" | "logoEnd", s: number) =>
          page.waitForFunction(
            ({ beat, s }) => {
              const { t, times } = window.Finale;
              const at = times?.[beat];
              return at != null && t >= at + s;
            },
            { beat, s },
            { timeout: 60_000 },
          );
        const place = async () => {
          const at = await page.evaluate(() => window.Finale.hole);
          if (!at) throw new Error("no wormhole");
          expect(at.x - at.r).toBeGreaterThan(20);
          expect(at.x + at.r).toBeLessThan(width - 20);
          for (const far of at.far) {
            expect(far.x - far.r).toBeGreaterThan(0);
            expect(far.x + far.r).toBeLessThan(width);
            expect(far.y - far.r).toBeGreaterThan(0);
            expect(far.y + far.r).toBeLessThan(height - BOX);
            // clear of the wormhole
            expect(Math.hypot(far.x - at.x, far.y - at.y)).toBeGreaterThan(
              at.r + far.r + 6,
            );
          }
          return at;
        };
        await until("vistaAt", 0.8);
        const open = await place();
        const png = await page.screenshot(
          SHOTS ? { path: join(SHOTS, `logo-${width}-open.png`) } : {},
        );
        // how much of it is lit: all of it, and by the rim at each side
        const lit = await page.evaluate(
          async ({ url, x, y, r }) => {
            const img = new Image();
            img.src = url;
            await img.decode();
            const cv = document.createElement("canvas");
            cv.width = innerWidth;
            cv.height = innerHeight;
            const g = cv.getContext("2d");
            if (!g) throw new Error("no 2D context");
            g.drawImage(img, 0, 0, cv.width, cv.height);
            const d = g.getImageData(0, 0, cv.width, cv.height).data;
            const share = (dx0: number, dx1: number, dy: number) => {
              let n = 0,
                on = 0;
              for (let v = -dy; v <= dy; v += 0.02)
                for (let u = dx0; u <= dx1; u += 0.02) {
                  if (Math.hypot(u, v) > 0.95) continue;
                  const i =
                    (Math.round(y + v * r) * cv.width + Math.round(x + u * r)) *
                    4;
                  n++;
                  if ((d[i] ?? 0) + (d[i + 1] ?? 0) + (d[i + 2] ?? 0) > 200)
                    on++;
                }
              return on / n;
            };
            return {
              all: share(-1, 1, 1),
              left: share(-0.92, -0.7, 0.2),
              right: share(0.7, 0.92, 0.2),
            };
          },
          {
            url: `data:image/png;base64,${png.toString("base64")}`,
            x: open.x,
            y: open.y,
            r: open.r,
          },
        );
        const where = `${width}: ${JSON.stringify(lit)}`;
        expect(lit.all, where).toBeGreaterThan(0.45); // mostly scenes
        expect(lit.all, where).toBeLessThan(0.82); // but not all of it
        expect(lit.left, where).toBeGreaterThan(0.35);
        expect(lit.right, where).toBeGreaterThan(0.35);
        await until("logoEnd", 0.8);
        await shot(page, `logo-${width}`);
        const rest = await place();
        const mark = await page.evaluate(() => {
          const m = document
            .querySelector(".finale-logo")
            ?.getBoundingClientRect();
          return m ? { left: m.left, right: m.right } : null;
        });
        if (!mark) throw new Error("no wordmark");
        expect(mark.left).toBeGreaterThan(8);
        expect(mark.right).toBeLessThan(width - 8);
        expect(mark.right - mark.left).toBeGreaterThan(rest.r * 2 * 1.3);
      } finally {
        await page.close();
      }
    }),
  );
});

test("the conversation at the end on a phone, however short: the panel, the first message and the mute are clear of each other, and so are the bar and what's said after", async () => {
  if (!browser) return;
  const b = browser;
  await Promise.all(
    [
      [360, 480],
      [375, 553],
      [393, 600],
      [393, 745],
      [430, 830],
    ].map(async ([width = W, height = H]) => {
      const { page } = await phone(b, { width, height });
      const clear = async (when: string) => {
        const seen = await page.evaluate(() => {
          const panel = document.querySelector(".talk-panel");
          const messages = [...document.querySelectorAll(".talk-msg")];
          const at = (what: string, el?: Element | null) => {
            const r = el?.getBoundingClientRect();
            return { what, at: r ? [r.left, r.top, r.right, r.bottom] : [] };
          };
          return [
            at("the panel", panel),
            at("the mute", document.querySelector(".sfx-mute")),
            at("the newest message", messages.at(-1)),
          ];
        });
        for (const [i, x] of seen.entries()) {
          const [l = -1, t = -1, r = 9999, bottom = 9999] = x.at;
          const where = `${width}×${height}, ${when}: ${x.what} ${x.at.map(Math.round)}`;
          expect(l, where).toBeGreaterThanOrEqual(8);
          expect(t, where).toBeGreaterThanOrEqual(8);
          expect(r, where).toBeLessThanOrEqual(width - 8);
          expect(bottom, where).toBeLessThanOrEqual(height - BOX - 8);
          for (const y of seen.slice(i + 1)) {
            const [bl = 0, bt = 0, br = 0, bb = 0] = y.at;
            const over =
              Math.min(r, br) - Math.max(l, bl) > 0 &&
              Math.min(bottom, bb) - Math.max(t, bt) > 0;
            expect(
              over,
              `${where}, over ${y.what} ${y.at.map(Math.round)}`,
            ).toBe(false);
          }
        }
      };
      const echo = (command: JsonObject) =>
        deliver(page, { payload: { type: "echoCommand", command } });
      try {
        await ops(page, [toJsonObject({ op: "talk", ...TALK })]);
        await page.waitForFunction(() => window.Talk.items.length === 1);
        await page.waitForTimeout(2200);
        await shot(page, `talk-${width}x${height}-1`);
        await clear("as it opens");
        for (const button of await page.locator(".talk-panel button").all())
          expect(await button.isVisible()).toBe(true);
        await echo({ type: "custom", name: "part.talk", data: {} });
        await echo({
          type: "prompt",
          content: [{ type: "text", text: "What is Agency?" }],
        });
        await page.waitForTimeout(1500);
        await clear("once they've spoken");
        await deliver(page, {
          payload: {
            type: "messageEnd",
            content: [
              {
                type: "text",
                text: "Agency is where agents live. ".repeat(16),
              },
            ],
          },
        });
        await page.waitForTimeout(1800);
        await shot(page, `talk-${width}x${height}-2`);
        await clear("after a long answer");
        for (const button of await page.locator(".talk-panel button").all())
          expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(
            44,
          );
      } finally {
        await page.close();
      }
    }),
  );
});

test("the edges: a very short screen keeps a globe, a small one shows the coordinates whole, a card that fits doesn't fade, and a phone turned wide gets the whole panel back", async () => {
  if (!browser) return;
  const { page } = await phone(browser, { width: 480, height: 333 });
  try {
    const lay = await page.evaluate(() => window.GlobePhone.lay());
    expect(lay.globe.d).toBeGreaterThan(100);
    expect(lay.small.d).toBeGreaterThan(40);

    await page.setViewportSize({ width: 320, height: 640 });
    await ops(page, [
      { op: "globe", form: 0.5 },
      { op: "globe.mark", lat: -38.7, lon: -179.1 },
      { op: "globe.fly", lat: -38.7, lon: -179.1, s: 0 },
      {
        op: "panel",
        name: "Here",
        lat: -38.7223,
        lon: -179.1393,
        paragraphs: ["One line."],
        images: [],
      },
    ]);
    await page.waitForSelector(".globe-panel.on");
    await page.waitForTimeout(900);
    const card = await page.evaluate(() => {
      const s = document.querySelector(".globe-panel .scroll");
      const c = document.querySelector(".globe-panel .coords");
      if (!s || !c) return null;
      return {
        over: s.scrollWidth - s.clientWidth,
        down: s.scrollHeight - s.clientHeight,
        coords: c.getBoundingClientRect().right,
        end: !!document.querySelector(".globe-panel.end"),
      };
    });
    expect(card?.over).toBe(0);
    expect(card?.coords).toBeLessThan(320 - 12);
    expect(card?.end).toBe((card?.down ?? 9) < 8);
    await ops(page, [{ op: "panel.close" }, { op: "globe.close" }]);
    await page.waitForTimeout(1600);

    await page.setViewportSize({ width: 360, height: 420 });
    await ops(page, [toJsonObject({ op: "talk", ...TALK })]);
    await page.waitForFunction(() => window.Talk.items.length === 1);
    await deliver(page, {
      payload: {
        type: "echoCommand",
        command: { type: "custom", name: "part.talk", data: {} },
      },
    });
    await deliver(page, {
      payload: {
        type: "echoCommand",
        command: { type: "prompt", content: [{ type: "text", text: "Hi" }] },
      },
    });
    await page.waitForTimeout(900);
    await page.setViewportSize({ width: 900, height: 700 });
    await page.waitForTimeout(500);
    const cut = await page.evaluate(() => {
      const p = document.querySelector<HTMLElement>(".talk-panel");
      return p
        ? [
            p.className.includes("no-t"),
            p.style.getPropertyValue("--tiles"),
            p.querySelector<HTMLElement>(".tp-strip")?.offsetHeight ?? 0,
          ]
        : [];
    });
    expect(cut[0]).toBe(false);
    expect(cut[1]).toBe("");
    expect(cut[2]).toBeGreaterThan(100);
  } finally {
    await page.close();
  }
});
