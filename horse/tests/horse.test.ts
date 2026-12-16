// Tests of the horse's day, world and memory, with a scripted model and a
// test clock: no server, no browser.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mismatch } from "@5d-tech/scene-loop";
import {
  type FakeReply,
  firstStep,
  testApp,
} from "@5d-tech/scene-loop/testing";
import type { ChatMessage } from "@5d-tech/agent-core";
import type { JsonObject } from "@portal-protocol/core/v1";
import { type Static, Type } from "typebox";
import { createHorse, type HorseOptions, today } from "../src/app.ts";
import { echoStrength, mindOf, placeEcho } from "../src/echoes.ts";
import {
  type Area,
  areaKey,
  BIOMES,
  EXITS,
  fallbackDesign,
  H,
  homeArea,
  layOut,
  passable,
  standTile,
  W,
} from "../src/map.ts";
import { BEDTIME, DAWN, WAKE } from "../src/prompt.ts";
import { fresh } from "../src/state.ts";
import { lookAt } from "../src/truth.ts";
import { HOURS_IN_A_DAY } from "../src/world.ts";

const HOUR = 60_000;

type Call = { name: string; args?: JsonObject };

/** A scripted horse: `first` answers the first step of each turn, from
 * the turn's input and the tool names; undefined is "*neigh*". After its
 * tools, the horse says nothing more. */
type Script = (input: string, tools: string[]) => Call[] | string | undefined;

/** A horse on a test clock that starts at 06:30 on 15 November. */
async function horse(
  script: Script = () => undefined,
  options: HorseOptions = {},
  world: (system: string) => string = theWorld,
) {
  let clock = () => 0;
  const app = createHorse({ now: () => clock(), hourMs: HOUR, ...options });
  const t = await testApp(app, {
    models: {
      complete: (alias, messages, tools): FakeReply => {
        if (alias === "world") return world(String(messages[0]?.content ?? ""));
        if (alias === "creature") return creatureSays(messages);
        if (!firstStep(messages)) return "";
        const said = script(String(messages.at(-1)?.content ?? ""), tools);
        if (said === undefined) return "*neigh*";
        return Array.isArray(said) ? { calls: said } : said;
      },
    },
    now: "2026-11-15T06:30:00",
  });
  clock = t.clock.now;
  return t;
}

/** The input of the model's last call. */
const lastInput = (t: Awaited<ReturnType<typeof horse>>) =>
  String(
    t
      .completions()
      .filter((call) => call.alias === "default")
      .at(-1)
      ?.messages.at(-1)?.content,
  );

/** The world model, by what it is asked to do. */
function theWorld(system: string): string {
  if (system.includes("Invent the hidden truth"))
    return JSON.stringify({
      text: "The valley is a page being written as the horse walks.",
      clues: [
        "The land is not there until needed.",
        "Things repeat like tired words.",
        "The fog is the unwritten page.",
        "Some things exist because they were looked for.",
        "The teller and the human are the same.",
      ],
    });
  if (system.includes("hidden rules"))
    return JSON.stringify({
      outcome: "The posts number twelve, then thirteen.",
      reveals: true,
    });
  if (system.includes("Write the dream"))
    return JSON.stringify({
      dream: "You dreamt the river ran uphill.",
      question: "Why does water forget?",
    });
  if (system.includes("bring a creature into"))
    return JSON.stringify({
      name: "the moss dragon",
      kind: "dragon",
      color: "#4f7f3e",
      accent: "#d9c27a",
      size: "small",
      first: "A tiny dragon made of moss blinks at you from a stone.",
      persona:
        "You are a tiny dragon made of moss. You collect buttons and speak in whispers.",
      spot: "center",
      hours: "day",
    });
  return JSON.stringify(HOLLOW);
}

/** A creature's line: it greets, then leaves on its second. */
function creatureSays(messages: { role: string }[]): string {
  const mine = messages.filter((m) => m.role === "assistant").length;
  return mine === 0 ? "Hello, big one." : "I must go. Goodbye.";
}

/** What the world model designs, unless a test says otherwise. */
const HOLLOW = {
  name: "the Bramble Hollow",
  biome: "deep forest",
  description: "Dark pines close overhead.",
  places: [
    {
      name: "a ring of mushrooms",
      description: "Pale, in a circle.",
      sprite: "mushroom ring",
      spot: "northwest",
    },
    {
      name: "the hollow log",
      description: "A fallen trunk.",
      sprite: "hollow log",
      spot: "east",
    },
    {
      name: "a still pond",
      description: "Frogs.",
      sprite: "pond",
      spot: "center",
    },
  ],
};

/** Calls `calls` when the turn is the wake-up. */
const onWake =
  (...calls: Call[]): Script =>
  (input) =>
    input.includes(WAKE) ? calls : undefined;

