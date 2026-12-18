// The agent over real HTTP: a Portal server on Bun.serve, the SDK client,
// and a small fake model broker. Each test drives the cockpit's inputs the
// way the scene would and reads what the agent writes to the log.

import { afterEach, expect, test } from "bun:test";
import type { ModelAccess } from "@5d-tech/agent-core";
import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  createAgentServer,
  OPENING_TURN_ID,
} from "@portal-protocol/core/v1";
import { currentSceneIn, maydayAgent, scenarioIn } from "../src/agent.ts";
import { createScenario } from "../src/flight.ts";
import { inlineScene } from "../src/scene-files.ts";
import {
  type AtcCall,
  flightJson,
  readAtcCall,
  readScenarioField,
} from "../src/wire.ts";

const servers: { stop(close: boolean): Promise<void> }[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});

/** A broker that answers every request with `reply`, and records the prompts. */
function fakeBroker(reply: string | null) {
  const prompts: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = await request.json();
      prompts.push(JSON.stringify(body));
      if (reply === null) return new Response("down", { status: 503 });
      return Response.json({
        choices: [{ message: { role: "assistant", content: reply } }],
        usage: { prompt_tokens: 120, completion_tokens: 18 },
      });
    },
  });
  servers.push(server);
  const access: ModelAccess = {
    completionsUrl: `http://localhost:${server.port}/chat/completions`,
    bearer: "test",
    model: "default",
    via: "broker",
    aliases: {},
  };
  return { access, prompts };
}

/** Starts the agent and opens one session; waits for the opening turn. */
async function start(model: ModelAccess | undefined): Promise<AgentSession> {
  let seed = 41;
  const agent = createAgentServer(
    maydayAgent({
      cockpit: inlineScene({
        "index.html": { text: "<!doctype html><p>cockpit</p>" },
      }),
      model,
      newSeed: () => seed++,
    }),
  );
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  servers.push(server);
  const client = new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  });
  const session = await client.createSession();
  await session.connect();
  servers.push({ stop: async () => session.dispose() });
  await waitFor(() => ended(session.log, OPENING_TURN_ID));
  return session;
}

/** Polls until `predicate` holds. */
async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** True once the log holds the end of `turnId`. */
function ended(log: readonly AgentEvent[], turnId: string): boolean {
  return log.some(
    ({ payload }) => payload.type === "turnEnd" && payload.turnId === turnId,
  );
}

/** Sends one cockpit input and waits for its turn to end. */
async function input(
  session: AgentSession,
  sceneId: string,
  name: string,
  data: { [key: string]: import("@portal-protocol/core/v1").JsonValue },
): Promise<void> {
  const turnId = crypto.randomUUID();
  await session.custom(sceneId, name, data, { turnId });
  await waitFor(() => ended(session.log, turnId));
}

/** Every controller call in the log. */
function calls(log: readonly AgentEvent[]): AtcCall[] {
  return log.flatMap(({ payload }) => {
    if (payload.type !== "custom" || payload.name !== "atc") return [];
    const call = readAtcCall(payload.data);
    return call ? [call] : [];
  });
}

test("the opening installs the cockpit with a random emergency and speaks first", async () => {
  const session = await start(undefined);
  const sceneId = currentSceneIn(session.log);
  expect(sceneId).toBeDefined();
  const scenario = scenarioIn(session.log, sceneId ?? "");
  expect(scenario).toEqual(createScenario(41));
  const installs = session.log.filter(
    ({ payload }) => payload.type === "setScene",
  );
  expect(installs).toHaveLength(1);
});

test("a radio call is answered by the model with guidance from the flight state", async () => {
  const broker = fakeBroker("Approach here. Level the wings gently.");
  const session = await start(broker.access);
  const sceneId = currentSceneIn(session.log) ?? "";
  const scenario = createScenario(41);
  const banked = { ...scenario.start, bank: 50 };
  await input(session, sceneId, "radio", {
    text: "Mayday! Help!",
    state: flightJson(banked),
  });
  const [call] = calls(session.log);
  expect(call?.text).toBe("Approach here. Level the wings gently.");
  expect(call?.phase).toBe("recover");
  expect(call?.highlight).toBe("yoke");
  expect(call?.state?.bank).toBe(50);
  const prompt = broker.prompts[0] ?? "";
  expect(prompt).toContain("Mayday! Help!");
  expect(prompt).toContain("level the wings");
  expect(prompt).toContain(scenario.callsign);
});

