// The wide layout stays as it is while the phone layout changes
// (engine/stage/kit/layout.js): where things are in each moment, at three
// window sizes, against what was recorded in wide.json. Places and sizes, not
// pixels: the waves and the blob never look the same twice.
//
// Meant to change the wide layout? Record it again, and read the diff:
//   WIDE_RECORD=1 bun test ./onboarding/tests/wide.test.ts
// Build first: bun scripts/build.ts welcome-push. Chrome not installed: skipped.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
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
import { openOps } from "../beat/part.ts";
import type { Outcome } from "../part.ts";
import { ARRIVAL, finale, REEL } from "../parts/2-scene/lines.ts";
import { globeOpen } from "../parts/2-scene/pushes.ts";
import { toJsonObject } from "./json.ts";
import "./scene.ts";

setDefaultTimeout(120_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
const FILE = join(import.meta.dir, "wide.json");
const RECORD = !!process.env.WIDE_RECORD;
/** How far a place may be from the record (CSS px). */
const NEAR = 3;
const SIZES = [
  [1280, 800],
  [1440, 900],
  [2560, 1440],
] as const;

/** Places in a moment, by name: numbers in CSS px. */
type Places = Record<string, number[]>;
const recorded: Record<string, Places> = JSON.parse(
  await readFile(FILE, "utf8"),
);

let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the wide layout's tests");
});
afterAll(async () => {
  await close(browser);
  if (RECORD && browser)
    await writeFile(FILE, `${JSON.stringify(recorded, null, 2)}\n`);
});

async function play(page: Page, outcome: Outcome) {
  for (const it of outcome) {
    if ("say" in it && it.say)
      await deliver(page, {
        payload: {
          type: "messageEnd",
          content: [{ type: "text", text: it.say }],
        },
      });
    if ("ops" in it && it.ops) await ops(page, it.ops.map(toJsonObject));
  }
}
const ops = (page: Page, list: JsonObject[]) =>
  deliver(page, {
    payload: { type: "custom", name: "stage", data: { ops: list } },
  });

/** The boxes of what's there, by selector: left, top, width, height. */
const boxes = (page: Page, selectors: string[]): Promise<Places> =>
  page.evaluate(
    (list) =>
      Object.fromEntries(
        list.map((s) => {
          const r = document.querySelector(s)?.getBoundingClientRect();
          return [s, r ? [r.left, r.top, r.width, r.height] : []];
        }),
      ),
    selectors,
  );

