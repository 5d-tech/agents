// After the welcome (onboarding/stage/talk/) in the built welcome-finale
// stage, in Chrome at deviceScaleFactor 2: the talk op raises the panel
// (where Agency's Agents and Random buttons are) and the blob invites
// questions; the conversation then builds a trail, newest
// at the front; the wheel flies back along it and the pill flies home; a
// reload rebuilds it at once.
// Build first: bun scripts/build.ts welcome-finale. Chrome not installed: skipped.
// TALK_SHOTS=<dir> saves a screenshot of each moment there.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir } from "node:fs/promises";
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
  takeOpened,
} from "../../engine/harness/tests/browser.ts";
import { TALK } from "../parts/2-scene/lines.ts";
import type { SceneTalk } from "./scene.ts";

setDefaultTimeout(120_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-finale");
const SHOTS = process.env.TALK_SHOTS;
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the talk scene tests");
  if (SHOTS) await mkdir(SHOTS, { recursive: true });
});
afterAll(() => close(browser));

const view = (page: Page): Promise<SceneTalk & { blob: boolean }> =>
  page.evaluate(() => {
    const T = window.Talk;
    return {
      items: T.items,
      camera: T.camera,
      target: T.target,
      tucked: T.tucked,
      blob: window.Pr.shown,
    };
  });
const ops = (page: Page, list: JsonObject[], replay = false) =>
  deliver(
    page,
    { payload: { type: "custom", name: "stage", data: { ops: list } } },
    replay,
  );
const asks = (page: Page, text: string, replay = false) =>
  deliver(
    page,
    {
      payload: {
        type: "echoCommand",
        command: { type: "prompt", content: [{ type: "text", text }] },
      },
    },
    replay,
  );
const says = (page: Page, text: string, replay = false) =>
  deliver(
    page,
    { payload: { type: "messageEnd", content: [{ type: "text", text }] } },
    replay,
  );
/** The echo of `part.talk`, which the scene sends once the talk opens: the
 * welcome is over, and what they type from here on shows in the trail. */
const opened = (page: Page, replay = false) =>
  deliver(
    page,
    {
      payload: {
        type: "echoCommand",
        command: { type: "custom", name: "part.talk", data: {} },
      },
    },
    replay,
  );
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

// A made-up conversation, for the look of it.
const CHAT: [string, string][] = [
  [
    "What is Agency?",
    "Agency is where agents live. Each one can have a **scene** like this room, so it can show you things, not just tell you.",
  ],
  [
    "Where do I find more agents?",
    "On [the agents page](https://app.agency/agents). Open any of them and it'll take you somewhere new.",
  ],
  [
    "Can you make me one?",
    "Not from here yet, but I can tell you how they're made.",
  ],
  [
    "How are they made?",
    "An agent is a model, its instructions, and a scene it draws in. That's most of it!",
  ],
  [
    "What's a scene again?",
    "A live space the agent shapes as you go: a game, a map, a studio. Whatever it needs.",
  ],
  ["Why is the sky orange?", "It's the room's colour. Calm is warm here."],
  [
    "Tell me a fact.",
    "Octopuses have three hearts, and two of them stop when they swim.",
  ],
  [
    "Nice. Thanks!",
    "Anytime. I'll be right here if you think of anything else.",
  ],
];

const open = async () => {
  if (!browser) throw new Error("no browser");
  const page = await openScene(
    browser,
    await sceneHtml(ROOT),
    1440,
    900,
    2,
    join(ROOT, "dist", "scene"),
  );
  return page;
};

