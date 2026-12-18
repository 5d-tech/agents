// End-to-end for the LLM teacher: the built agent behind the dev scene host,
// in a real Chromium, with a stub tool-calling model that plays a scripted
// teacher. It proves the scene side of the teaching vocabulary:
//
//   1. switching teaching on: she asks what you already know (no lesson yet)
//   2. answering in the ask bar: the thinking bubble, then her reply beside
//      her, the board, the goal banner, tags, a mark on a table area
//   3. after a round: marks on real cards, a held game, a graded question
//   4. answering: the result, the hold released, play goes on
//   5. a follow-up question: answered beside her and on the table; history
//   6. reload: the teaching layer comes back from the log
//
//   node tests/e2e/teacher.mjs      (after `bun run build`)
//
// The stub only exercises the plumbing; it is not a test of teaching quality.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const shots = process.env.BJ_E2E_SHOTS ?? join(root, "tests/e2e/shots");
mkdirSync(shots, { recursive: true });
const AGENT_PORT = 4960;
const HOST_PORT = 4970;
const SCENE_PORT = 4971;
const MODEL_PORT = 4980;
const CHROME =
  process.env.CHROME_PATH ??
  [
    "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((p) => existsSync(p));

const children = [];
function start(cmd, args, env) {
  const child = spawn(cmd, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on(
    "data",
    (d) =>
      process.env.BJ_E2E_VERBOSE && process.stdout.write(`[${args[0]}] ${d}`),
  );
  child.stderr.on("data", (d) => process.stderr.write(`[${args[0]}] ${d}`));
  children.push(child);
  return child;
}
const stopAll = () => {
  for (const c of children) c.kill("SIGTERM");
};
process.on("exit", stopAll);

async function waitForUrl(url) {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`not up: ${url}`);
}

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`,
  );
}

// ---------------------------------------------------------------------------
// The stub teacher: reads "What just happened" and the table JSON from the
// user message and answers with tool calls, like a (very scripted) LLM.
// ---------------------------------------------------------------------------

let callN = 0;
const call = (name, args) => ({
  id: `c${++callN}`,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const toolReply = (calls, content = "") => ({
  choices: [{ message: { role: "assistant", content, tool_calls: calls } }],
});
const textReply = (content) => ({
  choices: [{ message: { role: "assistant", content } }],
});

async function teacherTurn(request) {
  const last = request.messages.at(-1);
  // After our tool results: end the run.
  if (last.role === "tool") return textReply("");
  // The lane nudges when a waiting learner got nothing; answer then.
  if (last.content.startsWith("The learner is waiting"))
    return toolReply([
      call("reply", {
        text: "Sorry, here you go: look at the tags on the cards.",
      }),
    ]);
  const context = request.messages.find(
    (m) => m.role === "user" && m.content.includes("## The table now"),
  ).content;
  const table = JSON.parse(context.slice(context.lastIndexOf("\n") + 1));
  // React only to what just happened, not to the conversation so far.
  const user = context.split("## Conversation")[0];
  if (user.includes("switched on")) {
    return toolReply(
      [],
      "Hi, I'm Delphine. Before we start: do you already know how to play blackjack, and have you ever counted cards? You can ask me anything, any time, in the box under the table.",
    );
  }
  if (user.includes("typed to you")) {
    // Slow enough for the thinking bubble to show.
    await new Promise((r) => setTimeout(r, 3000));
    if (user.includes("never counted")) {
      return toolReply([
        call("aids", { tags: true }),
        call("focus", {
          goal: "Learn the three tags",
          next: "Deal a hand and watch the tags",
        }),
        call("board", {
          id: "lesson",
          template: "steps",
          title: "Hi-Lo in three tags",
          steps: [
            "2 to 6 are +1",
            "7, 8 and 9 are 0",
            "10s, faces and aces are −1",
          ],
        }),
        call("mark", {
          targets: ["shoe"],
          label: "Every card counts",
          until: "nextRound",
        }),
        call("sheet", { open: "tags" }),
        call("track", { items: ["running"] }),
        call("reply", {
          text: "Then we'll skip the rules and go straight to counting, using Hi-Lo: every card gets a small value, its tag, and you keep a running total. The board shows the three tags. Deal a hand and watch them.",
        }),
      ]);
    }
    const card = table.hands?.[0]?.cards?.[0]?.id;
    return toolReply([
      ...(card
        ? [
            call("mark", {
              targets: [card],
              tone: "info",
              style: "circle",
              label: "This one",
              until: "nextRound",
            }),
          ]
        : []),
      call("reply", {
        text: "A king is a ten-value card, so it's minus one. Look at the one I circled.",
      }),
    ]);
  }
  if (user.includes("answered your question")) {
    const right = user.includes("RIGHT");
    return toolReply([
      right
        ? call("say", { text: "That's it. You're counting." })
        : call("reply", {
            text: "Close. You missed one of the dealer's cards; the working is in your lesson panel.",
          }),
      call("clear", { scope: "marks" }),
      call("pace", { mode: "normal" }),
    ]);
  }
  if (user.includes("settled")) {
    const cards = [
      ...(table.hands ?? []).flatMap((h) => h.cards),
      ...(table.dealer?.cards ?? []),
    ].filter((c) => c.tag !== undefined);
    const plus = cards.filter((c) => c.tag === 1).map((c) => c.id);
    const minus = cards.filter((c) => c.tag === -1).map((c) => c.id);
    return toolReply([
      call("pace", { mode: "hold", reason: "One quick question" }),
      ...(plus.length
        ? [
            call("mark", {
              targets: plus,
              tone: "good",
              style: "glow",
              label: "+1",
            }),
          ]
        : []),
      ...(minus.length
        ? [
            call("mark", {
              targets: minus,
              tone: "warn",
              style: "glow",
              label: "−1",
            }),
          ]
        : []),
      call("ask", {
        kind: "number",
        prompt: "What did that round add up to?",
        expect: "round.net",
        hint: "Add the tags on the table",
      }),
    ]);
  }
  return toolReply([call("pass", {})]);
}

const modelCalls = [];
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const request = JSON.parse(body || "{}");
    const isTeacher = Array.isArray(request.tools);
    modelCalls.push(isTeacher ? "teacher" : "other");
    const reply = isTeacher
      ? await teacherTurn(request)
      : textReply(
          JSON.stringify({ line: "Nice.", emotion: "playful", gesture: "nod" }),
        );
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply));
  });
});
await new Promise((r) => model.listen(MODEL_PORT, r));

start("bun", ["dist/agent.bundle.js"], {
  PORT: String(AGENT_PORT),
  HOST: "127.0.0.1",
  MODEL_BASE_URL: `http://localhost:${MODEL_PORT}/v1`,
  MODEL_API_KEY: "test",
  OPENROUTER_API_KEY: "",
  TEACHER_MODEL: "stub",
});
await waitForUrl(`http://localhost:${AGENT_PORT}/portal.v1/`);
start("bun", ["dev/host.ts"], {
  AGENT_URL: `http://localhost:${AGENT_PORT}`,
  HOST_PORT: String(HOST_PORT),
  SCENE_PORT: String(SCENE_PORT),
});
await waitForUrl(`http://localhost:${HOST_PORT}/`);

