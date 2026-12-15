// Drives the built scene (the study-scene skill's assets/scene/index.html)
// the way a host runs it: on a separate origin, with the SDK's bootstrap and
// scene CSP, in an iframe that may only run scripts. A small host page plays the agent over the bridge.
// It checks that the scene connects, restores from replay, saves a book,
// sends chat, and stages a report, with no CSP violations. A chalk mark on
// the report button is replayed, and clicks still reach the button.
//
//   pnpm build && bun tests/sandbox.ts [--shots DIR]
//
// Needs Google Chrome installed (playwright-core drives it).
import { chromium } from "playwright-core";
import { CHROME, serveHost } from "./host.ts";

const shotsAt = process.argv.indexOf("--shots");
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : undefined;

// The agent's side of the bridge.
const HOST_SCRIPT = `
const IRON = { shelf: "repercussion", book: 1, title: "The Iron League",
  pages: [{ title: "The Iron League", body: "Seven mining towns hold the only iron." }] };
const REPORT = { shelf: "lore", book: 1, title: "Cohesion Report",
  pages: [{ title: "Verdict", body: "**Strained.** The iron cannot serve both masters: $$\\\\frac{a}{b}$$" }] };

function respond(m) {
  if (m.name === "book.save") {
    const book = { shelf: "repercussion", ...m.data };
    custom("study.book", book, false);
    custom("study.shelf", { shelf: "repercussion", books: [{ book: book.book, title: book.title }] }, false);
    cues([{ nod: true }]);
  }
  // As a Pi agent's model sends it: the cue's data as a string of JSON.
  if (m.name === "chat.ask")
    custom("study.cue", JSON.stringify({ id: "ask", cues: [{ expression: "stern", say: "Then the League holds the south." }] }), false);
  // As in a live run: the cue that opens the report comes before the book,
  // and a second cue opens the same book again.
  if (m.name === "library.report") {
    cues([{ say: "Watch the shelf." }, { shelf: "lore" }, { gesture: "right" }, { open: { shelf: "lore", book: 1 } }]);
    setTimeout(() => {
      custom("study.book", REPORT, false);
      custom("study.shelf", { shelf: "lore", books: [{ book: 1, title: REPORT.title }] }, false);
      cues([{ say: "It is open." }, { open: { shelf: "lore", book: 1 } }]);
    }, 3000);
  }
}

frame.addEventListener("load", () => {
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = ({ data: m }) => {
    log.push(m);
    if (m.type === "ready") {
      post({ type: "init", sceneId: "s1", initialState: null });
      custom("study.shelf", { shelf: "repercussion", books: [{ book: 1, title: IRON.title }] }, true);
      custom("study.book", IRON, true);
      cues([{ expression: "neutral", say: "State the addition." }], true);
      custom("chalk", { surface: "clear", svg: '<ellipse id="guide" target="#report" stroke="#ff2bd6" stroke-width="4"/>' }, true);
      post({ type: "replayEnd" });
      status(false);
      setTimeout(() => cues([{ say: "I am listening." }]), 300);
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

const host = serveHost(HOST_SCRIPT);

const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

const browser = await chromium.launch({
  chromiumSandbox: true,
  executablePath: CHROME,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 860 },
  });
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || /Content Security Policy/.test(m.text()))
      problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.goto(host.url);
  const scene = page.frameLocator("iframe");
  /** What the scene sent the host, as "name data-json" lines. */
  const sent = async (): Promise<string[]> =>
    page.evaluate(
      `window.__log.filter((m) => m.type === "custom").map((m) => m.name + " " + JSON.stringify(m.data))`,
    );

  await page.waitForTimeout(3000);
  check(
    (await scene.getByText("I am listening.").count()) > 0,
    "connects, and a live cue is spoken",
  );
  check(
    (await scene.locator(".study-book-filled").count()) === 1,
    "the replayed shelf lights one book",
  );
  const chalk = page.frames().find((f) => f !== page.mainFrame());
  check(
    JSON.stringify(
      await chalk?.evaluate(
        `({ surface: Chalk.view.surface, ids: Chalk.board.ids() })`,
      ),
    ) === JSON.stringify({ surface: "clear", ids: ["guide"] }),
    "chalk is in the scene, and a replayed mark is on the board",
  );
  if (shots) await page.screenshot({ path: `${shots}/sandbox-1.png` });

  await scene.locator(".study-book").nth(0).click();
  await page.waitForTimeout(1500);
  check(
    (await scene.locator(".book-title").first().inputValue()) ===
      "The Iron League",
    "a replayed book opens with its writing",
  );
  check(
    (await scene.locator(".book-prose h1, .book-prose strong").count()) > 0 ||
      (await scene.locator(".book-prose p").count()) > 0,
    "a written page is typeset",
  );
  // A typeset page turns into its textarea when you click it.
  await scene.locator(".book-prose").first().click();
  await scene
    .locator("textarea.book-body")
    .first()
    .fill("Seven towns. Edited in the sandbox. With $E = mc^2$.");
  await scene.getByRole("button", { name: "Close the book" }).click();
  await page.waitForTimeout(2000);
  const save = (await sent()).find((m) => m.startsWith("book.save "));
  check(
    (save ?? "").includes("Edited in the sandbox."),
    "closing a changed red book sends book.save",
  );

  await scene
    .locator(".chat-composer textarea")
    .fill("What if the iron runs out?");
  await scene.locator(".chat-composer button").click();
  await page.waitForTimeout(2500);
  check(
    (await sent()).some((m) => m.startsWith("chat.ask ")),
    "the side chat sends chat.ask (a click, no form submit)",
  );
  check(
    (await scene.getByText("Then the League holds the south.").count()) > 0,
    "the answer is spoken (its cue sent as a string of JSON)",
  );

  await scene.getByRole("button", { name: /cohesion report/ }).click();
  await page.waitForTimeout(14000);
  check(
    (await sent()).some((m) => m.startsWith("library.report ")),
    "the report button sends library.report",
  );
  check(
    (await scene.locator(".book-prose").count()) > 0 &&
      (await scene
        .locator(".book-prose-writable, textarea.book-body")
        .count()) === 0,
    "the report opens read-only in the Lore Library",
  );
  check(
    (await scene.locator(".book-prose .katex-display").count()) > 0,
    "the report's math is typeset",
  );
  await scene.getByRole("button", { name: "Close the book" }).click();
  await page.waitForTimeout(1500);
  await scene.locator(".study-book").nth(0).click();
  await page.waitForTimeout(1500);
  check(
    (await scene.locator(".book-open .book-prose").count()) > 0,
    "a closed report opens again from the shelf",
  );
  if (shots) await page.screenshot({ path: `${shots}/sandbox-2.png` });

  check(
    problems.length === 0,
    `no console errors or CSP violations ${problems.length ? JSON.stringify(problems) : ""}`,
  );
} finally {
  await browser.close();
  host.stop();
}

if (failures.length) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
