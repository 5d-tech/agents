// The first aside (aside.ts `firstAside`): a question gets the plain line
// and is kept for after the welcome; anything else gets the model's reply
// and is answered; a model that fails, is late or breaks the rules gets the
// plain line.

import { expect, test } from "bun:test";
import { ASIDE, FIRST, firstAside, unusedAside, withAside } from "../aside.ts";

/** A model that answers `reply`, and what it was asked. */
function model(reply: string | undefined) {
  const asked: { task: string; said: string; timeoutMs?: number }[] = [];
  return {
    asked,
    io: {
      line: async (
        task: string,
        said: string,
        opts?: { timeoutMs?: number },
      ) => {
        asked.push({ task, said, timeoutMs: opts?.timeoutMs });
        return reply;
      },
    },
  };
}

test("a question gets the plain line, and is kept", async () => {
  for (const reply of ["QUESTION", "QUESTION.", "QUESTION - they ask why"]) {
    const m = model(reply);
    expect(await firstAside(m.io, "what is this?")).toEqual({
      line: ASIDE.first,
      keep: true,
    });
    expect(m.asked).toEqual([
      { task: FIRST.task, said: "what is this?", timeoutMs: FIRST.timeoutMs },
    ]);
  }
});

test("a reaction gets the model's reply, and is answered", async () => {
  const m = model("Right, it's a lot. Let's keep going.");
  expect(await firstAside(m.io, "Wow!")).toEqual({
    line: "Right, it's a lot. Let's keep going.",
    keep: false,
  });
});

test("a little asking sentence first is made an exclamation; a real question is dropped", async () => {
  for (const [reply, line] of [
    ["Right? Let's keep going.", "Right! Let's keep going."],
    ["I know, right?! Let's keep going.", "I know, right! Let's keep going."],
    [
      "Did you see the puck fly across the room? Let's keep going.",
      "Let's keep going.",
    ],
  ])
    expect(await firstAside(model(reply).io, "wow")).toEqual({
      line,
      keep: false,
    });
});

test("no reply, or one too long, gets the plain line, and is kept", async () => {
  const long =
    "Oh wow, I am so glad that you like it, because there is so much more to see here, so come along.";
  for (const reply of [undefined, "", long]) {
    expect(await firstAside(model(reply).io, "wow")).toEqual({
      line: ASIDE.first,
      keep: true,
    });
  }
});

test("a first aside the reel showed as the note isn't used up, and what they typed is kept once", () => {
  // A reaction: answered (not kept), counted.
  const reacted = withAside({}, "cool", false);
  expect(reacted).toEqual({ asides: 1 });
  expect(unusedAside(reacted, "cool")).toEqual({ typed: ["cool"] });
  // A question: kept already, so not twice.
  const asked = withAside({ asides: 2 }, "what is this?");
  expect(unusedAside(asked, "what is this?")).toEqual({
    asides: 2,
    typed: ["what is this?"],
  });
});
