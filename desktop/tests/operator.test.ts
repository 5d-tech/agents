// Checks intent separation and verified use of existing apps without code mutation.
import { expect, test } from "bun:test";
import { readString } from "@5d-tech/agent-core";
import type { JsonObject } from "@portal-protocol/core/v1";
import type { Completion } from "../src/builder.ts";
import { routeRequest, runOperator } from "../src/operator.ts";

const todo = {
  id: "todo",
  title: "To-Do",
  plan: "An editable personal to-do list.",
};
const catalog = [
  todo,
  { id: "list", title: "My List", plan: "A shopping checklist." },
];
/** Supplies deterministic model decisions while recording the role and request. */
function model(answers: (JsonObject | string)[]) {
  const calls: { role: string; system: string; input: string }[] = [];
  const complete: Completion = async (role, system, input) => {
    calls.push({ role, system, input });
    const answer = answers.shift();
    if (!answer) throw new Error("Unexpected model call");
    return readString(answer) ?? JSON.stringify(answer);
  };
  return { complete, calls };
}
/** Creates a new uncancelled operation context for one test. */
function signal(): AbortSignal {
  return new AbortController().signal;
}

test("todo item content is routed to the existing app as data", async () => {
  const { complete, calls } = model([
    { kind: "operate", appId: "todo", task: "Add the item Tell Nicole a joke" },
  ]);
  expect(
    await routeRequest(
      complete,
      "add to my todo list, tell nicole a joke",
      catalog,
      signal(),
    ),
  ).toEqual({
    kind: "operate",
    appId: "todo",
    task: "Add the item Tell Nicole a joke",
  });
  expect(calls[0]?.role).toBe("default");
  expect(calls[0]?.input).toContain("tell nicole a joke");
  expect(calls[0]?.system).toContain("does NOT mean create a Joke Teller app");
});

test("explicit create and functionality revisions remain separate from operations", async () => {
  const { complete } = model([
    { kind: "create", request: "Build a new joke teller app" },
    { kind: "revise", appId: "todo", request: "Add dark mode" },
  ]);
  expect(
    (
      await routeRequest(
        complete,
        "Build a new joke teller app",
        catalog,
        signal(),
      )
    ).kind,
  ).toBe("create");
  expect(
    await routeRequest(complete, "Add dark mode to To-Do", catalog, signal()),
  ).toEqual({ kind: "revise", appId: "todo", request: "Add dark mode" });
});

test("ambiguous or invented targets clarify rather than creating an app", async () => {
  const { complete } = model([
    { kind: "clarify", message: "Which list should I use?" },
    { kind: "operate", appId: "invented", task: "Add an item" },
    { kind: "something-else" },
  ]);
  expect(
    (await routeRequest(complete, "add milk", catalog, signal())).kind,
  ).toBe("clarify");
  expect(
    (await routeRequest(complete, "add milk", catalog, signal())).kind,
  ).toBe("clarify");
  await expect(
    routeRequest(complete, "add milk", catalog, signal()),
  ).rejects.toThrow("No app was created or changed");
  await expect(
    routeRequest(async () => "not json", "add milk", catalog, signal()),
  ).rejects.toThrow("could not understand");
});

test("operator uses observed controls and verifies saved todo content after inspection", async () => {
  const { complete } = model([
    { tool: "browser", action: { type: "inspect" } },
    {
      tool: "browser",
      action: { type: "type", selector: "#entry", text: "Tell Nicole a joke" },
    },
    { tool: "browser", action: { type: "click", selector: "#add" } },
    {
      tool: "finish",
      summary: "Added",
      verification: {
        path: "state.items.0.text",
        equals: "Tell Nicole a joke",
      },
    },
    { tool: "browser", action: { type: "reopen" } },
    {
      tool: "finish",
      summary: "Added Tell Nicole a joke to To-Do.",
      verification: {
        path: "state.items.0.text",
        equals: "Tell Nicole a joke",
      },
    },
  ]);
  const actions: JsonObject[] = [];
  let added = false;
  const result = await runOperator({
    complete,
    request: "add to my todo list, tell nicole a joke",
    app: todo,
    signal: signal(),
    onProgress() {},
    async act(action) {
      actions.push(action);
      if (action.type === "click") added = true;
      return {
        text: added ? "Tell Nicole a joke" : "",
        state: { items: added ? [{ text: "Tell Nicole a joke" }] : [] },
        errors: [],
        savedRevision: added ? 1 : 0,
      };
    },
  });
  expect(result).toBe("Added Tell Nicole a joke to To-Do.");
  expect(actions.map((action) => action.type)).toEqual([
    "open",
    "inspect",
    "type",
    "click",
    "reopen",
  ]);
});

