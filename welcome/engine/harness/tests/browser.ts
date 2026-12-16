// Opening the built scene in Chrome, as a host would: under a scene's CSP,
// with a stand-in for the host's bridge. The tests deliver events and
// status to it, and read back what it sent.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonObject } from "@portal-protocol/core/v1";
import { type Browser, chromium, type Page, webkit } from "playwright-core";

/** What the stand-in bridge recorded: an input the scene sent. */
export type Sent = { name: string; data: JsonObject };

/** A stand-in for the host's scene bridge (Portal.md, "Scene bridge"),
 * installed before the scene's scripts run. */
const BRIDGE = `
window.__sent = [];
window.__opened = [];
window.__h = {};
window.scene = {
  onInit(fn) { window.__h.init = fn; },
  onEvent(fn) { window.__h.event = fn; },
  onStatus(fn) { window.__h.status = fn; },
  send: async (name, data) => { window.__sent.push({ name, data }); },
  openLink: async (url) => { window.__opened.push(url); },
};
`;

/** The CSP a host serves a scene under (Portal.md, "Scene host
 * requirements"). */
const SCENE_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "sandbox allow-scripts",
].join("; ");

/** The browsers the scene is tested in: Chrome, and WebKit (Safari's
 * engine, and what Agency's app uses on a Mac). */
export type Engine = "chrome" | "webkit";

/** A browser, headless, or null when it isn't installed. WebKit needs
 * `bunx playwright-core install webkit` once. */
export async function launch(
  engine: Engine = "chrome",
): Promise<Browser | null> {
  try {
    return engine === "webkit"
      ? await webkit.launch({ headless: true })
      : await chromium.launch({ channel: "chrome", headless: true });
  } catch {
    return null;
  }
}

/** Closes Chrome without waiting long: it can be slow to let go of its GPU
 * process. */
export const close = (browser: Browser | null) =>
  Promise.race([browser?.close(), Bun.sleep(3000)]);

/** Whether the browser draws WebGL in software (SwiftShader, llvmpipe) or
 * not at all, as on a CI runner with no GPU. There a creation's check runs
 * at a few frames a second and takes longer than the tests wait. */
export async function softwareGl(browser: Browser): Promise<boolean> {
  const page = await browser.newPage();
  try {
    const renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) return "";
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return String(
        gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
      );
    });
    return !renderer || /swiftshader|llvmpipe|software/i.test(renderer);
  } finally {
    await page.close();
  }
}

/** Chrome for a test of the scene's animation, or null (the test skips)
 * when it isn't installed or draws WebGL in software: the scene's waves are
 * WebGL in every part, so there it runs at a few frames a second, too slow
 * for tests that wait on its animation. `what` names the tests, for the log. */
export async function launchWithGpu(what: string): Promise<Browser | null> {
  const browser = await launch("chrome");
  if (browser && (await softwareGl(browser))) {
    console.log(`Chrome draws WebGL in software here, so ${what} are skipped`);
    await close(browser);
    return null;
  }
  return browser;
}

/** The built scene. */
export const sceneHtml = (root: string) =>
  readFile(join(root, "dist", "stage.html"), "utf8");

/** Opens the scene at a size. It isn't live until `status` says so. */
export async function openScene(
  browser: Browser,
  html: string,
  width = 1280,
  height = 800,
  deviceScaleFactor = 1,
  /** The bundle's other files (an agent's dist/scene/), served beside the
   * page at their paths, as a host serves a bundle. */
  files?: string,
): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor,
  });
  await page.addInitScript(BRIDGE);
  await page.route("https://scene.test/", (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": SCENE_CSP },
      body: html,
    }),
  );
  if (files)
    await page.route(/^https:\/\/scene\.test\/.+/, async (route) => {
      const path = new URL(route.request().url()).pathname.slice(1);
      const bytes = await readFile(join(files, path)).catch(() => null);
      if (!bytes) return route.fulfill({ status: 404, body: "" });
      const type = path.endsWith(".woff2")
        ? "font/woff2"
        : path.endsWith(".png")
          ? "image/png"
          : path.endsWith(".json")
            ? "application/json"
            : "application/octet-stream";
      return route.fulfill({
        contentType: type,
        headers: { "content-security-policy": SCENE_CSP },
        body: bytes,
      });
    });
  await page.goto("https://scene.test/", { waitUntil: "load" });
  await page.evaluate(() => {
    window.__h.init?.({});
  });
  return page;
}

/** Tells the scene the host's status. */
export const status = (page: Page, busy: boolean, mode = "live") =>
  page.evaluate(
    ([b, m]) => window.__h.status?.({ mode: m, busy: b, visible: true }),
    [busy, mode] as const,
  );

/** Delivers one event to the scene, live or replayed. (As text: Playwright's
 * argument types don't take a recursive JSON type.) */
export const deliver = (page: Page, event: JsonObject, replay = false) =>
  page.evaluate(([text, r]) => window.__h.event?.(JSON.parse(text), r), [
    JSON.stringify(event),
    replay,
  ] as const);

/** Takes what the scene has sent since the last call. */
export const takeSent = (page: Page): Promise<Sent[]> =>
  page.evaluate(() => window.__sent.splice(0));

/** Takes the links the scene has asked the host to open since the last
 * call. */
export const takeOpened = (page: Page): Promise<string[]> =>
  page.evaluate(() => window.__opened.splice(0));

declare global {
  interface Window {
    __sent: Sent[];
    __opened: string[];
    __h: {
      init?: (init: JsonObject) => void;
      event?: (event: JsonObject, replay: boolean) => void;
      status?: (status: JsonObject) => void;
    };
    /** The engine (engine/stage/kit), with the members the tests use. */
    E?: {
      room?: JsonObject;
      /** Shows one of the agent's lines; resolves once it is shown. */
      caption(text: string): Promise<void>;
      /** The voice the caption speaks in, or null for the agent's own. */
      captionVoice: string | null;
      /** A blob URL for an image the agent sent in pieces. */
      imageSrc(src: string): Promise<string>;
      /** Whether the stage clock is held (core.js E.hold). */
      held(): boolean;
      /** Waits ms of stage time. */
      sleep(ms: number): Promise<void>;
      /** Whether a beat waits for what they type (a page's `listen` op). */
      listening?: boolean;
    };
    Kit?: { contexts(): number };
  }
}
