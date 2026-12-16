// The horse: an AI that believes it is a horse, living one day at a time in
// a world that grows as it explores and slowly reveals itself. A scene app
// on @5d-tech/scene-loop.
//
// The day is code. It starts at 08:00 each morning (or when the human asks
// for the next day), and each hour is one model turn: the timer `hour.next`
// is derived from state, so a restart picks the day up where it was. The
// horse forgets yesterday's conversation when it wakes; its diary, its
// identity, its name, its questions, its dreams and the map are what it
// keeps.
//
// The parts, each in its own file:
//   map.ts        the world's areas, tiles, fog and places
//   life.ts       needs and mood, memories of places, hoofprints, the
//                 human coming and going, letters, its name
//   creatures.ts  the creatures, each an agent with its own prompt, and
//                 conversations between them and the horse
//   truth.ts      the hidden truth, experiments, deeper looks, dreams
//   items.ts      things to pick up, carry and put down
//
//   input                                    piece
//   the 08:00 wake-up, the first one          the host's schedule (the
//                                             DAWN prompt), or where there
//                                             is none, timer `day.wake`
//   each hour of the day                      timer `hour.next` → a turn
//   "start the next day" in the chat          tool `day.next` (also a button)
//   a treat left on the fence                 scene event, code only, a note
//   walking, acting, diary, identity, name    the model's tools, code only
//   travelling into unexplored land           tool → task (world model) →
//                                             `area.designed` → it arrives
//   talking with a creature                   tool → task: a conversation
//                                             between two prompts → notes
//   an experiment on the world                tool → task (world model)
//   a dream                                   bedtime → task → a note
//   the human, there or away                  scene heartbeat; a letter
//   a creature the human describes            scene → task → it appears
//   a web search                              a task on the runtime's
//                                             `web_search`; the result is a
//                                             note for the next hour

import {
  defineWorker,
  type Loop,
  sceneApp,
  type TurnRun,
} from "@5d-tech/scene-loop";
import type { ChatMessage } from "@5d-tech/agent-core";
import { Type } from "typebox";
import { creatureEvents, nearbyText, notice, placed } from "./creatures.ts";
import {
  ECHO_RULES,
  EchoSchema,
  echoStrength,
  isStrength,
  mindOf,
  placeEcho,
  STRENGTHS,
} from "./echoes.ts";
import { edible, itemEvents, lyingIn, within } from "./items.ts";
import {
  askNudge,
  change,
  fadeWear,
  feelings,
  letterNudge,
  lifeEvents,
  mood,
  morning,
  nameText,
  passHour,
  quietHour,
  recall,
  remember,
  satisfy,
  wear,
  wearRows,
} from "./life.ts";
import { lookEvents, lookText } from "./look.ts";
import {
  type Area,
  areaKey,
  BIOMES,
  type Design,
  DIRECTIONS,
  type Direction,
  distanceFromHome,
  entryFor,
  fallbackDesign,
  fogged,
  freeTileNear,
  isDirection,
  isSprite,
  layOut,
  MAX_PLACES,
  neighbourKey,
  type Place,
  placeSeen,
  reveal,
  route,
  SPOTS,
  SPRITES,
  slug,
  standTile,
  towards,
  unexplored,
  walk,
} from "./map.ts";
import {
  ARRIVALS,
  answered,
  BEDTIME,
  DAWN,
  hourPassed,
  identityBlock,
  mysteriesBlock,
  SYSTEM,
  THINK,
  WAKE,
} from "./prompt.ts";
import scene from "./scene.html" with { type: "text" };
import {
  AreaCreatureSchema,
  article,
  HOME,
  type HorseState,
  here,
  inStable,
  load,
  log,
  mustBeHere,
  save,
  sightings,
} from "./state.ts";
import { hints, lookAt, startDream, truthEvents } from "./truth.ts";
import {
  ACTIONS,
  clockTime,
  HOURS_IN_A_DAY,
  localDate,
  MAX_TREATS,
  seasonFor,
  TREATS,
  WAKE_HOUR,
} from "./world.ts";

export type { HorseState } from "./state.ts";

// Bun imports the file as text; its types call every .html a bundle.
const HTML = String(scene);

// ── What the model reads ──────────────────────────────────────────────

/** The area it is in: its places, what is here, the ways on. */
function areaText(state: HorseState): string {
  if (state.day.number === 0) return "You have not woken up yet.";
  const area = here(state);
  const lines = [
    `You are in ${area.name}${area.x === 0 && area.y === 0 ? " (home)" : ""}: ${area.description}`,
    "Places you have found here (go_to with the id):",
    ...area.places
      .filter((place) => placeSeen(area, place))
      .map((place) => `- ${place.id}: ${place.name}. ${place.description}`),
  ];
  const hidden = unexplored(area);
  if (hidden.length > 0)
    lines.push(
      `You have not seen all of this area yet. Unexplored parts (wander toward one to look): ${hidden.join(", ")}.`,
    );
  lines.push(
    "Ways on (travel):",
    ...DIRECTIONS.map((direction) => {
      const next = neighbourKey(area.x, area.y, direction);
      const known = state.areas[next.key];
      return `- ${direction}: ${known ? known.name : "unexplored"}`;
    }),
  );
  return lines.join("\n");
}

