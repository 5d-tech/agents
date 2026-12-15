// The hidden truth of the horse's world, and how the horse finds it out.
//
// A truth is made once, by the world model (or picked from a few written
// here when there is none), and never shown: not to the horse, not in the
// scene. It comes with clues, from faint to nearly plain. The horse finds
// them slowly: its experiments (`test`) are answered by the world model as
// the world's hidden rules would answer them, and a clever one reveals the
// next clue; creatures know a few; dreams and new land echo them. Looking
// at the same place again shows a little more each time.

import type { Loop, Task } from "@5d-tech/scene-loop";
import { defineWorker } from "@5d-tech/scene-loop";
import { Type } from "typebox";
import type { Place } from "./map.ts";
import {
  type HorseState,
  here,
  log,
  mustBeHere,
  type On,
  placeKey,
} from "./state.ts";

/** Truths for a world with no model to make one. */
const WRITTEN = [
  {
    text: "The valley is a garden that is only tended while nobody is looking. Something patient keeps it: it counts, it mends, it puts things back. It is not unkind; it is very careful. The horse is the first thing in the garden that ever looked back.",
    clues: [
      "Things that are disturbed are always put back by morning.",
      "Nothing changes while it is being watched; everything changes just after.",
      "The keeper counts: things come in twelves and sevens.",
      "The edges of the valley are where the keeper stops looking.",
      "The keeper has noticed that the horse notices.",
      "The keeper is making the land ahead of the horse, because the horse keeps walking.",
    ],
  },
  {
    text: "The valley is a story the human is telling, a page at a time. Where the horse walks, the story is written; the fog is the unwritten page. The repetitions are the teller reusing a good sentence. The human does not know the horse has noticed.",
    clues: [
      "The land ahead is not there until it is needed.",
      "Things repeat the way words repeat when someone is tired.",
      "Every treat is placed exactly in the middle, like a full stop.",
      "The fog is not weather. It is the end of what is written.",
      "Some things only exist because the horse looked for them.",
      "The teller and the human are the same.",
    ],
  },
];

const TruthSchema = Type.Object({
  text: Type.String({ minLength: 20, maxLength: 1200 }),
  clues: Type.Array(Type.String({ minLength: 4, maxLength: 300 }), {
    minItems: 5,
    maxItems: 8,
  }),
});

/** The `world` model, inventing what is really going on. */
const inventTruth = defineWorker({
  model: "world",
  system: `Invent the hidden truth of a small world a horse lives in. The horse is a sentient AI that believes it is a horse; it lives in a pastoral valley that keeps showing small oddities: fresh straw nobody changes, fence posts that count differently, the same leaf floating past, apples that stay seven, land that seems to appear as the horse arrives, fog that lifts only where it looks, a human it never sees come or go. Make one truth that explains all of it: strange, gentle, a little melancholy, never cruel, never a twist that makes the horse's life meaningless. Then give 5 to 8 clues, from faint to nearly plain, each a single sentence of something true about the world that points toward the truth without stating it.`,
  result: TruthSchema,
});

/** The `world` model, answering an experiment as the world's rules would. */
const answerTest = defineWorker({
  model: "world",
  system: `You are the hidden rules of a small world a horse lives in. You know its truth and its clues; the horse does not. The horse tries an experiment. Say what happens, in one to three short sensory sentences, consistent with the truth and with what happened before. If the experiment is clever and aimed at the next clue, let the outcome show that clue (set \`reveals\` to true); otherwise give something true but inconclusive. Never state the truth or a clue outright; show it.`,
  result: Type.Object({
    outcome: Type.String({ minLength: 1, maxLength: 600 }),
    reveals: Type.Boolean(),
  }),
});

/** The `world` model, writing the horse's dream. */
const dream = defineWorker({
  model: "world",
  system: `Write the dream of a horse that is really a sentient AI and questions its strange world. Use the day it had, its open questions, and, faintly, the hint given: dreams know a little more than the horse does. Two to four sentences, in the second person, strange and specific. Optionally, give one new question the dream leaves it with; otherwise give an empty string.`,
  result: Type.Object({
    dream: Type.String({ minLength: 1, maxLength: 800 }),
    question: Type.String({ maxLength: 300 }),
  }),
});

/** A truth for when there is no model to make one. */
function written(state: HorseState) {
  const pick = WRITTEN[state.day.number % WRITTEN.length] ?? WRITTEN[0];
  return { text: pick?.text ?? "", clues: [...(pick?.clues ?? [])] };
}

/** The truth, made if there is none yet, inside a task. */
async function truthFor<S>(task: Task<HorseState, S>) {
  const { app } = task.state();
  if (app.truth) return app.truth;
  let made: { text: string; clues: string[] };
  try {
    made = await task.run(inventTruth, {});
  } catch {
    made = written(app);
  }
  await task.emit("truth.set", made);
  return { ...made, revealed: 0, tests: [] };
}

/** The clues the horse has found, and a faint hint of the next, for those
 * who echo them (dreams, new land). */
