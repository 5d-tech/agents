// The director, end to end: the built onboarding agents (agents/*/dist) as
// real processes against the engine's fake broker and runtime, walked
// through the onboarding's beats with what the person types and the scene's
// `part.*` inputs. The fake model's lines stand in for the live ones.
// Build first: bun scripts/build.ts welcome welcome-push

import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  type JsonObject,
} from "@portal-protocol/core/v1";
import {
  type BrokerCall,
  startHarness,
} from "../../engine/harness/tests/fakes.ts";
import { ASIDE, HELD_INPUT, heldQuestionsText } from "../aside.ts";
import {
  PROGRESS_EVENT,
  progressFrom,
  RECORD_TOOL,
  recordFrom,
} from "../director.ts";
import { EMPTY_HANDOFF, readHandoff } from "../handoff.ts";
import { OPENING } from "../parts/1-chat/part.ts";
import {
  BEAT,
  BOXED_ASK,
  boxed,
  CRACK,
  finale,
  GLOBE,
  HELLO,
  HOCKEY,
  NAME_ASK,
  NO_BOUNDS,
  TALK,
} from "../parts/2-scene/lines.ts";
import { ARC } from "../parts/index.ts";
import { PLAY, playFrom } from "../play/play.ts";
import { defined, stageOps } from "./json.ts";

// The paced lines in Agency's chat, forty times as fast.
process.env.WELCOME_PACE = "40";
// No Wikipedia: a spot on the globe is still a place (the floor, where.ts).
process.env.WELCOME_WIKIPEDIA = "off";

const AGENTS = join(import.meta.dir, "..", "..", "agents");
const stops: (() => void)[] = [];
afterAll(() => {
  for (const stop of stops) stop();
});

/** Starts a built agent and opens a session; resolves after the opening turn. */
async function open(agent: string) {
  const calls: BrokerCall[] = [];
  const h = await startHarness(join(AGENTS, agent), calls);
  stops.push(h.stop);
  const session: AgentSession = await new AgentClient({
    baseUrl: h.baseUrl,
  }).createSession();
  const events: AgentEvent[] = [];
  session.onEvent((e) => events.push(e));
  await session.connect();
  const turnEnds = () =>
    events.filter((e) => e.payload.type === "turnEnd").length;
  const waitTurns = async (n: number) => {
    const t0 = Date.now();
    while (turnEnds() < n) {
      if (Date.now() - t0 > 30_000)
        throw new Error("timed out waiting for a turn");
      await Bun.sleep(20);
    }
  };
  await waitTurns(1);
  const said = () =>
    events.flatMap((e) =>
      e.payload.type === "messageEnd"
        ? [
            e.payload.content
              .map((b) => (b.type === "text" ? b.text : ""))
              .join(""),
          ]
        : [],
    );
  const records = () =>
    events.flatMap((e) => {
      const r = recordFrom(e);
      return r ? [r] : [];
    });
  const where = () => {
    const r = records().at(-1);
    return r ? `${r.part}${r.done ? "✓" : `:${r.beat ?? ""}`}` : "";
  };
  /** The handoff as last recorded. */
  const handoff = () => readHandoff(records().at(-1)?.handoff);
  const ops = () => events.flatMap((e) => stageOps(e).map((o) => String(o.op)));
  const opsOf = (name: string) =>
    events.flatMap((e) => stageOps(e)).filter((o) => o.op === name);
  const sceneId = () => {
    for (const e of events)
      if (e.payload.type === "setScene") return e.payload.sceneId;
    throw new Error("no scene installed");
  };
  /** A scene input; waits for its turn to end. */
  const input = async (name: string, data: JsonObject = {}) => {
    const before = turnEnds();
    await session.custom(sceneId(), name, data);
    await waitTurns(before + 1);
  };
  /** What the person types; waits for the turn to end. */
  const type = async (text: string) => {
    for await (const _ of session.prompt(text)) {
      // drained
    }
  };
  return {
    session,
    events,
    said,
    records,
    where,
    handoff,
    ops,
    opsOf,
    sceneId,
    input,
    type,
    calls,
  };
}

