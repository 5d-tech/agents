// The casino over HTTP with the real SDK client: the floor at the opening,
// switching tables, a baccarat coup, leaving a table and coming back to the
// same game, the log fold rebuilding every table, and the chat context
// holding only the table the player sits at.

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
import {
  CASINO_STATE,
  type CasinoState,
  readCasinoInit,
  readCasinoState,
  SWITCH_COMMAND,
} from "../../src/casino/contract.ts";
import { boundTable } from "../../src/casino/tables.ts";
import {
  BACCARAT_CMD,
  BACCARAT_STATE,
  type BaccaratView,
} from "../../src/games/baccarat/contract.ts";
import { readBaccaratView } from "../../src/games/baccarat/read-view.ts";
import { CMD } from "../../src/games/blackjack/contract/view.ts";
import {
  HOLDEM_CMD,
  HOLDEM_STATE,
  type HoldemView,
} from "../../src/games/holdem/contract.ts";
import { readHoldemView } from "../../src/games/holdem/read-view.ts";
import type { JsonRecord } from "../../src/shared/json.ts";

const prompts = loadPrompts();
const scene = inlineScene({ "index.html": { text: "<p>casino</p>" } });

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

function sceneId(log: readonly AgentEvent[]): string {
  const install = log.find((e) => e.payload.type === "setScene");
  if (install?.payload.type !== "setScene") throw new Error("no scene");
  return install.payload.sceneId;
}

/** The newest agent output named `name`. */
function latest(
  log: readonly AgentEvent[],
  name: string,
): JsonValue | undefined {
  for (const event of [...log].reverse()) {
    const p = event.payload;
    if (p.type === "custom" && p.name === name && !event.commandId)
      return p.data;
  }
  return undefined;
}

/** The newest baccarat view, read as the scene reads it. */
function baccaratView(log: readonly AgentEvent[]): BaccaratView {
  const view = readBaccaratView(latest(log, BACCARAT_STATE));
  if (!view) throw new Error("no baccarat state the scene can read");
  return view;
}

/** The newest hold'em view, read as the scene reads it. */
function holdemView(log: readonly AgentEvent[]): HoldemView {
  const view = readHoldemView(latest(log, HOLDEM_STATE));
  if (!view) throw new Error("no hold'em state the scene can read");
  return view;
}

function casino(log: readonly AgentEvent[]): CasinoState {
  const state = readCasinoState(latest(log, CASINO_STATE));
  if (!state) throw new Error("no casino state");
  return state;
}

async function command(
  session: AgentSession,
  name: string,
  data: JsonRecord = {},
): Promise<void> {
  const turnId = crypto.randomUUID();
  await session.custom(sceneId(session.log), name, data, { turnId });
  await waitFor(
    () =>
      session.log.some(
        (e) => e.payload.type === "turnEnd" && e.payload.turnId === turnId,
      ),
    `turn ${name}`,
  );
}

async function chat(session: AgentSession, text: string): Promise<void> {
  await session.promptAndWait(text);
}