describe("the day", () => {
  test("a new horse wakes at once, in its stable", async () => {
    const t = await horse();
    await t.clock.advance("1s");
    expect(t.turns()).toEqual([WAKE]);
    expect(t.app.day).toMatchObject({ number: 1, hour: 0, awake: true });
    expect(t.view("horse")).toMatchObject({ place: "stable" });
  });

  test("each hour is one turn, until bedtime, then it sleeps", async () => {
    const t = await horse();
    await t.clock.advance("1s");
    await t.clock.advance(HOUR);
    expect(t.turns().at(-1)).toBe(
      "*1 hours have passed, you have 14 hours left before its bedtime*",
    );
    await t.clock.advance(HOUR * (HOURS_IN_A_DAY - 1));
    expect(t.turns().at(-1)).toBe(BEDTIME);
    expect(t.turns()).toHaveLength(HOURS_IN_A_DAY + 1);
    expect(t.app.day.awake).toBe(false);
    expect(t.view("horse")).toMatchObject({ place: "stable", action: "nap" });
    // Asleep: no more hours.
    await t.clock.advance(HOUR * 5);
    expect(t.turns()).toHaveLength(HOURS_IN_A_DAY + 1);
  });

  test("it wakes again the next morning at 08:00, and forgets yesterday", async () => {
    const t = await horse(() => "I remember the clover.");
    await t.clock.advance("1s");
    await t.clock.advance(HOUR * HOURS_IN_A_DAY);
    expect(t.app.day.awake).toBe(false);
    const before = t.completions().length;
    // Until just after 08:00 tomorrow.
    await t.clock.advance(
      new Date("2026-11-16T08:00:30").getTime() - t.clock.now(),
    );
    expect(t.app.day).toMatchObject({ number: 2, hour: 0, awake: true });
    const wake = t.completions()[before];
    expect(wake?.messages.at(-1)?.content).toContain(WAKE);
    // The system prompt and this morning only.
    expect(wake?.messages).toHaveLength(2);
  });

  test("a restart in the night does not wake the horse twice", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "horse-")), "horse.json");
    const t = await horse(undefined, { stateFile: file });
    await t.clock.advance("1s");
    await t.send("day.next");
    expect(t.app.day.number).toBe(2);
    // Day 2 started today: a second agent on the same file, at 08:00 the
    // same day, finds the horse awake and leaves it.
    const again = await horse(undefined, { stateFile: file });
    await again.clock.advance("1h");
    expect(again.app.day.number).toBe(2);
  });

  test("the human can start the next day from the chat", async () => {
    const t = await horse((input, tools) =>
      input.includes("next day") && tools.includes("day_next")
        ? [{ name: "day_next" }]
        : undefined,
    );
    await t.clock.advance("1s");
    await t.prompt("Go to sleep, let's start the next day.");
    expect(t.app.day.number).toBe(2);
    expect(t.turns().at(-1)).toBe(WAKE);
  });

  test("the host's morning on the manifest's schedule wakes the horse, and is not the human", async () => {
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "agent.json"), "utf8"),
    );
    expect(manifest.schedule).toEqual({ cron: "0 8 * * *", prompt: DAWN });
    const t = await horse();
    await t.clock.advance("1s");
    await t.clock.advance(HOUR * HOURS_IN_A_DAY);
    expect(t.app.day.awake).toBe(false);
    const said = t.app.today.filter((e) => e.kind === "human").length;
    await t.prompt(DAWN);
    expect(t.app.day).toMatchObject({
      number: 2,
      awake: true,
      scheduled: true,
    });
    expect(t.turns().at(-1)).toBe(WAKE);
    // Not a word from the human, and no turn on the prompt itself.
    expect(t.app.today.filter((e) => e.kind === "human")).toHaveLength(said);
    expect(t.turns().filter((turn) => turn === DAWN)).toHaveLength(0);
    // From now on the host keeps the morning: the horse's own timer stands
    // down, so it does not wake twice in a day.
    await t.clock.advance(HOUR * HOURS_IN_A_DAY);
    await t.clock.advance(
      new Date("2026-11-16T08:00:30").getTime() - t.clock.now() + 86_400_000,
    );
    expect(t.app.day).toMatchObject({ number: 2, awake: false });
  });

  test("the horse cannot skip its own day", async () => {
    const t = await horse(onWake({ name: "day_next" }));
    await t.clock.advance("1s");
    expect(t.app.day.number).toBe(1);
  });

  test("the Next day button costs one model call, the wake-up", async () => {
    const t = await horse();
    await t.clock.advance("1s");
    const before = t.turns().length;
    await t.send("day.next");
    expect(t.app.day.number).toBe(2);
    expect(t.turns().slice(before)).toEqual([WAKE]);
  });
});

describe("the world", () => {
  test("walking and acting change what the scene and the model see", async () => {
    const t = await horse(
      onWake(
        { name: "go_to", args: { place: "meadow" } },
        { name: "act", args: { action: "graze", doing: "grazing on clover" } },
      ),
    );
    await t.clock.advance("1s");
    expect(t.view("horse")).toMatchObject({
      place: "meadow",
      action: "graze",
      doing: "grazing on clover",
    });
    expect(String(t.view("now"))).toContain("at the meadow");
    expect(t.app.today.map((entry) => entry.kind)).toContain("did");
  });

  test("a place that is not on the map is refused", async () => {
    const t = await horse(onWake({ name: "go_to", args: { place: "moon" } }));
    await t.clock.advance("1s");
    expect(t.view("horse")).toMatchObject({ place: "stable" });
  });

  test("a treat on the fence is a note, not a turn, and the horse can eat it", async () => {
    const t = await horse((input) =>
      input.includes("1 hours")
        ? [{ name: "go_to", args: { place: "fence" } }, { name: "eat_treat" }]
        : undefined,
    );
    await t.clock.advance("1s");
    const before = t.completions().length;
    await t.send("treat.leave", { kind: "apple" });
    expect(t.completions().length).toBe(before);
    expect(t.view("treats")).toEqual(["apple"]);
    expect(t.notes().at(-1)).toContain("apple");
    await t.clock.advance(HOUR);
    expect(t.view("treats")).toEqual([]);
    expect(t.view("horse")).toMatchObject({ action: "eat" });
    expect(t.cues("munch")).toEqual([{ kind: "apple" }]);
  });

  test("the fence post holds five treats", async () => {
    const t = await horse();
    for (let i = 0; i < 5; i += 1)
      await t.send("treat.leave", { kind: "carrot" });
    await expect(t.send("treat.leave", { kind: "carrot" })).rejects.toThrow(
      "full",
    );
  });
});