test("Welcome: the chat, the scene, and the break, as the person goes along", async () => {
  const w = await open("welcome");
  // The opening turn: a line and the card in Agency's own chat, while the
  // scene installs hidden; then the scene, shown, with both already in it.
  expect(w.said()).toEqual(["Welcome to Agency!", ""]);
  const cards = w.events.flatMap((e) =>
    e.payload.type === "messageEnd"
      ? e.payload.content.filter((b) => b.type === "html")
      : [],
  );
  expect(cards).toHaveLength(1);
  const scenes = () =>
    w.events.flatMap((e) => (e.payload.type === "setScene" ? [e.payload] : []));
  expect(scenes()).toHaveLength(1);
  expect(scenes()[0]?.entry).toBe("index.html");
  expect(scenes()[0]?.view).toBe("chat");
  expect(scenes()[0]?.fileAccess).toBeUndefined();
  const at = (f: (e: (typeof w.events)[number]) => boolean) =>
    w.events.findIndex(f);
  const carried = at((e) => stageOps(e).some((o) => o.op === "chat.carry"));
  const shown = at((e) => e.payload.type === "setSceneView");
  expect(carried).toBeGreaterThan(at((e) => e.payload.type === "setScene"));
  expect(shown).toBeGreaterThan(carried);
  // Something is said before Agency hears of a scene, or it would show its
  // loading screen till the scene is in.
  const hello = at((e) => e.payload.type === "messageEnd");
  expect(at((e) => e.payload.type === "setScene")).toBeGreaterThan(hello);
  expect(w.opsOf("chat.carry")[0]?.messages).toEqual(OPENING);
  // Nothing more is said until the scene is open, or it wouldn't be paced.
  expect(w.where()).toBe("scene:loading");
  await w.input("part.opened");
  expect(w.ops()).toContain("chat.dress");
  expect(w.said().slice(-HELLO.length)).toEqual(HELLO);
  expect(w.opsOf("reply.ask").at(-1)?.input).toBe("part.name");
  expect(w.where()).toBe("scene:name");

  // Their name, typed in Agency's message box: kept, and said from here on.
  await w.type("I'm Robin");
  expect(w.handoff().name).toBe("Robin");
  expect(w.said()).toContain("Nice to meet you!");
  expect(w.said().slice(-3)).toEqual(boxed("Robin"));
  // once, over these lines
  expect(w.said().filter((t) => t.includes("Robin"))).toHaveLength(1);
  expect(w.opsOf("reply.ask").at(-1)?.input).toBe("part.boxed");
  expect(w.where()).toBe("scene:boxed");
  // And the answer, typed too.
  await w.type("yeah, kind of");
  expect(w.said()).toContain("Could you tap on any of the chat boxes?");
  expect(w.ops()).toContain("break.arm");
  expect(w.where()).toBe("scene:tap");

  // The bubbles fall, the crack, the taps, and through.
  await w.input("part.fallen");
  // The crack's lines go with crack.arm, for the scene to cut short.
  const [arm] = w.opsOf("crack.arm");
  expect(arm).toEqual({ op: "crack.arm", ...CRACK });
  await w.input("part.broken");
  expect(w.ops()).toEqual(expect.arrayContaining(["arrive", "hockey"]));
  // The reel comes after the agents to play with.
  expect(w.ops()).not.toContain("reel");
  expect(w.where()).toBe("scene:hockey");

  // Typing while the welcome plays, at a beat that isn't waiting for it: no
  // message, nothing moves on. The first time, the blob stops at once
  // (aside.hold) and, to a question, says it'll answer later: one quick
  // model call. After that, only the note, and no model.
  const modelCalls = w.calls.length;
  const lines = w.said().length;
  await w.type("what is this?");
  expect(w.opsOf("aside.hold")).toHaveLength(1);
  expect(w.opsOf("aside").map((o) => o.text)).toEqual([ASIDE.first]);
  expect(w.opsOf("aside.note")).toEqual([]);
  expect(w.calls.length).toBe(modelCalls + 1);
  await w.type("asdfgh");
  expect(w.opsOf("aside.hold")).toHaveLength(1);
  expect(w.opsOf("aside")).toHaveLength(1);
  expect(w.opsOf("aside.note").map((o) => o.text)).toEqual([ASIDE.note]);
  expect(w.where()).toBe("scene:hockey");
  expect(w.calls.length).toBe(modelCalls + 1);
  expect(w.said().length).toBe(lines);

  // The rest, stitched together in the one agent: air hockey to the globe,
  // a spot picked, Continue to the beatmaker, its end to the finale, then
  // the room to talk in, and a question the model answers.
  await w.input("part.hockey", { result: "won", hits: 3 });
  expect(w.ops()).toEqual(expect.arrayContaining(["globe", "globe.pick"]));
  expect(w.where()).toBe("scene:place");
  await w.input("part.place", { picked: true, lat: 48.86, lon: 2.35 });
  expect(w.ops()).toContain("panel");
  expect(w.where()).toBe("scene:continue");
  await w.input("part.continue");
  expect(w.ops()).toEqual(expect.arrayContaining(["globe.close", "beat.open"]));
  expect(w.where()).toBe("scene:beat");
  await w.input("part.beat.done", {
    rows: [
      { id: "kick", cells: "y...y...y...y..." },
      { id: "conga", cells: "..y............." },
      { id: "rim", cells: "................" },
    ],
  });
  const after = w.ops();
  expect(after).toEqual(
    expect.arrayContaining(["beat.close", "reel", "finale", "talk"]),
  );
  const order = ["beat.open", "beat.close", "reel", "finale", "talk"];
  const places = order.map((op) => after.lastIndexOf(op));
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(w.said()).toEqual(
    expect.arrayContaining([
      HOCKEY.interactive,
      GLOBE.explore,
      BEAT.create,
      NO_BOUNDS,
    ]),
  );
  const drop = w.events
    .flatMap((e) => stageOps(e))
    .find((o) => o.op === "finale");
  expect(drop?.welcome).toEqual(finale("Robin").welcome);
  expect(w.said()).toContain("Nice Robin!");
  const talk = w.events
    .flatMap((e) => stageOps(e))
    .find((o) => o.op === "talk");
  expect(talk?.ask).toBe(TALK.ask);
  // The title drop is still the welcome: typing gets the note.
  expect(w.where()).toBe("scene:finale");
  const callsAtFinale = w.calls.length;
  await w.type("cool");
  expect(w.opsOf("aside.note")).toHaveLength(2);
  expect(w.calls.length).toBe(callsAtFinale);
  // The talk is open: the welcome is over, and what they typed goes back
  // to the scene, to hand to the model.
  await w.input("part.talk");
  expect(w.where()).toBe("scene✓");
  const typed = ["what is this?", "asdfgh", "cool"];
  expect(w.opsOf("talk.held")).toEqual([
    { op: "talk.held", input: HELD_INPUT, typed },
  ]);
  // The model answers it: it reads what they typed, and how to answer.
  const before = w.said().length;
  await w.input(HELD_INPUT, { typed });
  expect(w.said().length).toBeGreaterThan(before);
  const heldCall = JSON.stringify(w.calls.at(-1)?.messages);
  expect(heldCall).toContain(
    JSON.stringify(heldQuestionsText(typed)).slice(1, 80),
  );
  // With it, once, the recap of the tour: what they did in it.
  expect(heldCall).toContain("The welcome tour has just ended.");
  expect(heldCall).toContain("call them");
  expect(heldCall).toContain("Robin");
  expect(heldCall).toContain("They won (they hit you 3 times).");
  expect(heldCall).toContain("Their beat used Kick, Conga.");
  // Past the end, what they type goes to the model, and its answer is said.
  const afterHeld = w.said().length;
  await w.type("What is Agency?");
  expect(w.said().length).toBeGreaterThan(afterHeld);
  const recaps = JSON.stringify(w.calls.at(-1)?.messages).split(
    "The welcome tour has just ended.",
  );
  expect(recaps).toHaveLength(2);

  // Its records went to the scene: no row for them in Agency's chat.
  expect(
    w.events.filter(
      (e) =>
        e.payload.type === "toolCall" && e.payload.toolName === RECORD_TOOL,
    ),
  ).toEqual([]);

  // Still one installation, and no line said twice in a row.
  expect(w.events.filter((e) => e.payload.type === "setScene")).toHaveLength(1);
  // (the canned model's answers aside: it has only the one)
  const all = w.said().filter((l) => !l.includes("canned model"));
  expect(all.filter((l, i) => i > 0 && l === all[i - 1])).toEqual([]);
}, 120_000);

