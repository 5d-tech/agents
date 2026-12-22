// What they said to "What can I call you by the way?" (onboarding/name.ts):
// the model's reading of it, kept to the rules.

import { expect, test } from "bun:test";
import type { JsonObject } from "@portal-protocol/core/v1";
import { cleanName, NAME_LINES, nameAnswer, readNameAnswer } from "../name.ts";

const read = (v: JsonObject) => readNameAnswer(JSON.stringify(v));

test("a name is kept; a playful reply is said, never one that says the name", () => {
  expect(
    read({ kind: "name", name: "SpongeBob", reply: "Bikini Bottom's finest!" }),
  ).toEqual({
    name: "SpongeBob",
    reply: "Bikini Bottom's finest!",
    question: false,
  });
  for (const reply of [
    "Nice to meet you, Sam!",
    "sam! great",
    "Sam? What a name?",
    "",
  ])
    expect(read({ kind: "name", name: "Sam", reply })).toEqual({
      name: "Sam",
      reply: NAME_LINES.named,
      question: false,
    });
  // in a fence, with words round it
  expect(
    readNameAnswer('Sure:\n```json\n{"kind":"name","name":"Zoë"}\n```').name,
  ).toBe("Zoë");
});

test("a name is safe to say", () => {
  expect(cleanName("  Mary  Ann ")).toBe("Mary Ann");
  expect(cleanName("O’Brien")).toBe("O’Brien");
  expect(cleanName("李雷")).toBe("李雷");
  expect(cleanName("J.R.")).toBe("J.R.");
  expect(cleanName("**Sam**\n{click}<b>")).toBe("Sam click b");
  for (const bad of ["", "   ", "123", "!!!", "x".repeat(25), undefined])
    expect(cleanName(bad)).toBeUndefined();
});

test("anything else has no name: a question is marked, the rest is let go", () => {
  expect(read({ kind: "other", name: "Nobody", reply: "All good!" })).toEqual({
    reply: "All good!",
    question: false,
  });
  expect(read({ kind: "other", reply: "So what is it then?" })).toEqual({
    reply: NAME_LINES.unnamed,
    question: false,
  });
  expect(read({ kind: "question", reply: "" })).toEqual({
    reply: NAME_LINES.question,
    question: true,
  });
});

test("a model that fails, is late or doesn't answer in JSON: a plain line, no name", async () => {
  const late = { reply: NAME_LINES.late, question: false };
  for (const text of [undefined, "", "Nice to meet you!", "{kind: name", "[]"])
    expect(await nameAnswer({ ask: async () => text }, "Sam")).toEqual(late);
});
