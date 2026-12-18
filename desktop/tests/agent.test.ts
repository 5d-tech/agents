// Exercises desktop delegation and durable app state over real Portal and broker HTTP.
import { afterEach, expect, test } from "bun:test";
import { isRecord, readString } from "@5d-tech/agent-core";
import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  type JsonObject,
  OPENING_TURN_ID,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { createDesktopAgent } from "../src/agent.ts";
import { brokerCompletion } from "../src/builder.ts";
import { call, view } from "./scene.ts";

const PLAN = {
  id: "tea-timer",
  title: "Tea Timer",
  icon: "◷",
  plan: "Show a three-minute countdown with start and reset buttons. Restore the selected duration.",
};
const HTML =
  '<!doctype html><html><body><button type="button">Start</button></body></html>';
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanup.splice(0).reverse()) stop();
});

/** Waits for a bounded interval for a turn to settle in the real event stream. */
async function turnEnded(session: AgentSession, turnId: string): Promise<void> {
  await session.connect();
  const deadline = Date.now() + 3000;
  while (
    !session.log.some(
      ({ payload }) => payload.type === "turnEnd" && payload.turnId === turnId,
    )
  ) {
    if (Date.now() > deadline) throw new Error(`Turn ${turnId} did not end`);
    await Bun.sleep(5);
  }
}

/** Starts both HTTP servers, returning captured broker requests and an open desktop. */
async function start(
  answers: (string | Promise<string>)[],
  seed?: { id: string; events: AgentEvent[] },
) {
  const requests: JsonObject[] = [];
  const broker = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = parseJsonText(await request.text());
      if (!isRecord(body))
        return new Response("Invalid broker request", { status: 400 });
      requests.push(body);
      const answer = await answers[requests.length - 1];
      if (answer === undefined)
        return new Response("Unexpected model call", { status: 500 });
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: answer },
          },
        ],
      });
    },
  });
  cleanup.push(() => broker.stop(true));
  const agent = createDesktopAgent({
    html: "<!doctype html><html><body>Desktop 97</body></html>",
    validate: async () => ({ ok: true, errors: [] }),
    complete: brokerCompletion({
      completionsUrl: `http://localhost:${broker.port}/chat/completions`,
      bearer: "test-token",
      model: "default",
      via: "broker",
      aliases: {},
    }),
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  cleanup.push(() => server.stop(true));
  const client = new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  });
  const session = seed
    ? await client.resumeSession(seed.id, seed.events)
    : await client.createSession();
  cleanup.push(() => session.dispose());
  await turnEnded(session, OPENING_TURN_ID);
  const event = session.log.find(({ payload }) => payload.type === "setScene");
  if (event?.payload.type !== "setScene")
    throw new Error("Desktop was not installed");
  return { requests, session, sceneId: event.payload.sceneId };
}

/** Makes one call as the scene does; a build waits for its job to settle. */
async function input(
  session: AgentSession,
  _sceneId: string,
  name: string,
  data: JsonObject,
): Promise<void> {
  const before = view(session, "job").length;
  await call(session, name, data);
  if (name !== "desktop.build") return;
  const deadline = Date.now() + 4000;
  while (
    !view(session, "job")
      .slice(before)
      .some((job) =>
        ["ready", "failed", "cancelled"].includes(readString(job.status) ?? ""),
      )
  ) {
    if (Date.now() > deadline)
      throw new Error("Background build did not settle");
    await Bun.sleep(5);
  }
}

/** Reads the structured user input sent to one model context. */
function modelInput(request: JsonObject | undefined): JsonObject {
  if (!request || !Array.isArray(request.messages))
    throw new Error("Missing model messages");
  const user = request.messages.find(
    (message) => isRecord(message) && message.role === "user",
  );
  if (!isRecord(user)) throw new Error("Missing user message");
  const parsed = parseJsonText(readString(user.content) ?? "");
  if (!isRecord(parsed)) throw new Error("Invalid model input");
  return parsed;
}

test("opening installs the desktop without spending model calls", async () => {
  const { requests, session } = await start([]);
  expect(requests).toHaveLength(0);
  expect(
    session.log.filter(({ payload }) => payload.type === "setScene"),
  ).toHaveLength(1);
});

