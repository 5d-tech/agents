// June over real HTTP, with a scripted model broker: the opening turn runs
// OPENING.md through the model, the scene folder installs (as a session file,
// since the built scene is over the inline limit), and prep.state and chalk
// updates reach the scene. The prompts and the chalk skill are the real ones.

import { afterAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isRecord } from "@5d-tech/agent-core";
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import { serveFetch } from "@5d-tech/agent-core/testing";
import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  contentText,
  type JsonObject,
  MemoryFileStore,
  OPENING_TURN_ID,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";
import { createAppointmentPreper } from "../src/agent.ts";

/** What the scripted model does on one request. */
type Step = { text: string } | { tool: string; args: JsonObject };

/** A broker that streams `script[i]` for the i-th chat request. */
function scriptedBroker(script: Step[]) {
  const requests: JsonObject[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = parseJsonObjectText(await request.text());
      if (!body) throw new Error("the request is not a JSON object");
      requests.push(body);
      const step = script[requests.length - 1] ?? { text: "Done." };
      const delta: JsonObject =
        "text" in step
          ? { role: "assistant", content: step.text }
          : {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: `call_${requests.length}`,
                  type: "function",
                  function: {
                    name: step.tool,
                    arguments: JSON.stringify(step.args),
                  },
                },
              ],
            };
      const chunk = (d: JsonObject, finish: string | null) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-test",
          object: "chat.completion.chunk",
          created: 0,
          model: "test-model",
          choices: [{ index: 0, delta: d, finish_reason: finish }],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 10,
            total_tokens: 110,
          },
        })}\n\n`;
      const finish = "text" in step ? "stop" : "tool_calls";
      return new Response(
        `${chunk(delta, null)}${chunk({}, finish)}data: [DONE]\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  return { url: `http://localhost:${server.port}`, requests, server };
}

const WELCOME = {
  step: "welcome",
  say: { id: "say-1", text: "Hello, I'm June." },
  visit: {},
  symptoms: [],
  meds: [],
  allergies: [],
  questions: [],
  checklist: [],
  gaps: [],
  urgent: null,
  reportReady: false,
};

const broker = scriptedBroker([
  { tool: "show_scene", args: { path: "scene", title: "Appointment Prep" } },
  { tool: "update_scene", args: { name: "prep.state", data: WELCOME } },
  {
    tool: "update_scene",
    args: {
      name: "chalk",
      data: {
        surface: "clear",
        svg: '<ellipse id="find" target="#start" stroke="orange"/>',
      },
    },
  },
  { text: "Hello, I'm June. You can also just type to me." },
]);

// The agent folder: the real prompts and skills, and a scene stub the size
// of a built scene (over the 64 KiB inline limit).
const repoAgent = join(import.meta.dir, "..");
const bundleRoot = mkdtempSync(join(tmpdir(), "appointment-preper-test-"));
for (const file of ["SOUL.md", "SYSTEM.md", "OPENING.md", "agent.json"])
  cpSync(join(repoAgent, file), join(bundleRoot, file));
cpSync(join(repoAgent, ".agents"), join(bundleRoot, ".agents"), {
  recursive: true,
});
mkdirSync(join(bundleRoot, "scene"));
writeFileSync(
  join(bundleRoot, "scene", "index.html"),
  `<!doctype html><title>Appointment Prep</title><!--${"x".repeat(70_000)}-->`,
);

const agent = await createAppointmentPreper({
  runtime: await connectPiRuntime({
    TOKENS_URL: broker.url,
    AGRT_AUTH_TOKEN: "test-token",
  }),
  bundleRoot,
  agentDir: mkdtempSync(join(tmpdir(), "appointment-preper-pi-")),
  env: {},
  files: { store: new MemoryFileStore() },
});
const server = await serveFetch(agent.fetch);

afterAll(async () => {
  await server.close();
  broker.server.stop(true);
});

function payloads<T extends AgentEvent["payload"]["type"]>(
  session: AgentSession,
  type: T,
): Extract<AgentEvent["payload"], { type: T }>[] {
  return session.log
    .map((event) => event.payload)
    .filter(
      (payload): payload is Extract<AgentEvent["payload"], { type: T }> =>
        payload.type === type,
    );
}

async function turnEnded(session: AgentSession, turnId: string) {
  const deadline = Date.now() + 10_000;
  while (
    !session.log.some(
      (event) =>
        event.payload.type === "turnEnd" && event.payload.turnId === turnId,
    )
  ) {
    if (Date.now() > deadline) throw new Error(`turn ${turnId} did not end`);
    await Bun.sleep(10);
  }
}

/** The text of every message with `role` in a chat request. */
function texts(request: JsonObject | undefined, role: string): string {
  const messages = Array.isArray(request?.messages) ? request.messages : [];
  return JSON.stringify(messages.filter((m) => isRecord(m) && m.role === role));
}

test("the opening turn installs the scene, sends the first state, and greets", async () => {
  const session = await new AgentClient({
    baseUrl: server.url,
  }).createSession();
  await session.connect();
  await turnEnded(session, OPENING_TURN_ID);

  // OPENING.md is the opening turn's prompt; SOUL.md, SYSTEM.md and the chalk
  // skill are in the system prompt.
  const first = broker.requests[0];
  expect(texts(first, "user")).toContain("Install the Appointment Prep scene");
  const system = texts(first, "system") + texts(first, "developer");
  expect(system).toContain("Appointment Prep Agent");
  expect(system).toContain("Pointing at the screen (chalk)");
  expect(system).toContain("Draw or write inside the scene"); // the chalk skill

  // The scene folder installs, its large index.html as a session file.
  const scene = payloads(session, "setScene").at(-1);
  expect(scene?.title).toBe("Appointment Prep");
  expect(scene && "entry" in scene ? scene.entry : undefined).toBe(
    "index.html",
  );
  const entry = scene && "files" in scene ? scene.files?.["index.html"] : {};
  expect(entry).toHaveProperty("file");

  // prep.state, then a chalk mark, reach the scene as custom events.
  const custom = payloads(session, "custom");
  expect(custom.map((c) => c.name)).toEqual(["prep.state", "chalk"]);
  expect(custom[0]?.data).toMatchObject({ step: "welcome" });

  const said = payloads(session, "messageEnd")
    .map((m) => contentText(m.content))
    .join("\n");
  expect(said).toContain("June");
});
