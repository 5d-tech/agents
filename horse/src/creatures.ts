// The creatures of the horse's world. Each one is an agent of its own: a
// system prompt with its personality and what it knows, and a memory of
// what it said with the horse. Talking is a real conversation, run in the
// background: the creature speaks from its prompt, the horse answers from
// its own, line by line, until one of them leaves.
//
// They come into the world slowly: a hare in the meadow on the first day,
// a heron at the river the next, an owl, a fox once the horse has looked
// into the woods, a crow once it has travelled, a pale horse at the edge
// of far fog. New land can bring its own creature, and the human can
// describe one, and it appears where the horse is.

import type { Loop, Task } from "@5d-tech/scene-loop";
import { defineWorker } from "@5d-tech/scene-loop";
import { Type } from "typebox";
import {
  CREATURE_KINDS,
  distanceFromHome,
  H,
  isSeen,
  passable,
  SPOTS,
  type Spot,
  standTile,
  towards,
  W,
} from "./map.ts";
import { identityBlock, mysteriesBlock, SYSTEM } from "./prompt.ts";
import {
  HOME,
  type HorseState,
  here,
  log,
  type Made,
  mustBeHere,
  type On,
  placeKey,
} from "./state.ts";
import { clockTime } from "./world.ts";

/** One creature, wherever it comes from. */
export type Creature = {
  id: string;
  name: string;
  /** Which of the scene's shapes draws it, and in what colours. */
  kind: string;
  color: string;
  accent: string;
  size: "small" | "medium" | "large";
  /** What the horse sees the first time. */
  first: string;
  /** Who it is: the core of its system prompt. */
  persona: string;
  /** Where it is: at places in an area, following the horse, or at the
   * edge of the fog in far land. */
  where:
    | { area: string; places?: readonly string[]; spot?: string }
    | "follows"
    | "edge";
  /** Hours of the day it is out (0 = 06:00), as [from, to] pairs. */
  hours: readonly (readonly [number, number])[];
  /** How many of the world's hidden clues it knows, at most. */
  knows: number;
  /** Whether it can be spoken to. */
  speaks: boolean;
  /** Whether it is in the world yet. */
  appears(state: HorseState): boolean;
};

const ALL_DAY = [[0, 15]] as const;

/** The creatures the world starts with, each arriving in its own time. */
const CAST: readonly Creature[] = [
  {
    id: "hare",
    name: "the brown hare",
    kind: "hare",
    color: "#9a7652",
    accent: "#e9dcc6",
    size: "small",
    first:
      "A brown hare sits up in the grass, ears like two question marks, and stares at you.",
    persona:
      "You are a brown hare who lives in the meadow by the horse's stable. You are quick, nervous and talk too fast, in short bursts, jumping between worries: hawks, rain, the grass growing back too fast, the way the morning always starts the same. You are fond of the horse but think it is too big to understand small things. You never stay long.",
    where: { area: HOME, places: ["meadow", "paddock"] },
    hours: [
      [0, 5],
      [12, 15],
    ],
    knows: 1,
    speaks: true,
    appears: (s) => s.day.number >= 1,
  },
  {
    id: "heron",
    name: "the grey heron",
    kind: "heron",
    color: "#9aa6ad",
    accent: "#2d3236",
    size: "medium",
    first:
      "A grey heron stands in the shallows by the ford, perfectly still. Its eye follows you without its head moving.",
    persona:
      "You are a grey heron who fishes at the ford. You are patient, dry and sparing with words; you speak in short, strange sentences about water, waiting and things that come back. You have watched the same leaf float past more times than you can count, and it does not trouble you. You answer questions with observations.",
    where: { area: HOME, places: ["river"] },
    hours: [
      [0, 4],
      [9, 15],
    ],
    knows: 2,
    speaks: true,
    appears: (s) => s.day.number >= 2,
  },
  {
    id: "owl",
    name: "the old owl",
    kind: "owl",
    color: "#8a6f52",
    accent: "#f0e2c4",
    size: "small",
    first:
      "In the crook of the old oak, two round eyes open. An owl, older than the tree looks.",
    persona:
      "You are an old owl who lives in the oak on the rise. You are slow, sleepy and kind, and very old, older than the valley feels. You answer questions with other questions and you like the horse's mind. You say 'hm' and 'hoo' when thinking. You know more than you say and say it slowly.",
    where: { area: HOME, places: ["oak"] },
    hours: [[10, 15]],
    knows: 4,
    speaks: true,
    appears: (s) => s.day.number >= 4,
  },
  {
    id: "fox",
    name: "the red fox",
    kind: "fox",
    color: "#c4622d",
    accent: "#f4ece0",
    size: "small",
    first:
      "At the edge of the pines a red fox sits with its tail curled round its feet, as if it has been expecting you.",
    persona:
      "You are a red fox who lives where the meadow meets the pines. You are charming, sly and amused, and you half-lie for fun, but never about the important things. You claim to have been deep in the woods where the land is still being made. You like bargains and you call the horse 'big friend'.",
    where: { area: HOME, places: ["woods"] },
    hours: [[8, 15]],
    knows: 3,
    speaks: true,
    appears: (s) =>
      (s.looks[placeKey(HOME, "woods")] ?? 0) > 0 || s.mysteries.length >= 2,
  },
  {
    id: "crow",
    name: "the crow",
    kind: "crow",
    color: "#24262b",
    accent: "#5b6470",
    size: "small",
    first:
      "A crow lands on the ground beside you, hops twice, and looks at you sideways. It does not fly off.",
    persona:
      "You are a crow who has started following the horse wherever it goes. You are clever, gossipy and greedy for shiny things; you trade secrets for them. You have flown over the edges of the world and seen things there you only hint at. You speak in quick, clipped, knowing sentences, and you are a little bit fond of the horse.",
    where: "follows",
    hours: ALL_DAY,
    knows: 5,
    speaks: true,
    appears: (s) => Object.keys(s.areas).length > 1 && s.day.number >= 3,
  },
  {
    id: "pale",
    name: "a pale horse",
    kind: "pale horse",
    color: "#e8e6e1",
    accent: "#b9b5ad",
    size: "large",
    first:
      "At the very edge of the fog stands a horse, pale as mist, exactly your size. It is looking at you. When you blink it is still there.",
    persona: "",
    where: "edge",
    hours: ALL_DAY,
    knows: 0,
    speaks: false,
    appears: (s) =>
      distanceFromHome(here(s).x, here(s).y) >= 3 && s.mysteries.length >= 1,
  },
];