test("existing requested item can finish without inserting a duplicate", async () => {
  const { complete } = model([
    { tool: "browser", action: { type: "inspect" } },
    {
      tool: "finish",
      noChange: true,
      summary: "That item is already on To-Do.",
      verification: { path: "text", includes: "Tell Nicole a joke" },
    },
  ]);
  const actions: JsonObject[] = [];
  expect(
    await runOperator({
      complete,
      request: "add Tell Nicole a joke",
      app: todo,
      signal: signal(),
      onProgress() {},
      async act(action) {
        actions.push(action);
        return { text: "Tell Nicole a joke", errors: [] };
      },
    }),
  ).toBe("That item is already on To-Do.");
  expect(actions.map((action) => action.type)).toEqual(["open", "inspect"]);
});

test("unsupported reset cannot write source and a failed action never becomes a build", async () => {
  const { complete } = model([
    { tool: "browser", action: { type: "reset", html: "replacement" } },
    { tool: "create", request: "new list" },
    { tool: "stop", message: "This app has no Add control." },
  ]);
  const actions: JsonObject[] = [];
  await expect(
    runOperator({
      complete,
      request: "add an item",
      app: todo,
      signal: signal(),
      onProgress() {},
      async act(action) {
        actions.push(action);
        return { text: "Read only list", errors: [] };
      },
    }),
  ).rejects.toThrow("no Add control");
  expect(actions).toEqual([{ type: "open" }]);
});

test("uncertain live click failure is not retried and cancellation stops further actions", async () => {
  const { complete } = model([
    { tool: "browser", action: { type: "click", selector: "#add" } },
  ]);
  let count = 0;
  await expect(
    runOperator({
      complete,
      request: "add an item",
      app: todo,
      signal: signal(),
      onProgress() {},
      async act(action) {
        count++;
        if (action.type === "click")
          throw new Error("Connection lost after click");
        return { errors: [] };
      },
    }),
  ).rejects.toThrow("Connection lost");
  expect(count).toBe(2);
  const controller = new AbortController();
  controller.abort(new Error("Cancelled"));
  await expect(
    runOperator({
      complete,
      request: "add an item",
      app: todo,
      signal: controller.signal,
      onProgress() {},
      async act() {
        throw new Error("Must not run");
      },
    }),
  ).rejects.toThrow("Cancelled");
});

test("malformed tool output after typing preserves progress and never repeats a click", async () => {
  const { complete, calls } = model([
    {
      tool: "browser",
      action: { type: "type", selector: "#entry", text: "Tell Nicole a joke" },
    },
    "I will now click Add.",
    { tool: "browser", action: { type: "click", selector: "#add" } },
    { tool: "browser", action: { type: "inspect" } },
    {
      tool: "finish",
      summary: "Added Tell Nicole a joke.",
      verification: {
        path: "state.items.0.text",
        equals: "Tell Nicole a joke",
      },
    },
  ]);
  const actions: JsonObject[] = [];
  let added = false;
  const result = await runOperator({
    complete,
    request: "add to my todo list, tell nicole a joke",
    app: todo,
    signal: signal(),
    onProgress() {},
    async act(action) {
      actions.push(action);
      if (action.type === "click") added = true;
      return {
        text: added ? "Tell Nicole a joke" : "",
        state: { items: added ? [{ text: "Tell Nicole a joke" }] : [] },
        errors: [],
      };
    },
  });
  expect(result).toBe("Added Tell Nicole a joke.");
  expect(actions.map((action) => action.type)).toEqual([
    "open",
    "type",
    "click",
    "inspect",
  ]);
  expect(calls[2]?.input).toContain("previous browser action has already run");
});

test("malformed routing gets one safe correction attempt without creating a fallback", async () => {
  const { complete, calls } = model([
    "Use the To-Do app.",
    { kind: "operate", appId: "todo", task: "Add Tell Nicole a joke" },
  ]);
  expect(
    (
      await routeRequest(
        complete,
        "add to my todo list, tell nicole a joke",
        catalog,
        signal(),
      )
    ).kind,
  ).toBe("operate");
  expect(calls.length).toBe(2);
  expect(calls[1]?.input).toContain("No action has been performed");
  let attempts = 0;
  await expect(
    routeRequest(
      async () => {
        attempts++;
        throw new Error("Network failed");
      },
      "add milk",
      catalog,
      signal(),
    ),
  ).rejects.toThrow("Network failed");
  expect(attempts).toBe(1);
});
