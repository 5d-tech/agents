import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FakeModels,
  firstStep,
  testApp,
} from "@5d-tech/scene-loop/testing";
import { createAssistant, localTime } from "../app.ts";

const START = "2026-11-05T09:00:00";

/** The assistant on a test clock. */
async function start(models: FakeModels = {}, stateFile?: string) {
  let now = () => new Date(START).getTime();
  const options: Parameters<typeof createAssistant>[0] = { now: () => now() };
  if (stateFile) options.stateFile = stateFile;
  const t = await testApp(createAssistant(options), { models, now: START });
  now = () => t.clock.now();
  return t;
}

/** A model that reads every reminder as due in 30 minutes. */
const models: FakeModels = {
  complete: (alias, messages) => {
    const system = String(messages[0]?.content ?? "");
    if (alias === "fast" && system.startsWith("Read a reminder"))
      return JSON.stringify({
        text: "call mum",
        at: localTime(new Date(START).getTime() + 30 * 60_000),
      });
    if (alias === "fast") return "Call mum at 9:30.\nBuy milk.";
    return "OK.";
  },
};

test("a to-do from the scene is code, and a note for the model", async () => {
  const t = await start();
  const todo = await t.send("todo.add", { text: "buy milk" });
  expect(t.view("todos")).toEqual([todo]);
  expect(t.notes()).toEqual(['Added the to-do "buy milk".']);
  expect(t.completions()).toEqual([]);
});

test("a typed reminder: a worker reads the time in a task, a timer fires it", async () => {
  const t = await start(models);
  await t.send("reminder.read", {
    text: "remind me to call mum in half an hour",
  });
  // The worker ran on the fast alias, outside any conversation turn.
  expect(t.completions().map((call) => call.alias)).toEqual(["fast"]);
  expect(t.turns()).toEqual([]);
  expect(t.view("reminders")).toMatchObject([{ text: "call mum" }]);
  const tasks = t.view("loop.tasks");
  expect(tasks).toMatchObject([{ label: "Reading the time", status: "done" }]);

  await t.clock.advance("29m");
  expect(t.cues("chime")).toEqual([]);
  await t.clock.advance("1m");
  expect(t.cues("chime")).toEqual([{ text: "call mum" }]);
  expect(t.view("reminders")).toEqual([]);
  expect(t.notes().at(-1)).toBe('The reminder "call mum" went off.');
});

test("the briefing is a task at 07:30 (and on demand) that ends in an event", async () => {
  const t = await start(models);
  await t.send("todo.add", { text: "buy milk" });
  await t.send("briefing.refresh");
  expect(t.view("briefing")).toBe("Call mum at 9:30.\nBuy milk.");
  const asked = t.completions().at(-1)?.messages.at(-1)?.content ?? "";
  expect(asked).toContain("buy milk");
  expect(asked).toContain("No calendar is connected.");

  // The next 07:30 is tomorrow.
  const before = t.completions().length;
  await t.clock.advance("22h");
  expect(t.completions().length).toBe(before);
  await t.clock.advance("31m");
  expect(t.completions().length).toBe(before + 1);
});

test("the model sets a reminder with a tool, and the turn's end is a view", async () => {
  const at = localTime(new Date(START).getTime() + 5 * 60_000);
  const t = await start({
    complete: (_alias, messages, tools) => {
      expect(tools).toEqual([
        "todo_add",
        "todo_done",
        "reminder_add",
        "view_scene",
        "show_tools",
        "use_tool",
      ]);
      return firstStep(messages)
        ? { calls: [{ name: "reminder_add", args: { text: "stretch", at } }] }
        : "I'll remind you to stretch in five minutes.";
    },
  });
  await t.send("ask", { question: "Remind me to stretch in 5 minutes" });
  expect(t.view("answer")).toBe("I'll remind you to stretch in five minutes.");
  expect(t.toolCalls()).toMatchObject([{ name: "reminder.add" }]);
  // The model did it itself, so no note tells it so.
  expect(t.notes()).toEqual([]);
  await t.clock.advance("5m");
  expect(t.cues("chime")).toEqual([{ text: "stretch" }]);
});

test("the state is saved after each event, and loaded on start", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "assistant-")), "state.json");
  const first = await start({}, file);
  await first.send("todo.add", { text: "water the plants" });
  const second = await start({}, file);
  expect(second.view("todos")).toMatchObject([{ text: "water the plants" }]);
});

test("reminders in the state file are scheduled on start; one past due fires at once", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "assistant-")), "state.json");
  const first = await start({}, file);
  await first.send("reminder.add", {
    text: "take the bins out",
    at: localTime(new Date(START).getTime() + 60_000),
  });
  await first.send("reminder.add", {
    text: "missed while down",
    at: localTime(new Date(START).getTime() - 60_000),
  });
  // A restart: a new loop over the same file.
  const second = await start({}, file);
  await second.clock.advance(0);
  expect(second.cues("chime")).toEqual([{ text: "missed while down" }]);
  await second.clock.advance("1m");
  expect(second.cues("chime")).toEqual([
    { text: "missed while down" },
    { text: "take the bins out" },
  ]);
});