describe("the self", () => {
  test("identity statements go into every turn, and the diary is kept", async () => {
    const t = await horse(
      onWake(
        {
          name: "add_to_identity",
          args: { concept: "I am the fastest thinker in the valley." },
        },
        {
          name: "write_diary_entry",
          args: { title: "Morning", content: "I woke up a horse." },
        },
      ),
    );
    await t.clock.advance("1s");
    await t.clock.advance(HOUR);
    const system = String(t.completions().at(-1)?.messages[0]?.content);
    expect(system).toContain(
      "<horses_self_identity>\n- I am the fastest thinker in the valley.\n</horses_self_identity>",
    );
    expect(t.view("diary")).toEqual([
      { day: 1, title: "Morning", content: "I woke up a horse." },
    ]);
  });
});

describe("the human", () => {
  test("the human's next message answers the horse's question", async () => {
    const t = await horse(
      onWake({
        name: "ask_human_question",
        args: { question: "What is your favourite grass?" },
      }),
    );
    await t.clock.advance("1s");
    expect(t.view("question")).toEqual({
      kind: "question",
      text: "What is your favourite grass?",
    });
    // The day waits for the answer longer than an hour.
    await t.clock.advance(HOUR + 1_000);
    expect(t.turns()).toHaveLength(1);
    await t.prompt("Timothy hay, obviously.");
    expect(t.turns().at(-1)).toContain(
      "<human_response>\nTimothy hay, obviously.\n</human_response>",
    );
    expect(t.view("question")).toBe(null);
    await t.clock.advance(HOUR);
    expect(t.turns().at(-1)).toContain("1 hours have passed");
  });

  test("an unanswered question is let go at the next hour", async () => {
    const t = await horse(
      onWake({
        name: "ask_human_for_thing",
        args: { request: "A hat, please." },
      }),
      { answerWaitMs: 3 * HOUR },
    );
    await t.clock.advance("1s");
    await t.clock.advance(3 * HOUR);
    expect(t.view("question")).toBe(null);
    expect(lastInput(t)).toContain(
      'The human did not answer your request: "A hat, please."',
    );
  });

  test("a web search with no runtime says so in the next hour", async () => {
    const t = await horse(
      onWake({ name: "search_the_web", args: { query: "oats" } }),
    );
    await t.clock.advance("1s");
    await t.clock.advance(HOUR);
    expect(lastInput(t)).toContain('You searched the web for "oats"');
    expect(lastInput(t)).toContain("<outside>");
  });

  test("a horse that says nothing is nudged, as the original was", async () => {
    let nudged = 0;
    const t = await horse((input) => {
      if (input === "*you think about what you should do next*") nudged += 1;
      return nudged > 0 ? "Ah. Hay." : "";
    });
    await t.clock.advance("1s");
    expect(nudged).toBe(1);
    expect(t.view("horse")).toMatchObject({ thought: "Ah. Hay." });
  });
});

describe("memory", () => {
  test("today() keeps the system prompt and this morning on", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: WAKE },
      { role: "assistant", content: "yesterday" },
      { role: "user", content: `Since your last turn:\n- x\n\n${WAKE}` },
      { role: "assistant", content: "today" },
      { role: "user", content: "hi" },
    ];
    expect(today(messages).map((message) => message.content)).toEqual([
      "sys",
      `Since your last turn:\n- x\n\n${WAKE}`,
      "today",
      "hi",
    ]);
  });

  test("the horse is kept in its state file, and a broken one starts afresh", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "horse-")), "horse.json");
    const t = await horse(undefined, { stateFile: file });
    await t.clock.advance("1s");
    await t.send("treat.leave", { kind: "apple" });
    const saved = readFileSync(file, "utf8");
    expect(saved).toContain('"number": 1');
    expect(saved).toContain('"apple"');
    const again = await horse(undefined, { stateFile: file });
    expect(again.app.day.number).toBe(1);
    writeFileSync(file, "{not json");
    const broken = await horse(undefined, { stateFile: file });
    expect(broken.app.day.number).toBe(0);
  });
});

