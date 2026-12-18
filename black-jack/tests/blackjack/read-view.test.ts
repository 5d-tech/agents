// The scene's readers against real agent output: every view the agent sends
// over a few hundred played rounds, with the coach and the teacher on, reads
// back to the same JSON. A reader that drops or rejects a field fails here.

import { describe, expect, test } from "bun:test";
import { parseLines } from "../../src/dealer/lines.ts";
import {
  readSayEvent,
  readTableView,
  readTeachEvent,
} from "../../src/games/blackjack/contract/read-view.ts";
import {
  TEACH_CMD,
  type TeachOp,
} from "../../src/games/blackjack/contract/teach.ts";
import {
  CMD,
  type SayEvent,
  type TableView,
} from "../../src/games/blackjack/contract/view.ts";
import { DEFAULT_RULES } from "../../src/games/blackjack/engine/rules.ts";
import {
  createTable,
  reduce,
  startGame,
} from "../../src/games/blackjack/table.ts";
import {
  applyTeachOp,
  teachView,
} from "../../src/games/blackjack/teacher/state.ts";
import { tableView } from "../../src/games/blackjack/view.ts";
import { readRecord, toJson } from "../../src/shared/json.ts";

const lines = parseLines(
  "## welcome {emotion=playful gesture=flourish}\n- Welcome, darling.\n## refused\n- Not now.\n",
);

/** Plays `rounds` rounds and returns every view the agent would send. */
function playedViews(seed: string, rounds: number, teach: boolean) {
  const table = createTable();
  startGame(table, `g-${seed}`, seed, DEFAULT_RULES, lines);
  const views: TableView[] = [];
  const send = (name: string, data: Parameters<typeof reduce>[2] = {}) => {
    const applied = reduce(table, name, data, lines);
    views.push(tableView(table, applied.cues, applied.refused));
  };
  send(CMD.enter, { coach: true });
  if (teach) {
    applyTeachOp(table.teach, { type: "activate" }, table.game);
    send(TEACH_CMD.aids, {
      tags: true,
      round: true,
      running: true,
      true: true,
    });
  }
  for (let round = 0; round < rounds; round++) {
    const game = table.game;
    if (!game || game.phase === "gameOver") break;
    send(CMD.deal, { bet: 10 });
    for (let guard = 0; guard < 10; guard++) {
      const phase = table.game?.phase;
      if (phase === "insurance") send(CMD.insurance, { take: round % 2 === 0 });
      else if (phase === "playerTurn")
        send(CMD.action, { action: guard % 3 === 0 ? "hit" : "stand" });
      else break;
    }
    if (round % 7 === 0) send(CMD.reveal);
  }
  send(CMD.action, { action: "fly" });
  return views;
}

describe("scene readers", () => {
  test("every bj.state reads back to the JSON the agent sent", () => {
    const views = [
      ...playedViews("read-a", 120, false),
      ...playedViews("read-b", 120, true),
    ];
    expect(views.some((v) => v.coach?.counts)).toBe(true);
    expect(views.some((v) => v.teach?.counts)).toBe(true);
    expect(views.some((v) => v.refused)).toBe(true);
    for (const view of views) {
      const sent = toJson(view);
      expect(toJson(readTableView(sent) ?? null)).toEqual(sent);
    }
  }, 30_000);

  test("bj.teach events read back, op and layer", () => {
    const table = createTable();
    startGame(table, "g-teach", "read-teach", DEFAULT_RULES);
    reduce(table, CMD.enter, { coach: true });
    const ops: TeachOp[] = [
      { type: "activate" },
      { type: "thinking", on: true },
      {
        type: "mark",
        id: "m1",
        targets: ["dealer"],
        style: "glow",
        tone: "info",
        label: "Watch",
        until: "nextRound",
      },
      {
        type: "board",
        id: "b1",
        template: "steps",
        title: "Count",
        steps: ["Tag", "Add"],
        until: "dismissed",
      },
      {
        type: "ask",
        id: "a1",
        kind: "number",
        prompt: "What's the count?",
        expect: "count.running",
      },
      { type: "pace", mode: "hold", reason: "Look" },
      { type: "sheet", unlock: ["running"], open: "running" },
      { type: "focus", text: "Keep the count" },
      { type: "track", items: ["running"] },
      { type: "reply", id: "r1", text: "Nice." },
      { type: "clear", scope: "marks" },
    ];
    for (const [seq, op] of ops.entries()) {
      applyTeachOp(table.teach, op, table.game);
      const view = teachView(table.teach, table.game);
      if (!view) throw new Error("the teacher should be active");
      const sent = toJson({ seq, op, view });
      expect(toJson(readTeachEvent(sent) ?? null)).toEqual(sent);
    }
    reduce(table, TEACH_CMD.answer, { id: "a1", answer: 3 });
    const view = teachView(table.teach, table.game);
    const sent = toJson({ seq: 99, op: { type: "stopped" }, view });
    expect(readTeachEvent(sent)).toBeUndefined();
  });

  test("bj.say reads back; a malformed one is dropped", () => {
    const say: SayEvent = {
      gameId: "g",
      round: 3,
      seq: 7,
      id: "s1",
      text: "Bold.",
      emotion: "smug",
      gesture: "wink",
      channel: "banter",
    };
    expect(readSayEvent(toJson(say))).toEqual(say);
    expect(
      readSayEvent({ ...readRecord(toJson(say)), emotion: "furious" }),
    ).toBeUndefined();
    expect(readTableView({ v: 2 })).toBeUndefined();
  });
});
