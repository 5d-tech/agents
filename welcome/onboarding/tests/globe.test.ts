// The globe (onboarding/stage/expanse/globe.js) in the built
// welcome-push stage, in Chrome: it forms and turns, in blues and violets; the
// world turns purple with `mood {hue}`; the blob fades away slowly; replayed,
// it waits to be live and is simply there.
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
import { defined } from "./json.ts";
import "./scene.ts";

setDefaultTimeout(60_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the globe's scene tests");
});
afterAll(() => close(browser));

const G = (page: Page) =>
  page.evaluate(() => {
    return {
      state: window.Globe.state,
      // the mood eases the short way round, so 272° may read -88°
      hue: ((window.Mood.hue % 360) + 360) % 360,
      shown: window.Pr.shown,
    };
  });
const probe = (page: Page) => page.evaluate(() => window.Globe.probe());
const opacity = (page: Page) =>
  page.evaluate(() =>
    Number(
      document.querySelector<HTMLElement>("canvas.presence")?.style.opacity,
    ),
  );
const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );

/** The globe, landed on a place, keeps clear of the panel's box, and comes close to it:
 * its outline (the rim's glow included) ends between the panel's gap and 140 px from it. */
async function expectBeside(page: Page, w: number) {
  const g = await page.evaluate((w) => {
    const win = window;
    let right = -1e9;
    for (let i = 0; i < 4000; i++) {
      const u = (i / 4000) * 2 - 1,
        a = i * 2.39996;
      const s = Math.sqrt(1 - u * u);
      const q = win.Globe.screenOf([s * Math.cos(a), u, s * Math.sin(a)]);
      if (!q.behind) right = Math.max(right, q.x);
    }
    return { right, ...win.GlobePanel.box(w) };
  }, w);
  expect(g.right).toBeLessThan(g.left - 0.5 * g.gap);
  expect(g.right).toBeGreaterThan(g.left - 140);
}

test("the globe forms as the blob fades away, turns, glows in blues and violets, and the world turns purple", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  try {
    await status(page, false);
    await ops(page, [
      { op: "world", open: true },
      { op: "presence", x: 0.5, y: 0.5, d: 1, size: 140, show: true },
    ]);
    await Bun.sleep(1200);
    await ops(page, [
      { op: "mood", tone: "calm", energy: 0.3, hue: 272, ease: 1 },
    ]);
    // Eased over a second; under load the last frames come late, so wait for it.
    await page.waitForFunction(
      () => {
        const deg = (h: number) => ((h % 360) + 360) % 360;
        const css = getComputedStyle(document.documentElement).getPropertyValue(
          "--hue",
        );
        return (
          Math.abs(deg(window.Mood.hue) - 272) < 0.5 &&
          Math.abs(deg(Number(css)) - 272) < 0.5
        );
      },
      undefined,
      { timeout: 4000 },
    );
    expect((await G(page)).hue).toBeCloseTo(272, 0);
    // A tone change keeps the scene's colour.
    await ops(page, [{ op: "mood", tone: "playful", ease: 0 }]);
    expect((await G(page)).hue).toBeCloseTo(272, 0);
    const css = Number(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--hue"),
      ),
    );
    expect(((css % 360) + 360) % 360).toBeCloseTo(272, 0);

    await ops(page, [
      { op: "presence", show: false, fade: 2.8 },
      { op: "globe", form: 3.2 },
    ]);
    const s0 = await G(page);
    expect(s0.state).toMatchObject({ phase: "forming", dots: 30000 });
    expect(s0.state?.land).toBeGreaterThan(8200);
    expect(s0.state?.land).toBeLessThan(9600);
    // The blob fades slowly: still partly there a second in.
    await Bun.sleep(1000);
    const mid = await opacity(page);
    expect(mid).toBeGreaterThan(0.1);
    expect(mid).toBeLessThan(0.95);
    await Bun.sleep(2600);
    const up = await G(page);
    expect(up.state?.phase).toBe("up");
    expect(up.state?.gl).toBe(true);
    expect(
      await page.evaluate(
        () =>
          document.querySelector<HTMLElement>("canvas.presence")?.style
            .visibility,
      ),
    ).toBe("hidden");
    // It turns.
    const t1 = up.state?.turn ?? 0;
    await Bun.sleep(500);
    expect(((await G(page)).state?.turn ?? 0) - t1).toBeGreaterThan(0.01);
    // It glows, in blues and violets: blue above green, and lit pixels on a good share of the room.
    const p = await probe(page);
    expect(p?.lit).toBeGreaterThan(0.08);
    expect(p?.b).toBeGreaterThan((p?.g ?? 0) * 1.5);
    expect(p?.b).toBeGreaterThan(p?.r ?? 0);

    await ops(page, [{ op: "globe.close" }]);
    expect((await G(page)).state?.phase).toBe("closing");
    await Bun.sleep(1500);
    expect((await G(page)).state).toBeNull();
    expect(await page.locator("#globe").count()).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("replayed, it waits for the scene to be live and is simply there; closed later in the log, it doesn't come back", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await ops(
      page,
      [
        { op: "world", open: true },
        { op: "mood", hue: 272 },
        { op: "globe", form: 3.2 },
      ],
      true,
    );
    expect((await G(page)).state).toBeNull();
    expect((await G(page)).hue).toBeCloseTo(272, 0);
    await status(page, false);
    await Bun.sleep(100);
    expect((await G(page)).state).toMatchObject({ phase: "up", formed: 1 });
  } finally {
    await page.close();
  }
  const again = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await ops(
      again,
      [{ op: "world", open: true }, { op: "globe" }, { op: "globe.close" }],
      true,
    );
    await status(again, false);
    await Bun.sleep(300);
    expect((await G(again)).state).toBeNull();
  } finally {
    await again.close();
  }
});