/** Every tile that can be walked to from the area's way north. */
function reachable(area: Area): Set<string> {
  const start = EXITS.north;
  const seen = new Set([`${start.x},${start.y}`]);
  const queue: number[][] = [[start.x, start.y]];
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [x = 0, y = 0] = next;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + (dx ?? 0);
      const ny = y + (dy ?? 0);
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (seen.has(`${nx},${ny}`) || !passable(area.tiles[ny]?.[nx])) continue;
      seen.add(`${nx},${ny}`);
      queue.push([nx, ny]);
    }
  }
  return seen;
}

/** Whether every exit and every place of an area can be walked to. */
function joinedUp(area: Area): boolean {
  const open = reachable(area);
  return (
    area.tiles.length === H &&
    area.tiles.every((row) => row.length === W) &&
    Object.values(EXITS).every((exit) => open.has(`${exit.x},${exit.y}`)) &&
    area.places.every((place) => {
      const at = standTile(area, place);
      return open.has(`${at.x},${at.y}`);
    })
  );
}

describe("the map", () => {
  test("home is joined up: every place and every way out can be reached", () => {
    expect(joinedUp(homeArea())).toBe(true);
  });

  test("every biome, anywhere, lays out joined up", () => {
    for (const biome of BIOMES)
      for (const [x, y] of [
        [0, -1],
        [3, 2],
        [-7, 5],
        [12, -9],
      ]) {
        const area = layOut({ ...HOLLOW, biome }, x ?? 0, y ?? 0);
        expect({ biome, x, y, ok: joinedUp(area) }).toEqual({
          biome,
          x,
          y,
          ok: true,
        });
      }
    for (let i = 0; i < 40; i += 1)
      expect(joinedUp(layOut(fallbackDesign(i, -i), i, -i))).toBe(true);
  });

  test("the same design at the same place lays out the same", () => {
    expect(layOut(HOLLOW, 2, 3)).toEqual(layOut(HOLLOW, 2, 3));
  });
});

describe("exploring", () => {
  test("travelling into unexplored land: the world model designs it, and the horse arrives", async () => {
    const t = await horse(
      onWake({ name: "travel", args: { direction: "north" } }),
    );
    await t.clock.advance("1s");
    const north = areaKey(0, -1);
    expect(t.app.areas[north]?.name).toBe("the Bramble Hollow");
    expect(t.app.horse).toMatchObject({
      area: north,
      travelling: null,
      x: 10,
      y: 10,
    });
    expect(
      t.completions().filter((call) => call.alias === "world"),
    ).toHaveLength(1);
    expect(t.view("area")).toMatchObject({
      name: "the Bramble Hollow",
      exits: { south: "the home valley", north: null },
    });
    // The next hour, it hears where it is.
    await t.clock.advance(HOUR);
    expect(lastInput(t)).toContain(
      "you arrive somewhere new: the Bramble Hollow",
    );
  });

  test("land it knows costs no model call to walk into", async () => {
    const t = await horse((input) =>
      input.includes(WAKE)
        ? [{ name: "travel", args: { direction: "north" } }]
        : input.includes("1 hours")
          ? [
              { name: "travel", args: { direction: "south" } },
              { name: "travel", args: { direction: "north" } },
            ]
          : undefined,
    );
    await t.clock.advance("1s");
    await t.clock.advance(HOUR);
    expect(t.app.horse.area).toBe(areaKey(0, -1));
    expect(
      t.completions().filter((call) => call.alias === "world"),
    ).toHaveLength(1);
  });

  test("a world model answer that does not fit is replaced by code's own design", async () => {
    const t = await horse(
      onWake({ name: "travel", args: { direction: "east" } }),
      {},
      () => "not json at all",
    );
    await t.clock.advance("1s");
    const east = t.app.areas[areaKey(1, 0)];
    expect(east).toBeDefined();
    expect(t.app.horse.area).toBe(areaKey(1, 0));
    expect(east && joinedUp(east)).toBe(true);
  });

  test("the horse can put what it finds on the map", async () => {
    const t = await horse(
      onWake(
        { name: "go_to", args: { place: "meadow" } },
        {
          name: "discover",
          args: {
            name: "a four-leaf clover",
            description: "Lucky.",
            sprite: "flowers",
          },
        },
      ),
    );
    await t.clock.advance("1s");
    const place = t.app.areas[areaKey(0, 0)]?.places.find(
      (p) => p.id === "four_leaf_clover",
    );
    expect(place).toMatchObject({
      name: "a four-leaf clover",
      sprite: "flowers",
    });
    expect(t.app.horse.place).toBe("four_leaf_clover");
    expect(t.cues("found")).toEqual([{ id: "four_leaf_clover" }]);
  });

  test("treats are only at home, and the horse sleeps at home wherever it was", async () => {
    const t = await horse((input) =>
      input.includes(WAKE)
        ? [
            { name: "travel", args: { direction: "north" } },
            { name: "eat_treat" },
          ]
        : undefined,
    );
    await t.send("treat.leave", { kind: "apple" });
    await t.clock.advance("1s");
    expect(t.view("treats")).toEqual(["apple"]);
    await t.clock.advance(HOUR * HOURS_IN_A_DAY);
    expect(t.app.horse).toMatchObject({ area: areaKey(0, 0), place: "stable" });
  });

  test("a horse saved before the map keeps its memories and gets a world", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "horse-")), "horse.json");
    writeFileSync(
      file,
      JSON.stringify({
        day: {
          number: 3,
          date: "2026-11-15",
          hour: 2,
          awake: true,
          nextHourAt: 5,
          turn: "old",
        },
        horse: {
          place: "woods",
          action: "stand",
          doing: "listening",
          thought: "",
          said: "",
        },
        treats: [],
        question: null,
        today: [{ hour: 1, kind: "did", text: "walked" }],
        diary: [{ day: 2, title: "Apple", content: "I ate an apple." }],
        identity: ["I am a horse."],
      }),
    );
    const t = await horse(undefined, { stateFile: file });
    expect(t.app.day).toMatchObject({ number: 3, hour: 2, turn: null });
    expect(t.app.diary).toHaveLength(1);
    expect(t.app.identity).toEqual(["I am a horse."]);
    expect(Object.keys(t.app.areas)).toEqual([areaKey(0, 0)]);
    // Its day goes on at once.
    await t.clock.advance("1s");
    expect(t.turns().at(-1)).toContain("3 hours have passed");
  });
});

