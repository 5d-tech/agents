// Drives the built scene on an emulated phone (touch, a coarse pointer),
// upright and on its side, through the same host page as the sandbox. It
// checks that the phone layout fits, that books open from the shelf and
// from the Books list, that their text is readable, and that chat and saves
// still reach the agent.
//
//   pnpm build && bun tests/mobile.ts [--shots DIR]
//
// Needs Google Chrome installed (playwright-core drives it).
import {
  chromium,
  type Frame,
  type FrameLocator,
  type Page,
} from "playwright-core";
import { CHROME, serveHost } from "./host.ts";

const shotsAt = process.argv.indexOf("--shots");
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : undefined;

// The agent's side: three red books and a report, and answers to chat and
// saves.
const HOST_SCRIPT = `
const red = (book, title, n) => ({ shelf: "repercussion", book, title,
  pages: Array.from({ length: n }, (_, i) => ({ title: i ? "Part " + (i + 1) : title,
    body: "The League's iron feeds every forge south of the ice. ".repeat(i === 1 ? 30 : 2) })) });
const BOOKS = [red(1, "The Iron League", 3), red(2, "The River Toll", 1), red(5, "Kessel Ford", 2)];
const REPORT = { shelf: "lore", book: 1, title: "Cohesion Report",
  pages: [{ title: "Verdict", body: "**Strained.** The iron cannot serve both masters." }] };

function respond(m) {
  if (m.name === "book.save") {
    const book = { shelf: "repercussion", ...m.data };
    custom("study.book", book, false);
    cues([{ nod: true }]);
  }
  if (m.name === "chat.ask") cues([{ say: "Then the League holds the south." }]);
}

frame.addEventListener("load", () => {
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = ({ data: m }) => {
    log.push(m);
    if (m.type === "ready") {
      post({ type: "init", sceneId: "s1", initialState: null });
      custom("study.shelf", { shelf: "repercussion", books: BOOKS.map((b) => ({ book: b.book, title: b.title })) }, true);
      for (const b of BOOKS) custom("study.book", b, true);
      custom("study.shelf", { shelf: "lore", books: [{ book: 1, title: REPORT.title }] }, true);
      custom("study.book", REPORT, true);
      cues([{ say: "State the addition." }], true);
      post({ type: "replayEnd" });
      status(false);
    }
    if (m.type === "custom") {
      const sequence = ++seq;
      post({ type: "commandResult", requestId: m.requestId, status: "accepted", sequence });
      post({ type: "event", replay: false, event: { sequence, commandId: "c" + sequence,
        payload: { type: "echoCommand", command: { type: "custom", sceneId: "s1", name: m.name, data: m.data } } } });
      status(true);
      setTimeout(() => { respond(m); status(false); }, 300);
    }
  };
  frame.contentWindow.postMessage({ type: "connect", generation }, "*", [channel.port2]);
});
`;

const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

/** True when the element is wholly on screen. */
async function onScreen(page: Page, scene: FrameLocator, selector: string) {
  const box = await scene.locator(selector).first().boundingBox();
  const view = page.viewportSize();
  return (
    !!box &&
    !!view &&
    box.width > 0 &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= view.width + 0.5 &&
    box.y + box.height <= view.height + 0.5
  );
}

// One canvas pixel that tells the shelves apart: (100, 350) from the shelf's
// top-left, with the shelf standing at its default spot (centre x 732, floor
// y 490), so scene pixel (665, 436). The two shelf images differ there.
const SHELF_PIXEL = { x: 665, y: 436 };
const RED_SHELF = [130, 74, 38];
const LORE_SHELF = [63, 88, 80];

/** The scene canvas's RGB at `SHELF_PIXEL`. */
async function shelfPixel(frame: Frame): Promise<number[]> {
  return frame.evaluate(({ x, y }) => {
    const c = document.querySelector<HTMLCanvasElement>(
      "canvas.study-scene-art",
    );
    const d = c?.getContext("2d")?.getImageData(x, y, 1, 1).data;
    return d ? [d[0], d[1], d[2]] : [];
  }, SHELF_PIXEL);
}