async function withAgent(
  run: (session: AgentSession) => Promise<void>,
  complete?: Complete,
): Promise<void> {
  let n = 0;
  const agent = createAgentServer(
    blackjackAgent({
      prompts,
      scene,
      complete,
      newSeed: () => `casino-${n++}`.padEnd(12, "0"),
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
    "opening",
  );
  try {
    await run(session);
  } finally {
    session.dispose();
    await server.stop(true);
  }
}

describe("the floor", () => {
  test("the opening shows the floor with every table, none started but blackjack's intro", async () => {
    await withAgent(async (session) => {
      const install = session.log.find((e) => e.payload.type === "setScene");
      if (install?.payload.type !== "setScene") throw new Error("no scene");
      const init = readCasinoInit(install.payload.initialState);
      expect(init?.casino.current).toBeNull();
      expect(init?.casino.tables.map((t) => t.id)).toEqual([
        "blackjack",
        "holdem",
        "baccarat",
      ]);
      expect(init?.views.baccarat).toBeNull();
      expect(init?.views.blackjack).not.toBeNull();
    });
  });
});

describe("baccarat", () => {
  test("first visit starts a seeded game; a coup settles; bad bets are refused", async () => {
    await withAgent(async (session) => {
      await command(session, SWITCH_COMMAND, { game: "baccarat" });
      expect(casino(session.log).current).toBe("baccarat");
      const notices = session.log.filter(
        (e) =>
          e.payload.type === "notice" && e.payload.kind === "baccarat.game",
      );
      expect(notices.length).toBe(1);
      const opened = baccaratView(session.log);
      expect(opened.bankroll).toBe(1000);
      expect(opened.cues.some((c) => c.k === "shuffle")).toBe(true);
      expect(JSON.stringify(opened)).not.toContain("casino-0");

      await command(session, BACCARAT_CMD.deal, {
        bets: { banker: 50, tie: 10 },
      });
      const dealt = baccaratView(session.log);
      expect(dealt.round).toBe(1);
      expect(dealt.coup?.player.cards.length).toBeGreaterThanOrEqual(2);
      expect(dealt.bankroll).toBeCloseTo(1000 + (dealt.coup?.net ?? 0), 6);
      expect(dealt.cues.filter((c) => c.k === "deal").length).toBe(
        (dealt.coup?.player.cards.length ?? 0) +
          (dealt.coup?.banker.cards.length ?? 0),
      );

      await command(session, BACCARAT_CMD.deal, { bets: { player: 5 } });
      const refused = baccaratView(session.log);
      expect(refused.refused?.reason).toBe("bet-range");
      expect(refused.round).toBe(1);
    });
  });

  test("leaving for blackjack and coming back keeps the same baccarat game", async () => {
    await withAgent(async (session) => {
      await command(session, SWITCH_COMMAND, { game: "baccarat" });
      await command(session, BACCARAT_CMD.deal, { bets: { player: 20 } });
      const before = baccaratView(session.log);
      await command(session, SWITCH_COMMAND, { game: "blackjack" });
      await command(session, CMD.enter);
      await command(session, CMD.deal, { bet: 10 });
      await command(session, SWITCH_COMMAND, { game: null });
      expect(casino(session.log).current).toBeNull();
      await command(session, SWITCH_COMMAND, { game: "baccarat" });
      const notices = session.log.filter(
        (e) =>
          e.payload.type === "notice" && e.payload.kind === "baccarat.game",
      );
      expect(notices.length).toBe(1);
      await command(session, BACCARAT_CMD.deal, { bets: { player: 20 } });
      const after = baccaratView(session.log);
      expect(after.gameId).toBe(before.gameId);
      expect(after.round).toBe(2);

      // The log alone rebuilds every table and the seat.
      const folded = createSession();
      for (const event of session.log)
        if (event.sequence !== undefined) foldEvent(folded, event);
      expect(folded.current).toBe("baccarat");
      const table = boundTable(folded.tables, "baccarat");
      const rebuilt = readBaccaratView(table?.view());
      expect(rebuilt?.bankroll).toBe(after.bankroll);
      expect(rebuilt?.round).toBe(2);
      expect(rebuilt?.coup).toEqual(after.coup);
      expect(folded.table.game?.round).toBe(1);
    });
  });
});

describe("the model's context", () => {
  test("at baccarat it holds baccarat's rules and facts, and no blackjack chat", async () => {
    const calls: ChatMessage[][] = [];
    const complete: Complete = async (messages) => {
      calls.push(messages);
      return "Sure.";
    };
    await withAgent(async (session) => {
      await command(session, SWITCH_COMMAND, { game: "blackjack" });
      await chat(session, "BLACKJACK-QUESTION about doubling");
      await command(session, SWITCH_COMMAND, { game: "baccarat" });
      await command(session, BACCARAT_CMD.deal, { bets: { banker: 10 } });
      await chat(session, "When does the banker draw?");
      const last = calls[calls.length - 1] ?? [];
      const system = last[0]?.content ?? "";
      expect(system).toContain("Punto Banco");
      expect(system).toContain(
        "Banker 3: draws when the Player's third card is 0, 1, 2, 3, 4, 5, 6, 7, 9",
      );
      expect(system).not.toContain("Hi-Lo");
      const all = last.map((m) => m.content).join("\n");
      expect(all).not.toContain("BLACKJACK-QUESTION");
      expect(all).toContain('"table":"baccarat"');
      expect(all).toContain("Blackjack:");
    }, complete);
  });

  test("on the floor it lists the tables", async () => {
    const calls: ChatMessage[][] = [];
    const complete: Complete = async (messages) => {
      calls.push(messages);
      return "Pick one.";
    };
    await withAgent(async (session) => {
      await chat(session, "What can I play?");
      const all = (calls[0] ?? []).map((m) => m.content).join("\n");
      expect(all).toContain("Baccarat: not started.");
      expect(all).toContain("choosing a table");
    }, complete);
  });
});

describe("texas hold'em", () => {
  test("hands play to the player's turn; opponents' cards stay hidden until a showdown; the log rebuilds it", async () => {
    await withAgent(async (session) => {
      await command(session, SWITCH_COMMAND, { game: "holdem" });
      const opened = holdemView(session.log);
      expect(opened.phase).toBe("waiting");
      expect(opened.seats.length).toBe(6);
      let hands = 0;
      for (let guard = 0; guard < 80 && hands < 6; guard++) {
        const view = holdemView(session.log);
        if (view.phase === "gameOver") break;
        if (view.phase === "waiting") {
          await command(session, HOLDEM_CMD.deal);
          hands += 1;
          continue;
        }
        expect(view.toAct).toBe(0);
        const can = view.you.legal;
        if (!can) throw new Error("the player's turn without options");
        // Hidden cards: an opponent's code is shown only at a showdown.
        for (const seat of view.seats.slice(1))
          for (const card of seat.cards) expect(card.code).toBeNull();
        await command(session, HOLDEM_CMD.act, {
          action: can.check ? "check" : "call",
        });
      }
      expect(hands).toBeGreaterThan(2);
      const after = holdemView(session.log);
      const showdownSeen = session.log.some((e) => {
        const p = e.payload;
        if (p.type !== "custom" || p.name !== HOLDEM_STATE) return false;
        const v = readHoldemView(p.data);
        return !!v?.result && !v.result.uncontested;
      });
      expect(showdownSeen).toBe(true);

      // A refused action changes nothing.
      const before = holdemView(session.log);
      await command(session, HOLDEM_CMD.act, { action: "raise", to: 3 });
      const refused = holdemView(session.log);
      expect(refused.refused).toBeDefined();
      expect(refused.seq).toBe(before.seq);

      const folded = createSession();
      for (const event of session.log)
        if (event.sequence !== undefined) foldEvent(folded, event);
      const rebuilt = readHoldemView(
        boundTable(folded.tables, "holdem").view(),
      );
      expect(rebuilt?.seats.map((s) => s.stack)).toEqual(
        after.seats.map((s) => s.stack),
      );
      expect(rebuilt?.handNumber).toBe(after.handNumber);
      expect(rebuilt?.board).toEqual(after.board);
    });
  });

  test("the model's context at hold'em holds its rules and only public cards", async () => {
    const calls: ChatMessage[][] = [];
    const complete: Complete = async (messages) => {
      calls.push(messages);
      return "Your call.";
    };
    await withAgent(async (session) => {
      await command(session, SWITCH_COMMAND, { game: "holdem" });
      await command(session, HOLDEM_CMD.deal);
      const view = holdemView(session.log);
      await chat(session, "What should I do here?");
      const all = (calls[calls.length - 1] ?? [])
        .map((m) => m.content)
        .join("\n");
      expect(all).toContain("No-limit Texas Hold'em ring game");
      expect(all).toContain("does not reopen the betting");
      expect(all).toContain('"table":"holdem"');
      expect(all).not.toContain("Punto Banco");
      // The engine's full state never reaches the model: no opponent's cards.
      const folded = createSession();
      for (const event of session.log)
        if (event.sequence !== undefined) foldEvent(folded, event);
      const hand = folded.tables.holdem.game?.hand;
      if (view.phase === "playing" && hand) {
        for (const seat of hand.seats.slice(1))
          for (const code of seat.cards) expect(all).not.toContain(`"${code}"`);
      }
    }, complete);
  });
});
