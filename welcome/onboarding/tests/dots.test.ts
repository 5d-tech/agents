// The scene's own chat (onboarding/stage/chat/chat.js) in the built
// welcome-scene stage, in Chrome: while the model works, and while a line
// waits its typing time, the dots show; when the model's turn ends in the
// middle of that, they stay until the bubble takes their place. Never a
// moment with neither.
// Build first: bun scripts/build.ts welcome-scene. Chrome not installed: skipped.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import {
  close,
  deliver,
  launchWithGpu,
  openScene,
  sceneHtml,
  status,
} from "../../engine/harness/tests/browser.ts";

setDefaultTimeout(60_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-scene");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launchWithGpu("the chat's dots test");
});
afterAll(() => close(browser));

test("the dots last from the model's work to the bubble, with no gap", async () => {
  if (!browser) return;
  const page = await openScene(browser, await sceneHtml(ROOT), 1280, 800, 2);
  try {
    await status(page, false);
    await deliver(
      page,
      {
        payload: {
          type: "custom",
          name: "stage",
          data: { ops: [{ op: "chat.dress" }] },
        },
      },
      true,
    );
    // What's on screen at the end of the chat, sampled every frame.
    await page.evaluate(() => {
      window.__seen = [];
      const col = document.getElementById("column");
      const look = () => {
        const dots = !!col?.querySelector(".dots");
        const bubble = [...(col?.querySelectorAll(".bubble.agent") ?? [])].some(
          (b) => b.textContent === "Right? It feels boxed in.",
        );
        window.__seen.push(bubble ? "bubble" : dots ? "dots" : "none");
        if (!bubble) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    // The model works...
    await status(page, true);
    await Bun.sleep(700);
    // ...its line arrives, and its turn ends while the line waits its time.
    await deliver(page, {
      payload: {
        type: "messageEnd",
        content: [{ type: "text", text: "Right? It feels boxed in." }],
      },
    });
    await Bun.sleep(120);
    await status(page, false);
    await page.waitForFunction(
      () => window.__seen.at(-1) === "bubble",
      undefined,
      { timeout: 10_000 },
    );
    const seen: string[] = await page.evaluate(() => window.__seen);
    // Before the dots first show (0.45 s), nothing; from then on, never none.
    const from = seen.indexOf("dots");
    expect(from).toBeGreaterThanOrEqual(0);
    expect(seen.slice(from).filter((s) => s === "none")).toEqual([]);
  } finally {
    await page.close();
  }
});