test("it speaks: its own words pulse through it and raise the beams, the blob's don't; it moves to make room", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await status(page, false);
    await ops(page, [
      { op: "world", open: true },
      { op: "mood", hue: 272 },
      { op: "globe", form: 0.3 },
    ]);
    await Bun.sleep(600);
    const caption = (t: string) =>
      page.evaluate((t) => void window.E?.caption(t), t);
    // The blob's line: nothing.
    await caption("For example...");
    await Bun.sleep(600);
    expect((await G(page)).state).toMatchObject({ pulses: 0, talk: 0 });
    // Its own voice: a pulse a word, and the talking up.
    await ops(page, [
      { op: "globe.move", y: 0.37, size: 0.48, ease: 0.6 },
      { op: "captions", voice: "globe", label: "GLOBE EXPLORER AGENT" },
    ]);
    await page.waitForFunction(() => (window.E?.captionVoice ?? null) !== null);
    await caption("I am the globe explorer!");
    // A pulse a word, as each word comes in.
    await page.waitForFunction(
      () => (window.Globe.state?.pulses ?? 0) >= 5,
      null,
      {
        timeout: 4000,
      },
    );
    await Bun.sleep(150);
    const s = (await G(page)).state;
    expect(s?.pulses).toBe(5);
    expect(s?.talk).toBeGreaterThan(0.2);
    expect(s?.at).toEqual({ x: 0.5, y: 0.37, size: 0.48 });
    // It settles after.
    await Bun.sleep(2500);
    expect((await G(page)).state?.talk).toBeLessThan(0.1);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("their place: the nearest dot is marked; the flight goes round and in, the place ends left of centre and near; home again after", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await status(page, false);
    await ops(page, [
      { op: "world", open: true },
      { op: "globe", form: 0.3 },
      { op: "globe.move", y: 0.37, size: 0.48 },
    ]);
    await Bun.sleep(600);
    await ops(page, [{ op: "globe.mark", lat: 41.893, lon: 12.483 }]);
    await page.waitForFunction(() => window.Globe.state?.mark != null);
    // The marked dot is the one nearest Rome: within a degree or so.
    const [x, y, z] = defined((await G(page)).state?.mark?.p, "a mark");
    const lat = (Math.asin(y ?? 0) * 180) / Math.PI,
      lon = (Math.atan2(x ?? 0, z ?? 0) * 180) / Math.PI;
    expect(Math.abs(lat - 41.893)).toBeLessThan(1.5);
    expect(Math.abs(lon - 12.483)).toBeLessThan(2.5);
    const where = () =>
      page.evaluate(() => {
        const g = window.Globe;
        const p = g.state?.mark?.p;
        if (!p) throw new Error("the globe has no mark");
        return g.screenOf(p);
      });
    await ops(page, [{ op: "globe.fly", lat: 41.893, lon: 12.483, s: 2.4 }]);
    await Bun.sleep(300);
    expect((await G(page)).state).toMatchObject({ flying: true, parked: true });
    const t1 = (await G(page)).state?.turn;
    await Bun.sleep(2600);
    const s = (await G(page)).state;
    expect(s).toMatchObject({ flying: false, parked: true });
    // The globe stops turning on a place.
    expect(s?.turn).toBeCloseTo(t1 ?? 0, 5);
    const at = await where();
    // Beside where the panel stands, never under it; the place well on screen.
    await expectBeside(page, 1280);
    expect(at.x).toBeGreaterThan(80);
    expect(at.x).toBeLessThan(
      await page.evaluate(() => window.GlobePanel.box(1280).left),
    );
    expect(at.y / 800).toBeGreaterThan(0.15);
    expect(at.y / 800).toBeLessThan(0.7);
    // Home again: it turns.
    await ops(page, [
      { op: "globe.mark" },
      { op: "globe.fly", home: true, s: 0.6 },
    ]);
    await Bun.sleep(1200);
    const h = (await G(page)).state;
    expect(h).toMatchObject({ mark: null, flying: false, parked: false });
    await Bun.sleep(300);
    expect((await G(page)).state?.turn).not.toBeCloseTo(h?.turn ?? 0, 4);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("while it looks a place up: the camera orbits on a long oval, never so close the globe leaves the view; then zooms straight in to the place", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await status(page, false);
    await ops(page, [
      { op: "world", open: true },
      { op: "globe", form: 0.3 },
      { op: "globe.move", y: 0.37, size: 0.48 },
    ]);
    await Bun.sleep(600);
    // A short period, so the test sees a whole turn of the oval.
    await ops(page, [{ op: "globe.orbit", period: 5 }]);
    await page.waitForFunction(() => window.Globe.state?.orbiting);
    // Past the ease onto the oval, then once round.
    await Bun.sleep(2700);
    const samples: { az: number; dist: number; edge: number }[] = [];
    for (let i = 0; i < 26; i++) {
      samples.push(
        await page.evaluate(() => {
          const g = window.Globe;
          const s = g.state;
          if (!s) throw new Error("the globe is gone");
          // The globe's furthest point from the middle of the view, of the half-height: under 1, it's all on screen.
          let edge = 0;
          for (let k = 0; k < 24; k++) {
            const a = (k / 24) * Math.PI * 2;
            for (const p of [
              [Math.cos(a), Math.sin(a), 0],
              [0, Math.cos(a), Math.sin(a)],
              [Math.cos(a), 0, Math.sin(a)],
            ]) {
              const q = g.screenOf(p);
              edge = Math.max(
                edge,
                Math.abs(q.x - 640) / 400,
                Math.abs(q.y - 400) / 400,
              );
            }
          }
          return { az: s.camera?.az ?? 0, dist: s.camera?.dist ?? 0, edge };
        }),
      );
      await Bun.sleep(200);
    }
    const st = defined((await G(page)).state ?? undefined, "the globe");
    const near = Math.min(...samples.map((x) => x.dist)),
      far = Math.max(...samples.map((x) => x.dist));
    // Perigee and apogee far apart: the far end over three times as far.
    expect(near).toBeGreaterThan(defined(st.perigee ?? undefined) * 0.98);
    expect(far / near).toBeGreaterThan(3);
    // It goes round, one way.
    for (let i = 1; i < samples.length; i++)
      expect((samples[i]?.az ?? 0) - (samples[i - 1]?.az ?? 0)).toBeGreaterThan(
        0,
      );
    // At its nearest, the whole globe is still in view.
    expect(Math.max(...samples.map((x) => x.edge))).toBeLessThan(1);
    expect(st).toMatchObject({ orbiting: true, parked: false });

    // Found: the beam, then the zoom in from wherever it is.
    await ops(page, [
      { op: "globe.mark", lat: 41.893, lon: 12.483 },
      { op: "globe.fly", lat: 41.893, lon: 12.483, s: 2 },
    ]);
    await Bun.sleep(300);
    expect((await G(page)).state).toMatchObject({
      orbiting: false,
      zooming: true,
      flying: true,
      parked: true,
    });
    await Bun.sleep(2200);
    expect((await G(page)).state).toMatchObject({
      zooming: false,
      flying: false,
      parked: true,
    });
    const at = await page.evaluate(() => {
      const g = window.Globe;
      const p = g.state?.mark?.p;
      if (!p) throw new Error("the globe has no mark");
      return g.screenOf(p);
    });
    // Beside where the panel stands, never under it; the place well on screen.
    await expectBeside(page, 1280);
    expect(at.x).toBeGreaterThan(80);
    expect(at.x).toBeLessThan(
      await page.evaluate(() => window.GlobePanel.box(1280).left),
    );
    expect(at.y / 800).toBeGreaterThan(0.15);
    expect(at.y / 800).toBeLessThan(0.7);

    // Orbiting again from the place (the second place), and a place not found: home.
    await ops(page, [{ op: "globe.orbit", period: 5 }]);
    await Bun.sleep(400);
    expect((await G(page)).state).toMatchObject({
      orbiting: true,
      parked: false,
    });
    await ops(page, [
      { op: "globe.mark" },
      { op: "globe.fly", home: true, s: 1 },
    ]);
    await Bun.sleep(1400);
    expect((await G(page)).state).toMatchObject({
      orbiting: false,
      flying: false,
      parked: false,
    });
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("picking a spot: it drags round under the finger; the sea says to pick land; a land dot gets the beam and Confirm, which sends where it is", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const under = (x: number, y: number) =>
    page.evaluate(([x, y]) => window.Globe.under(x, y), [x, y]);
  try {
    await status(page, false);
    await ops(page, [
      { op: "world", open: true },
      { op: "globe", form: 0.3 },
      { op: "globe.move", y: 0.38, size: 0.56 },
      { op: "captions", voice: "globe", label: "GLOBE EXPLORER AGENT" },
    ]);
    await Bun.sleep(600);
    await ops(page, [
      { op: "globe.mark", lat: 45.76, lon: 4.83 },
      { op: "globe.fly", lat: 45.76, lon: 4.83, s: 0 },
      {
        op: "panel",
        name: "Lyon",
        lat: 45.76,
        lon: 4.83,
        paragraphs: ["Lyon."],
      },
    ]);
    await Bun.sleep(400);
    await ops(page, [{ op: "globe.pick", input: "part.place" }]);
    await Bun.sleep(1900);
    // The hand shows them how; Confirm waits for a pick; the globe holds still.
    expect(
      await page
        .locator(".globe-pick .hand")
        .evaluate((e) => Number(getComputedStyle(e).opacity)),
    ).toBeGreaterThan(0.5);
    expect(
      await page
        .locator(".globe-pick .confirm")
        .evaluate((e) => getComputedStyle(e).pointerEvents),
    ).toBe("none");
    const s0 = (await G(page)).state;
    expect(s0).toMatchObject({ picking: true, parked: true, chosen: null });
    // Dragging right: what was under the finger moves right with it.
    const a = await under(380, 380);
    expect(a).not.toBeNull();
    await page.mouse.move(380, 380);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(380 + i * 6, 380);
      await Bun.sleep(30);
    }
    await Bun.sleep(150);
    await page.mouse.up();
    await Bun.sleep(400);
    const b = await under(380, 380);
    // Where the same spot of the globe is now: further east was under 380 before the drag, so now what's under 380 lies west of it.
    expect(b?.lon ?? 0).toBeLessThan(a?.lon ?? 0);
    expect(
      await page
        .locator(".globe-pick")
        .evaluate((e) => e.classList.contains("dragged")),
    ).toBe(true);
    // Find the sea and land on the globe.
    const pts = await page.evaluate(() => {
      const g = window.Globe;
      let sea: [number, number] | null = null,
        land: [number, number] | null = null;
      for (let x = 200; x < 600 && !(sea && land); x += 10)
        for (let y = 200; y < 600 && !(sea && land); y += 10) {
          const u = g.under(x, y);
          if (u?.land && !land) land = [x, y];
          if (u && !u.land && !sea) sea = [x, y];
        }
      return { sea, land };
    });
    expect(pts.sea && pts.land).toBeTruthy();
    // Scrolling zooms in toward the pointer: what's under it stays near it; back out again.
    {
      const [zx, zy] = defined(pts.land ?? undefined, "land");
      const before = await under(zx, zy);
      await page.mouse.move(zx, zy);
      for (let i = 0; i < 8; i++) {
        await page.mouse.wheel(0, -120);
        await Bun.sleep(30);
      }
      await Bun.sleep(800);
      expect((await G(page)).state?.zoom ?? 0).toBeGreaterThan(2);
      const now = await under(zx, zy);
      expect(Math.abs((now?.lat ?? 99) - (before?.lat ?? 0))).toBeLessThan(6);
      expect(Math.abs((now?.lon ?? 99) - (before?.lon ?? 0))).toBeLessThan(8);
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, 120);
        await Bun.sleep(30);
      }
      await Bun.sleep(800);
      expect((await G(page)).state?.zoom ?? 9).toBeLessThan(1.05);
    }
    const [sx, sy] = defined(pts.sea ?? undefined, "sea");
    await page.mouse.click(sx, sy);
    await page.waitForFunction(() =>
      document
        .querySelector("#caption")
        ?.textContent?.includes("Pick somewhere on land!"),
    );
    expect((await G(page)).state?.chosen).toBeNull();
    // Land: the beam on it, and Confirm.
    const [lx, ly] = defined(pts.land ?? undefined, "land");
    const at = await under(lx, ly);
    await page.mouse.click(lx, ly);
    await Bun.sleep(700);
    const s1 = defined((await G(page)).state ?? undefined, "the globe");
    expect(s1.chosen?.i).toBe(defined(at?.i, "a dot"));
    expect(s1.mark?.i).toBe(defined(at?.i, "a dot"));
    expect(
      await page
        .locator(".globe-pick .confirm")
        .evaluate((e) => getComputedStyle(e).pointerEvents),
    ).toBe("auto");
    await takeSent(page);
    await page.click(".globe-pick .confirm button");
    const sent = await takeSent(page);
    expect(sent).toEqual([
      {
        name: "part.place",
        data: {
          picked: true,
          lat: Math.round((at?.lat ?? 0) * 1e4) / 1e4,
          lon: Math.round((at?.lon ?? 0) * 1e4) / 1e4,
        },
      },
    ]);
    await Bun.sleep(700);
    expect((await G(page)).state?.picking).toBe(false);
    expect(await page.locator(".globe-pick").count()).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("suggestions while picking: beside the globe; one turns the globe to its place and chooses it; Confirm sends it with its name; Anywhere says where", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const under = (x: number, y: number) =>
    page.evaluate(([x, y]) => window.Globe.under(x, y), [x, y]);
  const chips = [
    { label: "Rome", place: "Rome", lat: 41.893, lon: 12.483 },
    { label: "Tokyo", place: "Tokyo", lat: 35.69, lon: 139.692 },
    { label: "Anywhere", place: "Lisbon", lat: 38.722, lon: -9.139 },
  ];
  try {
    await status(page, false);
    await ops(page, [
      { op: "world", open: true },
      { op: "globe", form: 0.3 },
      { op: "globe.move", y: 0.38, size: 0.56 },
      { op: "captions", voice: "globe", label: "GLOBE EXPLORER AGENT" },
    ]);
    await Bun.sleep(600);
    await ops(page, [{ op: "globe.pick", input: "part.place", chips }]);
    await Bun.sleep(2200);
    // Beside the globe, clear of it, and on screen.
    const list = await page.locator(".globe-pick .chips").boundingBox();
    expect(list).not.toBeNull();
    expect(
      await page.locator(".globe-pick .chips button").allTextContents(),
    ).toEqual(["Rome", "Tokyo", "Anywhere"]);
    expect(
      await page
        .locator(".globe-pick .chips")
        .evaluate((e) => Number(getComputedStyle(e).opacity)),
    ).toBeGreaterThan(0.9);
    const left = list?.x ?? 0;
    expect(left + (list?.width ?? 0)).toBeLessThan(1280);
    expect(left).toBeGreaterThan(640 + 0.31 * 800);
    // Tokyo: the globe turns to it, and its dot is chosen.
    await page.click(".globe-pick .chips button:nth-of-type(2)");
    await Bun.sleep(1900);
    const s = defined((await G(page)).state ?? undefined, "the globe");
    expect(s.chosen).not.toBeNull();
    expect(s.mark?.i).toBe(defined(s.chosen?.i, "a chosen dot"));
    // What faces the camera now (the globe's middle, at 0.44 of the height) is Tokyo, near enough.
    const mid = await under(640, 0.44 * 800);
    expect(Math.abs((mid?.lat ?? 0) - 35.69)).toBeLessThan(8);
    expect(Math.abs((mid?.lon ?? 0) - 139.692)).toBeLessThan(8);
    expect(
      await page
        .locator(".globe-pick .confirm")
        .evaluate((e) => getComputedStyle(e).pointerEvents),
    ).toBe("auto");
    expect(
      await page.locator(".globe-pick .chips button.on").allTextContents(),
    ).toEqual(["Tokyo"]);
    // Anywhere: the globe says where it picked.
    await page.click(".globe-pick .chips button:nth-of-type(3)");
    await page.waitForFunction(() =>
      document
        .querySelector("#caption")
        ?.textContent?.includes("How about Lisbon?"),
    );
    await Bun.sleep(1600);
    await takeSent(page);
    await page.click(".globe-pick .confirm button");
    expect(await takeSent(page)).toEqual([
      {
        name: "part.place",
        data: { picked: true, lat: 38.722, lon: -9.139, chip: "Lisbon" },
      },
    ]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("a grab sends rings of light over the globe from where they took hold; off the globe, nothing", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // All the light in a frame: how much is lit, and how bright.
  const probe = async () => {
    const p = defined(
      (await page.evaluate(() => window.Globe.probe())) ?? undefined,
      "a probe",
    );
    return { lit: p.lit * (p.r + p.g + p.b) };
  };
  try {
    await status(page, false);
    await ops(page, [
      { op: "world", open: true },
      { op: "globe", form: 0.3 },
      { op: "globe.pick", input: "part.place" },
    ]);
    await Bun.sleep(2200);
    const before = (await probe()).lit;
    // Off the globe: no ripple.
    await page.mouse.move(40, 40);
    await page.mouse.down();
    await page.mouse.up();
    expect((await G(page)).state?.grabs).toBe(0);
    // On it: one, and the globe lights up as the rings spread.
    await page.mouse.move(640, 352);
    await page.mouse.down();
    await Bun.sleep(250);
    const during = (await probe()).lit;
    await page.mouse.up();
    expect((await G(page)).state?.grabs).toBe(1);
    expect(during).toBeGreaterThan(before * 1.05);
    // And it fades away.
    await Bun.sleep(3200);
    expect((await probe()).lit).toBeLessThan(during);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("replayed, picking opens once live; closed later in the log, it doesn't", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await ops(
      page,
      [
        { op: "world", open: true },
        { op: "globe", form: 3.2 },
        { op: "globe.pick", input: "part.place" },
      ],
      true,
    );
    await status(page, false);
    await Bun.sleep(300);
    expect((await G(page)).state?.picking).toBe(true);
    await page.close();
  } catch (e) {
    await page.close();
    throw e;
  }
  const again = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await ops(
      again,
      [
        { op: "world", open: true },
        { op: "globe", form: 3.2 },
        { op: "globe.pick", input: "part.place" },
        { op: "globe.pick.close" },
        { op: "globe.mark", lat: 41.9, lon: 12.5 },
        { op: "globe.orbit" },
        { op: "globe.fly", lat: 41.9, lon: 12.5, s: 4.5 },
      ],
      true,
    );
    await status(again, false);
    await Bun.sleep(300);
    expect((await G(again)).state).toMatchObject({
      picking: false,
      parked: true,
      flying: false,
    });
    expect(await again.locator(".globe-pick").count()).toBe(0);
  } finally {
    await again.close();
  }
});

test("on a big screen the panel is wider, and the globe lands close beside it, never under it", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 2560, 1440);
  try {
    await status(page, false);
    await ops(page, [
      { op: "world", open: true },
      { op: "globe", form: 0.3 },
      { op: "globe.move", y: 0.38, size: 0.56 },
    ]);
    await Bun.sleep(500);
    await ops(page, [
      { op: "globe.mark", lat: 45.76, lon: 4.83 },
      { op: "globe.fly", lat: 45.76, lon: 4.83, s: 0 },
      {
        op: "panel",
        name: "Lyon",
        lat: 45.76,
        lon: 4.83,
        paragraphs: ["Lyon."],
      },
    ]);
    await Bun.sleep(900);
    const box = await page.locator(".globe-panel").boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(800);
    await expectBeside(page, 2560);
  } finally {
    await page.close();
  }
});

test("replayed, a place it flew to is simply there", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800);
  try {
    await ops(
      page,
      [
        { op: "world", open: true },
        { op: "globe", form: 3.2 },
        { op: "globe.orbit" },
        { op: "globe.mark", lat: 35.69, lon: 139.692 },
        { op: "globe.fly", lat: 35.69, lon: 139.692, s: 4.5 },
      ],
      true,
    );
    await status(page, false);
    await Bun.sleep(300);
    const s = (await G(page)).state;
    expect(s).toMatchObject({ phase: "up", flying: false, parked: true });
    expect(s?.mark).not.toBeNull();
  } finally {
    await page.close();
  }
});
