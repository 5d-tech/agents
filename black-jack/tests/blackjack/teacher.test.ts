// The teaching layer without a model: bindings, the checks on every teacher
// tool call, the state the ops build, lifetimes, holds, and grading.

import { describe, expect, test } from "bun:test";
import {
  TEACH_CMD,
  type TeachOp,
} from "../../src/games/blackjack/contract/teach.ts";
import { CMD } from "../../src/games/blackjack/contract/view.ts";
import { hiLoTag } from "../../src/games/blackjack/engine/cards.ts";
import { DEFAULT_RULES } from "../../src/games/blackjack/engine/rules.ts";
import {
  createTable,
  reduce,
  startGame,
} from "../../src/games/blackjack/table.ts";
import { resolveText } from "../../src/games/blackjack/teacher/bindings.ts";
import { coreSheet } from "../../src/games/blackjack/teacher/sheet.ts";
import {
  applyTeachOp,
  createTeach,
} from "../../src/games/blackjack/teacher/state.ts";
import {
  runTool,
  type ToolContext,
} from "../../src/games/blackjack/teacher/tools.ts";
import { tableView } from "../../src/games/blackjack/view.ts";
import { card, deal, run, stacked, stand } from "./helpers.ts";

function settled() {
  // Player 5 and 6, dealer 9 and K (stands on 19): tags +1, 0, +1, −1 => +1
  return run(stacked(["5S", "9H", "6D", "KC"]), deal(10), stand).state;
}

function ctx(overrides: Partial<ToolContext> = {}): ToolContext {
  let n = 0;
  return {
    game: settled(),
    teach: { ...createTeach(), active: true },
    allowedNumbers: new Set([0, 1, 2, 21, 7, 8, 9, 10]),
    newId: (p) => `${p}${++n}`,
    ...overrides,
  };
}

/** A table with the teacher switched on, sitting at the betting phase. */
function teachingTable() {
  const table = createTable();
  startGame(table, "g-test", "seed-for-teach", DEFAULT_RULES);
  reduce(table, CMD.enter, { coach: true });
  applyTeachOp(table.teach, { type: "activate" }, table.game);
  return table;
}

describe("bindings", () => {
  test("fill live numbers from the engine, as digits on screen and words aloud", () => {
    const game = settled();
    expect(game.count.roundNet).toBe(1);
    expect(
      resolveText(
        "Net {{round.net}}, running {{count.running}}",
        game,
        "digits",
      ),
    ).toEqual({ text: "Net +1, running +1" });
    expect(resolveText("That round was {{round.net}}", game, "words")).toEqual({
      text: "That round was plus one",
    });
    expect(resolveText("{{nope}}", game, "digits")).toHaveProperty("errors");
  });
});

describe("teacher tool checks", () => {
  test("a typed count is refused; a binding is accepted", () => {
    const typed = runTool(
      "say",
      JSON.stringify({ text: "The count is +3 now." }),
      ctx(),
    );
    expect(typed.kind).toBe("error");
    const bound = runTool(
      "say",
      JSON.stringify({ text: "The count is {{count.running}} now." }),
      ctx(),
    );
    expect(bound.kind).toBe("op");
  });

  test("numbers that aren't facts are refused (no invented statistics)", () => {
    const r = runTool(
      "board",
      JSON.stringify({
        template: "concept",
        title: "Why",
        body: "Each true count is worth 0.5% to you.",
      }),
      ctx(),
    );
    expect(r.kind).toBe("error");
    if (r.kind === "error") expect(r.errors.join(" ")).toContain("0.5");
  });

  test("the count can't be revealed while the learner is answering a question about it", () => {
    const teach = {
      ...createTeach(),
      active: true,
      ask: {
        id: "a1",
        kind: "number" as const,
        prompt: "Running count?",
        expected: 1,
      },
    };
    const r = runTool(
      "say",
      JSON.stringify({ text: "Hint: it's {{count.running}}" }),
      ctx({ teach }),
    );
    expect(r.kind).toBe("error");
  });

  test("marks must point at real things on the table", () => {
    const game = settled();
    const id = game.hands[0]?.ids[0] ?? "";
    expect(
      runTool(
        "mark",
        JSON.stringify({ targets: [`card:${id}`, "dealer"] }),
        ctx({ game }),
      ).kind,
    ).toBe("op");
    expect(
      runTool("mark", JSON.stringify({ targets: ["card:nope"] }), ctx({ game }))
        .kind,
    ).toBe("error");
  });

  test("a choice ask needs a valid right answer; a number ask takes a binding", () => {
    expect(
      runTool(
        "ask",
        JSON.stringify({
          kind: "choice",
          prompt: "A ten is…",
          options: ["+1", "0", "−1"],
          expect: 2,
        }),
        ctx(),
      ).kind,
    ).toBe("op");
    expect(
      runTool(
        "ask",
        JSON.stringify({
          kind: "choice",
          prompt: "A ten is…",
          options: ["+1", "0"],
          expect: 5,
        }),
        ctx(),
      ).kind,
    ).toBe("error");
    expect(
      runTool(
        "ask",
        JSON.stringify({
          kind: "number",
          prompt: "Net of that round?",
          expect: "round.net",
        }),
        ctx(),
      ).kind,
    ).toBe("op");
  });

  test("malformed arguments come back as errors, never throws", () => {
    expect(runTool("say", "{not json", ctx()).kind).toBe("error");
    expect(runTool("frobnicate", "{}", ctx()).kind).toBe("error");
  });
});

