// Unit tests for the validators of the scene contract: what a step, a pose,
// and a poke may be. Model output and scene input are both untrusted.

import { expect, test } from "bun:test";
import { clip } from "@5d-tech/agent-core";
import {
  DEFAULT_POSE,
  parseSteps,
  poseAfter,
  STEPS_MAX,
} from "../src/protocol.ts";

test("each kind of step is read with its bounds; unknown values are dropped", () => {
  expect(
    parseSteps({
      steps: [
        { do: "mood", mood: "love" },
        { do: "mood", mood: "bored" },
        { do: "look", at: "left" },
        { do: "look", at: "behind" },
        { do: "hat", value: "beanie" },
        { do: "hat", value: "helmet" },
        { do: "wait", seconds: 60 },
        { do: "wait" },
        { do: "animate", name: "flip", times: 0 },
        { do: "walk", x: 0.5 },
        { do: "say", text: "   " },
        { do: "explode" },
      ],
    }),
  ).toEqual([
    { do: "mood", mood: "love" },
    { do: "look", at: "left" },
    { do: "hat", value: "beanie" },
    { do: "wait", seconds: 5 },
    { do: "wait", seconds: 1 },
    { do: "animate", name: "flip", times: 1 },
  ]);
  expect(parseSteps(undefined)).toEqual([]);
  expect(parseSteps({ steps: "dance" })).toEqual([]);
});

test("a long speech bubble is cut on a whole character, never inside an emoji", () => {
  // 139 letters, then an emoji (two UTF-16 units) across the 140th place.
  const [step] = parseSteps({
    steps: [{ do: "say", text: `${"a".repeat(139)}🐸🐸` }],
  });
  expect(step).toEqual({ do: "say", text: `${"a".repeat(139)}🐸` });
  expect(clip("🐸🐸", 1)).toBe("🐸");
});

test("a long performance is cut to the step limit", () => {
  const steps = Array.from({ length: 30 }, () => ({ do: "wait", seconds: 1 }));
  expect(parseSteps({ steps })).toHaveLength(STEPS_MAX);
});

test("the pose follows the steps that last, and ignores the ones that pass", () => {
  expect(
    poseAfter(DEFAULT_POSE, [
      { do: "color", value: "#000000" },
      { do: "animate", name: "spin", times: 1 },
      { do: "walk", x: -1, z: 1 },
      { do: "mood", mood: "sad" },
      { do: "hat", value: "top hat" },
      { do: "say", text: "hi" },
    ]),
  ).toEqual({ color: "#000000", hat: "top hat", mood: "sad", x: -1, z: 1 });
});
