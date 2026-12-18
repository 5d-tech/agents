// Writes onboarding/listing/key-art.png: Welcome's key art on Agency (the
// wide image on its agent page, cards and the featured strip), the same
// picture as the chat's card (scripts/poster.ts) at 1920 × 1080. Agency takes
// it in the agent's edit page (Look, Key art), not from the bundle, so it
// isn't packed. Run: bun scripts/key-art.ts (needs Chrome).

import { join } from "node:path";
import { chromium } from "playwright-core";
import { posterHtml } from "./poster.ts";

const W = 1920,
  H = 1080;
const out = join(import.meta.dir, "..", "onboarding", "listing", "key-art.png");

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
  });
  await page.setContent(posterHtml(W, H, 0.42));
  // the wordmark has risen; the waves and stars are mid-motion
  await page.waitForTimeout(1800);
  await page.screenshot({ path: out, type: "png" });
  console.log(`onboarding/listing/key-art.png: ${W} × ${H}`);
} finally {
  await browser.close();
}