describe("teaching state", () => {
  test("an ask is graded by the engine; the answer never reaches the scene", () => {
    const table = teachingTable();
    reduce(table, CMD.deal, { bet: 10 });
    while (
      table.game?.phase === "playerTurn" ||
      table.game?.phase === "insurance"
    )
      reduce(
        table,
        table.game.phase === "insurance" ? CMD.insurance : CMD.action,
        table.game.phase === "insurance"
          ? { take: false }
          : { action: "stand" },
      );
    const op: TeachOp = {
      type: "ask",
      id: "a1",
      kind: "number",
      prompt: "Net of that round?",
      expect: "round.net",
    };
    applyTeachOp(table.teach, op, table.game);
    const view = tableView(table);
    expect(view.teach?.ask?.id).toBe("a1");
    expect(JSON.stringify(view.teach)).not.toContain("expected");
    expect(view.teach?.counts).toBeUndefined();
    const net = table.game?.count.roundNet ?? 0;
    const applied = reduce(table, TEACH_CMD.answer, {
      id: "a1",
      answer: net + 1,
    });
    expect(applied.teach?.[0]).toMatchObject({
      kind: "answered",
      outcome: { correct: false, expected: net },
    });
    expect(tableView(table).teach?.lastAnswer).toMatchObject({
      correct: false,
      expected: net,
    });
  });

  test("a hold stops deals and plays until the learner continues", () => {
    const table = teachingTable();
    applyTeachOp(
      table.teach,
      { type: "pace", mode: "hold", reason: "Look at this" },
      table.game,
    );
    expect(reduce(table, CMD.deal, { bet: 10 }).refused?.reason).toBe(
      "teacher-hold",
    );
    expect(reduce(table, TEACH_CMD.continue, {}).teach?.[0]?.kind).toBe(
      "continued",
    );
    expect(reduce(table, CMD.deal, { bet: 10 }).refused).toBeUndefined();
  });

  test("lifetimes: round marks go at the next deal, dismissed boards stay until Got it", () => {
    const table = teachingTable();
    applyTeachOp(
      table.teach,
      {
        type: "mark",
        id: "m1",
        targets: ["dealer"],
        style: "glow",
        tone: "info",
        until: "nextRound",
      },
      table.game,
    );
    applyTeachOp(
      table.teach,
      {
        type: "board",
        id: "b1",
        template: "concept",
        title: "Tags",
        body: "Low +1, high −1.",
        until: "dismissed",
      },
      table.game,
    );
    reduce(table, CMD.deal, { bet: 10 });
    expect(table.teach.marks).toHaveLength(0);
    expect(table.teach.board?.id).toBe("b1");
    expect(
      reduce(table, TEACH_CMD.signal, { id: "b1", signal: "gotit" }).teach?.[0],
    ).toMatchObject({ kind: "signal", signal: "gotit" });
    expect(table.teach.board).toBeNull();
  });

  test("while the teacher runs, the scripted coach is silent and shows nothing", () => {
    const table = teachingTable();
    const applied = reduce(table, CMD.deal, { bet: 10 });
    expect(applied.cues).toEqual([]); // no library: no cues at all, but also:
    const view = tableView(table);
    expect(view.coach).toBeNull();
    expect(view.teach).not.toBeNull();
    // Tags show only when the teacher turns them on.
    expect(JSON.stringify(view.hands)).not.toContain('"tag"');
    applyTeachOp(table.teach, { type: "aids", tags: true }, table.game);
    expect(JSON.stringify(tableView(table).hands)).toContain('"tag"');
  });

  test("switching teaching off clears the table but keeps the conversation", () => {
    const table = teachingTable();
    reduce(table, TEACH_CMD.ask, { text: "what's a soft hand?" });
    applyTeachOp(
      table.teach,
      {
        type: "board",
        id: "b1",
        template: "concept",
        title: "Soft",
        body: "An ace counted as eleven.",
        until: "dismissed",
      },
      table.game,
    );
    reduce(table, CMD.coach, { enabled: false });
    expect(table.teach.active).toBe(false);
    expect(table.teach.board).toBeNull();
    expect(table.teach.chat).toHaveLength(1);
    expect(tableView(table).teach).toBeNull();
  });
});

