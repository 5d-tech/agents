// The horse in the SDK's local scene demo host:
//
//   bun dev/server.ts --fake-model              # no key: a scripted horse
//   OPENROUTER_API_KEY=… bun dev/server.ts      # the real models
//   … --hour-seconds 20 --port 4770 --model anthropic/claude-haiku-5.5
//
// Then open http://localhost:4770. The horse wakes at once on its first
// run; an hour of its day lasts --hour-seconds (default 10 here). Its state
// is kept in a new temporary folder each run. With --fake-model, a
// scripted horse walks its valley, goes north and east into new land
// (designed by code in place of the world model), wanders the fog, finds a
// crystal, and comes home. An entry point, not a library module.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Models, SCENE_CHANGED, serveApp } from "@5d-tech/scene-loop";
import {
  type FakeReply,
  fakeModels,
  firstStep,
} from "@5d-tech/scene-loop/testing";
import type { JsonObject } from "@portal-protocol/core/v1";
import { serveSceneDemo } from "../../tools/scene-host/serve.ts";
import { createHorse } from "../src/app.ts";
import { fallbackDesign } from "../src/map.ts";
import { BEDTIME } from "../src/prompt.ts";

const flag = (option: string) => {
  const at = process.argv.indexOf(option);
  return at === -1 ? undefined : process.argv[at + 1];
};
const port = Number(flag("--port") ?? 4770);
const hourSeconds = Number(flag("--hour-seconds") ?? 10);

type Call = { name: string; args?: JsonObject };

/** What a scripted horse does in each hour of its day. */
const PLAN: { say: string; calls: Call[] }[] = [
  {
    say: "*yawns and stretches* A new day! Let me remember who I was yesterday.",
    calls: [
      { name: "read_diary" },
      { name: "examine", args: { place: "stable" } },
      {
        name: "wonder",
        args: { question: "Who changes my straw in the night?" },
      },
    ],
  },
  {
    say: "A hare! Hello, little one.",
    calls: [
      { name: "go_to", args: { place: "meadow" } },
      {
        name: "speak_to",
        args: {
          creature: "hare",
          words: "Good morning, hare. Is the grass always this green?",
        },
      },
      { name: "pick_up", args: { thing: "buttercup" } },
      {
        name: "choose_name",
        args: { name: "Clover", why: "it is lucky, and so am I" },
      },
    ],
  },
  {
    say: "*NEIGH* the dust is perfect today. I am a horse and I am thriving.",
    calls: [
      { name: "go_to", args: { place: "paddock" } },
      {
        name: "act",
        args: { action: "roll", doing: "rolling in the warm dust" },
      },
    ],
  },
  {
    say: "Clover. Clover everywhere. *munch munch*",
    calls: [
      { name: "go_to", args: { place: "meadow" } },
      { name: "act", args: { action: "graze", doing: "grazing on clover" } },
    ],
  },
  {
    say: "The rustle in the pines again. Today I go and see.",
    calls: [
      { name: "examine", args: { place: "woods" } },
      {
        name: "test",
        args: {
          experiment:
            "I count the paddock posts from both ends, then look away and count again.",
        },
      },
      { name: "point_at", args: { target: "woods" } },
      {
        name: "theorize",
        args: {
          id: "m1",
          theory: "Whatever fills in the pines also changes my straw.",
        },
      },
      { name: "travel", args: { direction: "north" } },
    ],
  },
  {
    say: "It is so misty here. I'll look around.",
    calls: [
      { name: "wander", args: { toward: "northwest" } },
      { name: "wander", args: { toward: "center" } },
    ],
  },
  {
    say: "Something glints in the moss. I shall name it.",
    calls: [
      { name: "wander", args: { toward: "east" } },
      {
        name: "discover",
        args: {
          name: "a humming crystal",
          description:
            "A blue crystal in the moss. It hums when you breathe on it.",
          sprite: "crystal",
        },
      },
      {
        name: "act",
        args: { action: "gaze", doing: "staring at the crystal" },
      },
    ],
  },
  {
    say: "East, now. *trots*",
    calls: [{ name: "travel", args: { direction: "east" } }],
  },
  {
    say: "GALLOP! *thunderous hooves* I contain multitudes and also legs.",
    calls: [
      {
        name: "act",
        args: { action: "gallop", doing: "galloping in circles" },
      },
    ],
  },
  {
    say: "Back the way I came, and home.",
    calls: [
      { name: "travel", args: { direction: "west" } },
      { name: "travel", args: { direction: "south" } },
    ],
  },
  {
    say: "Human! What is your favourite kind of grass?",
    calls: [
      {
        name: "ask_human_question",
        args: { question: "Human! What is your favourite kind of grass?" },
      },
    ],
  },
];

