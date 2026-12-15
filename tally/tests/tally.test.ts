import { expect, test } from "bun:test";
import { firstStep, testApp } from "@5d-tech/scene-loop/testing";
import { tally } from "../app.ts";

test("buttons are code: the count changes and no model runs", async () => {
  const t = await testApp(tally);
  expect(t.view("count")).toBe(0);
  expect(await t.send("add", { by: 10 })).toBe(10);
  await t.send("add", { by: -1 });
  expect(t.view("count")).toBe(9);
  expect(t.completions()).toEqual([]);
  await t.send("reset");
  expect(t.view("count")).toBe(0);
  expect(t.notes()).toEqual(["The person reset the tally."]);
});

test("bad arguments are refused before the handler runs", async () => {
  const t = await testApp(tally);
  await expect(t.send("add", { by: "ten" })).rejects.toThrow("add:");
  expect(t.view("count")).toBe(0);
});

test("ask is a turn: the model reads the count and the notes, and can use the events as tools", async () => {
  const t = await testApp(tally, {
    models: {
      complete: (_alias, messages, tools) => {
        expect(tools).toEqual(["add", "reset", "view_scene"]);
        // First round: add 5. Second round: answer.
        return firstStep(messages)
          ? { calls: [{ name: "add", args: { by: 5 } }] }
          : "It is 8 now.";
      },
    },
  });
  await t.send("add", { by: 3 });
  await t.send("reset");
  await t.send("add", { by: 3 });
  await t.send("ask", { question: "Add five, please." });
  expect(t.turns()).toEqual(["Add five, please."]);
  const first = t.completions()[0];
  // The model reads the count from the view, and sees it change.
  expect(first?.messages.at(-1)?.content).toContain("- count: 3");
  expect(t.completions()[1]?.messages.at(-1)?.content).toBe(
    "Since your last step, the scene changed:\n- count: 3 → 8",
  );
  expect(first?.messages.at(-1)?.content).toContain(
    "The person reset the tally.",
  );
  expect(t.view("count")).toBe(8);
  expect(t.said()).toEqual(["It is 8 now."]);
  expect(t.view("loop.turn")).toEqual({ active: false, queued: 0 });
});

test("two sessions share the app state; each scene gets the change", async () => {
  const t = await testApp(tally, { sessions: ["a", "b"] });
  await t.send("add", { by: 2 }, "a");
  expect(t.view("count", "b")).toBe(2);
});

test("explain shows which events can cost a turn", async () => {
  const t = await testApp(tally);
  await t.send("add", { by: 1 });
  await t.send("ask", { question: "hi" });
  const table = t.explain();
  expect(table).toMatch(/add\s+scene, model \(add\), shell\s+state only/u);
  expect(table).toMatch(/ask\s+scene\s+turn/u);
});
