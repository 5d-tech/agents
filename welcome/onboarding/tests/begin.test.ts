// The scene's own chat as it begins (onboarding/stage/chat/), in the built
// welcome-scene stage, in Chrome: what was said in Agency's chat is there at
// once (chat.carry), in Agency's look; it takes Welcome's look (chat.dress);
// and at a question (reply.ask) Agency's message box glows, with the suggested
// answers over it; a pick sends one answer, and they go.
// Build first: bun scripts/build.ts welcome-scene. Chrome not installed: skipped.
//
// BEGIN_SHOTS=<dir> also saves screenshots.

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
import { OPENING } from "../parts/1-chat/part.ts";
import { NAME_ASK } from "../parts/2-scene/lines.ts";
import { defined } from "./json.ts";
import "./scene.ts";

setDefaultTimeout(60_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-scene");
const SHOTS = process.env.BEGIN_SHOTS;
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the opening's scene tests");
});
afterAll(() => close(browser));

const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );
const ASK: JsonObject = {
  op: "reply.ask",
  input: "part.name",
  choices: NAME_ASK.choices.map(({ id, label }) => ({ id, label })),
};
/** The log's echo of an answer. */
const echo = (data: JsonObject): JsonObject => ({
  payload: {
    type: "echoCommand",
    command: { type: "custom", name: "part.name", data },
  },
  sender: { kind: "scene" },
});
const open = async (width = 1280, height = 800) =>
  openScene(
    defined(browser ?? undefined),
    await sceneHtml(ROOT),
    width,
    height,
    2,
    join(ROOT, "dist", "scene"),
  );
const asking = (page: Page) => page.evaluate(() => window.Reply.open);

test("what was said before the scene is there at once, then the chat takes its own look", async () => {
  if (!browser) return;
  const page = await open();
  try {
    await ops(page, [{ op: "chat.carry", messages: OPENING }], true);
    await page.waitForSelector("#column .snippet .face");
    expect(await page.locator("#column .bubble").allTextContents()).toEqual([
      "Welcome to Agency!",
    ]);
    // The card is drawn.
    await page.locator("#column .face .mark").waitFor({ timeout: 5000 });
    const look = () =>
      page.evaluate(() => {
        const b = document.querySelector("#column .bubble");
        const g = document.getElementById("ground");
        if (!b || !g) throw new Error("no bubble");
        return {
          size: getComputedStyle(b).fontSize,
          ground: getComputedStyle(g).opacity,
        };
      });
    expect(await look()).toEqual({ size: "14px", ground: "0" });
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "1-carried.png") });
    // Seen, it takes its own look by itself: the agent hasn't said to.
    await status(page, false);
    await page.waitForSelector(".chat.rippling", { timeout: 1000 });
    if (SHOTS)
      for (let i = 0; i < 6; i++)
        await page.screenshot({ path: join(SHOTS, `1-ripple-${i}.png`) });
    await page.waitForSelector(".chat:not(.rippling)");
    // its own look, at Agency's size: nothing moves
    expect(await look()).toEqual({ size: "14px", ground: "1" });
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "2-dressed.png") });
  } finally {
    await page.close();
  }
});

test("the messages are where Agency has them, so nothing moves as the scene takes over", async () => {
  if (!browser) return;
  // Measured in Agency's chat, from the corner of the scene's
  // frame: a 2560 px window, and one too short for both messages.
  for (const [height, up] of [
    [1095, 0],
    [446, 111],
  ] as const) {
    const page = await open(2255, height);
    try {
      await ops(page, [{ op: "chat.carry", messages: OPENING }], true);
      await page.waitForTimeout(300);
      const at = await page.evaluate(() =>
        ["#column .bubble", "#column .snippet"].map((q) => {
          const r = document.querySelector(q)?.getBoundingClientRect();
          return r && [r.left, r.top, r.width, r.height].map(Math.round);
        }),
      );
      expect(at).toEqual([
        [802, 31 - up, 163, 48],
        [802, 99 - up, 502, 398],
      ]);
    } finally {
      await page.close();
    }
  }
});

test("as it takes its own look, nothing moves, however wide the window", async () => {
  if (!browser) return;
  for (const width of [1124, 1800, 2255, 3140]) {
    const page = await open(width, 900);
    try {
      await ops(page, [{ op: "chat.carry", messages: OPENING }], true);
      // the message, the card and the avatar, every frame of the ripple
      const where = () =>
        page.evaluate(() =>
          ["#column .bubble", "#column .snippet", "#column .avatar"]
            .map((q) => {
              const r = document.querySelector(q)?.getBoundingClientRect();
              return r ? [r.left, r.top, r.width, r.height].join() : "";
            })
            .join(" "),
        );
      const was = await where();
      await status(page, false);
      await page.waitForSelector(".chat.rippling");
      const seen = new Set<string>();
      while (await page.locator(".chat.rippling").count())
        seen.add(await where());
      seen.add(await where());
      expect([...seen]).toEqual([was]);
    } finally {
      await page.close();
    }
  }
});