/** The last thing said to the scripted horse, without the scene's lines. */
const lastInput = (messages: { role: string; content?: string | null }[]) =>
  String(
    [...messages]
      .reverse()
      .find(
        (message) =>
          message.role === "user" &&
          !String(message.content ?? "").startsWith(SCENE_CHANGED),
      )?.content ?? "",
  );

/** What a scripted creature says, line by line. */
const CREATURE_LINES = [
  "Oh! Big one. You startled me. Did you see the grass? It grew back. Again.",
  "Leaf? Same leaf, same leaf. I stopped counting. Counting makes it worse. I must go. Goodbye.",
];

/** Code in place of the world model, by what it is asked to do. */
function worldSays(system: string, input: string): string {
  const seed = Math.floor(Math.random() * 1000);
  if (system.includes("bring a creature into")) {
    const words =
      /"description":"([^"]*)"/u.exec(input)?.[1] ?? "a small strange creature";
    return JSON.stringify({
      name: `the ${words.split(" ").slice(-2).join(" ")}`,
      kind: ["spirit", "dragon", "cat", "snail", "gnome"][seed % 5],
      color: "#7a8f5a",
      accent: "#e8d27a",
      size: "small",
      first: `Something new is here: ${words}. It was not here a moment ago.`,
      persona: `You are ${words}. You are shy, curious and speak in short riddles.`,
      spot: "center",
      hours: "day",
    });
  }
  if (system.includes("Invent the hidden truth"))
    return JSON.stringify({
      text: "The valley is drawn a little ahead of the horse by a patient hand.",
      clues: [
        "The land ahead is not there until it is needed.",
        "Things repeat like a tired sentence.",
        "The fog is the edge of the drawing.",
        "Some things exist because they were looked for.",
        "The hand and the human are the same.",
      ],
    });
  if (system.includes("hidden rules"))
    return JSON.stringify({
      outcome:
        "You count twelve. You look away, look back: thirteen. The thirteenth post is very slightly newer.",
      reveals: seed % 2 === 0,
    });
  if (system.includes("Write the dream"))
    return JSON.stringify({
      dream:
        "You dreamt the fence posts walked away one by one, and the last one turned to look at you.",
      question: "Where do the fence posts go at night?",
    });
  return JSON.stringify(fallbackDesign(seed, -seed));
}

/** A scripted horse, and code in place of the world model. */
const scripted: Models = fakeModels({
  complete: async (alias, messages): Promise<FakeReply> => {
    if (alias === "world")
      return worldSays(String(messages[0]?.content ?? ""), lastInput(messages));
    if (alias === "creature") {
      await Bun.sleep(900);
      const mine = messages.filter((m) => m.role === "assistant").length;
      return CREATURE_LINES[mine] ?? "I must go. Goodbye.";
    }
    await Bun.sleep(1_200);
    if (!firstStep(messages)) return "";
    // The horse's own voice in a conversation with a creature.
    if (
      String(messages[0]?.content ?? "").includes("You are talking aloud with")
    )
      return "*ears forward* Do you ever notice the same leaf on the river?";
    const input = lastInput(messages).split("\n").at(-1) ?? "";
    // The real bedtime, not "…hours left before its bedtime".
    if (input.includes(BEDTIME))
      return {
        text: "What a day. *settles into the straw* I shall write this down.",
        calls: [
          {
            name: "write_diary_entry",
            args: {
              title: "A day of exploring",
              content:
                "I went north into the pines and found a humming crystal. Then east, then home. I am a horse.",
            },
          },
        ],
      };
    const hour = input.includes("wake up")
      ? 0
      : Number(/\*(\d+) hours have passed/u.exec(input)?.[1]);
    const step = Number.isFinite(hour) ? PLAN[hour % PLAN.length] : undefined;
    if (step) return { text: step.say, calls: step.calls };
    return `*ears perk up* You said: "${input}". (A scripted horse.)`;
  },
});

const options: Parameters<typeof serveApp>[1] = {
  manifestPath: new URL("../agent.json", import.meta.url).pathname,
};
if (process.argv.includes("--fake-model")) options.models = scripted;
const model = flag("--model");
if (model) options.modelAliases = { default: model };

const agent = await serveApp(
  createHorse({
    stateFile: join(mkdtempSync(join(tmpdir(), "horse-")), "horse.json"),
    hourMs: hourSeconds * 1000,
  }),
  options,
);
await serveSceneDemo(agent, port, {
  placeholder: "Talk to the horse, or ask it to start the next day",
});
console.log(`horse on http://localhost:${port}`);