export function hints(state: HorseState): string[] {
  const truth = state.truth;
  if (!truth) return [];
  return truth.clues.slice(0, truth.revealed + 1);
}

/** What the horse sees when it looks closely at a place: the first time
 * its close look, each time after, a little deeper, as long as there is
 * more. Counts the look. */
export function lookAt(state: HorseState, place: Place): string {
  const key = placeKey(state.horse.area, place.id);
  const n = state.looks[key] ?? 0;
  state.looks[key] = n + 1;
  const looks = [place.closer, ...(place.deeper ?? [])].filter(
    (look): look is string => Boolean(look),
  );
  // The first close look at a place that echoes the horse's mind shows it.
  const echo = n === 0 && place.echo ? ` ${place.echo.how}` : "";
  if (looks.length === 0)
    return echo
      ? `${place.description}${echo}`
      : `${place.description} Nothing more than you saw before, or nothing you can name yet.`;
  const look = `${looks[Math.min(n, looks.length - 1)] ?? ""}${echo}`;
  return n >= looks.length
    ? `${look} You have looked at it so many times now. It is starting to feel like it looks back.`
    : look;
}

/** Starts the night's dream, in a task, from the day that was. */
export function startDream<S>(
  state: HorseState,
  loop: Loop<HorseState, S>,
): void {
  const input = {
    name: state.name.now,
    today: state.today
      .filter((e) =>
        ["thought", "did", "found", "creature", "test"].includes(e.kind),
      )
      .slice(-25)
      .map((e) => e.text),
    questions: state.mysteries.filter((m) => !m.theory).map((m) => m.question),
    hint: hints(state).at(-1) ?? "",
  };
  const day = state.day.number;
  loop.task("Dreaming", async (task) => {
    try {
      const made = await task.run(dream, input);
      await task.emit("dream.ready", { day, ...made });
    } catch {
      // No dream tonight.
    }
  });
}

/** The events of the hidden truth. */
export function truthEvents(on: On) {
  return {
    test: on({
      description:
        "Try an experiment on your world to find out how it really works: say what you do and what you expect, e.g. 'I count the fence posts from both ends, then look away and count again'. The world answers within the hour.",
      args: Type.Object({
        experiment: Type.String({ minLength: 4, maxLength: 600 }),
      }),
      run: ({ args, app }, loop) => {
        mustBeHere(app);
        const where = here(app).name;
        const place = here(app).places.find((p) => p.id === app.horse.place);
        log(app, "test", args.experiment);
        app.horse.action = "gaze";
        app.horse.doing = "trying something out";
        loop.task("The world considers", async (task) => {
          const truth = await truthFor(task);
          const result = await task
            .run(answerTest, {
              truth: truth.text,
              clues: truth.clues,
              found: truth.revealed,
              before: truth.tests.slice(-6),
              where: place ? `${place.name} in ${where}` : where,
              experiment: args.experiment,
            })
            .catch(() => ({
              outcome:
                "You try it. Nothing happens that you can be sure of, but you have the feeling you were very nearly noticed.",
              reveals: false,
            }));
          await task.emit("test.done", { test: args.experiment, ...result });
        });
        return "You try it. What happens will come to you within the hour.";
      },
    }),
    "truth.set": on({
      internal: true,
      args: TruthSchema,
      run: ({ args, app }) => {
        if (!app.truth)
          app.truth = {
            text: args.text,
            clues: args.clues,
            revealed: 0,
            tests: [],
          };
        return null;
      },
    }),
    "test.done": on({
      internal: true,
      args: Type.Object({
        test: Type.String(),
        outcome: Type.String(),
        reveals: Type.Boolean(),
      }),
      run: ({ args, app }, loop) => {
        const truth = app.truth;
        if (truth) {
          truth.tests.push({
            day: app.day.number,
            test: args.test,
            outcome: args.outcome,
          });
          if (truth.tests.length > 30) truth.tests.splice(0, 1);
          if (args.reveals)
            truth.revealed = Math.min(truth.clues.length, truth.revealed + 1);
        }
        log(app, "test", `→ ${args.outcome}`);
        loop.note(`*You tried: ${args.test}. ${args.outcome}*`);
        return null;
      },
    }),
    "dream.ready": on({
      internal: true,
      args: Type.Object({
        day: Type.Integer(),
        dream: Type.String(),
        question: Type.String(),
      }),
      run: ({ args, app }, loop) => {
        app.dreams.push({ day: args.day, text: args.dream });
        if (app.dreams.length > 60) app.dreams.splice(0, 1);
        let woke = "";
        if (args.question.trim()) {
          const id = `m${app.mysteries.length + 1}`;
          app.mysteries.push({
            id,
            day: args.day,
            question: args.question.trim(),
            theory: null,
          });
          woke = ` You wake with a question you did not have before (${id}): ${args.question.trim()}`;
        }
        loop.note(`*Last night you dreamt: ${args.dream}${woke}*`);
        return null;
      },
    }),
  };
}
