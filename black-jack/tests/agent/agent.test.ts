// Drives the real agent with the real protocols SDK client over HTTP: the
// opening, a full round, the coach overlay (on, off mid-hand, checks), a
// resume from the durable log, banter as idle output with the fact guard,
// a declined scene, and a new game.

import { describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(30_000);

import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  createAgentServer,
  type JsonValue,
} from "@portal-protocol/core/v1";
import { blackjackAgent } from "../../src/agent/brain.ts";
import type { ChatMessage, Complete } from "../../src/agent/model.ts";
import { loadPrompts } from "../../src/agent/prompts.ts";
import { inlineScene } from "../../src/agent/scene-files.ts";
import { createSession, foldEvent } from "../../src/agent/state.ts";
import { readCasinoInit } from "../../src/casino/contract.ts";
import {
  readSayEvent,
  readTableView,
} from "../../src/games/blackjack/contract/read-view.ts";
import {
  CMD,
  EVENT_SAY,
  EVENT_STATE,
  type TableView,
} from "../../src/games/blackjack/contract/view.ts";
import { createBanter } from "../../src/games/blackjack/dealer/banter.ts";
import { type JsonRecord, toJson } from "../../src/shared/json.ts";

const prompts = loadPrompts();
const scene = inlineScene({ "index.html": { text: "<p>table</p>" } });

async function waitFor(
  predicate: () => boolean,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

function currentScene(log: readonly AgentEvent[]): string | undefined {
  let current: string | undefined;
  for (const { payload } of log) {
    if (payload.type === "setScene") current = payload.sceneId;
    if (payload.type === "removeScene" && payload.sceneId === current)
      current = undefined;
  }
  return current;
}

/** A view as the scene reads it; the test fails if the scene could not. */
function readable(data: JsonValue | undefined): TableView {
  const view = readTableView(data);
  if (!view) throw new Error("the agent sent a view the scene cannot read");
  return view;
}

/** Blackjack's view in the scene's first state (the casino's init). */
function installed(data: JsonValue | undefined): TableView {
  return readable(readCasinoInit(data)?.views.blackjack);
}

function latestView(log: readonly AgentEvent[]): TableView {
  for (const event of [...log].reverse()) {
    const p = event.payload;
    if (p.type === "custom" && p.name === EVENT_STATE && !event.commandId)
      return readable(p.data);
    if (p.type === "setScene") return installed(p.initialState);
  }
  throw new Error("no table state in the log");
}

async function send(
  session: AgentSession,
  name: string,
  data: JsonRecord = {},
): Promise<TableView> {
  const sceneId = currentScene(session.log);
  if (!sceneId) throw new Error("no scene");
  const turnId = crypto.randomUUID();
  await session.custom(sceneId, name, data, { turnId });
  try {
    await waitFor(
      () =>
        session.log.some(
          (e) => e.payload.type === "turnEnd" && e.payload.turnId === turnId,
        ),
      `turn ${name}`,
    );
  } catch (error) {
    console.error(
      JSON.stringify(session.log.slice(-6).map((e) => e.payload)).slice(
        0,
        3000,
      ),
    );
    throw error;
  }
  const end = session.log.find(
    (e) => e.payload.type === "turnEnd" && e.payload.turnId === turnId,
  );
  if (end?.payload.type === "turnEnd" && end.payload.stopReason === "error")
    throw new Error(
      `turn ${name} failed: ${JSON.stringify(end.payload.error)}`,
    );
  return latestView(session.log);
}

/** Plays a round to the end with a simple policy (stand on 17+). */
async function playRound(session: AgentSession, bet = 10): Promise<TableView> {
  let view = await send(session, CMD.deal, { bet });
  for (
    let guard = 0;
    guard < 20 && (view.phase === "insurance" || view.phase === "playerTurn");
    guard++
  ) {
    if (view.phase === "insurance")
      view = await send(session, CMD.insurance, { take: false });
    else {
      const hand = view.hands[view.activeHand];
      view = await send(session, CMD.action, {
        action: hand && hand.total < 17 ? "hit" : "stand",
      });
    }
  }
  return view;
}

interface Harness {
  client: AgentClient;
  session: AgentSession;
  agent: ReturnType<typeof createAgentServer>;
}

async function withAgent(
  run: (h: Harness) => Promise<void>,
  options: { seed?: string; complete?: Complete } = {},
): Promise<void> {
  let agent!: ReturnType<typeof createAgentServer>;
  const banter = options.complete
    ? createBanter(options.complete, prompts, (sessionId, sceneId, say) =>
        agent.custom(sessionId, sceneId, EVENT_SAY, toJson(say)),
      )
    : undefined;
  let n = 0;
  agent = createAgentServer(
    blackjackAgent({
      prompts,
      scene,
      complete: options.complete,
      banter,
      newSeed: () => `${options.seed ?? "seed"}-${n++}`.padEnd(12, "0"),
    }),
  );
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const client = new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  });
  const session = await client.createSession();
  await session.connect();
  await waitFor(
    () => session.log.some((e) => e.payload.type === "turnEnd"),
    "opening turn",
  );
  try {
    await run({ client, session, agent });
  } finally {
    session.dispose();
    await server.stop(true);
  }
}