/** The part of the area view these tests read. */
const AreaView = Type.Object({
  tiles: Type.Array(Type.String()),
  places: Type.Array(Type.Object({ id: Type.String() })),
});

/** The area the scene sees. */
const areaView = (t: Awaited<ReturnType<typeof horse>>) => {
  const view = t.view("area") ?? null;
  if (mismatch(AreaView, view) !== undefined) return { tiles: [], places: [] };
  // SAFETY: `view` matched AreaView just above.
  const area = view as Static<typeof AreaView>;
  return { tiles: area.tiles, places: area.places.map((place) => place.id) };
};

describe("the fog", () => {
  test("new land is hidden, but for what the horse sees from where it came in", async () => {
    const t = await horse(
      onWake({ name: "travel", args: { direction: "north" } }),
    );
    await t.clock.advance("1s");
    const { tiles, places } = areaView(t);
    // In sight of the way in at the bottom; fog at the top.
    expect(tiles[10]?.[10]).not.toBe("?");
    expect(tiles[0]).toBe("?".repeat(20));
    // No place the horse has not seen is in the scene's view.
    const area = t.app.areas[areaKey(0, -1)];
    expect(places.length).toBeLessThan(area?.places.length ?? 0);
    expect(String(t.view("here"))).toContain("Unexplored parts");
  });

  test("home has no fog", async () => {
    const t = await horse();
    await t.clock.advance("1s");
    expect(areaView(t).tiles.join("")).not.toContain("?");
  });

  test("wandering reveals land and its places; an unseen place cannot be gone to", async () => {
    const t = await horse(
      onWake(
        { name: "travel", args: { direction: "north" } },
        { name: "go_to", args: { place: "ring_of_mushrooms" } },
        { name: "wander", args: { toward: "northwest" } },
        { name: "go_to", args: { place: "ring_of_mushrooms" } },
      ),
    );
    await t.clock.advance("1s");
    // The first go_to was refused: the ring was still in the fog.
    expect(
      t.app.today.filter((e) => e.text.includes("to a ring of mushrooms")),
    ).toHaveLength(1);
    expect(t.app.horse.place).toBe("ring_of_mushrooms");
    expect(areaView(t).places).toContain("ring_of_mushrooms");
    expect(
      t.app.today.some((e) => e.text.includes("found a ring of mushrooms")),
    ).toBe(true);
  });
});

describe("questioning the world", () => {
  test("looking closely shows what a glance does not", async () => {
    const t = await horse(
      onWake({ name: "examine", args: { place: "fence" } }),
    );
    await t.clock.advance("1s");
    const result = t
      .completions()
      .flatMap((call) => call.messages)
      .find((m) => m.role === "tool");
    expect(String(result?.content)).toContain("no footprints in the mud");
    expect(t.app.horse).toMatchObject({ place: "fence", action: "gaze" });
  });

  test("questions and theories stay with the horse from day to day", async () => {
    const t = await horse((input) =>
      input.includes(WAKE) && !input.includes("m1")
        ? [
            {
              name: "wonder",
              args: { question: "Who changes the straw in the night?" },
            },
          ]
        : input.includes("1 hours")
          ? [
              {
                name: "theorize",
                args: { id: "m1", theory: "The straw changes itself." },
              },
            ]
          : undefined,
    );
    await t.clock.advance("1s");
    await t.clock.advance(HOUR);
    expect(t.view("mysteries")).toEqual([
      {
        id: "m1",
        day: 1,
        question: "Who changes the straw in the night?",
        theory: "The straw changes itself.",
      },
    ]);
    // A new day: the conversation is forgotten, the question is not.
    await t.send("day.next");
    const system = String(t.completions().at(-1)?.messages[0]?.content);
    expect(system).toContain(
      "- m1 (since day 1): Who changes the straw in the night? Your theory so far: The straw changes itself.",
    );
  });

  test("the world model's close looks are kept with new places", async () => {
    const t = await horse(
      onWake({ name: "travel", args: { direction: "north" } }),
      {},
      () =>
        JSON.stringify({
          ...HOLLOW,
          places: HOLLOW.places.map((place, i) =>
            i === 0 ? { ...place, closer: "Nine mushrooms. Then ten." } : place,
          ),
        }),
    );
    await t.clock.advance("1s");
    const ring = t.app.areas[areaKey(0, -1)]?.places[0];
    expect(ring?.closer).toBe("Nine mushrooms. Then ten.");
  });

  test("looking again at a place shows more each time", async () => {
    const t = await horse(
      onWake(
        { name: "examine", args: { place: "river" } },
        { name: "examine", args: { place: "river" } },
      ),
    );
    await t.clock.advance("1s");
    const looks = t
      .completions()
      .flatMap((call) => call.messages)
      .filter((m) => m.role === "tool")
      .map((m) => String(m.content));
    expect(looks.some((l) => l.includes("same small leaf"))).toBe(true);
    expect(
      looks.some((l) => l.includes("waiting for you to do something")),
    ).toBe(true);
  });

  test("an experiment is answered by the world, and can reveal a clue", async () => {
    const t = await horse(
      onWake({
        name: "test",
        args: { experiment: "I count the posts from both ends." },
      }),
    );
    await t.clock.advance("1s");
    expect(t.app.truth?.text).toContain("page being written");
    expect(t.app.truth?.revealed).toBe(1);
    await t.clock.advance(HOUR);
    expect(lastInput(t)).toContain("The posts number twelve, then thirteen.");
  });
});