// ── Creatures the human describes ─────────────────────────────────────

const HOURS = {
  day: ALL_DAY,
  morning: [[0, 7]],
  evening: [[7, 15]],
} as const;

/** Every creature there is: the cast, those that live in areas, and those
 * the human made. */
export function allCreatures(state: HorseState): Creature[] {
  const fromAreas = Object.entries(state.areas).flatMap(([key, area]) =>
    area.creature
      ? [
          {
            id: `area:${key}`,
            name: area.creature.name,
            kind: area.creature.kind,
            color: "#7d6a55",
            accent: "#e6dccb",
            size: "medium" as const,
            first: `You see ${area.creature.name} here.`,
            persona: `You are ${area.creature.name}, who lives in ${area.name}. ${area.creature.nature}`,
            where: { area: key, spot: area.creature.spot },
            hours: ALL_DAY,
            knows: 2,
            speaks: true,
            appears: () => true,
          },
        ]
      : [],
  );
  const made = state.made.map(
    (m): Creature => ({
      id: m.id,
      name: m.name,
      kind: m.kind,
      color: m.color,
      accent: m.accent,
      size: m.size,
      first: m.first,
      persona: m.persona,
      where: { area: m.area, spot: m.spot },
      hours: HOURS[m.hours],
      knows: 1,
      speaks: true,
      appears: () => true,
    }),
  );
  return [...CAST, ...fromAreas, ...made];
}

// ── Where they are ────────────────────────────────────────────────────

/** A creature where the scene can draw it. */
export type Placed = {
  id: string;
  name: string;
  kind: string;
  color: string;
  accent: string;
  size: string;
  x: number;
  y: number;
  met: boolean;
};

/** A seeded number in [0, 1). */
const seeded = (...values: number[]) => {
  let h = 2166136261;
  for (const v of values) {
    h = Math.imul(h ^ (v | 0), 16777619);
    h ^= h >>> 13;
  }
  return (h >>> 0) / 4294967296;
};

