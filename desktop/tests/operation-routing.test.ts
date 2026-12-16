// Exercises live app routing and data-only operation through real Portal sessions.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
import {
  AgentClient,
  type AgentSession,
  type JsonObject,
  OPENING_TURN_ID,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { createDesktopAgent } from "../src/agent.ts";
import type { Completion } from "../src/builder.ts";
import { DesktopStore } from "../src/store.ts";
import { call, ready, requests, respond, view } from "./scene.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});
const source =
  '<html><body><input id="item"><button id="add">Add</button><ul></ul></body></html>';
const request = "add to my todo list, tell Nicole a joke";

/** Waits for protocol effects without racing background routing. */
async function until(condition: () => boolean): Promise<void> {
  const end = Date.now() + 4000;
  while (!condition()) {
    if (Date.now() > end) throw new Error("Operation did not settle");
    await Bun.sleep(5);
  }
}
/** Sends one call as the scene does, and waits for its reply. */
async function send(session: AgentSession, name: string, data: JsonObject) {
  return call(session, name, data);
}
/** Opens a real server with one existing versioned To-Do app. */
async function launch(complete: Completion) {
  const store = new DesktopStore();
  store.change((state) =>
    state.apps.push({
      id: "todo",
      activeVersion: 1,
      revision: 0,
      deleted: false,
      data: { items: [] },
      versions: [
        {
          version: 1,
          createdAt: 1,
          app: {
            id: "todo",
            title: "To-Do",
            icon: "☑",
            plan: "Add and complete saved tasks",
            html: source,
          },
        },
      ],
    }),
  );
  const agent = createDesktopAgent({
    html: "<html><body>Desktop</body></html>",
    store,
    complete,
    routeRequests: true,
    validate: async () => ({ ok: true, errors: [] }),
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  cleanups.push(() => server.stop(true));
  const client = new AgentClient({ baseUrl: server.url.toString() });
  /** Opens another session of this server, sharing its catalog. */
  async function open() {
    const session = await client.createSession();
    cleanups.push(() => session.dispose());
    await session.connect();
    await until(() =>
      session.log.some(
        ({ payload }) =>
          payload.type === "turnEnd" && payload.turnId === OPENING_TURN_ID,
      ),
    );
    // The scene says it is mounted and live, as it does once per load.
    await ready(session);
    return session;
  }
  return { store, session: await open(), open };
}
/** Encodes a fixed sequence of routing and operator model decisions. */
function completion(answers: JsonObject[]): Completion {
  return async () => {
    const answer = answers.shift();
    if (!answer) throw new Error("Unexpected model call");
    return JSON.stringify(answer);
  };
}
/** Supplies an observation using exactly the operation token and target requested. */
async function reply(
  session: AgentSession,
  action: JsonObject,
  result: JsonObject,
): Promise<void> {
  await respond(session, action.token, result);
}

test("todo instruction operates controls and changes data without creating or revising an app", async () => {
  const answers: JsonObject[] = [
    { kind: "operate", appId: "todo", task: "Add Tell Nicole a joke" },
    {
      tool: "browser",
      action: { type: "type", selector: "#item", text: "Tell Nicole a joke" },
    },
    { tool: "browser", action: { type: "click", selector: "#add" } },
    { tool: "browser", action: { type: "inspect" } },
    {
      tool: "finish",
      summary: "Added Tell Nicole a joke to To-Do.",
      verification: {
        path: "persistedState.items.0.text",
        equals: "Tell Nicole a joke",
      },
    },
  ];
  const { session, store } = await launch(completion(answers));
  await send(session, "desktop.request", { request });
  const expected = ["open", "type", "click", "inspect"];
  for (let index = 0; index < expected.length; index++) {
    await until(() => requests(session, "operate").length > index);
    const action = requests(session, "operate")[index];
    if (!action || !isRecord(action.action)) throw new Error("Missing action");
    expect(action.appId).toBe("todo");
    expect(action.action.type).toBe(expected[index]);
    if (action.action.type === "click")
      await send(session, "desktop.save", {
        id: "todo",
        version: 1,
        baseRevision: 0,
        value: { items: [{ text: "Tell Nicole a joke", done: false }] },
      });
    await reply(session, action, {
      text: index >= 2 ? "Tell Nicole a joke" : "To-Do",
      state: store.snapshot().apps[0]?.data ?? null,
      errors: [],
    });
  }
  await until(() =>
    view(session, "operation").some((e) => e.status === "done"),
  );
  const snapshot = store.snapshot();
  expect(snapshot.apps).toHaveLength(1);
  expect(snapshot.jobs).toHaveLength(0);
  expect(snapshot.apps[0]?.activeVersion).toBe(1);
  expect(snapshot.apps[0]?.versions).toHaveLength(1);
  expect(snapshot.apps[0]?.versions[0]?.app.html).toBe(source);
  expect(snapshot.apps[0]?.data).toEqual({
    items: [{ text: "Tell Nicole a joke", done: false }],
  });
  expect(snapshot.apps[0]?.revision).toBe(1);
  expect(answers).toHaveLength(0);
});

test("ambiguous requests and failed live operations never become build jobs", async () => {
  const { session, store } = await launch(
    completion([
      { kind: "clarify", message: "Which list?" },
      { kind: "operate", appId: "todo", task: "Add a reminder" },
    ]),
  );
  await send(session, "desktop.request", { request: "add this to my list" });
  await until(() =>
    view(session, "operation").some((e) => e.status === "clarify"),
  );
  expect(requests(session, "operate")).toHaveLength(0);
  await send(session, "desktop.request", { request });
  await until(() => requests(session, "operate").length === 1);
  const action = requests(session, "operate")[0];
  if (!action) throw new Error("No action");
  await reply(session, action, { error: "The app is unavailable" });
  await until(() =>
    view(session, "operation").some((e) => e.status === "failed"),
  );
  expect(store.snapshot().jobs).toHaveLength(0);
  expect(store.snapshot().apps).toHaveLength(1);
  expect(store.snapshot().apps[0]?.revision).toBe(0);
});

test("explicit create and revise routes remain separate from data operations", async () => {
  const updated = source.replace("Add</button>", "Add task</button>");
  const answers: JsonObject[] = [
    { kind: "create", request: "Create a new countdown app" },
    {
      id: "countdown",
      title: "Countdown",
      icon: "◷",
      kind: "template",
      template: "timer",
      plan: "Count down seconds",
    },
    {
      kind: "revise",
      appId: "todo",
      request: "Change the Add button label to Add task",
    },
    {
      id: "todo",
      title: "To-Do",
      icon: "☑",
      kind: "revise",
      plan: "Change Add label, preserve task data",
    },
  ];
  const complete: Completion = async () => {
    const next = answers.shift();
    return next ? JSON.stringify(next) : updated;
  };
  const { session, store } = await launch(complete);
  await send(session, "desktop.request", {
    request: "create a new countdown app",
  });
  await until(() => store.snapshot().apps.length === 2);
  await send(session, "desktop.request", {
    request: "change the Add button label in To-Do to Add task",
  });
  await until(
    () =>
      store.snapshot().apps.find((app) => app.id === "todo")?.activeVersion ===
      2,
  );
  expect(requests(session, "operate")).toHaveLength(0);
  expect(store.snapshot().jobs).toHaveLength(2);
  expect(store.snapshot().apps.find((app) => app.id === "todo")?.data).toEqual({
    items: [],
  });
});

test("a different session cannot satisfy a live operation token", async () => {
  let calls = 0;
  const complete: Completion = async () => {
    calls++;
    return JSON.stringify(
      calls === 1
        ? { kind: "operate", appId: "todo", task: "Add reminder" }
        : { tool: "stop", message: "Stopped test" },
    );
  };
  const { session, open, store } = await launch(complete);
  const other = await open();
  await send(session, "desktop.request", { request });
  await until(() => requests(session, "operate").length === 1);
  const action = requests(session, "operate")[0];
  if (!action) throw new Error("Missing operation");
  await reply(other, action, { text: "wrong session", errors: [] });
  await Bun.sleep(40);
  expect(calls).toBe(1);
  await reply(session, action, { text: "To-Do", errors: [] });
  await until(() =>
    view(session, "operation").some((e) => e.status === "failed"),
  );
  expect(calls).toBe(2);
  expect(store.snapshot().jobs).toHaveLength(0);
  expect(readString(action.appId)).toBe("todo");
});

test("clarification retains original item and supplies a complete task to the operator", async () => {
  const inputs: JsonObject[] = [];
  const answers = [
    { kind: "clarify", message: "Which list application?" },
    {
      kind: "operate",
      appId: "todo",
      task: "Add Text Nicole to the To-Do list",
    },
    { tool: "stop", message: "Recorded task for this test" },
  ];
  const { session, store } = await launch(async (_role, _system, input) => {
    const value = parseJsonText(input);
    if (!isRecord(value)) throw new Error("Invalid model input");
    inputs.push(value);
    return JSON.stringify(answers.shift());
  });
  await send(session, "desktop.request", {
    request: "add Text Nicole to my list",
  });
  await until(() =>
    view(session, "operation").some((e) => e.status === "clarify"),
  );
  await send(session, "desktop.request", { request: "To-Do" });
  await until(() => requests(session, "operate").length === 1);
  const action = requests(session, "operate")[0];
  if (!action) throw new Error("Missing open");
  await reply(session, action, {
    text: "To-Do",
    state: { items: [] },
    errors: [],
  });
  await until(() => inputs.length === 3);
  expect(inputs[1]?.history).toEqual([
    { role: "user", text: "add Text Nicole to my list" },
    { role: "assistant", text: "Which list application?" },
  ]);
  expect(inputs[2]?.request).toBe("Add Text Nicole to the To-Do list");
  expect(store.snapshot().jobs).toHaveLength(0);
  const directory = mkdtempSync(join(tmpdir(), "desktop-context-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const disk = new DesktopStore(directory);
  disk.change((state) => Object.assign(state, store.snapshot()));
  expect(new DesktopStore(directory).snapshot().conversations).toEqual(
    store.snapshot().conversations,
  );
});

test("clarification history stays within its originating chat", async () => {
  const inputs: JsonObject[] = [];
  const { session, open } = await launch(async (_role, _system, input) => {
    const value = parseJsonText(input);
    if (!isRecord(value)) throw new Error("Invalid model input");
    inputs.push(value);
    return JSON.stringify({ kind: "clarify", message: "Which list?" });
  });
  await send(session, "desktop.request", {
    request: "add Text Nicole to my list",
  });
  await until(() =>
    view(session, "operation").some((e) => e.status === "clarify"),
  );
  const other = await open();
  await send(other, "desktop.request", { request: "To-Do" });
  await until(() => inputs.length === 2);
  expect(inputs[1]?.history).toEqual([]);
});

test("upgrading an existing chat recovers its unanswered clarification from protocol history", async () => {
  const first = await launch(
    completion([{ kind: "clarify", message: "Which list application?" }]),
  );
  await send(first.session, "desktop.request", {
    request: "add Text Nicole to my list",
  });
  await until(() =>
    view(first.session, "operation").some((e) => e.status === "clarify"),
  );
  first.store.change((state) => {
    delete state.conversations;
  });
  const inputs: JsonObject[] = [];
  const agent = createDesktopAgent({
    html: "<html><body>Desktop</body></html>",
    store: first.store,
    routeRequests: true,
    complete: async (_r, _s, input) => {
      const value = parseJsonText(input);
      if (!isRecord(value)) throw new Error("Invalid input");
      inputs.push(value);
      return JSON.stringify({ kind: "clarify", message: "Recovered" });
    },
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  cleanups.push(() => server.stop(true));
  const resumed = await new AgentClient({
    baseUrl: server.url.toString(),
  }).resumeSession(first.session.id, [...first.session.log]);
  cleanups.push(() => resumed.dispose());
  await resumed.connect();
  await send(resumed, "desktop.request", { request: "My List" });
  await until(() => inputs.length === 1);
  expect(inputs[0]?.history).toEqual([
    { role: "user", text: "add Text Nicole to my list" },
    { role: "assistant", text: "Which list application?" },
  ]);
});

test("normal chat prompts retain context for clarification replies", async () => {
  const inputs: JsonObject[] = [];
  const { session } = await launch(async (_r, _s, input) => {
    const value = parseJsonText(input);
    if (!isRecord(value)) throw new Error("Invalid input");
    inputs.push(value);
    return JSON.stringify({ kind: "clarify", message: "Which application?" });
  });
  for await (const _event of session.prompt("add Text Nicole to my list")) {
  }
  await until(() =>
    view(session, "operation").some((e) => e.status === "clarify"),
  );
  for await (const _event of session.prompt("My List")) {
  }
  await until(() => inputs.length === 2);
  expect(inputs[1]?.history).toEqual([
    { role: "user", text: "add Text Nicole to my list" },
    { role: "assistant", text: "Which application?" },
  ]);
});

test("routing sends only app metadata and chat prompts do not replay app source", async () => {
  const inputs: JsonObject[] = [];
  const { session } = await launch(async (_model, _system, input) => {
    const parsed = parseJsonText(input);
    if (isRecord(parsed)) inputs.push(parsed);
    return JSON.stringify({ kind: "clarify", message: "Which item?" });
  });
  const installs = view(session, "app");
  expect(installs).toHaveLength(1);
  const reference = readString(installs[0]?.htmlFile);
  expect(reference).toMatch(/^files:desktop-apps\/[a-f0-9]{64}\.html$/);
  expect(installs[0]?.html).toBeUndefined();
  expect(
    await (await session.readFile(reference?.slice(6) ?? "")).text(),
  ).toContain(source);
  const installation = session.log.find(
    ({ payload }) =>
      payload.type === "custom" &&
      payload.name === "kit.slot" &&
      isRecord(payload.data) &&
      payload.data.slot === "app:todo",
  );
  const file = session.log.find(({ payload }) => payload.type === "fileAdded");
  expect(file?.sequence).toBeLessThan(installation?.sequence ?? 0);
  for (const text of ["add to my list", "Text Nicole"]) {
    for await (const _event of session.prompt(text)) {
    }
    await until(
      () =>
        view(session, "operation").filter((event) => event.status === "clarify")
          .length === inputs.length,
    );
  }
  expect(inputs).toHaveLength(2);
  for (const input of inputs)
    expect(input.catalog).toEqual([
      { id: "todo", title: "To-Do", plan: "Add and complete saved tasks" },
    ]);
  expect(view(session, "app")).toHaveLength(1);
  expect(
    session.log.filter(({ payload }) => payload.type === "fileAdded"),
  ).toHaveLength(1);
  expect(JSON.stringify(session.log)).not.toContain(source);
});
