// Per-session limits the user can set at start (idle stop, per-answer cap): they apply to that session only, are shown in the view,
// the stop record and the window's stop text, and fall back to the manager's defaults. Short real timers; each wait is bounded.
import { expect, setDefaultTimeout, test } from "bun:test";
import { createSessionFixture } from "./fork-session-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();

test("a session's own idle limit stops it while the manager default would not, and the view and record show the effective limits", async () => {
  const m = f.manager({ idleMs: 600_000 });
  const c = f.collector();
  m.setSink(c.sink);
  const { view } = await m.start({ ...f.params(), idleMs: 700, turnMs: 4000 });
  expect(view).toMatchObject({ idleMinutes: 700 / 60_000, answerSeconds: 4 });
  expect(c.records.find((r) => r.phase === "started")).toMatchObject({
    idleMinutes: 700 / 60_000,
    answerSeconds: 4,
  });
  await f.waitFor("idle stop", () => m.liveView() === undefined, 8000);
  expect(m.find(view.sessionId)).toMatchObject({
    stopReason: "idle",
    idleMinutes: 700 / 60_000,
  });
});

test("without limits at start the manager's defaults apply and are shown", async () => {
  const m = f.manager({ idleMs: 600_000, turnMs: 10_000 });
  m.setSink(f.collector().sink);
  const { view } = await m.start(f.params());
  expect(view).toMatchObject({ idleMinutes: 10, answerSeconds: 10 });
  await m.stop(view.sessionId, "user");
});

test("a session's own answer cap cancels a slow answer while a longer manager default would not", async () => {
  const m = f.manager({ turnMs: 20_000 });
  m.setSink(f.collector().sink);
  const { view } = await m.start({ ...f.params(), turnMs: 800 });
  const slow = await f.within(
    "slow answer",
    m.send(view.sessionId, "slow"),
    8000,
  );
  expect(slow.timedOut).toBe(true);
  expect(slow.view).toMatchObject({ answerSeconds: 0.8 });
  await m.stop(view.sessionId, "user");
});

test("a session recorded by an earlier process keeps its recorded limits; an old record gets the defaults", async () => {
  const m = f.manager({ idleMs: 600_000, turnMs: 10_000 });
  const base = {
    kind: "forkSession",
    phase: "stopped",
    dir: "/none",
    sourceStamp: "s",
    spentUsd: 0,
    budgetUsd: 0.2,
    isolation: "none",
    startedAt: "x",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  };
  const out = await m.reconcile([
    { ...base, sessionId: "new", idleMinutes: 90, answerSeconds: 300 },
    { ...base, sessionId: "old" },
  ]);
  expect(out.find((v) => v.sessionId === "new")).toMatchObject({
    idleMinutes: 90,
    answerSeconds: 300,
  });
  expect(out.find((v) => v.sessionId === "old")).toMatchObject({
    idleMinutes: 10,
    answerSeconds: 10,
  });
});

test("the prompt and the guide call the limits defaults and say how to raise them", async () => {
  const prompt = await Bun.file(
    new URL("../docs/FORK-TEST-RULES.md", import.meta.url),
  ).text(); // the rules moved out of the system prompt into this guide
  for (const word of [
    "Defaults the user can change",
    "Budget $1, at most $10",
    "idleMinutes",
    "answerSeconds",
    "deadlineSeconds",
    "the user set it",
    "yes next turn",
    "never approves",
  ])
    expect(prompt).toContain(word);
  expect(prompt).not.toContain("$2 is the maximum");
  const docs = await Bun.file(
    new URL("../docs/FORKING.md", import.meta.url),
  ).text();
  for (const word of [
    "idleMinutes",
    "answerSeconds",
    "deadlineSeconds",
    "deadlineClamped",
    "no ceiling",
  ])
    expect(docs).toContain(word);
  expect(docs).not.toContain("maximum $2");
  expect(docs).not.toContain("hard maximum is **$2**");
});

test("the prompt and the guide teach testing another agent: the sources, the published-agent refusal, the internet refusal, the grants report; no temporary limit remains", async () => {
  const system = await Bun.file(
    new URL("../prompts/system.md", import.meta.url),
  ).text();
  // What must be known before the first call stays in the system prompt; the rest is in the guide Q receives with its first q.fork result.
  // Dec 4, 2026: only what applies before the first q.fork result stays here; the budget two-step and the polling rule are in the rules that result carries.
  for (const word of [
    'q.help({topic:"fork-test"})',
    "never start the fork instead",
    "ask first if the message also says to stop the running session",
    "never use the user's login or browser to fetch an agent",
    "end your turn once a live window starts",
  ])
    expect(system).toContain(word);
  const prompt = await Bun.file(
    new URL("../docs/FORK-TEST-RULES.md", import.meta.url),
  ).text();
  for (const word of [
    "two-step",
    "never poll `sessionList`, `testStatus` or `status`",
  ])
    expect(prompt).toContain(word);
  for (const word of [
    "**Other agents.**",
    "`bundle` (path of a .axe attached to this chat)",
    "`agent` (`@handle/name` or app.agency link",
    "An Open agent by link needs no file",
    "`inspect({agent})` shows its manifest unrun",
    "a private or missing one is refused",
    "never start the fork instead",
    "ask first if the message also says to stop the running session",
    "if refused for isolation, say so, no retry",
    'is refused (`refused:true`, `reason:"internet"`, nothing run)',
    "do not ask for a yes",
    "the user's yes next turn",
    "`target.missing`",
    "`target.models`",
    "`target.refusedCalls`",
    "Never use the user's login or browser to fetch an agent",
    "`start({bundle|fromSession:sessionId,name?})` forks another agent for editing",
    "Report only the checks the result lists (`checks.commands`)",
    '`checks.status:"none"` means none ran',
    "say whose it is; never touch the original",
    "runs its own setup and tests in the sandbox",
    "without `bundle` run the edited copy",
    "publishing is a new agent",
  ])
    expect(prompt).toContain(word);
  expect(prompt).not.toContain("Temporary limit");
  const docs = await Bun.file(
    new URL("../docs/FORKING.md", import.meta.url),
  ).text();
  for (const word of [
    "Forking another agent",
    "meta.forkedFrom",
    "Testing another agent",
    "`bundle`",
    "`agent`",
    "tested agents get no network in this release",
    "target.missing",
    "target.refusedCalls",
    "asks first",
  ])
    expect(docs).toContain(word);
  expect(docs).not.toContain("Temporary limit");
});