test("the radio log carries forward into the next call", async () => {
  const broker = fakeBroker("Roger. Turn left.");
  const session = await start(broker.access);
  const sceneId = currentSceneIn(session.log) ?? "";
  const state = flightJson(createScenario(41).start);
  await input(session, sceneId, "radio", { text: "Hello?", state });
  await input(session, sceneId, "check", { state });
  const second = broker.prompts[1] ?? "";
  expect(second).toContain("Passenger: Hello?");
  expect(second).toContain("You: Roger. Turn left.");
  expect(second).toContain("A routine look");
});

test("when the model fails, the controller still answers from the guidance", async () => {
  const broker = fakeBroker(null);
  const session = await start(broker.access);
  const sceneId = currentSceneIn(session.log) ?? "";
  const scenario = createScenario(41);
  await input(session, sceneId, "alert", {
    kind: "steep bank",
    state: flightJson({ ...scenario.start, bank: -60 }),
  });
  const [call] = calls(session.log);
  expect(call?.text).toContain(scenario.callsign);
  expect(call?.text).toContain("level the wings");
  const notices = session.log.filter(
    ({ payload }) => payload.type === "notice",
  );
  expect(notices.length).toBeGreaterThan(0);
});

test("a state the cockpit garbles falls back to the last state the controller saw", async () => {
  const session = await start(undefined);
  const sceneId = currentSceneIn(session.log) ?? "";
  await input(session, sceneId, "radio", {
    text: "hi",
    state: { alt: "high" },
  });
  const [call] = calls(session.log);
  expect(call?.state).toEqual(createScenario(41).start);
});

test("fly again replaces the emergency in the same cockpit and starts a new radio log", async () => {
  const broker = fakeBroker("Copy.");
  const session = await start(broker.access);
  const sceneId = currentSceneIn(session.log) ?? "";
  const state = flightJson(createScenario(41).start);
  await input(session, sceneId, "radio", { text: "first flight", state });
  await input(session, sceneId, "restart", {});
  const outputs = session.log.filter(
    ({ payload }) => payload.type === "custom" && payload.name === "scenario",
  );
  expect(outputs).toHaveLength(1);
  const next =
    outputs[0]?.payload.type === "custom"
      ? readScenarioField(outputs[0].payload.data)
      : undefined;
  expect(next).toEqual(createScenario(42));
  expect(scenarioIn(session.log, sceneId)).toEqual(createScenario(42));
  await input(session, sceneId, "radio", {
    text: "second flight",
    state: flightJson(createScenario(42).start),
  });
  const last = broker.prompts[broker.prompts.length - 1] ?? "";
  expect(last).not.toContain("first flight");
  expect(last).toContain("second flight");
  expect(
    session.log.filter(({ payload }) => payload.type === "setScene"),
  ).toHaveLength(1);
});

test("a chat message with the cockpit open is a radio call", async () => {
  const broker = fakeBroker("I hear you.");
  const session = await start(broker.access);
  const reply = await session.promptAndWait("Can anyone hear me?");
  expect(reply.text).toBe("I hear you.");
  expect(broker.prompts[0]).toContain("Can anyone hear me?");
});

test("declining the cockpit removes it, and the next message offers it again", async () => {
  const session = await start(undefined);
  const sceneId = currentSceneIn(session.log) ?? "";
  await session.rejectScene(sceneId);
  await waitFor(() => currentSceneIn(session.log) === undefined);
  await session.promptAndWait("ok, show me");
  const next = currentSceneIn(session.log);
  expect(next).toBeDefined();
  expect(next).not.toBe(sceneId);
});