test("designer delegates its plan to fast, then saves and revises the same app", async () => {
  const revised = HTML.replace("Start", "Brew tea");
  const { requests, session, sceneId } = await start([
    JSON.stringify(PLAN),
    HTML,
    JSON.stringify({ ...PLAN, plan: "Rename Start to Brew tea." }),
    revised,
  ]);
  await input(session, sceneId, "desktop.build", {
    request: "Make an original custom counter",
  });
  expect(requests.map((request) => request.model)).toEqual(["default", "fast"]);
  expect(modelInput(requests[0])).toEqual({
    request: "Make an original custom counter",
    target: null,
    catalog: [],
  });
  expect(modelInput(requests[1])).toMatchObject({
    design: PLAN,
    previousHtml: null,
  });
  expect(view(session, "app")[0]).toMatchObject(PLAN);
  const firstInstall = view(session, "app")[0];
  const reference = isRecord(firstInstall)
    ? readString(firstInstall.htmlFile)
    : undefined;
  expect(reference).toMatch(/^files:desktop-apps\/[a-f0-9]{64}\.html$/);
  expect(
    isRecord(firstInstall) ? firstInstall.html : undefined,
  ).toBeUndefined();
  const installedHtml = await (
    await session.readFile(reference?.slice(6) ?? "")
  ).text();
  expect(String(installedHtml)).toContain(
    'button type="button">Start</button>',
  );

  await input(session, sceneId, "desktop.save", {
    id: PLAN.id,
    value: { duration: 180 },
  });
  expect(requests).toHaveLength(2);
  expect(view(session, "data").at(-1)).toMatchObject({
    id: PLAN.id,
    value: { duration: 180 },
  });

  await input(session, sceneId, "desktop.build", {
    request: "Rename the timer's Start button to Brew tea",
    appId: PLAN.id,
  });
  expect(requests.map((request) => request.model)).toEqual([
    "default",
    "fast",
    "default",
    "fast",
  ]);
  expect(modelInput(requests[2]).catalog).toEqual([
    { id: PLAN.id, title: PLAN.title, plan: PLAN.plan },
  ]);
  expect(modelInput(requests[3]).previousHtml).toBe(
    HTML.replace("<html>", "<html><head></head>"),
  );
  expect(view(session, "app").at(-1)).toMatchObject({
    ...PLAN,
    plan: "Rename Start to Brew tea.",
  });
  expect(
    session.log.filter(({ payload }) => payload.type === "setScene"),
  ).toHaveLength(1);
});

test("incomplete and oversized builder output preserve the installed app", async () => {
  const { session, sceneId } = await start([
    JSON.stringify(PLAN),
    HTML,
    JSON.stringify(PLAN),
    "<button>Incomplete</button>",
    JSON.stringify(PLAN),
    `<html>${"x".repeat(61_000)}</html>`,
  ]);
  await input(session, sceneId, "desktop.build", {
    request: "Make an original custom counter",
  });
  await input(session, sceneId, "desktop.build", {
    request: "Revise the tea timer",
    appId: PLAN.id,
  });
  await input(session, sceneId, "desktop.build", {
    request: "Revise it again",
    appId: PLAN.id,
  });
  expect(view(session, "app")).toHaveLength(1);
  expect(view(session, "app").at(-1)).toMatchObject({
    ...PLAN,
  });
  const failures = view(session, "job").filter(
    (value) => isRecord(value) && value.status === "failed",
  );
  expect(failures).toHaveLength(2);
});

test("invalid designer output never reaches the builder", async () => {
  const { requests, session, sceneId } = await start([
    JSON.stringify({ ...PLAN, id: "calculator" }),
  ]);
  await input(session, sceneId, "desktop.build", {
    request: "Replace Calculator",
  });
  expect(requests.map((request) => request.model)).toEqual(["default"]);
  expect(view(session, "app")).toHaveLength(0);
});

test("unknown app and oversized state saves do not create data events or model calls", async () => {
  const { requests, session, sceneId } = await start([
    JSON.stringify(PLAN),
    HTML,
  ]);
  await input(session, sceneId, "desktop.build", {
    request: "Make an original custom counter",
  });
  await input(session, sceneId, "desktop.save", {
    id: "missing-app",
    value: { secret: "value" },
  });
  await input(session, sceneId, "desktop.save", {
    id: PLAN.id,
    value: "x".repeat(49_000),
  });
  expect(view(session, "data")).toHaveLength(1);
  expect(view(session, "data")[0]).toMatchObject({
    id: PLAN.id,
    value: null,
  });
  expect(requests).toHaveLength(2);
});
