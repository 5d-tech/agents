// Stage.send never says the same line twice in a row (stage.ts `repeats`):
// a model's reply that already says the scripted line after it ("Totally.
// Let's give ourselves some room.") isn't followed by that line again.

import { expect, test } from "bun:test";
import { repeats } from "../src/stage.ts";

test("a line that repeats the one before is caught", () => {
  expect(
    repeats(
      "Let's give ourselves some room.",
      "Let's give ourselves some room.",
    ),
  ).toBe(true);
  // the same words, any case or punctuation
  expect(
    repeats(
      "let's give ourselves some room!",
      "Let's give ourselves some room.",
    ),
  ).toBe(true);
  // a model's line that ran on into the scripted one
  expect(
    repeats(
      "Totally. Let's give ourselves some room.",
      "Let's give ourselves some room.",
    ),
  ).toBe(true);
});

test("different lines, and short words inside longer lines, are not", () => {
  expect(repeats(undefined, "Hey yo!")).toBe(false);
  expect(repeats("Hey yo!", "How's it going?")).toBe(false);
  // too short to count as said already
  expect(repeats("Nice, I love that.", "Nice!")).toBe(false);
  expect(
    repeats(
      "Let's give ourselves some room.",
      "Could you tap on any of the chat boxes?",
    ),
  ).toBe(false);
});
