import { expect, test } from "bun:test";
import { firstStep, testApp } from "@5d-tech/scene-loop/testing";
import { duet } from "../app.ts";

test("the person's phrase starts a turn, and the model answers with the same event", async () => {
  const t = await testApp(duet, {
    models: {
      complete: (_alias, messages, tools) => {
        expect(tools).toEqual(["play", "view_scene"]);
        return firstStep(messages)
          ? { calls: [{ name: "play", args: { notes: ["F4", "F4", "E4"] } }] }
          : "";
      },
    },
  });
  await t.send("play", { notes: ["C4", "C4", "G4"] });
  // Each note carries who played it, so the page never has to guess which
  // notes are the model's, whatever order the two players' phrases land in.
  expect(t.view("tune")).toEqual([
    ...["C4", "C4", "G4"].map((note) => ({ note, by: "person" })),
    ...["F4", "F4", "E4"].map((note) => ({ note, by: "model" })),
  ]);
  // The model's own phrase starts no further turn.
  expect(t.turns()).toEqual(["The person played: C4 C4 G4"]);
  // The person waits for the answer, so no call may reason at length.
  expect(t.completions().length).toBeGreaterThan(0);
  for (const call of t.completions())
    expect(call).toMatchObject({ reasoningEffort: "low", maxTokens: 2_000 });
});

test("a note that is not on the keyboard is refused before the handler runs", async () => {
  const t = await testApp(duet);
  await expect(t.send("play", { notes: ["H9"] })).rejects.toThrow("play:");
  await expect(t.send("play", { notes: [] })).rejects.toThrow("play:");
  expect(t.view("tune")).toEqual([]);
  expect(t.completions()).toEqual([]);
});

test("a phrase the person plays after the model's answer keeps its player", async () => {
  let answers = 0;
  const t = await testApp(duet, {
    models: {
      complete: (_alias, messages) => {
        if (!firstStep(messages)) return "";
        answers += 1;
        // The model answers the first phrase only.
        return answers === 1
          ? { calls: [{ name: "play", args: { notes: ["F4"] } }] }
          : "";
      },
    },
  });
  await t.send("play", { notes: ["C4"] });
  await t.send("play", { notes: ["D4"] });
  expect(t.view("tune")).toEqual([
    { note: "C4", by: "person" },
    { note: "F4", by: "model" },
    { note: "D4", by: "person" },
  ]);
});