describe("opening", () => {
  test("installs one bundle scene with the intro state and records the game seed", async () => {
    await withAgent(async ({ session }) => {
      const install = session.log.find((e) => e.payload.type === "setScene");
      if (install?.payload.type !== "setScene") throw new Error("no scene");
      expect(install.payload.entry).toBe("index.html");
      const view = installed(install.payload.initialState);
      expect(JSON.stringify(install.payload.initialState)).not.toContain(
        "seed-0",
      );
      expect(view.phase).toBe("intro");
      expect(view.coach).toBeNull();
      expect(view.bankroll).toBe(1000);
      const notice = session.log.find(
        (e) =>
          e.payload.type === "notice" && e.payload.kind === "blackjack.game",
      );
      expect(notice).toBeDefined();
      // The public state never carries the seed or the shoe.
      expect(JSON.stringify(view)).not.toContain("seed-0");
      const greeting = session.log.find((e) => e.payload.type === "messageEnd");
      expect(greeting).toBeDefined();
    });
  });
});

describe("a full round", () => {
  test("enter, deal, play, settle; cues are structured; hole card stays hidden until revealed", async () => {
    await withAgent(async ({ session }) => {
      let view = await send(session, CMD.enter, { coach: false });
      expect(view.phase).toBe("betting");
      expect(
        view.cues.some((c) => c.k === "say" && c.channel === "callout"),
      ).toBe(true);
      view = await send(session, CMD.deal, { bet: 25 });
      expect(view.cues.filter((c) => c.k === "deal")).toHaveLength(4);
      if (view.phase === "playerTurn") {
        expect(view.dealer.holeHidden).toBe(true);
        expect(view.dealer.cards[1]?.code).toBeNull();
        expect(view.dealer.cards.every((c) => c.tag === undefined)).toBe(true);
      }
      while (view.phase === "playerTurn" || view.phase === "insurance") {
        view =
          view.phase === "insurance"
            ? await send(session, CMD.insurance, { take: false })
            : await send(session, CMD.action, { action: "stand" });
      }
      expect(view.phase === "settled" || view.phase === "gameOver").toBe(true);
      expect(view.dealer.holeHidden).toBe(false);
      expect(view.result).not.toBeNull();
      expect(view.bankroll).toBe(1000 + (view.result?.net ?? 0));
      // Plain mode carries no teaching data at all.
      expect(view.coach).toBeNull();
      expect(JSON.stringify(view)).not.toContain('"tag"');
    });
  });

  test("an illegal command is refused with the state unchanged", async () => {
    await withAgent(async ({ session }) => {
      await send(session, CMD.enter);
      const before = latestView(session.log);
      const view = await send(session, CMD.action, { action: "hit" });
      expect(view.refused).toEqual({
        command: CMD.action,
        reason: "not-allowed",
      });
      expect(view.bankroll).toBe(before.bankroll);
      const bad = await send(session, CMD.deal, { bet: 3 });
      expect(bad.refused?.reason).toBe("invalid-bet");
    });
  });
});

