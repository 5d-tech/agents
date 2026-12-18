// Croaker on the scene loop: the scene's own inputs are code, a poke and a
// chat message are model turns, and every performance moves the pose that
// the scene draws and the model reads.

import { expect, test } from "bun:test";
import {
  type FakeReply,
  firstStep,
  testApp,
} from "@5d-tech/scene-loop/testing";
import { croaker, HELLO } from "../src/app.ts";
import { DEFAULT_POSE, stepsToJson } from "../src/protocol.ts";

/** Stands in for three.js: the app only publishes the bytes. */
const THREE = new TextEncoder().encode("window.THREE = {};");

test("the scene's first ready gets the hello; a reload does not", async () => {
  const t = await testApp(croaker(THREE));
  expect(await t.send("ready")).toEqual(stepsToJson(HELLO));
  expect(t.view("pose")).toEqual({ ...DEFAULT_POSE, mood: "happy" });
  expect(await t.send("ready")).toBeNull();
  expect(t.completions()).toEqual([]);
});

test("the panel's performances are code: checked, played, and kept", async () => {
  const t = await testApp(croaker(THREE));
  const reply = await t.send("perform", {
    steps: [
      { do: "walk", x: 3, z: -0.5 },
      { do: "color", value: "#2E86AB" },
      { do: "hat", value: "crown" },
      { do: "animate", name: "dance", times: 9 },
    ],
  });
  expect(reply).toMatchObject({ played: 4 });
  // The walk is clamped to the pond, the color kept in lower case.
  expect(t.view("pose")).toEqual({
    ...DEFAULT_POSE,
    color: "#2e86ab",
    hat: "crown",
    x: 1,
    z: -0.5,
  });
  const [cue] = t.cues("perform");
  expect(cue).toEqual({
    steps: [
      { do: "walk", x: 1, z: -0.5 },
      { do: "color", value: "#2e86ab" },
      { do: "hat", value: "crown" },
      { do: "animate", name: "dance", times: 5 },
    ],
  });
  expect(t.completions()).toEqual([]);
});

test("a step the scene can't play is dropped, and the rest still play", async () => {
  const t = await testApp(croaker(THREE));
  expect(
    await t.send("perform", {
      steps: [
        { do: "color", value: "blue" },
        { do: "animate", name: "wave" },
      ],
    }),
  ).toMatchObject({ played: 1 });
  expect(t.cues("perform")).toEqual([
    { steps: [{ do: "animate", name: "wave", times: 1 }] },
  ]);
});

test("a poke is a turn, and the model performs with the same event", async () => {
  const t = await testApp(croaker(THREE), {
    models: {
      complete: (_alias, messages): FakeReply =>
        firstStep(messages)
          ? {
              calls: [
                {
                  name: "perform",
                  args: {
                    steps: [
                      { do: "mood", mood: "surprised" },
                      { do: "say", text: "Hee hee, that tickles!" },
                      { do: "animate", name: "wiggle", times: 2 },
                    ],
                  },
                },
              ],
            }
          : "That tickles! Ribbit.",
    },
  });
  await t.send("poke", { part: "belly" });
  expect(t.turns()).toEqual(["*pokes your belly*"]);
  // The model read how Croaker looked, and was offered perform.
  const [first] = t.completions();
  expect(first?.tools).toContain("perform");
  expect(JSON.stringify(first?.messages)).toContain("mood happy");
  expect(t.view("pose")).toMatchObject({ mood: "surprised" });
  expect(t.cues("perform")).toHaveLength(1);
  expect(t.said()).toEqual(["That tickles! Ribbit."]);
});

test("a poke names a known part, or is refused", async () => {
  const t = await testApp(croaker(THREE));
  await expect(t.send("poke", { part: "__proto__" })).rejects.toThrow("poke:");
  expect(t.turns()).toEqual([]);
});

test("a chat message is a turn too", async () => {
  const t = await testApp(croaker(THREE), {
    models: {
      complete: (_alias, messages): FakeReply =>
        firstStep(messages)
          ? {
              calls: [
                {
                  name: "perform",
                  args: { steps: [{ do: "hat", value: "party" }] },
                },
              ],
            }
          : "Party hat on!",
    },
  });
  await t.prompt("Put on a party hat");
  expect(t.view("pose")).toMatchObject({ hat: "party" });
  expect(t.said()).toEqual(["Party hat on!"]);
});
