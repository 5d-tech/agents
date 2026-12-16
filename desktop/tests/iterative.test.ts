// Verifies durable iterative jobs and isolated browser replies through real Portal HTTP sessions.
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
  '<!doctype html><html><head></head><body><button id="add">Add</button><output>0</output></body></html>';
const plan = {
  id: "counter",
  title: "Counter",
  icon: "+",
  kind: "custom",
  plan: "Add increments count. Preserve count when reopened.",
};

/** Waits for a job or protocol event without assuming worker scheduling order. */
async function until(condition: () => boolean, label: string): Promise<void> {
  const end = Date.now() + 4000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`Timed out: ${label}`);
    await Bun.sleep(5);
  }
}

/** Sends one call as the scene does, and waits for its reply. */
async function send(session: AgentSession, name: string, data: JsonObject) {
  return call(session, name, data);
}

/** Opens a disposable real HTTP server around the production iterative job runner. */
async function launch(
  complete: Completion,
  store: DesktopStore,
  automate?: (
    action: JsonObject,
    html: string | undefined,
    signal: AbortSignal,
  ) => Promise<JsonObject>,
) {
  const agent = createDesktopAgent({
    html: "<html><body>Desktop</body></html>",
    complete,
    store,
    iterative: true,
    automate,
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  cleanups.push(() => server.stop(true));
  const client = new AgentClient({ baseUrl: server.url.toString() });
  /** Opens another conversation on the same persistent desktop. */
  async function open() {
    const session = await client.createSession();
    cleanups.push(() => session.dispose());
    await session.connect();
    await until(
      () =>
        session.log.some(
          ({ payload }) =>
            payload.type === "turnEnd" && payload.turnId === OPENING_TURN_ID,
        ),
      "opening",
    );
    return session;
  }
  return { session: await open(), open };
}

/** Allocates a durable store folder cleaned after the test. */
function folder(): string {
  const path = mkdtempSync(join(tmpdir(), "desktop-worker-test-"));
  cleanups.push(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

/** Supplies a deterministic isolated browser with its own saved count. */
function browser() {
  let count = 0;
  const actions: string[] = [];
  const automate = async (
    action: JsonObject,
    html: string | undefined,
  ): Promise<JsonObject> => {
    const type = String(action.type);
    actions.push(type);
    if (type === "reset") {
      expect(html).toContain('id="add"');
      count = 0;
    }
    if (type === "click") count++;
    return { text: `Count: ${count}`, state: { count }, errors: [] };
  };
  return { automate, actions };
}

/** Exercises stateful behavior and verifies it after reopening before finishing. */
function checks(): JsonObject[] {
  return [
    { tool: "browser", action: { type: "reset" } },
    { tool: "browser", action: { type: "click", selector: "#add" } },
    { tool: "assert", path: "state.count", equals: 1 },
    { tool: "browser", action: { type: "inspect" } },
    { tool: "browser", action: { type: "reload" } },
    { tool: "assert", path: "state.count", equals: 1 },
    { tool: "browser", action: { type: "inspect" } },
    { tool: "finish", summary: "Count increments and persists across reload." },
  ];
}

test("iterative jobs persist plan and files, and install only after tested finish", async () => {
  const directory = folder();
  const store = new DesktopStore(directory);
  const commands = [
    { tool: "write_file", path: "index.html", content: source },
    ...checks(),
  ];
  const testBrowser = browser();
  let finishRequested = false;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const complete: Completion = async (_role, _system, input) => {
    const value = parseJsonText(input);
    if (isRecord(value) && readString(value.request) !== undefined)
      return JSON.stringify(plan);
    const command = commands.shift();
    if (!command) throw new Error("Unexpected worker call");
    if (command.tool === "finish") {
      finishRequested = true;
      await gate;
    }
    return JSON.stringify(command);
  };
  const { session } = await launch(complete, store, testBrowser.automate);
  await send(session, "desktop.build", {
    request: "Make a counter with saved count",
  });
  await until(() => finishRequested, "finish proposal");
  expect(view(session, "app")).toHaveLength(0);
  expect(store.snapshot().apps).toHaveLength(0);
  const recovered = new DesktopStore(directory).snapshot().jobs[0];
  expect(recovered?.plan?.id).toBe("counter");
  expect(recovered?.workspace?.files["index.html"]).toBe(source);
  expect(recovered?.workspace?.restoredAssertion).toBe(true);
  release?.();
  await until(() => store.snapshot().apps.length === 1, "verified install");
  expect(store.snapshot().jobs[0]?.status).toBe("ready");
  expect(testBrowser.actions).toEqual([
    "reset",
    "click",
    "inspect",
    "reload",
    "inspect",
  ]);
  expect(store.snapshot().apps[0]?.data).toBeNull();
});

test("failed jobs resume saved files after process restart without repeating the plan", async () => {
  const directory = folder();
  const store = new DesktopStore(directory);
  let wrote = false;
  const first: Completion = async (_role, _system, input) => {
    const value = parseJsonText(input);
    if (isRecord(value) && readString(value.request) !== undefined)
      return JSON.stringify(plan);
    if (!wrote) {
      wrote = true;
      return JSON.stringify({
        tool: "write_file",
        path: "index.html",
        content: source,
      });
    }
    throw new Error("Temporary model outage");
  };
  const initial = await launch(first, store, browser().automate);
  await send(initial.session, "desktop.build", {
    request: "Make a counter with saved count",
  });
  await until(
    () => store.snapshot().jobs[0]?.status === "failed",
    "failure checkpoint",
  );
  const id = store.snapshot().jobs[0]?.id;
  if (!id) throw new Error("Missing durable job");
  const restored = new DesktopStore(directory);
  const commands = checks();
  let planningCalls = 0;
  let restoredFiles = false;
  const second: Completion = async (_role, _system, input) => {
    const value = parseJsonText(input);
    if (isRecord(value) && readString(value.request) !== undefined) {
      planningCalls++;
      return JSON.stringify(plan);
    }
    if (isRecord(value) && isRecord(value.files))
      restoredFiles ||= value.files["index.html"] === source;
    const command = commands.shift();
    if (!command) throw new Error("Unexpected worker call");
    return JSON.stringify(command);
  };
  const resumed = await launch(second, restored, browser().automate);
  await send(resumed.session, "desktop.resume", { id });
  await until(
    () => restored.snapshot().jobs[0]?.status === "ready",
    "resumed install",
  );
  expect(planningCalls).toBe(0);
  expect(restoredFiles).toBe(true);
  expect(restored.snapshot().apps).toHaveLength(1);
});

test("browser observations from a different session cannot satisfy the pending tool", async () => {
  const store = new DesktopStore();
  let calls = 0;
  const complete: Completion = async (_role, _system, input, signal) => {
    const value = parseJsonText(input);
    if (isRecord(value) && readString(value.request) !== undefined)
      return JSON.stringify({
        ...plan,
        connectDomains: ["https://api.open-meteo.com"],
      });
    calls++;
    if (calls === 1)
      return JSON.stringify({
        tool: "write_file",
        path: "index.html",
        content: source,
      });
    if (calls === 2)
      return JSON.stringify({ tool: "browser", action: { type: "reset" } });
    return await new Promise<string>((_resolve, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      }),
    );
  };
  const { session, open } = await launch(complete, store);
  const other = await open();
  await send(session, "desktop.build", {
    request: "Make a counter with saved count",
  });
  await until(() => calls === 2, "reset awaiting scene approval");
  await Bun.sleep(100);
  expect(requests(session, "automate")).toHaveLength(0);
  await ready(session);
  await until(
    () => requests(session, "automate").length === 1,
    "browser action",
  );
  const request = requests(session, "automate")[0];
  if (!request) throw new Error("Missing automation request");
  expect(request.html).toBeUndefined();
  expect(request.connectDomains).toEqual(["https://api.open-meteo.com"]);
  const sourceFile = readString(request.htmlFile);
  expect(sourceFile).toMatch(/^files:desktop-apps\/[a-f0-9]{64}\.html$/);
  expect(
    await (await session.readFile(sourceFile?.slice(6) ?? "")).text(),
  ).toContain('id="add"');
  await respond(other, request.token ?? null, {
    errors: [],
    state: { count: 123 },
  });
  await Bun.sleep(50);
  expect(calls).toBe(2);
  await respond(session, request.token ?? null, {
    errors: [],
    state: { count: 0 },
  });
  await until(() => calls === 3, "accepted own browser observation");
  expect(store.snapshot().jobs[0]?.workspace?.observation.state).toEqual({
    count: 0,
  });
  const id = store.snapshot().jobs[0]?.id;
  if (id) await send(session, "desktop.cancel", { id });
});