test("the interactive agents: air hockey to the globe", async () => {
  const w = await open("welcome-push");
  await w.input("part.opened");
  expect(w.ops()).toContain("hockey");
  expect(w.where()).toBe("scene:hockey");
  await w.input("part.hockey", { result: "won", hits: 3 });
  expect(w.said()).toContain("Nice!");
  expect(w.said()).not.toContain("Goal!");
  expect(w.ops()).toEqual(
    expect.arrayContaining([
      "hockey.close",
      "presence.dissolve",
      "globe",
      "globe.pick",
    ]),
  );
  expect(w.where()).toBe("scene:place");
}, 90_000);

test("progress is read back from the log: a reopened chat carries on", () => {
  // An older log has tool calls; a newer one, scene events.
  const record = (input: JsonObject): AgentEvent => ({
    sessionId: "s",
    payload: {
      type: "toolCall",
      turnId: "t",
      toolCallId: "c",
      toolName: RECORD_TOOL,
      status: "completed",
      input,
    },
  });
  expect(progressFrom([], ARC, EMPTY_HANDOFF).part).toBe(0);
  const mid = progressFrom(
    [
      record({ part: "chat", handoff: { name: "Robin" }, done: true }),
      record({
        part: "scene",
        beat: "crack",
        handoff: { name: "Robin" },
        done: false,
      }),
    ],
    ARC,
    EMPTY_HANDOFF,
  );
  expect(mid.part).toBe(1);
  expect(mid.beat).toBe("crack");
  expect(mid.handoff.name).toBe("Robin");
  expect(
    progressFrom(
      [record({ part: "scene", handoff: {}, done: true })],
      ARC,
      EMPTY_HANDOFF,
    ).part,
  ).toBe(2);
  const event = (data: JsonObject): AgentEvent => ({
    sessionId: "s",
    payload: { type: "custom", sceneId: "sc", name: PROGRESS_EVENT, data },
  });
  // the newest record wins, of either kind
  const mixed = progressFrom(
    [
      record({ part: "chat", handoff: {}, done: true }),
      event({ part: "scene", beat: "hockey", handoff: {}, done: false }),
    ],
    ARC,
    EMPTY_HANDOFF,
  );
  expect(mixed).toMatchObject({ part: 1, beat: "hockey" });
  // a scene's other output is not a record
  expect(
    recordFrom({
      sessionId: "s",
      payload: { type: "custom", sceneId: "sc", name: "stage", data: {} },
    }),
  ).toBeUndefined();
});