describe("the inner life", () => {
  test("needs fall each hour and the right action in the right place fills them", async () => {
    const t = await horse((input): Call[] | undefined =>
      input.includes("1 hours")
        ? [
            { name: "go_to", args: { place: "river" } },
            { name: "act", args: { action: "drink", doing: "drinking" } },
            { name: "go_to", args: { place: "stable" } },
            { name: "act", args: { action: "drink", doing: "drinking straw" } },
          ]
        : undefined,
    );
    await t.clock.advance("1s");
    const before = t.app.needs.water;
    await t.clock.advance(HOUR);
    // An hour's thirst, then a drink at the river; none at the stable.
    expect(t.app.needs.water).toBe(Math.min(100, before - 12 + 45));
    expect(String(t.view("now"))).toMatch(/You feel .*Your mood: \w+/u);
    const results = t
      .completions()
      .flatMap((call) => call.messages)
      .filter((m) => m.role === "tool")
      .map((m) => String(m.content));
    expect(
      results.some((r) => r.includes("There is no water here to drink.")),
    ).toBe(true);
  });

  test("the horse remembers what happened at a place when it comes back another day", async () => {
    const t = await horse((input): Call[] | undefined =>
      input.includes(WAKE)
        ? [
            { name: "go_to", args: { place: "oak" } },
            {
              name: "write_diary_entry",
              args: {
                title: "The view",
                content: "The valley ends like a page.",
              },
            },
          ]
        : undefined,
    );
    await t.clock.advance("1s");
    await t.send("day.next");
    const results = t
      .completions()
      .flatMap((call) => call.messages)
      .filter((m) => m.role === "tool")
      .map((m) => String(m.content));
    expect(results.filter((r) => r.includes("old oak")).at(-1)).toContain(
      "You remember being here before: on day 1",
    );
  });

  test("hoofprints wear into the tiles it walks", async () => {
    const t = await horse(onWake({ name: "go_to", args: { place: "meadow" } }));
    await t.clock.advance("1s");
    expect(t.app.wear[areaKey(0, 0)]).toMatch(/[1-9]/u);
  });

  test("it names itself, and the name is in every turn", async () => {
    const t = await horse(
      onWake({
        name: "choose_name",
        args: { name: "Clover", why: "it is lucky" },
      }),
    );
    await t.clock.advance("1s");
    await t.clock.advance(HOUR);
    expect(t.app.name.now).toBe("Clover");
    expect(String(t.completions().at(-1)?.messages[0]?.content)).toContain(
      "Your name is Clover.",
    );
    expect(t.view("life")).toMatchObject({ name: "Clover" });
  });

  test("it dreams at night and wakes with the dream, and its question", async () => {
    const t = await horse();
    await t.clock.advance("1s");
    await t.clock.advance(HOUR * HOURS_IN_A_DAY);
    expect(t.app.dreams).toEqual([
      { day: 1, text: "You dreamt the river ran uphill." },
    ]);
    expect(t.app.mysteries.at(-1)?.question).toBe("Why does water forget?");
    await t.send("day.next");
    expect(lastInput(t)).toContain(
      "Last night you dreamt: You dreamt the river ran uphill.",
    );
  });

  test("the human's coming back is noticed, and a long absence brings a letter nudge", async () => {
    const t = await horse(
      (input) =>
        input.includes("write them a letter")
          ? [
              {
                name: "write_letter",
                args: { text: "Dear human, the leaf came back." },
              },
            ]
          : undefined,
      { letterAfterMs: 2 * HOUR },
    );
    await t.clock.advance("1s");
    await t.clock.advance(3 * HOUR);
    expect(t.app.letters).toHaveLength(1);
    const letter = t.app.letters[0];
    await t.clock.set(t.clock.now() + 3 * 60 * HOUR);
    await t.send("human.here");
    expect(t.notes().at(-1)).toContain("The human is back");
    await t.send("letter.read", { id: letter?.id ?? "" });
    expect(t.app.letters[0]?.read).toBe(true);
  });

  test("while the human watches, a horse that has not asked anything is reminded to", async () => {
    const t = await horse((input) =>
      input.includes("not asked them anything")
        ? [
            {
              name: "ask_human_question",
              args: { question: "Have you ever seen a river loop?" },
            },
          ]
        : undefined,
    );
    await t.clock.advance("1s");
    const reminders = () =>
      t.notes().filter((n) => n.includes("not asked them anything")).length;
    // Watching for two hours, and it has asked nothing: it is reminded.
    for (let hour = 0; hour < 2; hour++) {
      await t.send("human.here");
      await t.clock.advance(HOUR);
    }
    expect(reminders()).toBe(1);
    expect(t.app.question?.text).toBe("Have you ever seen a river loop?");
    expect(t.app.human.quiet).toBe(0);
    // Away, it is never reminded, however long it stays quiet.
    await t.clock.advance(7 * HOUR);
    expect(reminders()).toBe(1);
  });
});