test("after the welcome: the panel and the invitation, then a trail that the wheel flies along", async () => {
  if (!browser) return;
  const page = await open();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    await status(page, false);
    await ops(page, [{ op: "arrive", skip: true }]);
    await Bun.sleep(400);
    await ops(page, [{ op: "talk", ...TALK }]);
    // Live, it tells the agent the welcome is over, once its invitation is said.
    await page.waitForFunction(
      () => window.__sent.some((x) => x.name === "part.talk"),
      undefined,
      { timeout: 15_000 },
    );
    await opened(page);
    await Bun.sleep(1200);
    expect(await page.locator(".talk-panel.up").count()).toBe(1);
    // a button each for Agency's Agents and Random pages, by path
    const panel = await page.locator(".talk-panel").innerText();
    for (const r of TALK.panel.rows) expect(panel).toContain(r.label);
    expect(
      await page
        .locator(".talk-panel button")
        .evaluateAll((bs) => bs.map((b) => b.getAttribute("data-url"))),
    ).toEqual(["/agents", "/random"]);
    // the invitation is the conversation's first message, a bubble
    await page.waitForFunction(() => window.Talk.items.length === 1);
    const first = await view(page);
    expect(first.tucked).toBe(false);
    expect(first.items[0]).toMatchObject({ who: "agent", text: TALK.ask });
    await Bun.sleep(1200);
    await shot(page, "1-panel");
    // each button asks the host to open its page, by path
    await page.locator('.talk-panel [data-url="/agents"]').hover();
    await Bun.sleep(300);
    await shot(page, "1-panel-hover");
    await page.locator('.talk-panel [data-url="/agents"]').click();
    await page.locator('.talk-panel [data-url="/random"]').click();
    expect(await takeOpened(page)).toEqual(["/agents", "/random"]);

    for (const [q, a] of CHAT) {
      await asks(page, q);
      await Bun.sleep(150);
      await says(page, a);
    }
    // (each answer is said word by word, one after another)
    await page.waitForFunction(
      (n) => {
        const items = window.Talk.items;
        return (
          items.length === n &&
          items.every((it) => Math.abs(it.pos - Math.round(it.pos)) < 0.01)
        );
      },
      CHAT.length * 2 + 1,
      { timeout: 60_000 },
    );
    await Bun.sleep(600);
    await shot(page, "2-trail");
    const v = await view(page);
    expect(v.tucked).toBe(true);
    // tucked into the corner, its buttons still work
    await page.locator('.talk-panel [data-url="/random"]').click();
    expect(await takeOpened(page)).toEqual(["/random"]);
    expect(v.items.length).toBe(CHAT.length * 2 + 1);
    // newest at the front, each older one a place further back
    expect(v.items[0]).toMatchObject({ who: "agent", pos: 0 });
    expect(v.items[0].text).toContain("right here");
    expect(v.items[1]).toMatchObject({ who: "person", pos: 1 });
    expect(v.blob).toBe(true);

    // The wheel flies back along it, and the blob stays at the front.
    await page.mouse.move(720, 450);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -160);
      await Bun.sleep(60);
    }
    await Bun.sleep(1400);
    await shot(page, "3-flown-back");
    const back = await view(page);
    expect(back.camera).toBeGreaterThan(2);
    expect(back.blob).toBe(false);
    expect(await page.locator(".talk-latest.on").count()).toBe(1);

    // The pill flies home, and the blob is there.
    await page.locator(".talk-latest").click();
    await Bun.sleep(2000);
    await shot(page, "4-home");
    const home = await view(page);
    expect(home.camera).toBeLessThan(0.05);
    expect(home.blob).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("replayed, the trail is rebuilt at once, at the front", async () => {
  if (!browser) return;
  const page = await open();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await ops(page, [{ op: "arrive", skip: true }], true);
    await ops(page, [{ op: "talk", ...TALK }], true);
    // Typed during the title drop, before the talk opened: not in the trail.
    await asks(page, "typed during the title drop", true);
    await opened(page, true);
    const t0 = Date.now();
    for (const [q, a] of CHAT) {
      await asks(page, q, true);
      await says(page, a, true);
    }
    // at once, not at reading pace
    expect(Date.now() - t0).toBeLessThan(3000);
    await Bun.sleep(1500);
    const v = await view(page);
    expect(v.items.length).toBe(CHAT.length * 2 + 1);
    expect(v.items.map((i) => i.text)).not.toContain(
      "typed during the title drop",
    );
    expect(v.camera).toBe(0);
    expect(v.tucked).toBe(true);
    expect(await page.locator(".talk-panel.up").count()).toBe(1);
    await shot(page, "5-replay");
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("a link to Agency's own site goes as a path; refused, its address is shown, selected, to copy", async () => {
  if (!browser) return;
  const page = await open();
  try {
    await ops(page, [{ op: "arrive", skip: true }], true);
    await ops(page, [{ op: "talk", ...TALK }], true);
    await opened(page, true);
    await asks(page, "What models can I use?", true);
    await says(
      page,
      "Lots of them. [Agency models](https://app.agency/docs/agency/models)",
      true,
    );
    await asks(page, "Where's the repo?", true);
    await says(
      page,
      "On GitHub. [Protocols](https://github.com/5d-tech/protocols)",
      true,
    );
    await Bun.sleep(1200);
    // Agency refuses its own pages that aren't host pages, as it does
    // /docs; a link to the web, it asks the person about and opens.
    // (as text: the test bridge's openLink isn't in the page's types)
    await page.evaluate(`
      window.scene.openLink = async (url) => {
        window.__opened.push(url);
        if (url.startsWith("/docs")) throw new Error("invalid-url");
      };
    `);
    const docs = page.locator('.talk-link[data-url*="/docs/"]');
    await docs.click();
    expect(await takeOpened(page)).toEqual(["/docs/agency/models"]);
    const note = page.locator(".talk-copy");
    await note.waitFor();
    expect(await note.textContent()).toContain("app.agency/docs/agency/models");
    expect(await page.evaluate(() => String(getSelection()))).toBe(
      "app.agency/docs/agency/models",
    );
    await shot(page, "7-copy");
    // a web link is asked for as it is, and nothing more is shown
    await page.locator('.talk-link[data-url*="github"]').click({ force: true });
    expect(await takeOpened(page)).toEqual([
      "https://github.com/5d-tech/protocols",
    ]);
    expect(await page.locator(".talk-copy").count()).toBe(1);
  } finally {
    await page.close();
  }
});

test("on a phone, the panel and its two buttons fit", async () => {
  if (!browser) return;
  const page = await openScene(
    browser,
    await sceneHtml(ROOT),
    390,
    760,
    2,
    join(ROOT, "dist", "scene"),
  );
  try {
    await status(page, false);
    await ops(page, [{ op: "arrive", skip: true }], true);
    await ops(page, [{ op: "talk", ...TALK }], true);
    await Bun.sleep(800);
    const panel = page.locator(".talk-panel");
    const box = await panel.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    await shot(page, "6-phone");
    // each button keeps its name, hint and arrow on one line, inside the panel
    for (const b of await panel.locator("button").all()) {
      const r = await b.boundingBox();
      expect(r?.height).toBeLessThan(60);
      expect((r?.x ?? 0) + (r?.width ?? 0)).toBeLessThanOrEqual(
        (box?.x ?? 0) + (box?.width ?? 0),
      );
    }
  } finally {
    await page.close();
  }
});