const MOMENTS = {
  // The arrival's figure of eight: how far it goes, and the mute.
  async arrive(page) {
    await ops(page, [{ op: "arrive", lines: ARRIVAL }]);
    await page.waitForFunction(() => window.Arrive.state === "playing");
    const reach = await page.evaluate(
      () =>
        new Promise<number[]>((done) => {
          let x = 0,
            top = innerHeight,
            bottom = 0;
          const look = () => {
            const P = window.Pr;
            if (P.shown) {
              x = Math.max(x, Math.abs(P.sx - innerWidth / 2));
              top = Math.min(top, P.sy);
              bottom = Math.max(bottom, P.sy);
            }
            if (window.Arrive.state === "done") done([x, top, bottom]);
            else requestAnimationFrame(look);
          };
          look();
        }),
    );
    return { reach, ...(await boxes(page, [".sfx-mute"])) };
  },
  // Air hockey's table, by its corners, and the blob on it.
  async hockey(page) {
    await ops(page, [{ op: "arrive", skip: true }, { op: "hockey" }]);
    await page.waitForFunction(() => window.Hockey.state?.phase === "ready");
    await page.waitForTimeout(700);
    return page.evaluate(() => {
      const at = (u: number, v: number) => {
        const p = window.Field.screen(u, v);
        return [p.x, p.y];
      };
      return {
        far: [...at(0, 0), ...at(1, 0)],
        near: [...at(0, 1), ...at(1, 1)],
        blob: [window.Pr.sx, window.Pr.sy, window.Pr.sr],
      };
    });
  },
  // The globe while they pick, then beside its panel.
  async globe(page) {
    await ops(page, [{ op: "arrive", skip: true }]);
    await play(
      page,
      globeOpen(() => 0.3).filter((it) => !("say" in it)),
    );
    await page.waitForSelector(".globe-pick.on", { timeout: 60_000 });
    await page.waitForTimeout(3500);
    const picking = await boxes(page, [
      ".globe-pick .confirm",
      ".globe-pick .chips",
    ]);
    await ops(page, [
      { op: "globe.pick.close" },
      { op: "globe.mark", lat: 38.7, lon: -9.1 },
      { op: "globe.fly", lat: 38.7, lon: -9.1, s: 0 },
      { op: "captions", voice: "globe", label: "GLOBE EXPLORER AGENT" },
      { op: "caption.big" },
    ]);
    await play(page, [{ say: "Here is what I found!" }]);
    // (its glow and shimmer as they were: only a phone's are drawn cheaper)
    const glow = await page.evaluate(() => {
      const w = document.querySelector("#caption.big .w");
      return w ? getComputedStyle(w).filter : "";
    });
    expect(glow).toContain("drop-shadow");
    const big = await page.evaluate(() => {
      const c = document.querySelector<HTMLElement>("#caption");
      return c
        ? [c.offsetLeft, c.offsetTop, c.offsetWidth, c.offsetHeight]
        : [];
    });
    await ops(page, [
      { op: "panel", name: "Lisbon", paragraphs: ["The capital."], images: [] },
      { op: "ask", continue: "Continue", field: false },
    ]);
    await page.waitForSelector(".globe-ask.on");
    await page.waitForTimeout(1600);
    // (how near it lands; how high goes by how far the globe has turned)
    const camera = await page.evaluate(() => {
      const c = window.Globe.state?.camera;
      return c ? [c.dist * 100] : [];
    });
    return {
      ...picking,
      big,
      camera,
      ...(await boxes(page, [
        ".globe-panel",
        ".globe-ask",
        ".globe-ask .continue button",
      ])),
    };
  },
  // The beatmaker: its console, its pads and the picker.
  async beat(page) {
    await ops(page, [
      { op: "arrive", skip: true },
      { op: "look", step: 3 },
      ...openOps({ intro: true, done: "part.beat.done" }).map(toJsonObject),
    ]);
    await page.waitForFunction(() => window.Beat.state?.deep === true);
    await page.waitForTimeout(3000);
    const console = await boxes(page, [
      ".bm .maker",
      '.bm .cell[data-s="0"]',
      '.bm .cell[data-s="15"]',
    ]);
    for (const s of [0, 6, 8])
      await page.click(`.bm .cell[data-s="${s}"]`, { force: true });
    await page.waitForSelector(".bm .picker.on");
    await page.waitForTimeout(900);
    return {
      ...console,
      ...(await boxes(page, [
        ".bm .picker",
        ".bm .actions",
        '.bm [data-bm="pick-add"]',
      ])),
    };
  },
  // The way out of the wormhole: it, the far ones, and the wordmark over it.
  async logo(page) {
    await ops(page, [
      { op: "arrive", skip: true },
      toJsonObject({ op: "finale", ...finale() }),
    ]);
    return page.evaluate(
      () =>
        new Promise<Record<string, number[]>>((done) => {
          const out: Record<string, number[]> = {};
          const look = () => {
            const { t, times, hole } = window.Finale;
            const flat = () =>
              hole
                ? [hole, ...hole.far].flatMap(({ x, y, r }) => [x, y, r])
                : [];
            if (times?.vistaAt && t >= times.vistaAt + 0.5) out.open ??= flat();
            if (times?.logoEnd && t >= times.logoEnd + 0.8) {
              const r = document
                .querySelector(".finale-logo")
                ?.getBoundingClientRect();
              out.rest = flat();
              out.mark = r ? [r.left, r.top, r.width, r.height] : [];
              done(out);
            } else requestAnimationFrame(look);
          };
          look();
        }),
    );
  },
} satisfies Record<string, (page: Page) => Promise<Places>>;

