import { expect, test } from "bun:test";
import type { Questions } from "@5d-tech/scene-loop";
import {
  type FakeDecision,
  type FakeDecisions,
  testApp,
} from "@5d-tech/scene-loop/testing";
import { isRecord } from "@5d-tech/agent-core";
import type { JsonValue } from "@portal-protocol/core/v1";
import { createTriage } from "../app.ts";

/** A router that answers `kind` (and `urgent`), and picks the first open
 * to-do for "which one". */
const router =
  (
    kind: FakeDecision,
    urgent = 0,
    which: (ids: string[]) => FakeDecision = (ids) => ids[0] ?? "",
  ) =>
  (_alias: string, _state: string, questions: Questions): FakeDecisions => {
    if ("todo" in questions) {
      const question = questions.todo;
      const options =
        question?.type === "choice" ? Object.keys(question.criteria) : [];
      return { todo: which(options) };
    }
    return { kind, urgent };
  };

const ids = (todos: JsonValue | undefined) =>
  Array.isArray(todos)
    ? todos.flatMap((todo) => (isRecord(todo) ? [String(todo.id)] : []))
    : [];

test("a to-do typed in the chat is handled in code: no model turn", async () => {
  const t = await testApp(createTriage(), {
    models: { decide: router({ choice: "todo", probability: 0.92 }) },
  });
  await t.prompt("buy milk");
  expect(t.said()).toEqual(['Added "buy milk".']);
  expect(t.view("todos")).toMatchObject([{ text: "buy milk" }]);
  expect(t.completions()).toEqual([]);
});

test("'done' asks Jev which open to-do, with the to-dos as the options", async () => {
  let offered: string[] = [];
  const t = await testApp(createTriage(), {
    models: {
      decide: router({ choice: "done", probability: 0.88 }, 0, (options) => {
        offered = options;
        return { choice: options[0] ?? "", probability: 0.9 };
      }),
    },
  });
  await t.send("todo.add", { text: "buy milk" });
  await t.send("todo.add", { text: "call the bank" });
  const open = ids(t.view("todos"));
  const reply = await t.send("capture", { text: "got the milk" });
  expect(offered).toEqual(open);
  expect(reply).toBe('Ticked off "buy milk".');
  expect(t.view("todos")).toMatchObject([{ text: "call the bank" }]);
  expect(t.view("done")).toBe(1);
  expect(t.completions()).toEqual([]);
});

test("a question in the capture box becomes a turn of the conversation model", async () => {
  const t = await testApp(createTriage(), {
    models: {
      decide: router({ choice: "chat", probability: 0.95 }),
      complete: () => "You have nothing open.",
    },
  });
  expect(await t.send("capture", { text: "what's left?" })).toBe(
    "Asked the assistant.",
  );
  expect(t.turns()).toEqual(["what's left?"]);
  expect(t.said()).toEqual(["You have nothing open."]);
});

test("when Jev is unsure, the model gets it, in the prompt's own turn", async () => {
  const t = await testApp(createTriage(), {
    models: {
      decide: router({ choice: "todo", probability: 0.5 }),
      complete: () => "Should I add that as a to-do?",
    },
  });
  await t.prompt("milk maybe");
  expect(t.view("todos")).toEqual([]);
  expect(t.turns()).toEqual(["milk maybe"]);
  expect(t.said()).toEqual(["Should I add that as a to-do?"]);
});

test("an urgent input reaches the model first, told it is urgent", async () => {
  const t = await testApp(createTriage(), {
    models: {
      decide: router({ choice: "chat", probability: 0.9 }, 3),
      complete: () => "On it.",
    },
  });
  await t.send("capture", { text: "the server is down, what do I do?" });
  const system = String(t.completions()[0]?.messages[0]?.content);
  expect(system).toContain("urgent");
});

test("a 'done' that matches no open to-do goes to the model", async () => {
  const t = await testApp(createTriage(), {
    models: {
      decide: router({ choice: "done", probability: 0.9 }, 0, (options) => ({
        choice: options[0] ?? "",
        probability: 0.3,
      })),
      complete: () => "Which one did you finish?",
    },
  });
  await t.send("todo.add", { text: "buy milk" });
  await t.prompt("finished it");
  expect(t.view("todos")).toMatchObject([{ text: "buy milk" }]);
  expect(t.said()).toEqual(["Which one did you finish?"]);
});