describe("the learner's own choices", () => {
  test("a count the learner hides stays hidden: the teacher can't switch it back", () => {
    const table = teachingTable();
    applyTeachOp(
      table.teach,
      { type: "aids", running: true, round: true },
      table.game,
    );
    const applied = reduce(table, TEACH_CMD.aids, { running: false });
    const trigger = applied.teach?.[0];
    expect(trigger).toMatchObject({ kind: "aids" });
    expect(trigger?.kind === "aids" ? trigger.summary : "").toContain(
      "hid the running count",
    );
    expect(tableView(table).teach?.counts).toEqual({
      roundNet: table.game?.count.roundNet,
    });
    // The tool refuses; even a forced op leaves the learner's choice alone.
    const refused = runTool(
      "aids",
      JSON.stringify({ running: true }),
      ctx({ game: table.game, teach: table.teach }),
    );
    expect(refused.kind).toBe("error");
    applyTeachOp(table.teach, { type: "aids", running: true }, table.game);
    expect(table.teach.aids.running).toBe(false);
  });

  test("cheat sheets: basics and tags from the start, the rest unlocked by the teacher", () => {
    const table = teachingTable();
    expect(tableView(table).teach?.sheets.unlocked).toEqual(["basics", "tags"]);
    const op = runTool(
      "sheet",
      JSON.stringify({ unlock: ["true"], open: "true" }),
      ctx({ game: table.game, teach: table.teach }),
    );
    expect(op.kind).toBe("op");
    if (op.kind === "op") applyTeachOp(table.teach, op.op, table.game);
    expect(tableView(table).teach?.sheets).toMatchObject({
      unlocked: ["basics", "tags", "true"],
      open: "true",
      openSeq: 1,
    });
    expect(
      runTool("sheet", JSON.stringify({ unlock: ["secrets"] }), ctx()).kind,
    ).toBe("error");
  });
});

describe("hand history", () => {
  /** Plays rounds (stand on 17+) until `rounds` have settled. */
  function play(table: ReturnType<typeof createTable>, rounds: number) {
    for (let r = 0; r < rounds; r++) {
      reduce(table, CMD.deal, { bet: 10 });
      for (
        let i = 0;
        i < 20 &&
        (table.game?.phase === "playerTurn" ||
          table.game?.phase === "insurance");
        i++
      ) {
        if (table.game.phase === "insurance")
          reduce(table, CMD.insurance, { take: false });
        else {
          reduce(table, CMD.action, { action: "stand" });
        }
      }
    }
  }

  test("every settled round is kept, with counts that chain from one round to the next", () => {
    const table = teachingTable();
    play(table, 6);
    const history = tableView(table).history;
    expect(history).toHaveLength(6);
    expect(history.map((r) => r.round)).toEqual([1, 2, 3, 4, 5, 6]);
    for (let i = 0; i < history.length; i++) {
      const r = history[i];
      expect(r?.count).toBeDefined();
      expect((r?.count?.before ?? 0) + (r?.count?.net ?? 0)).toBe(
        r?.count?.after ?? Number.NaN,
      );
      const prev = history[i - 1];
      if (prev && !r?.newShoe) expect(r?.count?.before).toBe(prev.count?.after);
      // The round's net is the sum of the tags of its cards.
      const cards = [
        ...(r?.hands.flatMap((h) => h.cards) ?? []),
        ...(r?.dealer.cards ?? []),
      ];
      expect(cards.reduce((t, c) => t + hiLoTag(card(c)), 0)).toBe(
        r?.count?.net ?? Number.NaN,
      );
    }
    expect(history[0]?.newShoe).toBe(true);
  });

  test("plain mode keeps the hands but carries no counts; the newest round's count hides while a question waits", () => {
    const plain = createTable();
    startGame(plain, "g-plain", "seed-for-teach", DEFAULT_RULES);
    reduce(plain, CMD.enter, { coach: false });
    play(plain, 2);
    const view = tableView(plain);
    expect(view.history).toHaveLength(2);
    expect(view.history.every((r) => r.count === undefined)).toBe(true);

    const table = teachingTable();
    play(table, 2);
    applyTeachOp(
      table.teach,
      {
        type: "ask",
        id: "a1",
        kind: "number",
        prompt: "Running count?",
        expect: "count.running",
      },
      table.game,
    );
    const asking = tableView(table).history;
    expect(asking[0]?.count).toBeDefined();
    expect(asking[1]?.count).toBeUndefined();
  });

  test("a new game starts a fresh history", () => {
    const table = teachingTable();
    play(table, 2);
    startGame(table, "g-next", "another-seed", DEFAULT_RULES);
    expect(tableView(table).history).toHaveLength(0);
  });
});