/** The moment: the time, where it is, how it feels, what is around. */
function nowText(state: HorseState, now: number): string {
  const { day, horse } = state;
  if (day.number === 0) return "You have not woken up yet.";
  const area = here(state);
  const place = area.places.find((p) => p.id === horse.place);
  const lines = [
    day.awake
      ? `Day ${day.number}, ${clockTime(day.hour)}, ${seasonFor(day.number)}. ${HOURS_IN_A_DAY - day.hour} hours left before bedtime.`
      : `Day ${day.number} is over. It is night and you are asleep in your stable.`,
    horse.travelling
      ? `You are on your way ${horse.travelling.direction}, into land you have never seen.`
      : `You are ${place ? `at ${place.name}` : "on a trail"}, ${horse.doing}.`,
    feelings(state, now),
  ];
  if (horse.carrying) lines.push(`You are carrying ${horse.carrying}.`);
  const things = within(state);
  if (things.length > 0)
    lines.push(`Here you could pick up: ${things.join(", ")}.`);
  const near = nearbyText(state);
  if (near) lines.push(near);
  lines.push(
    state.treats.length === 0
      ? "There are no treats on the fence post at home."
      : `On the fence post at home: ${state.treats.map((treat) => article(treat.kind)).join(", ")}.`,
  );
  if (state.question)
    lines.push(
      `You are waiting for the human to answer your ${state.question.kind}: "${state.question.text}"`,
    );
  return lines.join("\n");
}

// ── Walking ───────────────────────────────────────────────────────────

/** Walks the horse to a tile of its area: reveals what it passes, wears
 * the way, and moves it. Returns the places seen for the first time. */
function stroll(state: HorseState, to: { x: number; y: number }): Place[] {
  const area = here(state);
  const from = { x: state.horse.x, y: state.horse.y };
  wear(state, state.horse.area, [from, ...route(area, from, to)]);
  const found = walk(area, from, to);
  state.horse.x = to.x;
  state.horse.y = to.y;
  return found;
}

/** " " plus the creatures seen for the first time, or "". */
const met = (state: HorseState) => {
  const seen = notice(state);
  return seen ? ` ${seen}` : "";
};

// ── Designing new land ────────────────────────────────────────────────

const DesignSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 48 }),
  biome: Type.String({ enum: [...BIOMES] }),
  description: Type.String({ minLength: 1, maxLength: 320 }),
  places: Type.Array(
    Type.Object({
      name: Type.String({ minLength: 1, maxLength: 48 }),
      description: Type.String({ minLength: 1, maxLength: 260 }),
      sprite: Type.String({ enum: [...SPRITES] }),
      spot: Type.String({ enum: [...SPOTS] }),
      closer: Type.Optional(Type.String({ maxLength: 320 })),
      deeper: Type.Optional(Type.String({ maxLength: 320 })),
      item: Type.Optional(Type.String({ maxLength: 48 })),
    }),
    { minItems: 2, maxItems: 6 },
  ),
  creature: Type.Optional(AreaCreatureSchema),
  echo: Type.Optional(EchoSchema),
});

/** The `world` model: designs one new area of the horse's world. */
const designArea = defineWorker({
  model: "world",
  system: `You design one new area of the world a horse lives in, the moment the horse first walks into it. The horse's home is a gentle pastoral valley with a stable, a meadow, a river, an orchard and pine woods. Near home the land is ordinary countryside; the further away (distanceFromHome), the older, wilder and stranger it may become, a little magical, but never cruel. Make it fit its neighbours: a forest, a river or hills next door can carry on into this area. Let it carry, faintly, the hints you are given about what is really going on. ${ECHO_RULES} Name it like a place on an old map ("the Bramble Hollow"). Give 3 to 5 places a horse can walk to, stand by, look at, eat or drink from, each with a sprite the map can draw and a spot in the area. Descriptions are short and sensory, written for the horse. For each place also give \`closer\`: what the horse notices when it examines it closely; in about one place in three, let that hold something that does not quite add up (a repetition, a seam, a sound with no source, an edge that feels unfinished), subtle and never explained. Some places may have \`deeper\` (what it sees looking again) or an \`item\` it could pick up ("a blue feather"). More often the further from home, give the area a \`creature\` that lives here (spot: one of the places' spots), with a \`nature\` written as its own system prompt ("You are …": its voice, what it wants, what it fears, how it feels about horses). Do not repeat names already used.`,
  result: DesignSchema,
});

/** Starts the task that designs the area at `key` for a horse heading
 * `direction`. With the same key, a running one is returned instead. */