/** The open tile next to x, y, chosen by `pick`, not the horse's own. */
function beside(
  state: HorseState,
  x: number,
  y: number,
  pick: number,
): { x: number; y: number } | undefined {
  const area = here(state);
  const around = [
    [1, 0],
    [-1, 0],
    [1, -1],
    [-1, -1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [0, 1],
  ]
    .map(([dx = 0, dy = 0]) => ({ x: x + dx, y: y + dy }))
    .filter(
      (t) =>
        passable(area.tiles[t.y]?.[t.x]) &&
        !(t.x === state.horse.x && t.y === state.horse.y),
    );
  return around[Math.floor(pick * around.length)] ?? around[0];
}

/** Where each creature in the horse's area is this hour, if the horse
 * could see it (the fog hides the rest). */
export function placed(state: HorseState): Placed[] {
  const area = here(state);
  const key = state.horse.area;
  const hour = state.day.hour;
  const out: Placed[] = [];
  if (!state.day.awake || state.horse.travelling) return out;
  for (const c of allCreatures(state)) {
    if (!c.appears(state)) continue;
    if (!c.hours.some(([from, to]) => hour >= from && hour <= to)) continue;
    let at: { x: number; y: number } | undefined;
    const pick = seeded(
      state.day.number,
      hour,
      c.id.length,
      c.id.charCodeAt(0),
    );
    if (c.where === "follows") {
      if (key === HOME && state.horse.place === "stable") continue;
      at = beside(state, state.horse.x, state.horse.y, pick);
    } else if (c.where === "edge") {
      at = fogEdge(state);
    } else {
      const home = c.where;
      if (home.area !== key) continue;
      const places = home.places ?? [];
      const place =
        places.length > 0
          ? area.places.find(
              (p) => p.id === places[Math.floor(pick * places.length)],
            )
          : undefined;
      const spot = SPOTS.find((s) => s === home.spot) ?? "center";
      const near = place
        ? standTile(area, place)
        : towards(area, { x: 10, y: 6 }, spot);
      at = beside(state, near.x, near.y, pick) ?? near;
    }
    if (!at || !isSeen(area, at.x, at.y)) continue;
    out.push({
      id: c.id,
      name: c.name,
      kind: c.kind,
      color: c.color,
      accent: c.accent,
      size: c.size,
      x: at.x,
      y: at.y,
      met: state.creatures.met.includes(c.id),
    });
  }
  return out;
}

/** The seen tile farthest from the horse that borders the fog. */
function fogEdge(state: HorseState): { x: number; y: number } | undefined {
  const area = here(state);
  let best: { x: number; y: number } | undefined;
  let far = 5;
  for (let y = 1; y < H - 1; y += 1)
    for (let x = 1; x < W - 1; x += 1) {
      if (!isSeen(area, x, y) || !passable(area.tiles[y]?.[x])) continue;
      const edge =
        !isSeen(area, x + 1, y) ||
        !isSeen(area, x - 1, y) ||
        !isSeen(area, x, y + 1) ||
        !isSeen(area, x, y - 1);
      const d = Math.abs(x - state.horse.x) + Math.abs(y - state.horse.y);
      if (edge && d > far) {
        best = { x, y };
        far = d;
      }
    }
  return best;
}

/** Marks the creatures the horse can see for the first time as met, and
 * returns what it sees of them, or "". */
export function notice(state: HorseState): string {
  const fresh: string[] = [];
  for (const c of placed(state)) {
    if (c.met) continue;
    const creature = allCreatures(state).find((x) => x.id === c.id);
    if (!creature) continue;
    state.creatures.met.push(c.id);
    log(state, "creature", creature.first);
    fresh.push(creature.first);
  }
  return fresh.join(" ");
}

/** The creatures near the horse, for the model. */
export function nearbyText(state: HorseState): string {
  const near = placed(state).filter((c) => c.met);
  if (near.length === 0) return "";
  return `Creatures you can see: ${near.map((c) => `${c.name} (speak_to "${c.id}")`).join(", ")}.`;
}

// ── Talking ───────────────────────────────────────────────────────────

/** At most this many lines from the creature in one conversation. */
const MAX_REPLIES = 3;

/** Lines that end a conversation. */
const GOODBYE = /\b(goodbye|farewell|bye|i must go|i'll go now)\b/iu;

/** The creature's own system prompt: who it is, where and when, what it
 * knows of the hidden truth, and what it remembers of the horse. */
export function creatureSystem(state: HorseState, c: Creature): string {
  const talks = state.creatures.talks[c.id] ?? [];
  const truth = state.truth;
  const known = truth
    ? truth.clues.slice(
        0,
        Math.min(c.knows, truth.revealed + 1 + Math.floor(talks.length / 2)),
      )
    : [];
  const name = state.name.now;
  const memory = talks
    .slice(-2)
    .map(
      (t) =>
        `On day ${t.day}:\n${t.lines.map((l) => `${l.who}: ${l.text}`).join("\n")}`,
    )
    .join("\n\n");
  return [
    c.persona,
    `You live in a strange quiet world with a horse${name ? ` called ${name}` : ""} who believes it is a horse and questions everything. You are talking with it now, in ${here(state).name}, at ${clockTime(state.day.hour)}.`,
    known.length > 0
      ? `Things you know about this world, which you only ever hint at, never state plainly:\n${known.map((k) => `- ${k}`).join("\n")}`
      : "You know nothing about how this world works, and you are not curious about it.",
    memory
      ? `What you have said with the horse before:\n${memory}`
      : "You have never spoken with the horse before.",
    "Speak aloud, in character, in one to three short sentences. No stage directions in brackets. When you are done talking, say goodbye.",
  ].join("\n\n");
}

/** The horse's own voice in a conversation: its prompt, name, identity and
 * questions, without tools. */
function horseSystem(state: HorseState, c: Creature): string {
  return [
    SYSTEM,
    identityBlock(state.identity),
    mysteriesBlock(state.mysteries),
    state.name.now ? `Your name is ${state.name.now}.` : "",
    `You are talking aloud with ${c.name}. Reply in one to three short sentences, in your own voice. Ask what you want to know. Say goodbye when you are done.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** One line of a conversation. */
type Line = { who: string; text: string };

/** The messages for one side of a conversation: its own lines are the
 * assistant's, the other's the user's. */
function sideOf(system: string, lines: readonly Line[], me: string) {
  return [
    { role: "system" as const, content: system },
    ...lines.map((line) => ({
      role: line.who === me ? ("assistant" as const) : ("user" as const),
      content: line.text,
    })),
  ];
}

/** Runs a conversation between the horse and a creature in a task, line
 * by line; each line is an event, so the scene shows it as it is said. */
function converse<S>(
  state: HorseState,
  loop: Loop<HorseState, S>,
  c: Creature,
  opening: string,
): void {
  const creatureSays = creatureSystem(state, c);
  const horseSays = horseSystem(state, c);
  const horseName = state.name.now ?? "Horse";
  loop.task(
    `Talking with ${c.name}`,
    async (task: Task<HorseState, S>) => {
      const lines: Line[] = [{ who: horseName, text: opening }];
      for (let round = 0; round < MAX_REPLIES; round += 1) {
        const reply = await say(
          task,
          "creature",
          sideOf(creatureSays, lines, c.name),
        );
        if (!reply) break;
        lines.push({ who: c.name, text: reply });
        await task.emit("dialogue.line", {
          id: c.id,
          who: c.name,
          text: reply,
        });
        if (GOODBYE.test(reply) || round === MAX_REPLIES - 1) break;
        const answer = await say(
          task,
          "default",
          sideOf(horseSays, lines, horseName),
        );
        if (!answer) break;
        lines.push({ who: horseName, text: answer });
        await task.emit("dialogue.line", {
          id: c.id,
          who: horseName,
          text: answer,
        });
        if (GOODBYE.test(answer)) break;
      }
      await task.emit("dialogue.end", { id: c.id, lines });
    },
    { key: `talk:${c.id}` },
  );
}

/** One line from a model, or "" when there is none to be had. */
async function say<S>(
  task: Task<HorseState, S>,
  model: string,
  messages: ReturnType<typeof sideOf>,
): Promise<string> {
  try {
    const reply = await task.complete(model, messages);
    return reply.text.trim().replace(/^"|"$/gu, "");
  } catch {
    return "";
  }
}

// ── Making a creature from a description ──────────────────────────────

const Design = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 48 }),
  kind: Type.String({ enum: [...CREATURE_KINDS] }),
  color: Type.String({ pattern: "^#[0-9a-fA-F]{6}$" }),
  accent: Type.String({ pattern: "^#[0-9a-fA-F]{6}$" }),
  size: Type.Union([
    Type.Literal("small"),
    Type.Literal("medium"),
    Type.Literal("large"),
  ]),
  first: Type.String({ minLength: 1, maxLength: 300 }),
  persona: Type.String({ minLength: 1, maxLength: 1200 }),
  spot: Type.String({ enum: [...SPOTS] }),
  hours: Type.Union([
    Type.Literal("day"),
    Type.Literal("morning"),
    Type.Literal("evening"),
  ]),
});

/** The `world` model, making a creature from what the human described. */
const designCreature = defineWorker({
  model: "world",
  system: `You bring a creature into a horse's world from a short description by a human. Choose the shape the map can draw that fits it best (kind), two colours, and a size. Name it ("the moss dragon", "Pip the beetle"). Write \`first\`: what the horse sees the moment it notices the creature, one or two sentences. Write \`persona\`: the creature's system prompt, in the second person ("You are …"), three to six sentences: its voice and way of speaking, what it wants, what it fears, its quirks, how it feels about the horse. Make it distinct, true to the description, and good company in a conversation. Choose where in the area it lives (spot) and when it is out (hours).`,
  result: Design,
});

/** The events of the creatures. */
export function creatureEvents(on: On) {
  return {
    speak_to: on({
      description:
        "Start a conversation with a creature you can see, by its id, with what you say first. You talk back and forth until one of you leaves; the whole conversation comes to you within the hour.",
      args: Type.Object({
        creature: Type.String({ minLength: 1 }),
        words: Type.String({ minLength: 1, maxLength: 600 }),
      }),
      run: ({ args, app }, loop) => {
        mustBeHere(app);
        const seen = placed(app).find((c) => c.id === args.creature && c.met);
        const c = allCreatures(app).find((x) => x.id === args.creature);
        if (!seen || !c)
          throw new Error(
            `you cannot see "${args.creature}" here; ${nearbyText(app) || "no creatures are in sight"}`,
          );
        app.horse.said = args.words;
        log(app, "said", `to ${c.name}: ${args.words}`);
        if (!c.speaks) {
          log(app, "creature", `${c.name} is simply not there any more.`);
          return `As soon as you speak, ${c.name} is simply not there. Only fog, and the feeling of being looked at.`;
        }
        converse(app, loop, c, args.words);
        return `You speak to ${c.name}. The conversation goes on; you will hear all of it within the hour.`;
      },
    }),
    "dialogue.line": on({
      internal: true,
      args: Type.Object({
        id: Type.String(),
        who: Type.String(),
        text: Type.String(),
      }),
      run: ({ args, app }) => {
        const creature = allCreatures(app).find((c) => c.id === args.id);
        if (creature && args.who === creature.name) {
          app.creatures.said = { id: args.id, text: args.text };
          log(app, "creature", `${creature.name}: ${args.text}`);
        } else {
          app.horse.said = args.text;
          log(app, "said", args.text);
        }
        return null;
      },
    }),
    "dialogue.end": on({
      internal: true,
      args: Type.Object({
        id: Type.String(),
        lines: Type.Array(
          Type.Object({ who: Type.String(), text: Type.String() }),
        ),
      }),
      run: ({ args, app }, loop) => {
        const talks = app.creatures.talks[args.id] ?? [];
        talks.push({ day: app.day.number, lines: args.lines });
        app.creatures.talks[args.id] = talks.slice(-8);
        app.creatures.said = null;
        loop.note(
          `*You talked with ${allCreatures(app).find((c) => c.id === args.id)?.name ?? "a creature"}:*\n${args.lines.map((l) => `${l.who}: ${l.text}`).join("\n")}`,
        );
        return null;
      },
    }),
    // The human describes a creature; a task makes it, and it appears.
    "creature.describe": on({
      args: Type.Object({
        description: Type.String({ minLength: 3, maxLength: 600 }),
      }),
      run: ({ args, app }, loop) => {
        const area = here(app);
        const where = app.horse.area;
        const input = {
          description: args.description,
          area: { name: area.name, biome: area.biome },
          creaturesAlready: allCreatures(app).map((c) => c.name),
        };
        loop.task("Imagining a creature", async (task) => {
          task.progress(args.description);
          const design = await task.run(designCreature, input);
          await task.emit("creature.made", { area: where, design });
        });
        return null;
      },
    }),
    "creature.made": on({
      internal: true,
      args: Type.Object({ area: Type.String(), design: Design }),
      run: ({ args, app }, loop) => {
        const d = args.design;
        const spot: Spot = SPOTS.find((s) => s === d.spot) ?? "center";
        const made: Made = {
          id: `made:${app.made.length + 1}`,
          name: d.name,
          kind: d.kind,
          color: d.color,
          accent: d.accent,
          size: d.size,
          first: d.first,
          persona: d.persona,
          area: args.area,
          spot,
          hours: d.hours,
          day: app.day.number,
        };
        app.made.push(made);
        log(app, "world", `${d.name} came into the world.`);
        loop.cue("creature", { id: made.id }, { to: "all" });
        // The horse finds out the way it finds out anything: by seeing it.
        const seen = app.horse.area === args.area ? notice(app) : "";
        if (seen) loop.note(`*${seen} It was not here a moment ago.*`);
        return { id: made.id, name: d.name };
      },
    }),
  };
}
