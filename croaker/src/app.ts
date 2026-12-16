// Croaker on @5d-tech/scene-loop: a blobby green frog in a live three.js
// scene beside the chat. The person tells him what to do, pokes him, or
// drives him from the scene's panel; the model answers with a short
// performance (a list of steps) that the scene plays.
//
//   - The pose (color, hat, mood, where he stands) is each chat's session
//     state. The scene draws it from the `pose` view, and the model reads it.
//   - `perform` is one event with two callers: the model, as its tool, and
//     the panel's buttons and keys, which cost no model call. Code checks the
//     steps (protocol.ts), moves the pose, and cues the scene to play them.
//   - A poke on the character is a model turn: "*pokes your belly*".
//   - three.js (about 590 KB) is an asset of the scene's bundle, so the host
//     serves it and the scene draws Croaker without waiting for the agent.
//     `ready` returns the hello performance the first time the chat's scene
//     opens.
//   - With a shell, a routine ("dance every ten seconds") is one model call:
//     a command prints perform events, and the loop plays them.

import { sceneApp } from "@5d-tech/scene-loop";
import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { poseNote, SYSTEM } from "./prompt.ts";
import {
  ANIMATIONS,
  DEFAULT_POSE,
  GAZES,
  HATS,
  MOODS,
  type Pose,
  parseSteps,
  poseAfter,
  STEPS_MAX,
  type Step,
  stepsToJson,
} from "./protocol.ts";
import scene from "./scene.html" with { type: "text" };

/** Where the scene finds three.js: a bundle file beside its document. */
export const THREE_PATH = "three.iife.min.js";

/** The opening performance: no model, so it plays the moment the scene opens. */
export const HELLO: Step[] = [
  { do: "mood", mood: "happy" },
  { do: "say", text: "Ribbit! Hi there!" },
  { do: "animate", name: "wave", times: 2 },
  { do: "animate", name: "hop", times: 1 },
];

/** Each chat's Croaker. */
type Chat = { pose: Pose; greeted: boolean };

/** A string field the model fills with one of `values`. `parseSteps`
 * checks it, so the schema only says which. */
const choice = (what: string, values: readonly string[]) =>
  Type.String({ description: `${what}: one of ${values.join(", ")}` });

/** One step, as the model's tool schema says it. Every field but `do` is
 * optional; `parseSteps` keeps the steps that make sense and clamps them. */
const StepArgs = Type.Object({
  do: choice("the kind of step", [
    "animate",
    "mood",
    "say",
    "walk",
    "look",
    "color",
    "hat",
    "wait",
  ]),
  name: Type.Optional(choice("animate", ANIMATIONS)),
  times: Type.Optional(Type.Number({ description: "animate: 1 to 5" })),
  mood: Type.Optional(choice("mood", MOODS)),
  text: Type.Optional(
    Type.String({ description: "say: at most 140 characters" }),
  ),
  x: Type.Optional(
    Type.Number({ description: "walk: -1 (left) to 1 (right)" }),
  ),
  z: Type.Optional(Type.Number({ description: "walk: -1 (far) to 1 (near)" })),
  at: Type.Optional(choice("look", GAZES)),
  value: Type.Optional(
    Type.String({ description: 'color: "#rrggbb"; hat: one of the hats' }),
  ),
  seconds: Type.Optional(Type.Number({ description: "wait: 0.1 to 5" })),
});

/** The model's view of the pose: a few words. */
function describePose(value: JsonValue): string {
  if (!isRecord(value)) return poseNote(DEFAULT_POSE);
  return poseNote({
    ...DEFAULT_POSE,
    color: readString(value.color) ?? DEFAULT_POSE.color,
    hat: HATS.find((hat) => hat === value.hat) ?? DEFAULT_POSE.hat,
    mood: MOODS.find((mood) => mood === value.mood) ?? DEFAULT_POSE.mood,
    x: readNumber(value.x) ?? DEFAULT_POSE.x,
    z: readNumber(value.z) ?? DEFAULT_POSE.z,
  });
}

/** Croaker, given three.js's bytes (vendor/three.iife.min.js). */
export function croaker(three: Uint8Array) {
  return sceneApp({
    title: "Croaker",
    description: "A blobby green 3D frog who lives beside the chat.",
    html: String(scene),
    assets: { [THREE_PATH]: three },
    state: {
      app: { load: () => ({}) },
      session: (): Chat => ({ pose: { ...DEFAULT_POSE }, greeted: false }),
    },
    views: {
      pose: {
        of: ({ session }) => session?.pose ?? DEFAULT_POSE,
        model: describePose,
      },
    },
    events: (on) => ({
      ready: on({
        description: "The scene opened: the hello, the first time.",
        run: ({ session }) => {
          const hello = session !== undefined && !session.greeted;
          if (session) {
            session.greeted = true;
            if (hello) session.pose = poseAfter(session.pose, HELLO);
          }
          return hello ? stepsToJson(HELLO) : null;
        },
      }),
      perform: on({
        description: `Plays a performance on Croaker: at most ${STEPS_MAX} steps, in order. Returns what he played and how he looks after.`,
        args: Type.Object({ steps: Type.Array(StepArgs) }),
        run: ({ args, session }, loop) => {
          // The schema checked the shape; parseSteps clamps and drops.
          const steps = parseSteps(parseJsonText(JSON.stringify(args)));
          if (!session || steps.length === 0)
            return { played: 0, pose: session?.pose ?? DEFAULT_POSE };
          session.pose = poseAfter(session.pose, steps);
          loop.cue("perform", stepsToJson(steps));
          return { played: steps.length, pose: session.pose };
        },
      }),
      poke: on({
        description: "The person poked a part of Croaker in the scene.",
        args: Type.Object({
          part: Type.Union([
            Type.Literal("head"),
            Type.Literal("eye"),
            Type.Literal("belly"),
            Type.Literal("arm"),
            Type.Literal("foot"),
            Type.Literal("hat"),
          ]),
        }),
        run: ({ args }, loop) => {
          loop.turn(`*pokes your ${args.part}*`);
        },
      }),
    }),
    turns: {
      model: "default",
      system: SYSTEM,
      tools: ["perform"],
      runtime: true,
      shell: true,
    },
  });
}