/** True when `rgb` is within a few levels of `want` on every channel. */
function near(rgb: number[], want: number[]): boolean {
  return (
    rgb.length === 3 && rgb.every((v, i) => Math.abs(v - (want[i] ?? 0)) <= 6)
  );
}

const PHONES = [
  { name: "portrait", viewport: { width: 390, height: 844 } },
  { name: "landscape", viewport: { width: 844, height: 390 } },
];

const browser = await chromium.launch({ executablePath: CHROME });
const host = serveHost(HOST_SCRIPT);
try {
  for (const phone of PHONES) {
    console.log(`-- ${phone.name}`);
    const page = await browser.newPage({
      viewport: phone.viewport,
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
    });
    const problems: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || /Content Security Policy/.test(m.text()))
        problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));
    await page.goto(host.url);
    const scene = page.frameLocator("iframe");
    const frame = () => page.frames()[1];
    const shot = async (what: string) => {
      if (shots)
        await page.screenshot({
          path: `${shots}/mobile-${phone.name}-${what}.png`,
        });
    };
    const sent = async (): Promise<string[]> =>
      page.evaluate(
        `window.__log.filter((m) => m.type === "custom").map((m) => m.name + " " + JSON.stringify(m.data))`,
      );

    await scene.locator(".study-book-filled").first().waitFor();
    await page.waitForTimeout(1500);
    check(
      (await scene.locator(".app-mobile").count()) === 1,
      "the phone layout is on",
    );
    check(
      (await frame().evaluate(
        "document.documentElement.scrollWidth <= window.innerWidth",
      )) === true,
      "nothing scrolls sideways",
    );
    check(
      (await onScreen(page, scene, ".app-frame")) &&
        (await onScreen(page, scene, ".chat-composer textarea")),
      "the scene and the message box are on screen",
    );
    const hud = await scene
      .locator(".app-hud button")
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    check(
      hud.length === 3 && hud.every((h) => h >= 44),
      "the toolbar has three finger-sized buttons",
    );
    await shot("shelf");

    // Upright, the room view shows the window; a tap on the shelf zooms to
    // it, and its books are then big enough to tap.
    if (phone.name === "portrait") {
      const target = await scene.locator(".app-zoom").boundingBox();
      check(
        !!target && target.width >= 44 && target.height >= 44,
        "the room view has a shelf to tap",
      );
      await scene.locator(".app-zoom").tap();
      await page.waitForTimeout(500);
      // A book's target is its whole cell: a tap in the gap beside it, or
      // just above it, still lands on it.
      const reach: { w: number; h: number; ok: boolean } =
        await frame().evaluate(`(() => {
        const b = document.querySelectorAll(".study-book")[9].getBoundingClientRect();
        const hit = (x, y) => document.elementFromPoint(x, y)?.classList.contains("study-book");
        return { w: b.width, h: b.height,
          ok: hit(b.right + 8, b.top + b.height / 2) && hit(b.left - 8, b.top + b.height / 2)
            && hit(b.left + b.width / 2, b.top - 4) && hit(b.left + b.width / 2, b.bottom + 4) };
      })()`);
      check(
        reach.ok && reach.h >= 24,
        `zoomed in, each book is big to tap: ${reach.w.toFixed(0)}x${reach.h.toFixed(0)}px, and its cell around it`,
      );
      check(
        await onScreen(page, scene, ".app-back"),
        "a button leads back to the room",
      );
      await shot("zoomed");
    }

    // A tap on a book opens it.
    await scene.locator(".study-book-filled").first().tap();
    await page.waitForTimeout(1500);
    check(
      (await scene.locator(".book-single").count()) === 1,
      "a tap on the shelf opens the book a page at a time",
    );
    const size = await scene
      .locator(".book-prose")
      .first()
      .evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    check(size >= 14, `the book's text is readable (${size}px)`);
    check(
      await onScreen(page, scene, ".book-close"),
      "the close button is on screen",
    );
    await shot("book");

    // Next shows the right-hand page, then the next spread.
    await scene.getByRole("button", { name: "Next page" }).tap();
    await page.waitForTimeout(700);
    check(
      ((await scene.locator(".book-bar span").textContent()) ?? "").startsWith(
        "Page 2",
      ),
      "next turns to page 2",
    );
    await shot("book-page-2");

    // Write on page 2 and close: the save goes out.
    await scene.locator(`[data-page="1"] .book-prose`).tap();
    await scene
      .locator(`[data-page="1"] textarea.book-body`)
      .fill("Written on a phone.");
    check(
      (await scene
        .locator("textarea.book-body")
        .first()
        .evaluate((e) => parseFloat(getComputedStyle(e).fontSize))) >= 16,
      "the page you write in is 16px or more (no zoom on iOS)",
    );
    await scene.getByRole("button", { name: "Close the book" }).tap();
    await page.waitForTimeout(2000);
    check(
      (await sent()).some(
        (m) => m.startsWith("book.save ") && m.includes("Written on a phone."),
      ),
      "closing the changed book sends book.save",
    );

    // The Books list opens the same books.
    await scene.getByRole("button", { name: "Books" }).tap();
    await page.waitForTimeout(400);
    const items = await scene.locator(".app-sheet-panel li button").count();
    check(items === 4, `the Books list shows 3 books and a new one (${items})`);
    await shot("books");
    await scene.getByRole("button", { name: /^Kessel Ford/ }).tap();
    await page.waitForTimeout(1500);
    check(
      (await scene.locator(".book-title").first().inputValue()) ===
        "Kessel Ford",
      "a book picked from the list opens",
    );
    await scene.getByRole("button", { name: "Close the book" }).tap();
    await page.waitForTimeout(1500);

    // Chat: the compact box sends, and the full conversation covers the screen.
    await scene.locator(".chat-composer textarea").fill("What of the toll?");
    await scene.locator(".chat-composer button").tap();
    await page.waitForTimeout(2500);
    check(
      (await sent()).some((m) => m.startsWith("chat.ask ")),
      "the message box sends chat.ask",
    );
    await scene
      .getByRole("button", { name: "Open the full conversation" })
      .tap();
    await page.waitForTimeout(500);
    const full = await scene.locator(".chat-open").boundingBox();
    check(
      !!full &&
        full.width >= phone.viewport.width - 1 &&
        full.height >= phone.viewport.height - 1,
      "the full conversation covers the screen",
    );
    await shot("chat");
    await scene.getByRole("button", { name: "Shrink the conversation" }).tap();

    // Turning the phone during the trapdoor swap rescales the scene; the
    // swap still ends, the canvas draws the lore shelf, and its books can be
    // opened.
    await page.waitForTimeout(500);
    const before = await shelfPixel(frame());
    check(
      near(before, RED_SHELF),
      `the canvas draws the red shelf before the swap (${before})`,
    );
    await scene.locator(".app-lever").tap();
    await page.waitForTimeout(600);
    await page.setViewportSize({
      width: phone.viewport.height,
      height: phone.viewport.width,
    });
    await page.waitForTimeout(4000);
    check(
      (await scene.locator(".study-book").count()) > 0 &&
        !(await scene.locator(".app-lever").isDisabled()),
      "turning the phone mid-swap leaves the shelf usable",
    );
    const after = await shelfPixel(frame());
    check(
      near(after, LORE_SHELF),
      `the canvas draws the lore shelf after the swap (${after})`,
    );

    check(
      problems.length === 0,
      `no console errors or CSP violations ${problems.length ? JSON.stringify(problems) : ""}`,
    );
    await page.close();
  }
} finally {
  await browser.close();
  host.stop();
}

if (failures.length) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
