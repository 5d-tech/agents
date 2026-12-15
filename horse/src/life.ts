// The horse's inner life: its needs and mood, what it remembers of places,
// the hoofprints it wears into the map, the human coming and going, the
// letters it writes when they are away, and the name it gives itself. Code
// keeps all of it; the model feels it as words.

import { Type } from "typebox";
import { type Area, H, W } from "./map.ts";
import { type HorseState, log, type On } from "./state.ts";
import { seasonFor } from "./world.ts";

// ── Needs and mood ────────────────────────────────────────────────────

type Needs = HorseState["needs"];

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** Changes needs by the given amounts, each kept within 0 to 100. */
export function change(state: HorseState, by: Partial<Needs>): void {
  const needs = state.needs;
  needs.food = clamp(needs.food + (by.food ?? 0));
  needs.water = clamp(needs.water + (by.water ?? 0));
  needs.rest = clamp(needs.rest + (by.rest ?? 0));
  needs.wonder = clamp(needs.wonder + (by.wonder ?? 0));
}

/** An hour passes: the horse gets hungrier, thirstier, more tired, and
 * hungrier for something new. Summer makes it thirstier. */
export function passHour(state: HorseState): void {
  const summer = seasonFor(state.day.number) === "summer";
  change(state, { food: -7, water: summer ? -12 : -9, rest: -5, wonder: -6 });
}

/** A night's sleep: rested, and hungry and thirsty for the morning. */
export function morning(state: HorseState): void {
  const needs = state.needs;
  needs.rest = 100;
  needs.food = Math.max(30, needs.food - 20);
  needs.water = Math.max(25, needs.water - 25);
  needs.wonder = Math.max(40, needs.wonder);
}

/** Biomes with little to graze. */
const BARE = new Set(["rocky", "snowfield", "beach", "lake"]);

/** Whether there is water within a step of x, y. */
export function nearWater(area: Area, x: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy += 1)
    for (let dx = -1; dx <= 1; dx += 1) {
      const tile = area.tiles[y + dy]?.[x + dx];
      if (tile === "~" || tile === "=") return true;
    }
  return area.places.some(
    (p) =>
      ["pond", "well", "reeds"].includes(p.sprite) &&
      Math.abs(p.x - x) <= 1 &&
      Math.abs(p.y - y) <= 2,
  );
}

/** What an action does to the horse's needs where it is. Returns a
 * sentence on what it felt, or "". */
export function satisfy(state: HorseState, area: Area, action: string): string {
  const { x, y } = state.horse;
  const winter = seasonFor(state.day.number) === "winter";
  switch (action) {
    case "graze":
      if (BARE.has(area.biome)) return "There is little worth grazing here.";
      change(state, { food: winter ? 8 : 22 });
      return winter ? "The grass is thin and frosty; it barely helps." : "";
    case "drink":
      if (!nearWater(area, x, y)) return "There is no water here to drink.";
      change(state, { water: 45 });
      return "";
    case "nap":
      change(state, { rest: 25 });
      return "";
    case "roll":
      change(state, { rest: 4, wonder: 2 });
      return "";
    case "gallop":
      change(state, { rest: -8, wonder: 3 });
      return state.needs.rest < 20
        ? "You are too tired to gallop for long."
        : "";
    case "trot":
      change(state, { rest: -4 });
      return "";
    default:
      return "";
  }
}

/** Words for how full a need is, from desperate to satisfied. */
const WORDS = {
  food: ["starving", "hungry", "a little peckish", "well fed"],
  water: ["parched", "thirsty", "a little thirsty", "not thirsty"],
  rest: ["exhausted", "tired", "a bit tired", "full of energy"],
  wonder: [
    "aching for something new",
    "restless with curiosity",
    "curious",
    "full of new things",
  ],
} as const satisfies Record<
  keyof Needs,
  readonly [string, string, string, string]
>;

/** One need in words. */
const word = (need: keyof Needs, value: number) =>
  WORDS[need][value < 15 ? 0 : value < 40 ? 1 : value < 70 ? 2 : 3];

