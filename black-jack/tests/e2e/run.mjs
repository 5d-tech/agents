// End-to-end: the built agent (dist/agent.bundle.js) behind the
// protocols-only dev scene host, driven in a real Chromium:
//
//   1. the opening page appears in the scene; the coach switch is on it
//   2. a card click enters the table; the dealer speaks (speech queue log)
//   3. a full hand: deal, the hole card stays face down, play to settlement
//   4. coach on: card tags shown, a count check answered from the tags on
//      the table, graded right
//   5. coach toggled OFF mid-hand: no teaching UI at all; the hand goes on
//   6. coach back ON mid-hand
//   7. chat: "what's the count?" answered in the conversation
//   8. reload: the scene comes back from the log, nothing re-spoken
//   9. new game: the opening page appears again
//
//   node tests/e2e/run.mjs          (after `bun run build`)
//   BJ_E2E_SHOTS=dir to keep screenshots elsewhere (default tests/e2e/shots)
//
// What a headless browser cannot prove: that a voice is audible. Chromium
// here has speechSynthesis but no installed voices; the test checks that each
// line was handed to speechSynthesis.speak (spoken: true) and finished.

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const shots = process.env.BJ_E2E_SHOTS ?? join(root, "tests/e2e/shots");
mkdirSync(shots, { recursive: true });
const AGENT_PORT = 4860;
const HOST_PORT = 4870;
const SCENE_PORT = 4871;
const CHROME =
  process.env.CHROME_PATH ??
  "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";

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

// A stub OpenAI-compatible model, so the model paths (banter, chat) run
// through the real entrypoint. It answers only from the facts it is given.
const MODEL_PORT = 4880;
const modelCalls = [];
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const request = JSON.parse(body || "{}");
    const system = request.messages?.[0]?.content ?? "";
    const user = request.messages?.at(-1)?.content ?? "";
    modelCalls.push(
      system.includes("Answer with JSON only") ? "banter" : "chat",
    );
    let content;
    if (system.includes("Answer with JSON only")) {
      content = JSON.stringify({
        line: "Big money on my felt. Now I'm interested.",
        emotion: "impressed",
        gesture: "lean",
      });
    } else {
      const facts = JSON.parse(
        user.slice(user.indexOf("{"), user.lastIndexOf("}") + 1) || "{}",
      );
      const rc = facts.count?.running ?? 0;
      content = `Running count ${rc > 0 ? "+" : ""}${rc}, darling. Keep your eyes on the little cards.`;
    }
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content } }],
      }),
    );
  });
});
await new Promise((r) => model.listen(MODEL_PORT, r));
process.on("exit", () => model.close());

start("bun", ["dist/agent.bundle.js"], {
  PORT: String(AGENT_PORT),
  HOST: "127.0.0.1",
  MODEL_BASE_URL: `http://localhost:${MODEL_PORT}/v1`,
  MODEL_API_KEY: "test",
  OPENROUTER_API_KEY: "",
  BLACKJACK_TEACHER: "off",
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
page.on("pageerror", (e) => errors.push(e.message));
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });

try {
  await page.goto(`http://localhost:${HOST_PORT}/?approve=1`);
  const scene = page.frameLocator("iframe");
  const sceneFrame = async () =>
    page.frames().find((f) => f.url().includes(`:${SCENE_PORT}/`));
  const speech = async () =>
    await (await sceneFrame()).evaluate(() => window.__bjSpeechLog ?? []);
  const phase = async () =>
    scene.locator("main").first().getAttribute("data-phase");
  const settleTimeline = () => page.waitForTimeout(2500);
  // Build the bet, then "Place bet & deal".
  const placeAndDeal = async () => {
    if (
      await scene
        .locator('[data-testid="bet-rebet"]')
        .isVisible()
        .catch(() => false)
    )
      await scene.locator('[data-testid="bet-rebet"]').click();
    else
      for (let i = 0; i < 2; i++)
        await scene.locator('button[aria-label="Add 5"]').click();
    await scene.locator('[data-testid="deal"]').click();
  };

  // 0. The casino floor; sit down at blackjack.
  await scene.locator('[data-testid="floor"]').waitFor({ timeout: 20000 });
  await shot("00-floor");
  check(
    "the floor lists blackjack and baccarat",
    (await scene.locator('[data-testid="table-blackjack"]').isVisible()) &&
      (await scene.locator('[data-testid="table-baccarat"]').isVisible()),
  );
  await scene.locator('[data-testid="table-blackjack"]').click();

  // 1. Opening page
  await scene.locator("text=Your seat is waiting").waitFor({ timeout: 20000 });
  await page.waitForTimeout(2200);
  await shot("01-opening");
  check("opening page shows in the scene", (await phase()) === "intro");
  check(
    "coach switch on the opening page",
    await scene.locator('[data-testid="lobby-coach"]').isVisible(),
  );

  // Count caption appearances in the scene (the frame can be too slow under
  // a software GPU to catch a short caption by polling).
  await (await sceneFrame()).evaluate(() => {
    window.__captions = 0;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="caption"]'))
        window.__captions++;
    }).observe(document.body, { subtree: true, childList: true });
  });

  // 2. Enter with the coach on
  await scene.locator('[data-testid="lobby-coach"]').click();
  await scene
    .locator("button[aria-label*='Enter the blackjack table']")
    .first()
    .click();
  await scene.locator(".btn-deal").waitFor({ timeout: 20000 });
  check("card click opens the table", (await phase()) === "betting");
  check(
    "coach overlay visible",
    await scene
      .locator('[data-testid="coach-bar"]')
      .waitFor({ timeout: 20000 })
      .then(
        () => true,
        () => false,
      ),
  );
  let welcome = [];
  for (let i = 0; i < 40 && !welcome.some((l) => l.channel === "coach"); i++) {
    await page.waitForTimeout(500);
    welcome = await speech();
  }
  check(
    "dealer speaks on entering",
    welcome.some((l) => l.channel === "callout") &&
      welcome.some((l) => l.channel === "coach"),
    welcome.map((l) => l.text).join(" | "),
  );
  check(
    "lines are handed to speechSynthesis",
    welcome.some((l) => l.spoken),
  );
  let sawCaption = false;

  // 3+4. A full hand with the coach on, then the check
  let checked = false;
  for (let round = 0; round < 4 && !checked; round++) {
    await placeAndDeal();
    if (round === 0)
      await scene
        .locator('[data-testid="caption"]')
        .waitFor({ timeout: 15000 })
        .then(
          () => shot("02-caption"),
          () => {},
        );
    await settleTimeline();
    if (round === 0) await shot("02-dealt");
    for (
      let i = 0;
      i < 6 && ["playerTurn", "insurance"].includes(await phase());
      i++
    ) {
      if ((await phase()) === "insurance")
        await scene.locator("text=No insurance").click();
      else await scene.locator('[data-action="stand"]').click();
      await page.waitForTimeout(600);
    }
    await settleTimeline();
    const card = scene.locator('[data-testid="check-card"]');
    if (await card.isVisible().catch(() => false)) {
      await shot("03-check");
      // The answer from the tags on the table (stage 1 shows every tag).
      const tags = await scene.locator(".card-tag").allInnerTexts();
      const net = tags.reduce(
        (s, t) => s + (t.includes("+") ? 1 : t.includes("−") ? -1 : 0),
        0,
      );
      for (let i = 0; i < Math.abs(net); i++)
        await scene
          .getByRole("button", { name: net > 0 ? "Plus one" : "Minus one" })
          .click();
      await scene.locator('[data-testid="check-submit"]').click();
      await page.waitForTimeout(1500);
      const result = await scene
        .locator('[data-testid="check-result"]')
        .innerText()
        .catch(() => "");
      check(
        "count check graded right from the table's tags",
        result.startsWith("Right"),
        `${tags.join(" ")} → ${net}; ${result.split("\n")[0]}`,
      );
      await shot("04-check-result");
      checked = true;
    }
  }
  check("a count check was asked after a round", checked);
  const afterRound = await speech();
  check(
    "dealer called the round",
    afterRound.length > welcome.length,
    afterRound
      .slice(welcome.length)
      .map((l) => l.text)
      .join(" | "),
  );
  sawCaption =
    (await (await sceneFrame()).evaluate(() => window.__captions)) > 0;
  check("captions shown while the dealer talks", sawCaption);

  // 5. Coach OFF mid-hand (deal until a hand needs a decision)
  let toggled = false;
  for (let attempt = 0; attempt < 5 && !toggled; attempt++) {
    await placeAndDeal();
    await settleTimeline();
    if ((await phase()) === "insurance") {
      await scene.locator("text=No insurance").click();
      await settleTimeline();
    }
    if ((await phase()) !== "playerTurn") continue;
    toggled = true;
    const hole = await scene
      .locator(".cards-layer > .table-card")
      .nth(1)
      .getAttribute("data-code");
    check(
      "hole card face down during the player's turn",
      hole === "down",
      `data-code=${hole}`,
    );
    const cardsBefore = await scene
      .locator(".table-card")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-card")));
    await scene.locator('[data-testid="coach-toggle"]').click();
    await page.waitForTimeout(2500);
    await shot("05-coach-off-midhand");
    const coachUi = await scene
      .locator(
        '[data-testid="coach-bar"], [data-testid="count-chip"], .card-tag, [data-testid="check-card"]',
      )
      .count();
    check(
      "coach off mid-hand: no teaching UI at all",
      coachUi === 0,
      `${coachUi} coach elements`,
    );
    check(
      "coach off mid-hand: the hand is still in play",
      (await phase()) === "playerTurn",
    );
    const cardsAfter = await scene
      .locator(".table-card")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-card")));
    check(
      "coach off mid-hand: same cards on the table",
      JSON.stringify(cardsBefore) === JSON.stringify(cardsAfter),
    );
    // 6. Coach back ON mid-hand
    await scene.locator('[data-testid="coach-toggle"]').click();
    check(
      "coach back on mid-hand",
      await scene
        .locator('[data-testid="coach-bar"]')
        .waitFor({ timeout: 20000 })
        .then(
          () => true,
          () => false,
        ),
    );
    for (
      let i = 0;
      i < 6 && ["playerTurn", "insurance"].includes(await phase());
      i++
    ) {
      if ((await phase()) === "insurance")
        await scene.locator("text=No insurance").click();
      else await scene.locator('[data-action="stand"]').click();
      await page.waitForTimeout(800);
    }
    await settleTimeline();
    check(
      "hand settles after the toggles",
      ["settled", "gameOver"].includes(await phase()),
    );
  }
  check("found a hand to toggle the coach in", toggled);
  await shot("06-after-toggle");

  // 6b. A big bet: the model's banter arrives between turns as bj.say
  const settleRound = async () => {
    for (
      let i = 0;
      i < 8 && ["playerTurn", "insurance"].includes(await phase());
      i++
    ) {
      if ((await phase()) === "insurance")
        await scene.locator("text=No insurance").click();
      else await scene.locator('[data-action="stand"]').click();
      await page.waitForTimeout(800);
    }
    await settleTimeline();
  };
  await settleRound();
  await scene.getByRole("button", { name: "Add 100" }).click();
  await placeAndDeal();
  let banter = [];
  for (let i = 0; i < 40 && banter.length === 0; i++) {
    await page.waitForTimeout(500);
    banter = (await speech()).filter(
      (l) => l.channel === "banter" && l.outcome !== "stale",
    );
  }
  check(
    "model banter arrives as idle bj.say and is spoken",
    banter.length > 0 && modelCalls.includes("banter"),
    `${banter.map((l) => l.text).join(" | ")} calls=${modelCalls.join(",")} phase=${await phase()}`,
  );
  await settleRound();

  // 7. Chat
  await page.fill("#prompt", "What's the count right now?");
  await page.click("#send");
  await page.waitForTimeout(2500);
  const transcript = await page.locator("#transcript").innerText();
  check(
    "chat question answered (model path) with the engine's count",
    /Running count [+−-]?\d/.test(transcript) && modelCalls.includes("chat"),
    transcript.split("\n").slice(-1)[0],
  );

  // 8. Reload: replay from the log, nothing spoken again
  const beforeReload = await scene
    .locator('[data-testid="bankroll"] strong')
    .innerText();
  await page.reload();
  await page
    .frameLocator("iframe")
    .locator('[data-testid="bankroll"]')
    .waitFor({ timeout: 20000 });
  await page.waitForTimeout(2500);
  const afterReload = await page
    .frameLocator("iframe")
    .locator('[data-testid="bankroll"] strong')
    .innerText();
  check(
    "reload restores the table from the log",
    afterReload === beforeReload,
    `${beforeReload} → ${afterReload}`,
  );
  const replaySpeech = await speech();
  check(
    "replay speaks nothing",
    replaySpeech.length === 0,
    `${replaySpeech.length} lines`,
  );
  await shot("07-after-reload");

  // 9. New game -> opening page again
  const s2 = page.frameLocator("iframe");
  await s2.getByRole("button", { name: "New game" }).click();
  await s2.getByRole("button", { name: "Start over" }).click();
  await s2.locator("text=Your seat is waiting").waitFor({ timeout: 20000 });
  check("new game shows the opening page again", true);
  await page.waitForTimeout(2000);
  await shot("08-new-game");
  check("no page errors", errors.length === 0, errors.join("; "));
} catch (error) {
  check("scenario ran to the end", false, error.message);
  await shot("99-failure").catch(() => {});
} finally {
  await browser.close();
  stopAll();
}

const failed = results.filter((r) => !r.ok);
console.log(
  `\n${results.length - failed.length}/${results.length} checks passed. Screenshots in ${shots}`,
);
process.exit(failed.length ? 1 : 0);