describe("the lesson's next step", () => {
  test("focus sets the goal and the next step; the next step clears on the deal", () => {
    const table = teachingTable();
    const r = runTool(
      "focus",
      JSON.stringify({
        goal: "Learn the tags",
        next: "Deal a hand and watch the tags",
      }),
      ctx({ game: table.game, teach: table.teach }),
    );
    expect(r.kind).toBe("ops");
    if (r.kind === "ops")
      for (const op of r.ops) applyTeachOp(table.teach, op, table.game);
    expect(tableView(table).teach).toMatchObject({
      focus: "Learn the tags",
      next: "Deal a hand and watch the tags",
    });
    reduce(table, CMD.deal, { bet: 10 });
    expect(tableView(table).teach).toMatchObject({
      focus: "Learn the tags",
      next: null,
    });
  });
});

describe("keeping things in your head", () => {
  test("she can't ask for the running count until she has asked the learner to track it", () => {
    const table = teachingTable();
    const ask = JSON.stringify({
      kind: "number",
      prompt: "What's the running count?",
      expect: "count.running",
    });
    const refused = runTool(
      "ask",
      ask,
      ctx({ game: table.game, teach: table.teach }),
    );
    expect(refused.kind).toBe("error");
    if (refused.kind === "error")
      expect(refused.errors.join(" ")).toContain("call track");
    const track = runTool(
      "track",
      JSON.stringify({ items: ["running"] }),
      ctx({ game: table.game, teach: table.teach }),
    );
    expect(track.kind).toBe("op");
    if (track.kind === "op") applyTeachOp(table.teach, track.op, table.game);
    expect(tableView(table).teach?.track).toEqual(["running"]);
    expect(
      runTool("ask", ask, ctx({ game: table.game, teach: table.teach })).kind,
    ).toBe("op");
    // The round's own count is on the table, so it needs no tracking.
    expect(
      runTool(
        "ask",
        JSON.stringify({
          kind: "number",
          prompt: "Net of that round?",
          expect: "round.net",
        }),
        ctx({ game: table.game, teach: table.teach }),
      ).kind,
    ).toBe("op");
  });

  test("tracking ends with an empty list, and when teaching is switched off", () => {
    const table = teachingTable();
    applyTeachOp(
      table.teach,
      { type: "track", items: ["running", "true"] },
      table.game,
    );
    applyTeachOp(table.teach, { type: "track", items: [] }, table.game);
    expect(table.teach.track).toEqual([]);
    applyTeachOp(
      table.teach,
      { type: "track", items: ["running"] },
      table.game,
    );
    reduce(table, CMD.coach, { enabled: false });
    expect(table.teach.track).toEqual([]);
  });

  test("the core sheet carries the glossary, so terms are always defined the same way", () => {
    const sheet = coreSheet(DEFAULT_RULES);
    expect(sheet).toContain("**Hi-Lo**: The most common card-counting system.");
    expect(sheet).toContain("**running count**:");
  });
});

describe("core sheet", () => {
  test("states this table's conventions, generated from the engine", () => {
    const sheet = coreSheet(DEFAULT_RULES);
    expect(sheet).toContain("2, 3, 4, 5, 6: +1");
    expect(sheet).toContain("7, 8, 9: 0");
    expect(sheet).toContain("10, J, Q, K, A: −1");
    expect(sheet).toContain("rounded toward zero");
    expect(sheet).toContain("16 vs 10: stand at 0+");
  });
});