describe("things to carry", () => {
  test("it picks up what grows at a place, carries it, eats it or puts it down", async () => {
    const t = await horse((input): Call[] | undefined =>
      input.includes(WAKE)
        ? [
            { name: "go_to", args: { place: "river" } },
            { name: "pick_up", args: { thing: "stone" } },
            { name: "go_to", args: { place: "stable" } },
            { name: "put_down" },
            { name: "go_to", args: { place: "orchard" } },
            { name: "pick_up", args: { thing: "apple" } },
            { name: "eat_treat" },
          ]
        : undefined,
    );
    await t.clock.advance("1s");
    expect(t.app.dropped).toEqual([
      expect.objectContaining({ area: areaKey(0, 0), name: "a smooth stone" }),
    ]);
    expect(t.app.horse.carrying).toBe(null);
    expect(t.app.today.some((e) => e.text === "ate a windfall apple")).toBe(
      true,
    );
  });
});

describe("creatures", () => {
  test("they come into the world slowly: the hare on day one, the heron later", async () => {
    const t = await horse(onWake({ name: "go_to", args: { place: "meadow" } }));
    await t.clock.advance("1s");
    expect(t.app.creatures.met).toContain("hare");
    expect(t.app.creatures.met).not.toContain("heron");
  });

  test("talking with a creature is a conversation between two prompts", async () => {
    const t = await horse((input): Call[] | undefined =>
      input.includes(WAKE)
        ? [
            { name: "go_to", args: { place: "meadow" } },
            {
              name: "speak_to",
              args: { creature: "hare", words: "Hello, hare." },
            },
          ]
        : undefined,
    );
    await t.clock.advance("1s");
    const creatureCalls = t
      .completions()
      .filter((call) => call.alias === "creature");
    expect(creatureCalls.length).toBeGreaterThan(0);
    // The hare speaks from its own prompt.
    expect(String(creatureCalls[0]?.messages[0]?.content)).toContain(
      "You are a brown hare",
    );
    const talk = t.app.creatures.talks.hare?.[0]?.lines.map((l) => l.who);
    expect(talk).toEqual([
      "Horse",
      "the brown hare",
      "Horse",
      "the brown hare",
    ]);
    await t.clock.advance(HOUR);
    expect(lastInput(t)).toContain("You talked with the brown hare");
  });

  test("a creature the human describes appears where the horse is", async () => {
    const t = await horse();
    await t.clock.advance("1s");
    await t.send("creature.describe", {
      description: "a tiny dragon made of moss",
    });
    expect(t.app.made).toHaveLength(1);
    expect(t.app.made[0]).toMatchObject({
      name: "the moss dragon",
      area: areaKey(0, 0),
    });
    expect(t.app.made[0]?.persona).toContain("You are a tiny dragon");
  });
});

/** A body of the horse's own design: a cloud on four legs. */
const CLOUD: JsonObject = {
  name: "a cloud on legs",
  parts: [
    {
      id: "leg1",
      d: "M -12 -14 L -12 0",
      stroke: "#9fb0c8",
      width: 4,
      pivot: [-12, -14],
    },
    {
      id: "leg2",
      d: "M 12 -14 L 12 0",
      stroke: "#9fb0c8",
      width: 4,
      pivot: [12, -14],
    },
    {
      id: "body",
      d: "M -24 -22 A 10 10 0 0 1 -10 -34 A 12 12 0 0 1 10 -36 A 10 10 0 0 1 26 -24 A 8 8 0 0 1 20 -12 L -18 -12 A 8 8 0 0 1 -24 -22 Z",
      fill: "#f4f7fb",
      stroke: "#9fb0c8",
    },
    {
      id: "eye",
      d: "M 14 -26 a 2 2 0 1 0 0.1 0",
      fill: "#223344",
      parent: "body",
    },
  ],
  motions: {
    walk: [
      { part: "leg1", prop: "rotate", amp: 0.5, period: 500 },
      { part: "leg2", prop: "rotate", amp: 0.5, period: 500, phase: 0.5 },
    ],
    stand: [{ part: "body", prop: "dy", amp: 1.5, period: 2000 }],
  },
};

