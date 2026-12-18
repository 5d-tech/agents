// Croaker's performances: the steps the scene can play, their validators, and
// the pose they leave. A performance comes from a model or from the scene's
// panel, so both are untrusted: nothing reads one before `parseSteps`.
//
// A performance is a short list of steps that the scene plays in order: move,
// emote, talk, change the character's look. The agent never writes three.js
// code; the scene owns the character and the model only directs it.

import { clip, isRecord, readNumber, readString } from "@5d-tech/agent-core";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";

/** The moves the scene knows. */
export const ANIMATIONS = [
  "wave",
  "jump",
  "hop",
  "dance",
  "spin",
  "flip",
  "nod",
  "shake",
  "wiggle",
  "sleep",
] as const;
/** The faces the scene knows. */
export const MOODS = [
  "neutral",
  "happy",
  "sad",
  "surprised",
  "angry",
  "sleepy",
  "love",
] as const;
/** The hats the scene knows. */
export const HATS = ["none", "top hat", "party", "crown", "beanie"] as const;
/** Where the character can look. */
export const GAZES = ["user", "left", "right", "up", "down"] as const;
/** The parts of the character a poke can name. */
export const PARTS = ["head", "eye", "belly", "arm", "foot", "hat"] as const;

export type Animation = (typeof ANIMATIONS)[number];
export type Mood = (typeof MOODS)[number];
export type Hat = (typeof HATS)[number];
export type Gaze = (typeof GAZES)[number];
export type Part = (typeof PARTS)[number];

/** One step of a performance. */
export type Step =
  | { do: "animate"; name: Animation; times: number }
  | { do: "mood"; mood: Mood }
  | { do: "say"; text: string }
  | { do: "walk"; x: number; z: number }
  | { do: "look"; at: Gaze }
  | { do: "color"; value: string }
  | { do: "hat"; value: Hat }
  | { do: "wait"; seconds: number };

/** How the character looks and where it stands between performances. */
export type Pose = {
  color: string;
  hat: Hat;
  mood: Mood;
  x: number;
  z: number;
};

/** The character as a new conversation meets it. */
export const DEFAULT_POSE: Pose = {
  color: "#5fbf4a",
  hat: "none",
  mood: "happy",
  x: 0,
  z: 0,
};

/** Most steps in one performance; a longer list is cut, not refused. */
export const STEPS_MAX = 12;
/** Longest speech bubble, in characters. */
const SAY_MAX = 140;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/u;

/** `value` when it is one of `options`, else undefined. */
function oneOf<T extends string>(
  options: readonly T[],
  value: JsonValue | undefined,
): T | undefined {
  return options.find((option) => option === value);
}

/** Clamps a number into [min, max]. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** A `#rrggbb` color in lower case, or undefined. */
function readColor(value: JsonValue | undefined): string | undefined {
  const text = readString(value);
  return text !== undefined && HEX_COLOR.test(text)
    ? text.toLowerCase()
    : undefined;
}

/** One parser per step kind. Each returns undefined for a malformed step. */
const STEP_PARSERS = {
  animate: (raw) => {
    const name = oneOf(ANIMATIONS, raw.name);
    const times = Math.round(clamp(readNumber(raw.times) ?? 1, 1, 5));
    return name ? { do: "animate", name, times } : undefined;
  },
  walk: (raw) => {
    const x = readNumber(raw.x);
    const z = readNumber(raw.z);
    if (x === undefined || z === undefined) return undefined;
    return { do: "walk", x: clamp(x, -1, 1), z: clamp(z, -1, 1) };
  },
  wait: (raw) => ({
    do: "wait",
    seconds: clamp(readNumber(raw.seconds) ?? 1, 0.1, 5),
  }),
  say: (raw) => {
    const text = readString(raw.text)?.replaceAll(/\s+/gu, " ").trim();
    return text ? { do: "say", text: clip(text, SAY_MAX).trim() } : undefined;
  },
  mood: (raw) => {
    const mood = oneOf(MOODS, raw.mood);
    return mood ? { do: "mood", mood } : undefined;
  },
  color: (raw) => {
    const value = readColor(raw.value);
    return value ? { do: "color", value } : undefined;
  },
  hat: (raw) => {
    const value = oneOf(HATS, raw.value);
    return value ? { do: "hat", value } : undefined;
  },
  look: (raw) => {
    const at = oneOf(GAZES, raw.at);
    return at ? { do: "look", at } : undefined;
  },
} satisfies { [kind in Step["do"]]: (raw: JsonObject) => Step | undefined };
const STEP_KINDS = [
  "animate",
  "walk",
  "wait",
  "say",
  "mood",
  "color",
  "hat",
  "look",
] as const satisfies readonly Step["do"][];

/** Parses one step, or undefined when it is malformed or unknown. */
function parseStep(raw: JsonValue): Step | undefined {
  if (!isRecord(raw)) return undefined;
  const kind = oneOf(STEP_KINDS, raw.do);
  return kind ? STEP_PARSERS[kind](raw) : undefined;
}

/**
 * Parses the steps of a performance from a model's tool arguments or from a
 * stored `croaker.perform` event. A malformed step is dropped and the rest are
 * kept: a performance with one move fewer is better than none.
 */
export function parseSteps(raw: JsonValue | undefined): Step[] {
  const list = isRecord(raw) && Array.isArray(raw.steps) ? raw.steps : [];
  return list.flatMap((item) => parseStep(item) ?? []).slice(0, STEPS_MAX);
}

/** Returns the pose the character has after `steps` are played on `pose`. */
export function poseAfter(pose: Pose, steps: readonly Step[]): Pose {
  const next = { ...pose };
  for (const step of steps) {
    if (step.do === "color") next.color = step.value;
    if (step.do === "hat") next.hat = step.value;
    if (step.do === "mood") next.mood = step.mood;
    if (step.do === "walk") {
      next.x = step.x;
      next.z = step.z;
    }
  }
  return next;
}

/** The JSON form of a performance, as the scene's `perform` cue carries it. */
export function stepsToJson(steps: readonly Step[]): JsonObject {
  return { steps: steps.map((step) => ({ ...step })) };
}