describe("coach overlay", () => {
  test("checks are asked after a round, graded against the real count, and drive progress", async () => {
    await withAgent(async ({ session }) => {
      let view = await send(session, CMD.enter, { coach: true });
      expect(view.coach?.stage).toBe(1);
      expect(
        view.cues.some((c) => c.k === "say" && c.channel === "coach"),
      ).toBe(true);
      for (let round = 0; round < 6; round++) {
        view = await playRound(session);
        const check = view.coach?.check;
        expect(check?.kind).toBe("roundNet");
        // The answer: the net tag of every card on the table this round.
        const tags = [
          ...view.hands.flatMap((h) => h.cards),
          ...view.dealer.cards,
        ].map((c) => c.tag ?? 0);
        const expected = tags.reduce<number>((a, b) => a + b, 0);
        expect(view.coach?.counts).toBeUndefined(); // hidden while the check waits
        view = await send(session, CMD.check, {
          id: check?.id ?? null,
          answer: round === 1 ? expected + 3 : expected,
        });
        expect(view.coach?.lastCheck?.correct).toBe(round !== 1);
        expect(view.coach?.lastCheck?.expected).toBe(expected);
        if (view.coach?.stage === 2) break;
      }
      expect(view.coach?.stage).toBe(2);
      expect(
        view.cues.some((c) => c.k === "coach" && c.effect === "stageUp"),
      ).toBe(true);
      expect(view.coach?.progress.checks).toBeGreaterThanOrEqual(5);
    });
  });

  test("toggling the overlay mid-hand never changes the cards, and off is fully clean", async () => {
    // Two sessions on the same seed: one plain, one toggling the coach,
    // peeking, and answering checks between every command.
    const plain: string[] = [];
    await withAgent(
      async ({ session }) => {
        await send(session, CMD.enter, { coach: false });
        for (let r = 0; r < 4; r++) {
          const view = await playRound(session);
          plain.push(
            JSON.stringify([
              view.hands.map((h) => h.cards.map((c) => c.code)),
              view.dealer.cards.map((c) => c.code),
              view.bankroll,
            ]),
          );
        }
      },
      { seed: "same" },
    );
    const toggled: string[] = [];
    await withAgent(
      async ({ session }) => {
        await send(session, CMD.enter, { coach: true });
        for (let r = 0; r < 4; r++) {
          let view = await send(session, CMD.deal, { bet: 10 });
          let flip = false;
          while (view.phase === "insurance" || view.phase === "playerTurn") {
            flip = !flip;
            const toggledView = await send(session, CMD.coach, {
              enabled: flip,
            });
            if (!flip) expect(toggledView.coach).toBeNull();
            if (flip) await send(session, CMD.reveal);
            if (view.phase === "insurance")
              view = await send(session, CMD.insurance, { take: false });
            else {
              const hand = view.hands[view.activeHand];
              view = await send(session, CMD.action, {
                action: hand && hand.total < 17 ? "hit" : "stand",
              });
            }
          }
          await send(session, CMD.coach, { enabled: true });
          toggled.push(
            JSON.stringify([
              view.hands.map((h) => h.cards.map((c) => c.code)),
              view.dealer.cards.map((c) => c.code),
              view.bankroll,
            ]),
          );
        }
      },
      { seed: "same" },
    );
    expect(toggled).toEqual(plain);
  });
});