test("the two questions: picks are answered with no model, a question is kept for later, and nothing is called a name that isn't", async () => {
  const w = await open("welcome-scene");
  await w.input("part.opened");
  const calls = w.calls.length;
  await w.input("part.name", { choice: "skip", said: "…" });
  expect(w.said()).toContain(defined(NAME_ASK.choices[0]).reply);
  expect(w.said().at(-1)).toEndWith("Don't you think so?");
  expect(w.handoff().name).toBeUndefined();
  // An empty answer, or one that comes again, changes nothing.
  await w.input("part.boxed", {});
  await w.input("part.name", { choice: "skip" });
  expect(w.where()).toBe("scene:boxed");
  await w.input("part.boxed", { choice: "fine", said: "…" });
  expect(w.said()).toContain(defined(BOXED_ASK.choices[1]).reply);
  expect(w.where()).toBe("scene:tap");
  expect(w.calls.length).toBe(calls);

  const q = await open("welcome-scene");
  await q.input("part.opened");
  await q.type("why do you ask?");
  expect(q.handoff().name).toBeUndefined();
  expect(q.handoff().typed).toEqual(["why do you ask?"]);
  expect(q.handoff().asides).toBeUndefined();
  expect(q.where()).toBe("scene:boxed");
}, 60_000);

test("the scene's own chat: it listens only for the answers, and typing after them gets the aside in chat, then the note", async () => {
  const w = await open("welcome-scene");
  await w.input("part.opened");
  // The scene's chat shows what they type only while a beat waits for it.
  expect(w.opsOf("listen").map((o) => o.on)).toEqual([true]);
  await w.type("none of your business");
  expect(w.opsOf("listen").map((o) => o.on)).toEqual([true, false, true]);
  expect(w.said()).toContain("No worries!");
  expect(w.where()).toBe("scene:boxed");
  await w.type("yeah");
  expect(w.opsOf("listen").at(-1)?.on).toBe(false);
  expect(w.opsOf("reply.close")).toHaveLength(2);
  expect(w.where()).toBe("scene:tap");
  // Before the break, the aside is a line in the scene's chat: to a
  // reaction, a reply of its own, and on with it.
  await w.type("wait what");
  expect(w.said().at(-1)).toBe("Ha, right. Let's keep going.");
  expect(w.opsOf("aside")).toEqual([]);
  expect(w.opsOf("aside.hold")).toEqual([]);
  // It was answered: nothing is kept for after the welcome.
  expect(w.handoff().typed).toBeUndefined();
  const lines = w.said().length;
  await w.type("hello??");
  expect(w.said().length).toBe(lines);
  expect(w.opsOf("aside.note").map((o) => o.text)).toEqual([ASIDE.note]);
  expect(w.handoff().typed).toEqual(["hello??"]);
  expect(w.where()).toBe("scene:tap");
  // The welcome goes on as if nothing happened.
  await w.input("part.fallen");
  expect(w.ops()).toContain("crack.arm");
  expect(w.where()).toBe("scene:crack");
}, 60_000);

