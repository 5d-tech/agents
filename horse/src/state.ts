// The horse's state: its schema, a fresh horse, loading and saving it, and
// the small helpers every part of the app uses. A state file from an older
// horse is read field by field: what still fits is kept, the rest starts
// fresh, so a horse never loses its diary to a new feature.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type EventDef, mismatch } from "@5d-tech/scene-loop";
import {
  type JsonObject,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { type Static, type TSchema, Type } from "typebox";
import { Look, plainLook } from "./body.ts";
import {
  type Area,
  areaKey,
  CREATURE_KINDS,
  homeArea,
  type Place,
  standTile,
} from "./map.ts";

/** The home area's key. */
export const HOME = areaKey(0, 0);

/** Wraps one event so its `args` schema types its handler: the app's `on`,
 * for the parts of the app that live in their own files. */
export type On = <T extends TSchema>(
  def: EventDef<T, HorseState, unknown>,
) => EventDef<T, HorseState, unknown>;

// ── Schemas ───────────────────────────────────────────────────────────

const LogEntry = Type.Object({
  hour: Type.Integer(),
  kind: Type.Union([
    Type.Literal("thought"),
    Type.Literal("did"),
    Type.Literal("said"),
    Type.Literal("asked"),
    Type.Literal("human"),
    Type.Literal("diary"),
    Type.Literal("identity"),
    Type.Literal("search"),
    Type.Literal("world"),
    Type.Literal("travel"),
    Type.Literal("found"),
    Type.Literal("wonder"),
    Type.Literal("creature"),
    Type.Literal("test"),
    Type.Literal("letter"),
    Type.Literal("dream"),
  ]),
  text: Type.String(),
});
export type LogEntry = Static<typeof LogEntry>;

const Day = Type.Object({
  /** 0 before the first day. */
  number: Type.Integer(),
  /** The local date the day started, YYYY-MM-DD. */
  date: Type.String(),
  /** Hours since waking: 0 at 06:00, HOURS_IN_A_DAY at bedtime. */
  hour: Type.Integer(),
  awake: Type.Boolean(),
  /** When the next hour begins (ms); null while an hour's turn runs. */
  nextHourAt: Type.Union([Type.Number(), Type.Null()]),
  /** The id of the day's turn that runs now, if any. */
  turn: Type.Union([Type.String(), Type.Null()]),
  /** Whether the host wakes the horse on its schedule (agent.json), so its
   * own morning timer stands down. */
  scheduled: Type.Optional(Type.Boolean()),
});

const PlaceSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  description: Type.String(),
  sprite: Type.String(),
  x: Type.Integer(),
  y: Type.Integer(),
  closer: Type.Optional(Type.String()),
  deeper: Type.Optional(Type.Array(Type.String())),
  item: Type.Optional(Type.String()),
  /** A thought of the horse's that this place echoes, and how. */
  echo: Type.Optional(Type.Object({ of: Type.String(), how: Type.String() })),
});

export const AreaCreatureSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 48 }),
  kind: Type.String({ enum: [...CREATURE_KINDS] }),
  nature: Type.String({ minLength: 1, maxLength: 300 }),
  spot: Type.String(),
});

const AreaSchema = Type.Object({
  x: Type.Integer(),
  y: Type.Integer(),
  name: Type.String(),
  biome: Type.String(),
  description: Type.String(),
  tiles: Type.Array(Type.String()),
  places: Type.Array(PlaceSchema),
  seen: Type.Optional(Type.Array(Type.String())),
  creature: Type.Optional(AreaCreatureSchema),
});

