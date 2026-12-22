// A reload in the middle of a moment that plays by itself (scene.js,
// E.replayAgain), in the built welcome-finale stage, in Chrome. The log is
// replayed into a fresh page, then the page goes live. What came after the
// person's last input plays again, live, from its start, if it began
// recently. Otherwise it's redrawn at once, as before. Either way the agent
// is told the welcome is over once, and the break isn't armed again.
// Build first: bun scripts/build.ts welcome-finale. Chrome not installed: skipped.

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
import {
  ARRIVAL,
  boxed,
  CRACK,
  finale,
  REEL,
  TALK,
} from "../parts/2-scene/lines.ts";
import { leaveBeat } from "../parts/2-scene/pushes.ts";
import { toJsonObject } from "./json.ts";
import "./scene.ts";

setDefaultTimeout(150_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-finale");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the reload tests");
});
afterAll(() => close(browser));

/** When an event was made: `ago` seconds before now. */
const at = (ago: number) => new Date(Date.now() - ago * 1000).toISOString();
const stage = (ops: JsonObject[], ago: number): JsonObject => ({
  payload: { type: "custom", name: "stage", data: { ops } },
  createdAt: at(ago),
});
const echo = (name: string, ago: number): JsonObject => ({
  payload: { type: "echoCommand", command: { type: "custom", name, data: {} } },
  sender: { kind: "scene" },
  createdAt: at(ago),
});
const said = (text: string, ago: number): JsonObject => ({
  payload: { type: "messageEnd", content: [{ type: "text", text }] },
  createdAt: at(ago),
});

/** A fresh page that replays `log`, then goes live. */
async function reopened(log: JsonObject[]): Promise<{
  page: Page;
  errors: string[];
}> {
  if (!browser) throw new Error("no browser");
  const page = await openScene(
    browser,
    await sceneHtml(ROOT),
    1280,
    800,
    1,
    join(ROOT, "dist", "scene"),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await status(page, false, "replay");
  for (const e of log) await deliver(page, e, true);
  await status(page, false);
  return { page, errors };
}
const talkSent = async (page: Page) =>
  (await takeSent(page)).filter((s) => s.name === "part.talk").length;

/** The log up to the end of the beatmaker, the title drop after it sent
 * `ago` seconds ago. */
const finaleLog = (ago: number): JsonObject[] => [
  stage([{ op: "arrive", skip: true }], 600),
  echo("part.beat.done", ago + 0.1),
  stage([{ op: "wait", s: 0.2 }], ago),
  stage([{ op: "finale", ...finale() }], ago),
  stage([{ op: "talk", ...TALK }], ago),
];

test("reloaded during the title drop, it plays again from its start, then the talk opens and the agent is told once", async () => {
  if (!browser) return;
  const { page, errors } = await reopened(finaleLog(5));
  try {
    await page.waitForFunction(() => window.Finale.phase === "wall", null, {
      timeout: 8000,
    });
    expect(await page.evaluate(() => window.Finale.done)).toBe(false);
    expect(await talkSent(page)).toBe(0);
    // It plays to its end, and the talk's opening tells the agent.
    await page.waitForFunction(
      () => window.__sent.some((s) => s.name === "part.talk"),
      null,
      { timeout: 120_000 },
    );
    await Bun.sleep(1500);
    expect(await talkSent(page)).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("reloaded long after the title drop began, it's there at once, and the agent is told once", async () => {
  if (!browser) return;
  const { page, errors } = await reopened(finaleLog(600));
  try {
    await page.waitForFunction(() => window.Finale.done, null, {
      timeout: 5000,
    });
    await Bun.sleep(1500);
    expect(await talkSent(page)).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

/** The log to the crack, then the break: the arrival sent `ago` seconds
 * ago. */
const arrivalLog = (ago: number): JsonObject[] => [
  ...boxed().map((t) => said(t, 600)),
  stage([{ op: "break.arm" }], 600),
  echo("part.fallen", 590),
  stage([{ op: "crack.arm", cheers: CRACK.cheers }], 590),
  echo("part.broken", ago + 0.1),
  stage([{ op: "arrive", lines: ARRIVAL }], ago),
];

test("reloaded during the arrival, it plays again; long after, the world is there at once; the break isn't armed again", async () => {
  if (!browser) return;
  for (const [ago, state] of [
    [5, "playing"],
    [600, "done"],
  ] as const) {
    const { page, errors } = await reopened(arrivalLog(ago));
    try {
      await page.waitForFunction((s) => window.Arrive.state === s, state, {
        timeout: 8000,
      });
      expect(await page.evaluate(() => window.Break.state)).toBe("through");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }
});

/** The log to the end of the beatmaker, then what's sent together after it,
 * `ago` seconds ago: the way back, the reel, the title drop, the talk. */
const reelLog = (ago: number): JsonObject[] => [
  stage([{ op: "arrive", skip: true }], 600),
  echo("part.beat.done", ago + 0.1),
  ...leaveBeat().flatMap((o) => [
    ...("say" in o && o.say ? [said(o.say, ago)] : []),
    ...("ops" in o && o.ops ? [stage(o.ops.map(toJsonObject), ago)] : []),
  ]),
  stage([{ op: "reel", ...REEL }], ago),
  stage([{ op: "finale", ...finale() }], ago),
  stage([{ op: "talk", ...TALK }], ago),
];

test("reloaded during the reel, or the title drop after it, the reel plays again, in the blob's world", async () => {
  if (!browser) return;
  for (const ago of [12, 90]) {
    const { page, errors } = await reopened(reelLog(ago));
    try {
      await page.waitForFunction(() => window.Reel.rolling, null, {
        timeout: 20_000,
      });
      expect(await page.evaluate(() => window.Look.state.step)).toBe(0);
      expect(await page.evaluate(() => window.Pr.shown)).toBe(true);
      expect(await talkSent(page)).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }
});

test("reloaded long after the reel, the talk is there at once, with no reel", async () => {
  if (!browser) return;
  const { page, errors } = await reopened(reelLog(600));
  try {
    await page.waitForFunction(() => window.Finale.done, null, {
      timeout: 5000,
    });
    await Bun.sleep(1500);
    expect(await page.evaluate(() => window.Reel.rolling)).toBe(false);
    expect(await talkSent(page)).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