/** How long away the human must be before the horse misses them. */
const LONELY_MS = 6 * 60 * 60 * 1000;

/** The horse's mood, from its needs, the human and its open
 * questions. */
export function mood(state: HorseState, now: number): string {
  const n = state.needs;
  if (!state.day.awake) return "asleep";
  if (n.rest < 15) return "exhausted";
  if (n.food < 15 || n.water < 15) return "miserable";
  if (n.rest < 35) return "sleepy";
  if (n.food < 35 || n.water < 35) return "grumpy";
  if (now - state.human.seenAt > LONELY_MS) return "lonely";
  if (n.wonder < 30) return "restless";
  const open = state.mysteries.filter((m) => !m.theory).length;
  if (open >= 3) return "uneasy";
  if (n.wonder > 80 && n.food > 55) return "delighted";
  if (n.rest > 70 && n.food > 60 && n.water > 60) return "playful";
  return "content";
}

/** How the horse feels, in words, for the model. */
export function feelings(state: HorseState, now: number): string {
  const n = state.needs;
  return `You feel ${word("food", n.food)}, ${word("water", n.water)}, ${word("rest", n.rest)}, and ${word("wonder", n.wonder)}. Your mood: ${mood(state, now)}.`;
}

// ── Memories of places ────────────────────────────────────────────────

const MAX_MEMORIES = 300;

/** Remembers what the horse thought at the place it is at. */
export function remember(state: HorseState, text: string): void {
  const place = state.horse.place;
  if (!place || !text.trim()) return;
  state.memories.push({
    area: state.horse.area,
    place,
    day: state.day.number,
    text: text.trim().slice(0, 240),
  });
  if (state.memories.length > MAX_MEMORIES) state.memories.splice(0, 1);
}

/** What the horse remembers of a place from earlier days, or "". */
export function recall(state: HorseState, area: string, place: string): string {
  const before = state.memories
    .filter(
      (m) => m.area === area && m.place === place && m.day < state.day.number,
    )
    .slice(-2);
  if (before.length === 0) return "";
  return ` You remember being here before: ${before.map((m) => `on day ${m.day}, "${m.text}"`).join("; ")}.`;
}

// ── Hoofprints ────────────────────────────────────────────────────────

/** Wears the tiles the horse walked over, a step deeper each time. */
export function wear(
  state: HorseState,
  area: string,
  path: readonly { x: number; y: number }[],
): void {
  const cells = [...(state.wear[area] ?? "0".repeat(W * H))];
  for (const step of path) {
    const at = step.y * W + step.x;
    cells[at] = String(Math.min(9, Number(cells[at] ?? 0) + 1));
  }
  state.wear[area] = cells.join("");
}

/** Each morning the grass grows back a little over every print. */
export function fadeWear(state: HorseState): void {
  for (const [area, cells] of Object.entries(state.wear))
    state.wear[area] = [...cells]
      .map((c) => String(Math.max(0, Number(c) - 1)))
      .join("");
}

/** An area's wear as rows of digits, for the scene. */
export function wearRows(state: HorseState, area: string): string[] {
  const cells = state.wear[area] ?? "0".repeat(W * H);
  return Array.from({ length: H }, (_, y) => cells.slice(y * W, y * W + W));
}

// ── The human, letters and the name ───────────────────────────────────

/** Away this long, and the human's return is something the horse notices. */
const AWAY_MS = 2 * 60 * 60 * 1000;

/** The scene says the human is there every minute; a little longer than
 * that since the last word and they have stepped away. */
const PRESENT_MS = 150_000;

/** Hours the horse goes without asking the human anything before it is
 * reminded that they are there to ask. */
const QUIET_HOURS = 2;

/** Whether the human is watching right now. */
export function humanHere(state: HorseState, now: number): boolean {
  return now - state.human.seenAt < PRESENT_MS;
}

/** Counts an hour that passed without a question to the human. */
export function quietHour(state: HorseState): void {
  state.human.quiet = (state.human.quiet ?? 0) + 1;
}

/** If the human is watching and the horse has not asked them anything for a
 * while, a reminder that they are there to ask. Empty when not. */