/** Seconds into the reel at which it's held and looked at. */
const REEL_AT = [
  4.7, 7, 9.8, 11.7, 14, 15.6, 17.9, 19.6, 21, 24.6, 25.9, 27.8, 29.1, 30.6,
  32.7, 35.3, 37.7, 39.6, 41.4, 42.8,
];
/** The reel, held at moments: each scene's camera, and its panels and
 * labels as they show. */
async function reel(page: Page): Promise<Places> {
  await ops(page, [
    { op: "arrive", skip: true },
    toJsonObject({ op: "reel", ...REEL }),
  ]);
  await page.waitForFunction(() => window.Reel.engine.now > 0);
  const places: Places = {};
  for (const at of REEL_AT) {
    await page.evaluate((t) => {
      const R = window.Reel.engine;
      if (R.held) R.resume();
      R.rate = 2;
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
    await page.waitForTimeout(600); // what left fades on the page's clock
    const seen = await page.evaluate(
      ({ t, words }) => {
        const seg = window.Reel.program(JSON.parse(words)).findLast(
          (s) => s.start <= t,
        );
        const c = seg?.scene.camera;
        const out: [string, number[]][] = [];
        if (c)
          out.push([
            `${seg?.scene.id} camera`,
            [c.fov, c.position.x, c.position.y, c.position.z].map(
              (n) => n * 100,
            ),
          ]);
        for (const el of document.querySelectorAll<HTMLElement>(
          ".reel-tag, .reel-label",
        )) {
          if (Number(getComputedStyle(el).opacity) < 0.5) continue;
          const r = el.getBoundingClientRect();
          out.push([
            `${seg?.scene.id} ${el.innerText.replace(/\s+/g, " ").trim().slice(0, 40)}`,
            [r.left, r.top, r.width, r.height],
          ]);
        }
        return out;
      },
      { t: at, words: JSON.stringify(REEL) },
    );
    for (const [what, box] of seen) places[`${at} ${what}`] = box;
  }
  return places;
}

/** Every moment at every size, and the reel at one: its scenes take their
 * places from the same few numbers at any size. */
const momentsAt = (w: number): [string, (page: Page) => Promise<Places>][] =>
  w === 1280
    ? [...Object.entries(MOMENTS), ["reel", reel]]
    : Object.entries(MOMENTS);

for (const [w, h] of SIZES)
  test(`at ${w}×${h}, everything is where it was`, async () => {
    if (!browser) return;
    const b = browser;
    const html = await sceneHtml(ROOT);
    await Promise.all(
      momentsAt(w).map(async ([name, measure]) => {
        const page = await openScene(
          b,
          html,
          w,
          h,
          1,
          join(ROOT, "dist", "scene"),
        );
        try {
          await status(page, false);
          await page.waitForFunction(() => !!window.THREE);
          const key = `${name} ${w}x${h}`;
          const now = await measure(page);
          if (RECORD) {
            recorded[key] = Object.fromEntries(
              Object.entries(now).map(([k, v]) => [
                k,
                v.map((n) => Math.round(n * 10) / 10),
              ]),
            );
            return;
          }
          const was = recorded[key] ?? {};
          expect(Object.keys(now).sort()).toEqual(Object.keys(was).sort());
          for (const [what, places] of Object.entries(now)) {
            // The flight has some chance in it: within 3% of the window.
            const near = what === "reach" ? 0.03 * w : NEAR;
            const then = was[what] ?? [];
            expect(places.length, `${key} ${what}`).toBe(then.length);
            places.forEach((n, i) => {
              expect(
                Math.abs(n - (then[i] ?? 0)),
                `${key} ${what}[${i}]: ${n}, was ${then[i]}`,
              ).toBeLessThanOrEqual(near);
            });
          }
        } finally {
          await page.close();
        }
      }),
    );
  });