test("after the welcome: air hockey, the globe and the beatmaker play again when asked, and the tour doesn't go on", async () => {
  const w = await open("welcome-finale");
  await w.input("part.opened");
  await w.input("part.talk");
  expect(w.where()).toBe("scene✓");
  const talks = w.opsOf("talk").length;
  const progress = w.records().length;

  // The model has the play tool and the docs, and none of the runtime's.
  await w.type("What is Agency?");
  const tools = w.calls.at(-1)?.tools ?? [];
  expect(tools).toEqual(expect.arrayContaining(["play", "docs_index"]));
  expect(
    tools.filter((t) => t.startsWith("mcp") || t === "tool_search"),
  ).toEqual([]);

  // Air hockey: opened with no score yet; a goal is kept.
  await w.type("let's play hockey");
  expect(w.opsOf("play.open").map((o) => o.moment)).toEqual(["hockey"]);
  expect(w.opsOf("hockey").at(-1)?.free).toEqual({
    input: PLAY.hockey,
    you: 0,
    blob: 0,
  });
  expect(playFrom(w.events).open).toBe("hockey");
  await w.input(PLAY.hockey, { result: "won", hits: 4, you: 1, blob: 0 });
  expect(w.opsOf("hockey.score").at(-1)).toEqual({
    op: "hockey.score",
    you: 1,
    blob: 0,
  });
  expect(playFrom(w.events).score).toEqual({ you: 1, blob: 0 });

  // The globe: hockey closes first; a place, then another.
  await w.type("let's play globe");
  expect(w.opsOf("play.close")).toHaveLength(1);
  expect(w.opsOf("play.open").map((o) => o.moment)).toEqual([
    "hockey",
    "globe",
  ]);
  expect(w.opsOf("globe.pick").at(-1)?.input).toBe(PLAY.place);
  await w.input(PLAY.place, { picked: true, lat: 48.86, lon: 2.35 });
  expect(w.ops()).toContain("panel");
  expect(w.opsOf("ask").at(-1)?.next).toBe(PLAY.again);
  await w.input(PLAY.again);
  expect(
    w.opsOf("globe.pick").filter((o) => o.input === PLAY.place),
  ).toHaveLength(2);

  // The beatmaker: their beat, played freely.
  await w.type("let's play beat");
  const beat = w.opsOf("beat.open").at(-1);
  expect(beat?.free).toBe(true);
  expect(beat?.amplify).toBe(PLAY.amplify);
  expect(beat?.done).toBe(PLAY.done);
  const rows = [{ id: "kick", cells: "y...y...y...y..." }];
  await w.input(PLAY.amplify, { rows, level: 0 });
  expect(w.ops().at(-1)).toBe("beat.amp");
  await w.input(PLAY.done, { rows });
  expect(w.opsOf("beat.open").at(-1)?.rows).toEqual(rows);

  // Back to chat: closed, and kept closed; the model reads that they're
  // back before what they say next.
  await w.input(PLAY.back);
  expect(playFrom(w.events).open).toBeUndefined();
  await w.type("pretty cool");
  expect(w.calls.at(-1)?.messages.at(-1)?.text).toContain(
    "They just closed the beatmaker and are back in the chat with you.",
  );
  await w.type("take me back to the chat");
  expect(w.opsOf("play.close")).toHaveLength(3);

  // Hockey again: the score is still there, and the model knows it.
  await w.type("let's play hockey");
  await w.type("what's the score?");
  expect(w.calls.at(-1)?.messages.at(-1)?.text).toContain(
    "The air hockey score so far: them 1, you 0.",
  );
  expect(w.opsOf("hockey").at(-1)?.free).toEqual({
    input: PLAY.hockey,
    you: 1,
    blob: 0,
  });

  // None of it moved the tour: no record, no talk again.
  expect(w.records()).toHaveLength(progress);
  expect(w.opsOf("talk")).toHaveLength(talks);
  expect(w.where()).toBe("scene✓");
}, 120_000);