describe("how it looks", () => {
  test("it restyles the body it has, a change at a time", async () => {
    const t = await horse(
      onWake(
        { name: "restyle_myself", args: { coat: "#d9d4cc", socks: 4 } },
        { name: "restyle_myself", args: { mane: "#ffffff" } },
      ),
    );
    await t.clock.advance("1s");
    expect(t.view("look")).toEqual({
      palette: { coat: "#d9d4cc", socks: 4, mane: "#ffffff" },
      design: null,
    });
  });

  test("it can become a body of its own design, and go back", async () => {
    const t = await horse((input): Call[] | undefined =>
      input.includes(WAKE)
        ? [{ name: "redesign_myself", args: { design: CLOUD } }]
        : input.includes("1 hours")
          ? [{ name: "redesign_myself", args: { reset: true } }]
          : undefined,
    );
    await t.clock.advance("1s");
    expect(t.app.look.design?.name).toBe("a cloud on legs");
    await t.clock.advance(HOUR);
    // The next hour's prompt says so.
    const hour = t
      .completions()
      .find((call) =>
        String(call.messages.at(-1)?.content).includes("1 hours"),
      );
    expect(String(hour?.messages[0]?.content)).toContain(
      "You look the way you designed yourself: a cloud on legs",
    );
    expect(t.app.look.design).toBe(null);
  });

  test("a design whose parts hang from a part that is not there is refused", async () => {
    const t = await horse(
      onWake({
        name: "redesign_myself",
        args: {
          design: { parts: [{ id: "head", d: "M 0 0 L 1 1", parent: "neck" }] },
        },
      }),
    );
    await t.clock.advance("1s");
    expect(t.app.look.design).toBe(null);
  });
});

describe("the horse's mind in new land", () => {
  /** A fresh horse with a question, a diary page and two areas found. */
  const minded = () => {
    const state = fresh();
    state.mysteries.push({
      id: "m1",
      day: 1,
      question: "Why does the leaf come back?",
      theory: null,
    });
    state.diary.push({
      day: 1,
      title: "Going south",
      content: "Tomorrow I will look for the sea. The hare laughed.",
    });
    state.areas[areaKey(0, -1)] = layOut(HOLLOW, 0, -1);
    state.areas[areaKey(0, -2)] = layOut(HOLLOW, 0, -2);
    return state;
  };

  test("the designer reads the horse's questions and the first lines of its diary", () => {
    expect(mindOf(minded())).toMatchObject({
      questions: [{ id: "m1", question: "Why does the leaf come back?" }],
      diary: [
        { title: "Going south", begins: "Tomorrow I will look for the sea." },
      ],
      dream: null,
    });
  });

  test("near home never echoes; further out it may, more strongly, and only one area in three", () => {
    const state = minded();
    expect(echoStrength(state, 1)).toBe("none");
    expect(echoStrength(state, 2)).toBe("faint");
    expect(echoStrength(state, 4)).toBe("clear");
    expect(echoStrength(state, 7)).toBe("strong");
    // One area echoes now: the next ones do not, until there are more.
    const area = state.areas[areaKey(0, -2)];
    if (!area) throw new Error("no area");
    placeEcho(state, area.places, "faint", {
      place: "the hollow log",
      of: "m1",
      how: "A leaf with a notch lies inside.",
    });
    expect(echoStrength(state, 4)).toBe("none");
    // A horse with nothing on its mind shapes nothing.
    expect(echoStrength(fresh(), 4)).toBe("none");
  });

  test("an echo lands only where it was allowed, on a real place, of a real thought", () => {
    const state = minded();
    const places = () => layOut(HOLLOW, 0, -3).places;
    const echo = { place: "The Hollow Log", of: "m1", how: "A notched leaf." };
    expect(placeEcho(state, places(), "none", echo)).toBe(false);
    expect(placeEcho(state, places(), "faint", { ...echo, of: "m9" })).toBe(
      false,
    );
    expect(
      placeEcho(state, places(), "faint", { ...echo, place: "a castle" }),
    ).toBe(false);
    const laid = places();
    expect(placeEcho(state, laid, "faint", echo)).toBe(true);
    expect(laid.find((p) => p.name === "the hollow log")?.echo).toEqual({
      of: "m1",
      how: "A notched leaf.",
    });
  });

  test("the first close look at an echoing place shows the link", () => {
    const state = minded();
    const place = {
      ...homeArea().places[0],
      id: "log",
      name: "the log",
      description: "A log.",
      sprite: "hollow log",
      x: 1,
      y: 1,
      closer: "Moss on the bark.",
      echo: { of: "m1", how: "Inside lies a leaf with a notch." },
    };
    expect(lookAt(state, place)).toBe(
      "Moss on the bark. Inside lies a leaf with a notch.",
    );
    expect(lookAt(state, place)).not.toContain("notch");
  });

  test("travelling, the world model is told the horse's mind and how far to let it in", async () => {
    const t = await horse(
      onWake(
        {
          name: "write_diary_entry",
          args: { title: "The sea", content: "I want to find the sea." },
        },
        { name: "travel", args: { direction: "north" } },
      ),
    );
    await t.clock.advance("1s");
    const asked = JSON.stringify(
      t.completions().find((call) => call.alias === "world")?.messages,
    );
    expect(asked).toContain("I want to find the sea.");
    expect(asked).toContain("echoStrength");
    // One step from home, the land stays ordinary.
    expect(asked).toContain('\\"echoStrength\\":\\"none\\"');
  });
});
