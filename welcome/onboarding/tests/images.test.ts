// The globe's photos come to the scene through ops, in pieces
// (onboarding/place/send-images.ts): the scene puts each back together and
// it loads as an image. Build first: bun scripts/build.ts welcome-push.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonObject, TurnOutputContext } from "@portal-protocol/core/v1";
import type { Browser } from "playwright-core";
import {
  close,
  deliver,
  launch,
  openScene,
  sceneHtml,
  status,
} from "../../engine/harness/tests/browser.ts";
import type { Outcome, PartIO } from "../part.ts";
import { imageSrc, sendImage } from "../place/send-images.ts";
import { toJsonObject } from "./json.ts";

const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
let browser: Browser | null = null;
beforeAll(async () => {
  browser = await launch("chrome");
});
afterAll(() => close(browser));

test("a photo sent in pieces loads in the scene", async () => {
  if (!browser) return;
  // The key art: a photo big enough to need several pieces.
  const bytes = new Uint8Array(
    await readFile(join(import.meta.dir, "..", "listing", "key-art.png")),
  );
  const sent: JsonObject[][] = [];
  // Only `send` is used: sending an image is ops, nothing else.
  const unused = (): never => {
    throw new Error("sendImage only sends ops");
  };
  const io: PartIO = {
    get ctx(): TurnOutputContext {
      return unused();
    },
    sceneId: "scene",
    installScene: unused,
    letSceneIn: () => {},
    showScene: () => {},
    send: (o: Outcome) => {
      for (const s of o)
        if ("ops" in s && s.ops) sent.push(s.ops.map(toJsonObject));
    },
    sleep: unused,
    line: unused,
    ask: unused,
  };
  sendImage(io, "place/test/1.png", bytes);
  expect(sent.length).toBeGreaterThan(1);
  for (const ops of sent)
    expect(JSON.stringify({ ops }).length).toBeLessThan(60_000);

  const page = await openScene(browser, await sceneHtml(ROOT), 800, 600, 1);
  await status(page, false);
  for (const ops of sent)
    await deliver(
      page,
      { payload: { type: "custom", name: "stage", data: { ops } } },
      false,
    );
  const size = await page.evaluate(async (src) => {
    const E = window.E;
    if (!E) throw new Error("the scene's engine isn't up");
    const url = await E.imageSrc(src);
    const img = new Image();
    img.src = url;
    await img.decode();
    return [url.slice(0, 5), img.naturalWidth];
  }, imageSrc("place/test/1.png"));
  expect(size[0]).toBe("blob:");
  expect(size[1]).toBeGreaterThan(0);
});