test("a frame drawn before it has its size doesn't slide the messages in from the left", async () => {
  if (!browser) return;
  // Agency's hidden frame has no width, so it's laid out as a phone's, and
  // now and then one frame is drawn like that as it's shown.
  const page = await open(320, 900);
  try {
    await ops(page, [{ op: "chat.carry", messages: OPENING }], true);
    await page.waitForTimeout(300);
    const path = page.evaluate(
      () =>
        new Promise<number[]>((done) => {
          const lefts: number[] = [];
          const look = () => {
            const b = document.querySelector("#column .bubble");
            if (b && innerWidth > 320)
              lefts.push(b.getBoundingClientRect().left);
            if (lefts.length < 90) requestAnimationFrame(look);
            else done(lefts);
          };
          look();
        }),
    );
    await page.setViewportSize({ width: 2255, height: 900 });
    await status(page, false);
    const lefts = await path;
    expect(Math.min(...lefts)).toBeGreaterThan(800);
    expect(Math.max(...lefts)).toBeLessThan(818);
  } finally {
    await page.close();
  }
});

test("reloaded, it's dressed at once, with no ripple", async () => {
  if (!browser) return;
  const page = await open();
  try {
    await ops(page, [{ op: "chat.carry", messages: OPENING }], true);
    await ops(page, [{ op: "chat.dress" }], true);
    await status(page, false);
    await page.waitForTimeout(300);
    expect(
      await page.evaluate(() => document.getElementById("chat")?.className),
    ).toBe("chat at-once scened");
  } finally {
    await page.close();
  }
});

test("the card is whole from the first frame, its waves where Agency's are", async () => {
  if (!browser) return;
  const page = await open();
  try {
    const now = await page.evaluate((messages) => {
      window.E?.ops?.["chat.carry"]?.({
        messages: JSON.parse(messages),
        at: Date.now() - 3000,
      });
      // In the very next frame, before it's painted.
      return new Promise<JsonObject>((done) =>
        requestAnimationFrame(() => {
          const card = document.querySelector("#column .snippet");
          const root = card?.querySelector(".face")?.shadowRoot;
          const mark = root?.querySelector(".mark");
          const wave = root?.querySelector(".wv");
          if (!card || !mark || !wave) throw new Error("no card");
          done({
            card: getComputedStyle(card).animationName,
            mark: getComputedStyle(mark).opacity,
            wave: Number(wave.getAnimations()[0]?.currentTime) >= 3000,
          });
        }),
      );
    }, JSON.stringify(OPENING));
    expect(now).toEqual({ card: "none", mark: "1", wave: true });
  } finally {
    await page.close();
  }
});

test("at a question, the glow is round Agency's message box, the suggestions over it", async () => {
  if (!browser) return;
  for (const [width, height] of [
    [390, 700],
    [1280, 800],
    [3440, 1400],
  ] as const) {
    const page = await open(width, height);
    try {
      await status(page, false);
      // As the host's bootstrap says how far its message box comes up.
      await page.evaluate(() =>
        document.documentElement.style.setProperty(
          "--scene-safe-area-inset-bottom",
          "22px",
        ),
      );
      await ops(page, [{ op: "chat.dress" }, ASK]);
      await page.locator(".reply-choice").waitFor();
      await page.waitForTimeout(700);
      const at = await page.evaluate(() => {
        const rect = (q: string) => {
          const r = document.querySelector(q)?.getBoundingClientRect();
          if (!r) throw new Error(`no ${q}`);
          return r;
        };
        const glow = rect(".reply-glow");
        const pick = rect(".reply-choice:last-child");
        return {
          width: glow.width,
          middle: glow.left + glow.width / 2,
          top: innerHeight - glow.top,
          right: Math.round(glow.right - pick.right),
          over: glow.top - pick.bottom > 8,
        };
      });
      expect(at).toEqual({
        width: Math.min(800, width - 32),
        middle: width / 2,
        top: 22,
        right: 0,
        over: true,
      });
      if (SHOTS)
        await page.screenshot({ path: join(SHOTS, `3-ask-${width}.png`) });
      // They go once their answer is in the log, as when it's typed.
      await deliver(page, echo({ choice: "skip", said: "Sam" }));
      await page.waitForFunction(() => !window.Reply.open);
      expect(
        await page.locator("#column .bubble.user").allTextContents(),
      ).toEqual(["Sam"]);
    } finally {
      await page.close();
    }
  }
});

test("a pick sends its id; on a phone everything fits", async () => {
  if (!browser) return;
  const page = await open(390, 700);
  try {
    await ops(page, [{ op: "chat.carry", messages: OPENING }], true);
    await status(page, false);
    await ops(page, [{ op: "chat.dress" }, ASK]);
    await page.locator(".reply-choice").waitFor();
    await page.waitForTimeout(1500);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "4-phone.png") });
    const wide = await page.evaluate(() => {
      const s = document.getElementById("scroll");
      return s ? s.scrollWidth - s.clientWidth : -1;
    });
    expect(wide).toBe(0);
    await takeSent(page);
    await page.locator(".reply-choice").click();
    await page.waitForTimeout(200);
    const { id, label } = defined(NAME_ASK.choices[0]);
    expect(
      (await takeSent(page)).filter((s) => s.name === "part.name"),
    ).toEqual([{ name: "part.name", data: { choice: id, said: label } }]);
  } finally {
    await page.close();
  }
});

test("reloaded: an unanswered question is back; an answered one isn't", async () => {
  if (!browser) return;
  for (const answered of [false, true]) {
    const page = await open();
    try {
      await ops(page, [{ op: "chat.dress" }], true);
      await ops(page, [ASK], true);
      if (answered)
        await deliver(page, echo({ text: "Sam", said: "Sam" }), true);
      await status(page, false);
      await page.waitForTimeout(500);
      expect(await asking(page)).toBe(!answered);
    } finally {
      await page.close();
    }
  }
});