function exploreTask<S>(
  state: HorseState,
  loop: Loop<HorseState, S>,
  direction: Direction,
): void {
  const from = here(state);
  const next = neighbourKey(from.x, from.y, direction);
  const neighbours = DIRECTIONS.flatMap((d) => {
    const area = state.areas[neighbourKey(next.x, next.y, d).key];
    return area
      ? [
          {
            direction: d,
            name: area.name,
            biome: area.biome,
            description: area.description,
          },
        ]
      : [];
  });
  const distance = distanceFromHome(next.x, next.y);
  const strength = echoStrength(state, distance);
  const input = {
    direction,
    distanceFromHome: distance,
    neighbours,
    namesAlreadyUsed: Object.values(state.areas).map((area) => area.name),
    mind: mindOf(state),
    echoStrength: strength,
    hints: hints(state),
  };
  loop.task(
    `Exploring ${direction}`,
    async (task) => {
      task.progress("The horse walks into unknown land");
      let design: Design;
      try {
        design = await task.run(designArea, input);
      } catch {
        design = fallbackDesign(next.x, next.y);
      }
      await task.emit("area.designed", {
        key: next.key,
        x: next.x,
        y: next.y,
        direction,
        design,
        strength,
      });
    },
    { key: `area:${next.key}` },
  );
}

/** Moves the horse into the area at `key`, in from `direction`. */
function arrive(
  state: HorseState,
  key: string,
  direction: Direction,
): Area | undefined {
  const area = state.areas[key];
  if (!area) return undefined;
  const at = entryFor(direction);
  const back = { north: "south", south: "north", east: "west", west: "east" }[
    direction
  ];
  state.horse = {
    ...state.horse,
    area: key,
    ...at,
    place: "",
    action: "stand",
    doing: `just arrived from the ${back}`,
    travelling: null,
  };
  reveal(area, at.x, at.y);
  wear(state, key, [at]);
  return area;
}

// ── The turn ──────────────────────────────────────────────────────────

/** Tool steps in one hour. */
const MAX_ROUNDS = 8;

/** Whether a message is the start of a day. */
const wakes = (message: ChatMessage) =>
  message.role === "user" && message.content.includes(WAKE);

/** The conversation the horse remembers: from this morning on. The system
 * prompt stays; whatever came before the last wake-up is forgotten, as the
 * original horse forgot when it slept. */
export function today(messages: readonly ChatMessage[]): ChatMessage[] {
  const [system, ...rest] = messages;
  if (system === undefined) return [];
  let from = 0;
  for (let at = rest.length - 1; at >= 0; at -= 1) {
    const message = rest[at];
    if (message !== undefined && wakes(message)) {
      from = at;
      break;
    }
  }
  return [system, ...rest.slice(from)];
}

/** One turn of the horse: the default tool loop over today's memory. A
 * turn that gives nothing at all is nudged, as the original was, up to
 * three times. */
async function horseTurn(run: TurnRun): Promise<void> {
  const messages = today(run.messages);
  let empty = 0;
  let acted = false;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    for (const text of run.steering())
      messages.push({ role: "user", content: text });
    const reply = await run.complete(messages);
    const text = reply.text.trim();
    if (reply.calls.length === 0 || !reply.echo) {
      if (text) return run.say(text);
      if (acted || empty >= 3) return;
      empty += 1;
      messages.push({ role: "user", content: THINK });
      continue;
    }
    if (text) run.say(text);
    acted = true;
    messages.push(reply.echo);
    for (const call of reply.calls) messages.push(await run.answer(call));
  }
}

// ── The app ───────────────────────────────────────────────────────────

export type HorseOptions = {
  /** Where the horse is kept; default: in memory only. */
  stateFile?: string;
  /** The time now; tests pass their clock. */
  now?: () => number;
  /** How long an hour of the horse's day lasts, in ms. Default: 20 seconds. */
  hourMs?: number;
  /** How long the day waits for the human to answer a question, in ms.
   * Default: three minutes. */
  answerWaitMs?: number;
  /** When the horse wakes each morning, "HH:MM" local, where the host does
   * not wake it on the manifest's schedule. Default: 08:00. */
  wakeAt?: string;
  /** How long the human is away before the horse thinks of writing. Default:
   * three hours. */
  letterAfterMs?: number;
};