const Horse = Type.Object({
  /** The key of the area it is in. */
  area: Type.String(),
  /** Its tile in that area. */
  x: Type.Integer(),
  y: Type.Integer(),
  /** The id of the place it is at, or "" on a trail. */
  place: Type.String(),
  action: Type.String(),
  /** What it is doing, in its own words. */
  doing: Type.String(),
  /** What it last thought (its turn's last words). */
  thought: Type.String(),
  /** What it last said out loud to the human. */
  said: Type.String(),
  /** On its way into land nobody has seen yet. */
  travelling: Type.Union([
    Type.Object({ to: Type.String(), direction: Type.String() }),
    Type.Null(),
  ]),
  /** What it carries in its mouth, if anything. */
  carrying: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

const Need = Type.Number({ minimum: 0, maximum: 100 });

/** A creature the human described into the world. */
export const Made = Type.Object({
  id: Type.String(),
  name: Type.String(),
  kind: Type.String(),
  color: Type.String(),
  accent: Type.String(),
  size: Type.Union([
    Type.Literal("small"),
    Type.Literal("medium"),
    Type.Literal("large"),
  ]),
  first: Type.String(),
  persona: Type.String(),
  area: Type.String(),
  spot: Type.String(),
  hours: Type.Union([
    Type.Literal("day"),
    Type.Literal("morning"),
    Type.Literal("evening"),
  ]),
  day: Type.Integer(),
});
export type Made = Static<typeof Made>;

const HorseState = Type.Object({
  day: Day,
  horse: Horse,
  /** Every area there is, by key ("x,y"). */
  areas: Type.Record(Type.String(), AreaSchema),
  treats: Type.Array(Type.Object({ id: Type.String(), kind: Type.String() })),
  question: Type.Union([
    Type.Object({
      kind: Type.Union([Type.Literal("question"), Type.Literal("request")]),
      text: Type.String(),
    }),
    Type.Null(),
  ]),
  today: Type.Array(LogEntry),
  diary: Type.Array(
    Type.Object({
      day: Type.Integer(),
      title: Type.String(),
      content: Type.String(),
    }),
  ),
  identity: Type.Array(Type.String()),
  /** Questions the horse has about its world, and its theories. */
  mysteries: Type.Array(
    Type.Object({
      id: Type.String(),
      day: Type.Integer(),
      question: Type.String(),
      theory: Type.Union([Type.String(), Type.Null()]),
    }),
  ),
  /** The name it chose, and the ones it has had before. */
  name: Type.Object({
    now: Type.Union([Type.String(), Type.Null()]),
    before: Type.Array(Type.String()),
  }),
  /** How full each need is: 100 is satisfied, 0 desperate. */
  needs: Type.Object({ food: Need, water: Need, rest: Need, wonder: Need }),
  /** When the human was last there (ms), and when they came back. */
  human: Type.Object({
    seenAt: Type.Number(),
    /** Whether the horse was nudged to write during this absence. */
    nudged: Type.Boolean(),
    /** Hours since the horse last asked the human anything. */
    quiet: Type.Optional(Type.Integer({ minimum: 0 })),
  }),
  letters: Type.Array(
    Type.Object({
      id: Type.String(),
      day: Type.Integer(),
      text: Type.String(),
      read: Type.Boolean(),
    }),
  ),
  /** What happened at places, for the horse to remember there. */
  memories: Type.Array(
    Type.Object({
      area: Type.String(),
      place: Type.String(),
      day: Type.Integer(),
      text: Type.String(),
    }),
  ),
  /** How worn each tile is by the horse's hooves, 0 to 9, by area. */
  wear: Type.Record(Type.String(), Type.String()),
  /** How many times it has looked closely at a place ("area|place"). */
  looks: Type.Record(Type.String(), Type.Integer()),
  /** Things put down, by area. */
  dropped: Type.Array(
    Type.Object({
      area: Type.String(),
      x: Type.Integer(),
      y: Type.Integer(),
      name: Type.String(),
    }),
  ),
  /** When a place's item was last taken ("area|place" → day). */
  taken: Type.Record(Type.String(), Type.Integer()),
  creatures: Type.Object({
    /** The creatures it has met, by id. */
    met: Type.Array(Type.String()),
    /** The conversations with each, by id. */
    talks: Type.Record(
      Type.String(),
      Type.Array(
        Type.Object({
          day: Type.Integer(),
          lines: Type.Array(
            Type.Object({ who: Type.String(), text: Type.String() }),
          ),
        }),
      ),
    ),
    /** The last thing a creature said, for the scene's bubble. */
    said: Type.Union([
      Type.Object({ id: Type.String(), text: Type.String() }),
      Type.Null(),
    ]),
  }),
  /** The hidden truth of the world, once there is one, and what the horse
   * has found of it. */
  truth: Type.Union([
    Type.Object({
      text: Type.String(),
      clues: Type.Array(Type.String()),
      revealed: Type.Integer(),
      tests: Type.Array(
        Type.Object({
          day: Type.Integer(),
          test: Type.String(),
          outcome: Type.String(),
        }),
      ),
    }),
    Type.Null(),
  ]),
  dreams: Type.Array(Type.Object({ day: Type.Integer(), text: Type.String() })),
  /** Creatures the human described into the world. */
  made: Type.Array(Made),
  /** How it looks: colours of its choosing, and maybe a body of its own. */
  look: Look,
});
export type HorseState = Static<typeof HorseState>;

// ── A fresh horse ─────────────────────────────────────────────────────

/** The horse in its stable, at home. */
export function inStable(): HorseState["horse"] {
  const home = homeArea();
  const stable = home.places.find((place) => place.id === "stable");
  const at = stable ? standTile(home, stable) : { x: 3, y: 6 };
  return {
    area: HOME,
    ...at,
    place: "stable",
    action: "nap",
    doing: "asleep in the straw",
    thought: "",
    said: "",
    travelling: null,
    carrying: null,
  };
}

/** A horse that has never woken. */
export function fresh(now = 0): HorseState {
  return {
    day: {
      number: 0,
      date: "",
      hour: 0,
      awake: false,
      nextHourAt: null,
      turn: null,
    },
    horse: inStable(),
    areas: { [HOME]: homeArea() },
    treats: [],
    question: null,
    today: [],
    diary: [],
    identity: [],
    mysteries: [],
    name: { now: null, before: [] },
    needs: { food: 80, water: 70, rest: 100, wonder: 60 },
    human: { seenAt: now, nudged: false },
    letters: [],
    memories: [],
    wear: {},
    looks: {},
    dropped: [],
    taken: {},
    creatures: { met: [], talks: {}, said: null },
    truth: null,
    dreams: [],
    made: [],
    look: plainLook(),
  };
}

// ── Loading and saving ────────────────────────────────────────────────

const AnyObject = Type.Record(Type.String(), Type.Unknown());

/** A state from JSON: each field that fits its schema is kept, each that
 * does not starts fresh. A turn that was running when the agent stopped
 * is let go, and the day goes on at once. */
export function fromJson(value: JsonValue | undefined, now = 0): HorseState {
  const state = fresh(now);
  if (value === undefined || mismatch(AnyObject, value) !== undefined)
    return state;
  // SAFETY: `value` matched an object of any fields just above.
  const saved = value as JsonObject;
  for (const [key, schema] of Object.entries(HorseState.properties)) {
    const field = saved[key];
    if (field !== undefined && mismatch(schema, field) === undefined)
      Reflect.set(state, key, field);
  }
  if (!state.areas[HOME]) state.areas[HOME] = homeArea();
  if (!state.areas[state.horse.area]) state.horse = inStable();
  if (state.day.turn !== null) {
    state.day.turn = null;
    if (state.day.awake) state.day.nextHourAt = 0;
  }
  return state;
}

/** The state file, or a fresh horse when there is none or it is broken. */
export function load(path: string | undefined, now = 0): HorseState {
  if (path === undefined) return fresh(now);
  try {
    return fromJson(parseJsonText(readFileSync(path, "utf8")), now);
  } catch {
    return fresh(now);
  }
}

/** Writes the state file, when there is one. */
export function save(path: string | undefined, state: HorseState): void {
  if (path === undefined) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2));
}

