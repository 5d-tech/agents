// The corner mute (onboarding/stage/sound/sfx.js), in the built
// welcome-scene and welcome-push stages, in Chrome: it can be pressed at
// every moment (over the scene's own chat too); every sound, the effects
// and the beatmaker's music, goes through the scene's one output and none
// straight to the speakers; a press fades that output out (what's already
// playing included) and back; a hidden tab is silent. (A host runs the
// scene sandboxed with no storage, so the choice lasts as long as the
// scene does; the harness runs it the same way.)
// Build first: bun scripts/build.ts welcome-scene welcome-push. Chrome not
// installed: skipped.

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
} from "../../engine/harness/tests/browser.ts";
import "./scene.ts";
import { ARRIVAL } from "../parts/2-scene/lines.ts";

setDefaultTimeout(120_000);
const AGENTS = join(import.meta.dir, "..", "..", "agents");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the mute's scene tests");
});
afterAll(() => close(browser));

const ops = (page: Page, list: JsonObject[]) =>
  deliver(page, {
    payload: { type: "custom", name: "stage", data: { ops: list } },
  });
const HOCKEY = {
  op: "hockey",
  speed: 0.55,
  faster: 1.22,
  top: 2.8,
  mood: { tone: "excited", from: 0.3, to: 0.92, hits: 8 },
};
const BEAT = {
  op: "beat.open",
  intro: false,
  done: "part.beat.done",
  amplify: "part.beat.amplify",
  lines: { start: "a", add: "b", amp: "c", nudge: "d", end: "e" },
  play: { idle: 60, nudge: 120, finale: 180 },
};

async function open(agent: string): Promise<Page> {
  const root = join(AGENTS, agent);
  const page = await openScene(
    defined(browser),
    await sceneHtml(root),
    1280,
    800,
    1,
    join(root, "dist", "scene"),
  );
  await status(page, false);
  return page;
}
function defined<T>(v: T | null): T {
  if (v === null) throw new Error("no browser");
  return v;
}

/** Whether the mute is the element under its own middle: pressable. */
const onTop = (page: Page) =>
  page.evaluate(() => {
    const b = document.querySelector(".sfx-mute");
    if (!b) return "missing";
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    return top && b.contains(top) ? "on top" : `under ${top?.className}`;
  });

/** Waits (up to 3 s) for the output to fade out (silent) or back in, and
 * says whether it did. */
const settles = (page: Page, silent: boolean) =>
  page
    .waitForFunction(
      (s) => {
        const g = window.Sfx.bus()?.gain.value ?? -1;
        return s ? g >= 0 && g < 0.01 : g > 0.95;
      },
      silent,
      { timeout: 3000 },
    )
    .then(
      () => true,
      () => false,
    );

/** From now on, records any node of the scene's audio that connects straight
 * to the speakers, past the output. */
const watchDirect = (page: Page) =>
  page.evaluate(() => {
    window.__direct = [];
    const ctx = window.Sfx.context();
    const bus = window.Sfx.bus();
    // the two ways to connect: to a node, or to a node's parameter
    const toNode: (
      this: AudioNode,
      to: AudioNode,
      output?: number,
      input?: number,
    ) => AudioNode = AudioNode.prototype.connect;
    const toParam: (this: AudioNode, to: AudioParam, output?: number) => void =
      AudioNode.prototype.connect;
    function connect(
      this: AudioNode,
      to: AudioNode | AudioParam,
      output?: number,
      input?: number,
    ) {
      if (
        to instanceof AudioDestinationNode &&
        to.context === ctx &&
        this !== bus
      )
        window.__direct.push(this.constructor.name);
      return to instanceof AudioParam
        ? toParam.call(this, to, output)
        : toNode.call(this, to, output, input);
    }
    Object.defineProperty(AudioNode.prototype, "connect", { value: connect });
  });

test("it can be pressed at every moment, over the scene's own chat too", async () => {
  if (!browser) return;
  const chat = await open("welcome-scene");
  await chat.waitForTimeout(1500);
  expect(await onTop(chat)).toBe("on top");
  await chat.close();

  const page = await open("welcome-push");
  await ops(page, [{ op: "arrive", lines: ARRIVAL, skip: true }]);
  await page.waitForTimeout(1500);
  expect(await onTop(page)).toBe("on top");
  await ops(page, [{ op: "world", open: true }, HOCKEY]);
  await page.waitForTimeout(3000);
  expect(await onTop(page)).toBe("on top");
  await ops(page, [{ op: "hockey.close" }, BEAT]);
  await page.waitForTimeout(3000);
  expect(await onTop(page)).toBe("on top");
  await page.close();
});

test("every sound goes through the one output; a press fades it out, playing or not, and back", async () => {
  if (!browser) return;
  const page = await open("welcome-push");
  await ops(page, [{ op: "arrive", lines: ARRIVAL, skip: true }]);
  await page.waitForTimeout(1500);
  await watchDirect(page);
  // a tap wakes the sound; on, the output is open
  await page.mouse.click(640, 200);
  expect(await page.evaluate(() => window.Sfx.muted)).toBe(false);
  expect(await settles(page, false)).toBe(true);
  // an effect plays (from its sound rendered ahead, as most do); the press
  // silences it mid-sound
  await page.evaluate(() => window.Sfx.prepare("reel"));
  await page.evaluate(() => window.Sfx.play("reel.murmur"));
  await page.click(".sfx-mute");
  expect(await page.evaluate(() => window.Sfx.muted)).toBe(true);
  expect(await settles(page, true)).toBe(true);
  await page.click(".sfx-mute");
  expect(await settles(page, false)).toBe(true);
  // the beatmaker's music goes the same way
  await ops(page, [BEAT]);
  await page.waitForTimeout(3000);
  await page.click('.bm .grid .cell[data-r="0"][data-s="0"]', { force: true });
  await page.click(".bm .play", { force: true });
  await page.waitForTimeout(1500);
  await page.click(".sfx-mute");
  expect(await settles(page, true)).toBe(true);
  expect(await page.evaluate(() => window.__direct)).toEqual([]);
  await page.close();
});

test("a hidden tab is silent, and sound comes back as it shows", async () => {
  if (!browser) return;
  const page = await open("welcome-push");
  await page.mouse.click(640, 200);
  expect(await settles(page, false)).toBe(true);
  const hide = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => h,
      });
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await hide(true);
  expect(await settles(page, true)).toBe(true);
  await hide(false);
  expect(await settles(page, false)).toBe(true);
  await page.close();
});