export function createHorse(options: HorseOptions = {}) {
  const now = options.now ?? Date.now;
  const hourMs = options.hourMs ?? 20_000;
  const answerWaitMs = options.answerWaitMs ?? 180_000;
  const wakeAt = options.wakeAt ?? "08:00";
  const letterAfterMs = options.letterAfterMs ?? 3 * 60 * 60 * 1000;

  /** Starts a day: the horse wakes in its stable. */
  const wakeUp = <S>(state: HorseState, loop: Loop<HorseState, S>) => {
    const scheduled = state.day.scheduled;
    state.day = {
      number: state.day.number + 1,
      date: localDate(now()),
      hour: 0,
      awake: true,
      nextHourAt: null,
      turn: null,
    };
    // The host keeps waking it once it has.
    if (scheduled) state.day.scheduled = true;
    state.horse = {
      ...inStable(),
      action: "stand",
      doing: "just waking up in the straw",
      carrying: state.horse.carrying ?? null,
    };
    state.question = null;
    state.today = [];
    morning(state);
    fadeWear(state);
    log(
      state,
      "world",
      `Day ${state.day.number} begins at ${clockTime(0)}. It is ${seasonFor(state.day.number)}.`,
    );
    const seen = notice(state);
    if (seen) loop.note(`*${seen}*`);
    state.day.turn = loop.turn(WAKE);
  };

  return sceneApp({
    title: "Horse",
    description:
      "A sentient AI that believes it is a horse, living one day at a time in a world that slowly reveals itself.",
    html: HTML,

    state: {
      app: {
        load: () => load(options.stateFile, now()),
        save: (state) => save(options.stateFile, state),
      },
    },

    views: {
      // What the model reads: the area (changes when it moves on or finds
      // something) and the moment (changes all the time).
      here: { of: ({ app }) => areaText(app), model: true },
      now: { of: ({ app }) => nowText(app, now()), model: true },
      clock: {
        of: ({ app }) => ({
          day: app.day.number,
          hour: app.day.hour,
          time: app.day.awake ? clockTime(app.day.hour) : "night",
          // The scene's light: 0 at waking, 1 at bedtime.
          progress: app.day.awake ? app.day.hour / HOURS_IN_A_DAY : 1,
          awake: app.day.awake,
          season: seasonFor(Math.max(1, app.day.number)),
          wakeHour: WAKE_HOUR,
          hours: HOURS_IN_A_DAY,
          wakeAt,
          thinking: app.day.turn !== null,
          // The scene counts down to it.
          nextHourAt: app.day.nextHourAt,
        }),
      },
      area: {
        of: ({ app }) => {
          // Only what the horse has seen: the rest is fog.
          const area = fogged(here(app));
          const key = areaKey(area.x, area.y);
          return {
            key,
            ...area,
            home: area.x === 0 && area.y === 0,
            wear: wearRows(app, key),
            things: lyingIn(app, key),
            exits: Object.fromEntries(
              DIRECTIONS.map((direction) => [
                direction,
                app.areas[neighbourKey(area.x, area.y, direction).key]?.name ??
                  null,
              ]),
            ),
          };
        },
      },
      map: {
        of: ({ app }) => ({
          at: { x: here(app).x, y: here(app).y },
          travelling: app.horse.travelling?.direction ?? null,
          areas: Object.values(app.areas).map((area) => ({
            x: area.x,
            y: area.y,
            name: area.name,
            biome: area.biome,
          })),
        }),
      },
      horse: {
        of: ({ app }) => ({
          ...app.horse,
          carrying: app.horse.carrying ?? null,
          travelling: app.horse.travelling?.direction ?? null,
        }),
      },
      life: {
        of: ({ app }) => ({
          name: app.name.now,
          needs: app.needs,
          mood: mood(app, now()),
        }),
      },
      creatures: {
        of: ({ app }) => {
          const said = app.creatures.said;
          return placed(app).map((c) => ({
            ...c,
            says: said && said.id === c.id ? said.text : null,
          }));
        },
      },
      treats: { of: ({ app }) => app.treats.map((treat) => treat.kind) },
      question: { of: ({ app }) => app.question },
      today: { of: ({ app }) => app.today },
      diary: { of: ({ app }) => [...app.diary].reverse() },
      dreams: { of: ({ app }) => [...app.dreams].reverse() },
      identity: { of: ({ app }) => app.identity },
      look: { of: ({ app }) => app.look },
      mysteries: { of: ({ app }) => [...app.mysteries].reverse() },
      letters: { of: ({ app }) => [...app.letters].reverse() },
    },

    timers: {
      // Each morning, and at once for a horse that never woke. From app
      // state, so it is in every open chat: the handler runs it once.
      "day.wake": ({ app }) => {
        if (app.day.number === 0) return [{ at: 0 }];
        // A host that wakes the horse on its schedule keeps the time, in
        // the person's own time zone; this timer is for one that does not.
        return app.day.awake || app.day.scheduled ? [] : [{ daily: wakeAt }];
      },
      "hour.next": ({ app }) =>
        app.day.awake && app.day.nextHourAt !== null
          ? [
              {
                at: app.day.nextHourAt,
                args: { day: app.day.number, hour: app.day.hour },
              },
            ]
          : [],
    },

    events: (on) => ({
      ...lifeEvents(on, now),
      ...creatureEvents(on),
      ...truthEvents(on),
      ...itemEvents(on),
      ...lookEvents(on),

      // ── The day ──────────────────────────────────────────────────────
      "day.wake": on({
        internal: true,
        run: ({ app }, loop) => {
          // Once a day: another chat's timer, or a restart, may fire it
          // again.
          if (app.day.awake) return;
          if (app.day.number > 0 && app.day.date === localDate(now())) return;
          wakeUp(app, loop);
        },
      }),
      "day.next": on({
        description:
          "Only when the human asks for it: ends today and starts the next day, when you wake up in your stable. Never use it on your own.",
        run: ({ app, origin }, loop) => {
          // The model may start a new day only from the human's turn, not
          // from one of the day's hours.
          if (origin === "tool" && app.day.awake && app.day.turn !== null)
            throw new Error(
              "only the human can start a new day; finish your hour",
            );
          wakeUp(app, loop);
          return { day: app.day.number };
        },
      }),
      "hour.next": on({
        internal: true,
        args: Type.Object({ day: Type.Integer(), hour: Type.Integer() }),
        run: ({ args, app }, loop) => {
          const { day } = app;
          // Once: every open chat has this timer.
          if (
            !day.awake ||
            day.turn !== null ||
            day.number !== args.day ||
            day.hour !== args.hour
          )
            return;
          if (app.question) {
            loop.note(
              `The human did not answer your ${app.question.kind}: "${app.question.text}"`,
            );
            app.question = null;
          }
          // A journey whose task stopped (a closed chat, a restart) starts
          // again; one that is still running is left to finish.
          const travelling = app.horse.travelling;
          if (travelling && isDirection(travelling.direction))
            exploreTask(app, loop, travelling.direction);
          day.hour += 1;
          day.nextHourAt = null;
          passHour(app);
          quietHour(app);
          const nudge =
            letterNudge(app, now(), letterAfterMs) || askNudge(app, now());
          if (nudge) loop.note(nudge);
          const seen = notice(app);
          if (seen) loop.note(`*${seen}*`);
          day.turn = loop.turn(
            day.hour >= HOURS_IN_A_DAY
              ? BEDTIME
              : hourPassed(day.hour, HOURS_IN_A_DAY),
          );
        },
      }),
      "turn.end": on({
        internal: true,
        args: Type.Object({
          turnId: Type.String(),
          text: Type.String(),
          stopReason: Type.String(),
        }),
        run: ({ args, app }, loop) => {
          const text = args.text.trim();
          if (text) {
            app.horse.thought = text;
            log(app, "thought", text);
            remember(app, text);
          }
          const { day } = app;
          if (args.turnId !== day.turn) return;
          day.turn = null;
          if (day.hour >= HOURS_IN_A_DAY) {
            day.awake = false;
            day.nextHourAt = null;
            app.question = null;
            // However far it wandered, it sleeps at home.
            app.horse = {
              ...inStable(),
              thought: app.horse.thought,
              said: app.horse.said,
              carrying: app.horse.carrying ?? null,
            };
            log(
              app,
              "world",
              "Night falls. The horse is asleep in its stable.",
            );
            startDream(app, loop);
            return;
          }
          day.nextHourAt = now() + (app.question ? answerWaitMs : hourMs);
        },
      }),

      // ── The world ────────────────────────────────────────────────────
      go_to: on({
        description:
          "Walk to a place you have found in the area you are in, by its id.",
        args: Type.Object({ place: Type.String({ minLength: 1 }) }),
        run: ({ args, app }) => {
          mustBeHere(app);
          const area = here(app);
          const known = area.places.filter((p) => placeSeen(area, p));
          const place = known.find((p) => p.id === args.place);
          if (!place)
            throw new Error(
              `you have not found "${args.place}" here; the places you know here are ${known.map((p) => p.id).join(", ")}. Wander to find more.`,
            );
          const from = area.places.find((p) => p.id === app.horse.place);
          const found = stroll(app, standTile(area, place));
          app.horse.place = place.id;
          app.horse.action = "stand";
          app.horse.doing = `standing at ${place.name}`;
          if (from?.id !== place.id)
            log(
              app,
              "did",
              `walked ${from ? `from ${from.name} ` : ""}to ${place.name}`,
            );
          return `You are at ${place.name}. ${place.description}${recall(app, app.horse.area, place.id)}${sightings(found)}${met(app)}`;
        },
      }),
      examine: on({
        description:
          "Walk to a place you have found here and look at it closely, by its id. Things here are not always what they seem; each time you come back, you may see more.",
        args: Type.Object({ place: Type.String({ minLength: 1 }) }),
        run: ({ args, app }) => {
          mustBeHere(app);
          const area = here(app);
          const place = area.places.find(
            (p) => p.id === args.place && placeSeen(area, p),
          );
          if (!place)
            throw new Error(
              `you have not found "${args.place}" here; wander to find more`,
            );
          const found = stroll(app, standTile(area, place));
          app.horse.place = place.id;
          app.horse.action = "gaze";
          app.horse.doing = `looking closely at ${place.name}`;
          change(app, { wonder: 8 });
          log(app, "did", `looked closely at ${place.name}`);
          return `You look closely at ${place.name}. ${lookAt(app, place)}${recall(app, app.horse.area, place.id)}${sightings(found)}${met(app)}`;
        },
      }),
      wonder: on({
        description:
          "Write down a question about your world that you want to get to the bottom of. It stays with you from day to day until you have a theory.",
        args: Type.Object({ question: Type.String({ minLength: 1 }) }),
        run: ({ args, app }) => {
          const id = `m${app.mysteries.length + 1}`;
          app.mysteries.push({
            id,
            day: app.day.number,
            question: args.question,
            theory: null,
          });
          log(app, "wonder", args.question);
          return `Written down as ${id}.`;
        },
      }),
      theorize: on({
        description:
          "Record what you now think is the answer to one of your questions, by its id. You can change your theory later.",
        args: Type.Object({
          id: Type.String({ minLength: 1 }),
          theory: Type.String({ minLength: 1 }),
        }),
        run: ({ args, app }) => {
          const mystery = app.mysteries.find((m) => m.id === args.id);
          if (!mystery) throw new Error(`there is no question ${args.id}`);
          mystery.theory = args.theory;
          log(
            app,
            "wonder",
            `a theory about "${mystery.question}": ${args.theory}`,
          );
          return "Noted.";
        },
      }),
      wander: on({
        description:
          "Wander toward a part of the area you are in, to see what is there. You see a few steps around you as you go. Returns what you found.",
        args: Type.Object({ toward: Type.String({ enum: [...SPOTS] }) }),
        run: ({ args, app }) => {
          mustBeHere(app);
          const area = here(app);
          const spot = SPOTS.find((s) => s === args.toward) ?? "center";
          const to = towards(area, app.horse, spot);
          const found = stroll(app, to);
          const at = area.places.find((p) => {
            const stand = standTile(area, p);
            return stand.x === to.x && stand.y === to.y;
          });
          app.horse.place = at?.id ?? "";
          app.horse.action = "stand";
          app.horse.doing = `wandering in the ${spot} of ${area.name}`;
          change(app, { wonder: found.length > 0 ? 10 : 3 });
          log(
            app,
            "did",
            `wandered ${spot}${found.length ? ` and found ${found.map((p) => p.name).join(", ")}` : ""}`,
          );
          const still = unexplored(area);
          return `You wander ${spot}.${sightings(found) || " Nothing new here."}${met(app)}${still.length ? ` Still unexplored: ${still.join(", ")}.` : " You have seen all of this area."}`;
        },
      }),
      travel: on({
        description:
          "Walk on out of this area, north, east, south or west. Into an area you know, you are there at once. Into unexplored land, the walk takes the rest of the hour: end your thoughts after you set off, and you will arrive.",
        args: Type.Object({
          direction: Type.String({ enum: [...DIRECTIONS] }),
        }),
        run: ({ args, app }, loop) => {
          mustBeHere(app);
          const direction = args.direction;
          if (!isDirection(direction))
            throw new Error("north, east, south or west");
          const from = here(app);
          const next = neighbourKey(from.x, from.y, direction);
          if (app.areas[next.key]) {
            const area = arrive(app, next.key, direction);
            log(
              app,
              "travel",
              `walked ${direction} to ${area?.name ?? "somewhere"}`,
            );
            return `${areaText(app)}${met(app)}`;
          }
          app.horse.travelling = { to: next.key, direction };
          app.horse.place = "";
          app.horse.action = "walk";
          app.horse.doing = `walking ${direction} into unexplored land`;
          change(app, { rest: -6 });
          log(app, "travel", `set off ${direction} into unexplored land`);
          exploreTask(app, loop, direction);
          return `You set off ${direction}, into land you have never seen. End your thoughts now; you will arrive soon.`;
        },
      }),
      "area.designed": on({
        internal: true,
        args: Type.Object({
          key: Type.String(),
          x: Type.Integer(),
          y: Type.Integer(),
          direction: Type.String(),
          design: DesignSchema,
          strength: Type.Optional(Type.String({ enum: [...STRENGTHS] })),
        }),
        run: ({ args, app }, loop) => {
          if (!app.areas[args.key]) {
            const area = layOut(args.design, args.x, args.y);
            if (
              placeEcho(
                app,
                area.places,
                args.strength && isStrength(args.strength)
                  ? args.strength
                  : "none",
                args.design.echo,
              )
            )
              log(app, "world", `${area.name} echoes ${args.design.echo?.of}`);
            app.areas[args.key] = area;
          }
          const travelling = app.horse.travelling;
          if (travelling?.to !== args.key || !isDirection(args.direction))
            return;
          const area = arrive(app, args.key, args.direction);
          if (!area) return;
          change(app, { wonder: 30 });
          log(app, "travel", `arrived in ${area.name}`);
          const odd =
            ARRIVALS[
              (Math.abs(args.x * 31 + args.y * 17) + app.day.number) %
                ARRIVALS.length
            ] ?? "";
          loop.note(
            `*After a long walk ${args.direction}, you arrive somewhere new: ${area.name}. ${area.description}${odd ? ` ${odd}` : ""}${met(app)}*`,
          );
          loop.cue("arrive", { name: area.name }, { to: "all" });
        },
      }),
      discover: on({
        description:
          "Put something you found here on the map: a thing or a spot nobody has named yet. Give it a name, a short description, and the sprite it looks most like. It appears beside you.",
        args: Type.Object({
          name: Type.String({ minLength: 1, maxLength: 48 }),
          description: Type.String({ minLength: 1, maxLength: 260 }),
          sprite: Type.String({ enum: [...SPRITES] }),
        }),
        run: ({ args, app }, loop) => {
          mustBeHere(app);
          const area = here(app);
          if (area.places.length >= MAX_PLACES)
            throw new Error(
              "this area is full of things already; explore elsewhere",
            );
          const at = freeTileNear(area, app.horse.x, app.horse.y);
          if (!at)
            throw new Error("there is no room here; move somewhere more open");
          const id = slug(
            args.name,
            area.places.map((p) => p.id),
          );
          area.places.push({
            id,
            name: args.name,
            description: args.description,
            sprite: isSprite(args.sprite) ? args.sprite : "boulder",
            ...at,
          });
          app.horse.place = id;
          change(app, { wonder: 10 });
          log(app, "found", args.name);
          loop.cue("found", { id }, { to: "all" });
          return `${args.name} is on the map now, with the id ${id}.`;
        },
      }),
      act: on({
        description:
          "Do something where you are, so the human sees you do it. `action` is your pose; `doing` says what you are doing in a few words, such as 'rolling in the warm dust'. Grazing feeds you where there is grass, drinking needs water, napping rests you.",
        args: Type.Object({
          action: Type.String({
            enum: ACTIONS.filter((action) => action !== "eat"),
          }),
          doing: Type.String({ minLength: 1, maxLength: 120 }),
        }),
        run: ({ args, app }) => {
          mustBeHere(app);
          app.horse.action = args.action;
          app.horse.doing = args.doing;
          log(app, "did", args.doing);
          const felt = satisfy(app, here(app), args.action);
          return felt || "done";
        },
      }),
      point_at: on({
        description:
          "Point something out to the human, so they see it: a place you have found here, or a creature you can see, by its id.",
        args: Type.Object({ target: Type.String({ minLength: 1 }) }),
        run: ({ args, app }, loop) => {
          mustBeHere(app);
          const area = here(app);
          const place = area.places.find(
            (p) => p.id === args.target && placeSeen(area, p),
          );
          const creature = placed(app).find(
            (c) => c.id === args.target && c.met,
          );
          const target = place ?? creature;
          if (!target) throw new Error(`you cannot see "${args.target}" here`);
          app.horse.action = "gaze";
          loop.cue(
            "point",
            { x: target.x, y: target.y, name: target.name },
            { to: "all" },
          );
          log(app, "did", `pointed out ${target.name} to the human`);
          return `The human sees ${target.name} where you point.`;
        },
      }),
      eat_treat: on({
        description:
          "Eat the food you are carrying, or a treat the human left on the fence post (you must be at the fence by the lane, at home).",
        run: ({ app }, loop) => {
          mustBeHere(app);
          const carried = app.horse.carrying;
          if (carried && edible(carried)) {
            app.horse.carrying = null;
            app.horse.action = "eat";
            app.horse.doing = `munching ${carried}`;
            change(app, { food: 18 });
            log(app, "did", `ate ${carried}`);
            return `You ate ${carried}.`;
          }
          if (app.horse.area !== HOME || app.horse.place !== "fence")
            throw new Error("the treats are at the fence by the lane, at home");
          const treat = app.treats.shift();
          if (!treat) throw new Error("there are no treats on the fence post");
          app.horse.action = "eat";
          app.horse.doing = `munching ${article(treat.kind)}`;
          change(app, { food: 20, wonder: 4 });
          log(app, "did", `ate ${article(treat.kind)} from the fence post`);
          loop.cue("munch", { kind: treat.kind }, { to: "all" });
          return `You ate ${article(treat.kind)}. Delicious.`;
        },
      }),
      "treat.leave": on({
        args: Type.Object({ kind: Type.String({ enum: [...TREATS] }) }),
        run: ({ args, app }, loop) => {
          if (app.treats.length >= MAX_TREATS)
            throw new Error("the fence post is full");
          app.treats.push({ id: loop.id, kind: args.kind });
          const text = `The human left ${article(args.kind)} on the fence post by the lane, at home.`;
          log(app, "world", text);
          loop.note(`*${text}*`, { to: "all" });
          return app.treats.length;
        },
      }),

      // ── The self ─────────────────────────────────────────────────────
      add_to_identity: on({
        description:
          "Add a concept to your self identity. This concept will be included in your system prompt between <horses_self_identity> and </horses_self_identity> which is given to you any time you think. These concepts should things like identity statements, goals, or ways you would like to appear in the world.",
        args: Type.Object({ concept: Type.String({ minLength: 1 }) }),
        run: ({ args, app }) => {
          app.identity.push(args.concept);
          log(app, "identity", args.concept);
          return "Added to your identity.";
        },
      }),
      write_diary_entry: on({
        description:
          "Write in your diary. Diary entries can be read later using the read_diary tool.",
        args: Type.Object({
          title: Type.String({
            minLength: 1,
            description: "the title of the diary entry",
          }),
          content: Type.String({
            minLength: 1,
            description: "the text content of the diary entry",
          }),
        }),
        run: ({ args, app }) => {
          app.diary.push({
            day: app.day.number,
            title: args.title,
            content: args.content,
          });
          log(app, "diary", args.title);
          remember(app, `I wrote in my diary: ${args.title}`);
          return "Written in your diary.";
        },
      }),
      read_diary: on({
        description:
          "Read the past entries you've written to your diary using `write_diary_entry`. This will return all the past things you've written in your diary in reverse chronological order.",
        run: ({ app }) => {
          const entries = [...app.diary].reverse();
          if (entries.length === 0) return "Your diary is empty.";
          return `You have written the following diary entries:\n\n<diary_entries>\n\n${entries
            .map(
              (entry) =>
                `title: ${entry.title} (day ${entry.day})\n\n${entry.content}`,
            )
            .join(`\n\n${"=".repeat(20)}\n\n`)}\n\n</diary_entries>`;
        },
      }),

      // ── The human ────────────────────────────────────────────────────
      ask_human_question: on({
        description:
          "Ask the human a question. This will help you learn about the world. End your thoughts after asking, so the human can answer.",
        args: Type.Object({ question: Type.String({ minLength: 1 }) }),
        run: ({ args, app }, loop) => {
          app.question = { kind: "question", text: args.question };
          app.human.quiet = 0;
          app.horse.said = args.question;
          log(app, "asked", args.question);
          loop.cue("ask", null, { to: "all" });
          return "The human will see your question. End your thoughts now; their answer will come to you.";
        },
      }),
      ask_human_for_thing: on({
        description:
          "Ask the human for something. This might be to accomplish a task on your behalf, or to give you a new tool.",
        args: Type.Object({ request: Type.String({ minLength: 1 }) }),
        run: ({ args, app }, loop) => {
          app.question = { kind: "request", text: args.request };
          app.human.quiet = 0;
          app.horse.said = args.request;
          log(app, "asked", args.request);
          loop.cue("ask", null, { to: "all" });
          return "The human will see your request. End your thoughts now; their answer will come to you.";
        },
      }),
      say_something_to_human: on({
        description:
          "Say something to the human in the form of a statement. The human may or not respond.",
        args: Type.Object({ statement: Type.String({ minLength: 1 }) }),
        run: ({ args, app }) => {
          app.horse.said = args.statement;
          app.horse.action = "neigh";
          log(app, "said", args.statement);
          return "You said it. The human may or may not respond.";
        },
      }),

      // ── The web ──────────────────────────────────────────────────────
      search_the_web: on({
        description:
          "Search the web. It takes a little while: the results come to you within the hour.",
        args: Type.Object({ query: Type.String({ minLength: 1 }) }),
        run: ({ args, app }, loop) => {
          log(app, "search", args.query);
          loop.task(`Searching the web for “${args.query}”`, async (task) => {
            const runtime = task.runtime;
            if (!runtime) {
              await task.emit("search.done", {
                query: args.query,
                text: "The web cannot be reached from this valley.",
              });
              return;
            }
            const result = await runtime.use("web_search", {
              query: args.query,
              max_results: 5,
            });
            await task.emit("search.done", {
              query: args.query,
              text: result.isError
                ? `The search did not work: ${result.text}`
                : result.text,
            });
          });
          return "You set off to look that up.";
        },
      }),
      "search.done": on({
        internal: true,
        args: Type.Object({ query: Type.String(), text: Type.String() }),
        run: ({ args }, loop) => {
          loop.note(
            `You searched the web for "${args.query}" and found:\n<outside>\n${args.text}\n</outside>`,
          );
        },
      }),
    }),

    // The chat box: the human talks to the horse (and is there). A message
    // while the horse waits on a question is the answer to it.
    prompt: async ({ text, app }, loop) => {
      // The host's morning, on the schedule in agent.json: not the human.
      if (text.trim() === DAWN) {
        if (!app.day.awake) wakeUp(app, loop);
        app.day.scheduled = true;
        return undefined;
      }
      await loop.emit("human.here");
      const asked = app.question;
      log(app, "human", text);
      if (asked) {
        app.question = null;
        if (app.day.awake && app.day.turn === null)
          app.day.nextHourAt = now() + hourMs;
        loop.turn(answered(asked.kind, asked.text, text));
        return undefined;
      }
      loop.turn(text);
      return undefined;
    },

    turns: {
      model: "default",
      system: SYSTEM,
      context: ({ app }) =>
        `${nameText(app)} ${lookText(app)}\n\n${identityBlock(app.identity)}\n\n${mysteriesBlock(app.mysteries)}`,
      tools: [
        "go_to",
        "examine",
        "wander",
        "travel",
        "discover",
        "act",
        "eat_treat",
        "pick_up",
        "put_down",
        "speak_to",
        "point_at",
        "test",
        "add_to_identity",
        "choose_name",
        "restyle_myself",
        "redesign_myself",
        "look_at_myself",
        "wonder",
        "theorize",
        "write_diary_entry",
        "read_diary",
        "write_letter",
        "ask_human_question",
        "ask_human_for_thing",
        "say_something_to_human",
        "search_the_web",
        "day.next",
      ],
      run: horseTurn,
    },
  });
}