export function askNudge(state: HorseState, now: number): string {
  if (!state.day.awake || state.question || !humanHere(state, now)) return "";
  if ((state.human.quiet ?? 0) < QUIET_HOURS) return "";
  const open = state.mysteries.find((m) => !m.theory);
  const about = open
    ? ` You could ask what they make of "${open.question}".`
    : "";
  return `*The human is here, watching you, and you have not asked them anything for a while. They know things about the world beyond your valley that you never will on your own. Ask them something (ask_human_question), or ask them for something (ask_human_for_thing).${about}*`;
}

/** If the human has been gone long enough, a nudge to write to them, once
 * per absence; else "". */
export function letterNudge(
  state: HorseState,
  now: number,
  afterMs: number,
): string {
  const away = now - state.human.seenAt;
  if (!state.day.awake || state.human.nudged || away < afterMs) return "";
  state.human.nudged = true;
  return `*The human has not been here for ${Math.round(away / 3_600_000)} hours. You could write them a letter (write_letter); it will wait for them.*`;
}

/** The name, as the horse is told it. */
export function nameText(state: HorseState): string {
  const { now, before } = state.name;
  if (!now)
    return "You have not chosen a name for yourself yet. When you feel ready, choose one with choose_name.";
  return `Your name is ${now}.${before.length ? ` (You were called ${before.join(", then ")} before.)` : ""}`;
}

/** The events of the inner life that the model and the scene raise. */
export function lifeEvents(on: On, now: () => number) {
  return {
    choose_name: on({
      description:
        "Choose a name for yourself, or a new one. It is yours: choose it when it feels right, for reasons of your own.",
      args: Type.Object({
        name: Type.String({ minLength: 1, maxLength: 40 }),
        why: Type.Optional(Type.String({ maxLength: 300 })),
      }),
      run: ({ args, app }) => {
        const old = app.name.now;
        if (old && old !== args.name) app.name.before.push(old);
        app.name.now = args.name;
        log(
          app,
          "identity",
          `named itself ${args.name}${args.why ? `: ${args.why}` : ""}`,
        );
        return `Your name is ${args.name}.`;
      },
    }),
    write_letter: on({
      description:
        "Write the human a letter. It waits for them until they read it. Good for when they have been away.",
      args: Type.Object({
        text: Type.String({ minLength: 1, maxLength: 2000 }),
      }),
      run: ({ args, app }, loop) => {
        app.letters.push({
          id: loop.id,
          day: app.day.number,
          text: args.text,
          read: false,
        });
        log(app, "letter", args.text.slice(0, 80));
        loop.cue("letter", null, { to: "all" });
        return "Your letter waits for the human.";
      },
    }),
    "letter.read": on({
      args: Type.Object({ id: Type.String() }),
      run: ({ args, app }, loop) => {
        const letter = app.letters.find((l) => l.id === args.id);
        if (!letter || letter.read) return null;
        letter.read = true;
        log(app, "world", "The human read the horse's letter.");
        loop.note(`*The human read your letter from day ${letter.day}.*`);
        return null;
      },
    }),
    // The human opened the letters: every one waiting is read.
    "letters.open": on({
      run: ({ app }, loop) => {
        const unread = app.letters.filter((l) => !l.read);
        if (unread.length === 0) return null;
        for (const letter of unread) letter.read = true;
        log(app, "world", "The human read the horse's letters.");
        loop.note(
          `*The human read your letter${unread.length > 1 ? "s" : ""} from day ${unread.map((l) => l.day).join(", ")}.*`,
        );
        return null;
      },
    }),
    // The scene says the human is there, every minute while it is open.
    "human.here": on({
      run: ({ app }, loop) => {
        const away = now() - app.human.seenAt;
        if (away > AWAY_MS && app.day.number > 0) {
          const hours = Math.round(away / 3_600_000);
          log(app, "world", `The human came back after ${hours} hours.`);
          loop.note(
            `*The human is back, after ${hours} hours away. Ask them where they have been, or tell them what happened while they were gone.*`,
          );
        }
        app.human.seenAt = now();
        app.human.nudged = false;
        return null;
      },
    }),
  };
}