const browser = await chromium.launch({
  executablePath: CHROME,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors = [];
page.on("pageerror", (e) =>
  errors.push(
    `${e.message} @ ${(e.stack ?? "").split("\n").slice(1, 4).join(" / ")}`,
  ),
);
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });

try {
  await page.goto(`http://localhost:${HOST_PORT}/?approve=1`);
  const scene = page.frameLocator("iframe");
  const phase = async () =>
    scene.locator("main").first().getAttribute("data-phase");
  // Clicks go through the frame's DOM: Playwright mouse clicks into the
  // scene iframe don't register in headless macOS Chrome.
  // (The newest scene frame: after a reload the old one may linger, detached.)
  const frame = () =>
    page
      .frames()
      .filter((f) => f.url().includes(`:${SCENE_PORT}/`) && !f.isDetached())
      .at(-1);
  const tap = async (selector, text) => {
    await scene.locator(selector).first().waitFor({ timeout: 10000 });
    await frame().evaluate(
      ([sel, txt]) => {
        const all = [...document.querySelectorAll(sel)];
        const el = txt ? all.find((e) => e.textContent?.includes(txt)) : all[0];
        el?.click();
      },
      [selector, text],
    );
  };
  const settle = () => page.waitForTimeout(2500);
  // Build the bet, then "Place bet & deal".
  const placeAndDeal = async () => {
    await tap('button[aria-label="Add 5"]');
    await tap('button[aria-label="Add 5"]');
    await tap('[data-testid="deal"]');
  };

  // The casino opens on the floor: sit down at blackjack.
  await tap('[data-testid="table-blackjack"]');
  await scene.locator("text=Your seat is waiting").waitFor({ timeout: 20000 });
  await page.waitForTimeout(2500);

  // 1. Teaching on (the switch fades in with the invitation; retry until on)
  const lobbySwitch = scene.locator('[data-testid="lobby-coach"] input');
  // (A Playwright click on this label doesn't register in macOS Chrome; a
  // click from inside the frame does.)
  for (let i = 0; i < 10 && !(await lobbySwitch.isChecked()); i++) {
    await tap('[data-testid="lobby-coach"]');
    await page.waitForTimeout(300);
  }
  check("teaching switched on in the lobby", await lobbySwitch.isChecked());
  await tap("button[aria-label*='Enter the blackjack table']");
  await scene.locator(".btn-deal").waitFor({ timeout: 20000 });
  const reply = scene.locator('[data-testid="reply-bubble"]');
  check(
    "she asks what you already know first",
    (
      await reply.waitFor({ timeout: 20000 }).then(
        () => reply.innerText(),
        () => "",
      )
    ).includes("already know how to play"),
  );
  check(
    "no lesson before you answer",
    (await scene.locator('[data-testid="lesson-board"]').count()) === 0,
  );
  check(
    "the ask bar is on the table",
    await scene.locator('[data-testid="ask-bar"]').isVisible(),
  );
  check(
    "chat history is always there",
    await scene.locator('[data-testid="ask-history-toggle"]').isVisible(),
  );
  check(
    "cheat sheets button in the HUD",
    await scene.locator('[data-testid="sheets-toggle"]').isVisible(),
  );
  check(
    "the scripted coach bar is gone (the teacher has the table)",
    (await scene.locator('[data-testid="coach-bar"]').count()) === 0,
  );
  check(
    "the coach switch still reads on",
    await scene.locator('[data-testid="coach-toggle"] input').isChecked(),
  );
  await page.waitForTimeout(600);
  await shot("t01-asks-experience");

  // 2. Answer in the ask bar
  await scene
    .locator('[data-testid="ask-input"]')
    .fill("I know how to play, but I've never counted");
  await scene
    .locator('[data-testid="ask-send"]:not([disabled])')
    .waitFor({ timeout: 5000 });
  await scene.locator('[data-testid="ask-input"]').press("Enter");
  const thinking = await scene
    .locator('[data-testid="thinking-bubble"]')
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  check(
    "your question shows as sent",
    (
      await scene
        .locator('[data-testid="ask-sent"]')
        .innerText()
        .catch(() => "")
    ).includes("never counted"),
  );
  // (Headless Chrome with a software GPU advances CSS animations slowly; give
  // the fade-in a moment before the screenshot.)
  await page.waitForTimeout(1200);
  if (thinking) await shot("t02-thinking");
  check("a thinking bubble shows while she works", thinking);
  const board = scene.locator('[data-testid="lesson-board"]');
  check(
    "the teacher opens a lesson board",
    await board.waitFor({ timeout: 20000 }).then(
      () => true,
      () => false,
    ),
  );
  check(
    "the board shows the teacher's steps",
    (await board.innerText().catch(() => "")).includes("7, 8 and 9 are 0"),
  );
  check(
    "the lesson panel invites questions",
    (
      await scene
        .locator('[data-testid="lesson-panel"]')
        .innerText()
        .catch(() => "")
    ).includes("Just ask"),
  );
  check(
    "'Now' says exactly what to do next",
    (
      await scene
        .locator('[data-testid="lesson-now"]')
        .innerText()
        .catch(() => "")
    ).includes("Deal a hand and watch the tags"),
  );
  check(
    "her reply appears beside her",
    (await reply.innerText().catch(() => "")).includes("straight to counting"),
  );
  check(
    "goal banner",
    (
      await scene
        .locator('[data-testid="focus"]')
        .innerText()
        .catch(() => "")
    ).includes("Learn the three tags"),
  );
  check(
    "a mark on a table area (the shoe)",
    (await scene.locator('[data-testid="area-mark"]').count()) > 0,
  );
  // New words come with their meaning: tap one
  check(
    "glossary words are highlighted in her speech",
    (await scene
      .locator('[data-testid="reply-bubble"] [data-testid="term"]')
      .count()) >= 2,
  );
  await tap('[data-testid="reply-bubble"] [data-testid="term"]');
  const definition = await scene
    .locator('[data-testid="term-definition"]')
    .innerText()
    .catch(() => "");
  check(
    "tapping a word shows its definition",
    definition.includes("card-counting system"),
    definition.slice(0, 60),
  );
  await page.waitForTimeout(800);
  await shot("t03a-term-definition");
  await frame().evaluate(() =>
    window.dispatchEvent(new PointerEvent("pointerdown")),
  );
  // What to keep in your head is always in view
  check(
    "'Keep in your head' shows the running count",
    (
      await scene
        .locator('[data-testid="keep-in-head"]')
        .innerText()
        .catch(() => "")
    ).includes("running count"),
  );
  check(
    "the teacher opened the card-values cheat sheet",
    await scene
      .locator('[data-testid="sheet-tags"]')
      .waitFor({ timeout: 5000 })
      .then(
        () => true,
        () => false,
      ),
  );
  check(
    "the sheet's values come from the engine",
    (await scene.locator(".sheet-tag").count()) === 13 &&
      (await scene.locator(".sheet-tag.tag-zero").count()) === 3,
  );
  await page.waitForTimeout(1200);
  await shot("t03-lesson-starts");
  // Basics is unlocked from the start; later sheets are not.
  await tap(".sheet-tabs button", "How blackjack works");
  check(
    "the basics sheet opens",
    await scene
      .locator('[data-testid="sheet-basics"]')
      .waitFor({ timeout: 3000 })
      .then(
        () => true,
        () => false,
      ),
  );
  check(
    "later sheets stay locked until taught",
    (await scene.locator(".sheet-tabs button").count()) === 2,
  );
  await tap('[data-testid="sheets-toggle"]');

  // The learner's own counting aids
  const runningRow = scene.locator('[data-testid="aid-running"]');
  check(
    "the running count starts in your head",
    (await runningRow.innerText()).includes("in your head"),
  );
  await tap('[data-testid="aid-running"] input');
  await page.waitForTimeout(800);
  check(
    "switching the running count on shows it",
    /[+−]?\d/.test(await runningRow.locator(".count-value").innerText()),
  );
  await tap('[data-testid="aid-running"] input');
  await page.waitForTimeout(800);
  check(
    "and off again keeps it in your head",
    (await runningRow.innerText()).includes("in your head"),
  );

  // Betting: build the bet, adjust it, one confirmation deals
  await tap('button[aria-label="Add 5"]');
  await tap('button[aria-label="Add 5"]');
  await tap('button[aria-label="Add 5"]');
  await tap('[data-testid="bet-undo"]');
  check(
    "removing the last chip works",
    (await scene.locator(".bet-amount").innerText()).trim() === "10",
  );
  check(
    "the bet being built shows on the felt",
    (await scene.locator(".chips-layer .chip-stack").count()) > 0,
  );
  check(
    "one button places the bet and deals",
    (await scene.locator('[data-testid="deal"]').innerText()).includes(
      "Place bet",
    ),
  );
  await page.waitForTimeout(600);
  await shot("t03b-bet-built");
  await tap('[data-testid="bet-clear"]');
  check(
    "clear takes the bet back",
    (await scene.locator(".bet-amount").innerText()).trim() === "0",
  );

  // 2. Play a round; the teacher reacts when it settles
  let asked = false;
  for (let round = 0; round < 4 && !asked; round++) {
    await placeAndDeal();
    await settle();
    for (
      let i = 0;
      i < 6 && ["playerTurn", "insurance"].includes(await phase());
      i++
    ) {
      if ((await phase()) === "insurance")
        await tap(".controls button", "No insurance");
      else await tap('[data-action="stand"]');
      await page.waitForTimeout(700);
    }
    asked = await scene
      .locator('[data-testid="ask-tray"]')
      .waitFor({ timeout: 8000 })
      .then(
        () => true,
        () => false,
      );
  }
  check("after a round the teacher asks a question", asked);
  check(
    "'Keep in your head' is still there during the question",
    await scene.locator('[data-testid="keep-in-head"]').isVisible(),
  );
  check(
    "the question sits in the lesson panel, under Now",
    (
      await scene
        .locator('[data-testid="lesson-now"]')
        .innerText()
        .catch(() => "")
    ).includes("Answer the question"),
  );
  check(
    "tags are on every card (aids)",
    (await scene.locator(".card-tag").count()) > 0,
  );
  check(
    "the teacher marked real cards",
    (await scene.locator(".table-card.marked").count()) > 0,
    `${await scene.locator(".table-card.marked").count()} marked`,
  );
  check(
    "the game is held",
    await scene.locator('[data-testid="hold"]').isVisible(),
  );
  check(
    "deal is disabled while held",
    await scene.locator(".btn-deal").isDisabled(),
  );
  await page.waitForTimeout(1500);
  await shot("t04-teacher-question");

  // 3. Answer from the tags on the table
  const tags = await scene.locator(".card-tag").allInnerTexts();
  const net = tags.reduce(
    (s, t) => s + (t.includes("+") ? 1 : t.includes("−") ? -1 : 0),
    0,
  );
  for (let i = 0; i < Math.abs(net); i++)
    await tap(
      `[data-testid="ask-tray"] button[aria-label="${net > 0 ? "Plus one" : "Minus one"}"]`,
    );
  await tap('[data-testid="ask-submit"]');
  const result = await scene
    .locator('[data-testid="ask-result"]')
    .waitFor({ timeout: 8000 })
    .then(
      () => scene.locator('[data-testid="ask-result"]').innerText(),
      () => "",
    );
  check(
    "the engine graded the answer",
    result.startsWith("Right"),
    `${tags.join(" ")} → ${net}: ${result}`,
  );
  await scene
    .locator('[data-testid="hold"]')
    .waitFor({ state: "detached", timeout: 10000 })
    .catch(() => {});
  check(
    "the teacher released the hold",
    (await scene.locator('[data-testid="hold"]').count()) === 0,
  );
  await shot("t05-answered");

  // Hand history: every round so far, with how the count moved
  await tap('[data-testid="history-toggle"]');
  const rounds = await scene.locator('[data-testid="hist-round"]').count();
  check(
    "hand history lists the rounds played",
    rounds >= 1,
    `${rounds} rounds`,
  );
  check(
    "each round shows how the count moved",
    (await scene.locator('[data-testid="hist-count"]').count()) === rounds,
  );
  await page.waitForTimeout(1200);
  await shot("t05b-hand-history");
  await tap('[data-testid="history-toggle"]');

  // 5. A follow-up question, then the history
  await scene
    .locator('[data-testid="ask-input"]')
    .fill("why is a king minus one?");
  await scene
    .locator('[data-testid="ask-send"]:not([disabled])')
    .waitFor({ timeout: 5000 });
  await scene.locator('[data-testid="ask-input"]').press("Enter");
  const followed = await scene
    .locator('[data-testid="reply-bubble"]:has-text("king is a ten-value")')
    .waitFor({ timeout: 10000 })
    .then(
      () => true,
      () => false,
    );
  check("the follow-up is answered beside her", followed);
  check(
    "and shown on the table (a circled card)",
    (await scene.locator(".table-card.marked").count()) > 0,
  );
  await page.waitForTimeout(800);
  await shot("t06-follow-up");
  await tap('[data-testid="ask-history-toggle"]');
  const history = scene.locator('[data-testid="ask-history"]');
  check(
    "the history has the whole conversation",
    (await history.waitFor({ timeout: 5000 }).then(
      () => history.locator(".chat-line").count(),
      () => 0,
    )) >= 5,
  );
  check(
    "the history includes what she said aloud",
    (await history.locator(".chat-line.via-said").count()) > 0,
  );
  await page.waitForTimeout(1200);
  await shot("t07-history");

  // 5. Reload: the layer comes back from the log
  const before = await scene
    .locator('[data-testid="ask-history"] .chat-line')
    .count();
  await page.reload();
  await page
    .frameLocator("iframe")
    .locator(".btn-deal")
    .waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  const reScene = page.frameLocator("iframe");
  // Right after a reload the first click can land on the outgoing frame:
  // click until the history is open.
  for (
    let i = 0;
    i < 10 && !(await reScene.locator('[data-testid="ask-history"]').count());
    i++
  ) {
    await tap('[data-testid="ask-history-toggle"]').catch(() => {});
    await page.waitForTimeout(400);
  }
  const after = await reScene
    .locator('[data-testid="ask-history"] .chat-line')
    .count();
  check(
    "after reload the conversation is still there",
    after === before && after > 0,
    `${before} → ${after}`,
  );
  await shot("t08-reloaded");
  await tap('[data-testid="history-toggle"]').catch(() => {});
  check(
    "after reload the hand history is still there",
    (await reScene.locator('[data-testid="hist-round"]').count()) === rounds,
    `${rounds} rounds`,
  );

  // 7. Layout at different screen sizes: no overlaps, nothing cut off
  const layoutIssues = () =>
    frame().evaluate(() => {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const rects = (sel) =>
        [...document.querySelectorAll(sel)]
          .filter(
            (e) =>
              e.getClientRects().length &&
              getComputedStyle(e).visibility !== "hidden" &&
              Number(getComputedStyle(e).opacity) > 0.05,
          )
          .map((e) => ({ sel, r: e.getBoundingClientRect() }));
      const groups = {
        hud: rects(".hud"),
        lesson: rects(".lesson-panel"),
        aids: rects(".aids-dock"),
        counts: rects(".count-panel"),
        ask: rects(".ask-bar"),
        controls: rects(".controls"),
        speech: rects(".speech-bubble, .thinking-bubble"),
        announce: rects(".announce"),
        cards: rects(".table-card"),
        totals: rects(".hand-total"),
        chips: rects(".chip-stack"),
      };
      const hit = (a, b) =>
        a.left < b.right - 1 &&
        b.left < a.right - 1 &&
        a.top < b.bottom - 1 &&
        b.top < a.bottom - 1;
      const issues = [];
      const apart = (x, y) => {
        for (const a of groups[x])
          for (const b of groups[y])
            if (hit(a.r, b.r)) issues.push(`${x} overlaps ${y}`);
      };
      const panels = [
        "hud",
        "lesson",
        "aids",
        "counts",
        "ask",
        "controls",
        "speech",
      ];
      for (let i = 0; i < panels.length; i++)
        for (let j = i + 1; j < panels.length; j++) apart(panels[i], panels[j]);
      for (const x of ["speech", "announce", "lesson", "counts", "aids"])
        for (const y of ["cards", "totals", "chips"]) apart(x, y);
      apart("announce", "speech");
      for (const [name, list] of Object.entries(groups)) {
        if (["cards", "totals", "chips"].includes(name)) continue;
        for (const { r } of list)
          if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1)
            issues.push(
              `${name} is cut off (${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} in ${W}x${H})`,
            );
      }
      // What to do next must be visible without scrolling, and her words need room.
      const panel = document
        .querySelector(".lesson-panel")
        ?.getBoundingClientRect();
      const now = document
        .querySelector(".lesson-now")
        ?.getBoundingClientRect();
      if (
        panel &&
        now &&
        (now.top < panel.top - 1 || now.bottom > panel.bottom + 1)
      )
        issues.push('"Now" is scrolled out of view');
      for (const t of document.querySelectorAll(".speech-text"))
        if (t.clientHeight < 36)
          issues.push(`her words have no room (${t.clientHeight}px)`);
      for (const e of document.querySelectorAll(
        ".btn, .btn-mini, .aid-tab, .lesson-goal, .lesson-now p",
      ))
        if (e.getClientRects().length && e.scrollWidth > e.clientWidth + 2)
          issues.push(`text clipped: "${e.textContent.trim().slice(0, 30)}"`);
      return [...new Set(issues)];
    });
  // Measure the table itself: close the aids panel and the chat history.
  await frame().evaluate(() => {
    for (const sel of [
      ".aid-panel header button",
      ".ask-history header button",
    ])
      document.querySelector(sel)?.click();
  });
  await page.waitForTimeout(500);
  for (const [w, h] of [
    [1400, 860],
    [1180, 760],
    [1000, 680],
    [860, 600],
    [700, 520],
    [420, 820],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(1800);
    const issues = await layoutIssues();
    const scene = await frame().evaluate(
      () => `${window.innerWidth}x${window.innerHeight}`,
    );
    check(
      `layout at ${w}x${h} (scene ${scene}): no overlaps, nothing cut off`,
      issues.length === 0,
      issues.slice(0, 4).join("; "),
    );
    await shot(`layout-${w}x${h}`);
  }

  check("no page errors", errors.length === 0, errors.join(" | "));
  check(
    "the teacher model was called",
    modelCalls.filter((c) => c === "teacher").length >= 3,
    `${modelCalls.length} calls`,
  );
} catch (error) {
  console.error(error);
  check("e2e ran to the end", false, String(error));
  await shot("t99-failure").catch(() => {});
} finally {
  await browser.close();
  model.close();
  stopAll();
}

const failed = results.filter((r) => !r.ok);
console.log(
  `\n${results.length - failed.length}/${results.length} passed; screenshots in ${shots}`,
);
process.exit(failed.length ? 1 : 0);