// ── Helpers ───────────────────────────────────────────────────────────

/** The log keeps at most this many entries of today. */
const MAX_LOG = 160;

/** Adds one line to today's log. */
export function log(
  state: HorseState,
  kind: LogEntry["kind"],
  text: string,
): void {
  state.today.push({ hour: state.day.hour, kind, text });
  if (state.today.length > MAX_LOG) state.today.splice(0, 1);
}

/** The area the horse is in. */
export function here(state: HorseState): Area {
  return state.areas[state.horse.area] ?? state.areas[HOME] ?? homeArea();
}

/** The place the horse is at, if any. */
export function placeHere(state: HorseState): Place | undefined {
  return here(state).places.find((p) => p.id === state.horse.place);
}

/** "an apple", "a carrot"; a name that has its own article is kept. */
export function article(kind: string): string {
  if (/^(a|an|the|some) /iu.test(kind)) return kind;
  return /^[aeiou]/iu.test(kind) ? `an ${kind}` : `a ${kind}`;
}

/** Refuses a tool while the horse is asleep or on its way somewhere. */
export function mustBeHere(state: HorseState): void {
  if (!state.day.awake) throw new Error("you are asleep");
  if (state.horse.travelling)
    throw new Error(
      `you are still on your way ${state.horse.travelling.direction}; end your thoughts and you will arrive`,
    );
}

/** " On the way you find: …" for places seen for the first time, or "". */
export function sightings(found: readonly Place[]): string {
  if (found.length === 0) return "";
  return ` On the way you find: ${found.map((place) => `${place.id} (${place.name}: ${place.description})`).join("; ")}.`;
}

/** A place's key in the per-place records. */
export const placeKey = (area: string, place: string) => `${area}|${place}`;