describe("durability", () => {
  test("a resumed session continues the same game from the log alone", async () => {
    await withAgent(async ({ client, session, agent }) => {
      await send(session, CMD.enter, { coach: true });
      await playRound(session);
      await playRound(session);
      const before = latestView(session.log);
      const log = [...session.log];
      session.dispose();
      agent.dropSessionState(session.id);
      const resumed = await client.resumeSession(session.id, log);
      await resumed.connect();
      try {
        // The fold of the log matches what the scene last saw.
        const folded = createSession();
        for (const e of log) if (e.sequence !== undefined) foldEvent(folded, e);
        expect(folded.table.game?.bankroll).toBe(before.bankroll);
        expect(folded.table.seq).toBe(before.seq);
        const view = await playRound(resumed);
        expect(view.round).toBe(before.round + 1);
        expect(view.coach?.progress.skipped).toBe(2); // rounds 1 and 2 were dealt past
      } finally {
        resumed.dispose();
      }
    });
  });

  test("a declined scene is removed; the next message reopens the table with the same game", async () => {
    await withAgent(async ({ session }) => {
      await send(session, CMD.enter);
      const view = await playRound(session);
      const first = currentScene(session.log);
      if (!first) throw new Error("no scene");
      await session.rejectScene(first);
      await waitFor(() => currentScene(session.log) === undefined, "removal");
      await session.promptAndWait("let's play again");
      const second = currentScene(session.log);
      expect(second).toBeDefined();
      expect(second).not.toBe(first);
      expect(latestView(session.log).bankroll).toBe(view.bankroll);
    });
  });

  test("new game: back to the intro, fresh chips, coach progress kept", async () => {
    await withAgent(async ({ session }) => {
      await send(session, CMD.enter, { coach: true });
      const played = await playRound(session);
      await send(session, CMD.check, {
        id: played.coach?.check?.id ?? null,
        answer: 0,
      });
      const view = await send(session, CMD.newGame);
      expect(view.phase).toBe("intro");
      expect(view.gameId).not.toBe(played.gameId);
      expect(view.bankroll).toBe(1000);
      expect(view.coach?.progress.checks).toBe(1);
    });
  });
});

describe("banter", () => {
  test("arrives between turns as idle bj.say; a line with an invented number is dropped", async () => {
    const asked: ChatMessage[][] = [];
    let lie = false;
    const complete: Complete = async (messages) => {
      asked.push(messages);
      return lie
        ? JSON.stringify({
            line: "You'll win 77 hands tonight.",
            emotion: "smug",
            gesture: "wink",
          })
        : JSON.stringify({
            line: "Look at you, high roller.",
            emotion: "impressed",
            gesture: "lean",
          });
    };
    await withAgent(
      async ({ session }) => {
        await send(session, CMD.enter);
        // A big bet is a notable moment.
        await send(session, CMD.deal, { bet: 100 });
        await waitFor(
          () =>
            session.log.some(
              (e) =>
                e.payload.type === "custom" && e.payload.name === EVENT_SAY,
            ),
          "banter",
        );
        const say = session.log.find(
          (e) => e.payload.type === "custom" && e.payload.name === EVENT_SAY,
        );
        const data =
          say?.payload.type === "custom"
            ? readSayEvent(say.payload.data)
            : undefined;
        expect(data?.text).toBe("Look at you, high roller.");
        expect(data?.channel).toBe("banter");
        expect(say?.payload.type === "custom" && !say.commandId).toBe(true);
        // The model got only public facts: no seed, no hole card.
        const facts = asked[0]?.[1]?.content ?? "";
        expect(facts).not.toContain("seed");
        lie = true;
        const sayCount = () =>
          session.log.filter(
            (e) => e.payload.type === "custom" && e.payload.name === EVENT_SAY,
          ).length;
        let view = latestView(session.log);
        while (view.phase === "playerTurn" || view.phase === "insurance")
          view = await send(
            session,
            view.phase === "insurance" ? CMD.insurance : CMD.action,
            view.phase === "insurance" ? { take: false } : { action: "stand" },
          );
        await send(session, CMD.deal, { bet: 200 });
        await new Promise((r) => setTimeout(r, 100));
        expect(asked.length).toBeGreaterThanOrEqual(2);
        expect(sayCount()).toBe(1);
      },
      { complete },
    );
  });
});
