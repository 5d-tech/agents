// End to end: the built harness (dist/agent.js) as a real process, against a
// fake model broker (default + fast aliases) and a fake runtime (web_search),
// driven through the Portal client.
//
// The test builds the harness itself, into a copy of the bundle in a temp
// folder, so it never runs a stale dist/. The scene needs pnpm
// (`./build.sh`): when scene/ is built, the copy has it; when it is not
// (a fresh checkout, CI), the copy has a stand-in of the same shape.

import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { bundlePiAgent } from "@5d-tech/agent-core/build";
import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  type JsonObject,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { startFakeOpenverse } from "./fakeOpenverse.ts";

const SOURCE = join(import.meta.dir, "..", "..");
/** The bundle copy the harness runs in (see the top of this file). */
const ROOT = mkdtempSync(join(tmpdir(), "fridge-forge-e2e-"));
const TOKEN = "test-token";
const servers: { stop(force?: boolean): void }[] = [];
let harness: ReturnType<typeof Bun.spawn> | undefined;
let baseUrl = "";

// ---------------------------------------------------------------- fakes

const brokerLog: { model: string; at: number }[] = [];
const mainSystemPrompts: string[] = [];
const fastSystemPrompts: string[] = [];
const lastUserMessages: string[] = [];
let mainCalls = 0;

/** A message's text: a string, or the text parts of a list of parts. */
function messageText(content: JsonValue | undefined): string {
  if (Array.isArray(content))
    return content
      .map((part) => (isRecord(part) ? (readString(part.text) ?? "") : ""))
      .join("");
  return readString(content) ?? "";
}

/** One streamed chat completion chunk. */
function chunk(
  delta: JsonObject,
  finish: string | null,
  usage?: JsonObject,
): string {
  const body: JsonObject = {
    id: "c",
    object: "chat.completion.chunk",
    created: 0,
    model: "m",
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
  if (usage) body.usage = usage;
  return `data: ${JSON.stringify(body)}\n\n`;
}

/** A streamed completion: one delta, then the finish with its usage. */
function sse(delta: JsonObject, finish: string): Response {
  const usage = {
    prompt_tokens: 100,
    completion_tokens: 10,
    total_tokens: 110,
  };
  return new Response(
    chunk({ role: "assistant", ...delta }, null) +
      chunk({}, finish, usage) +
      "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  );
}

/** A streamed completion that calls one tool. */
const toolCall = (name: string, args: JsonValue) =>
  sse(
    {
      tool_calls: [
        {
          index: 0,
          id: `call_${mainCalls}`,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
    "tool_calls",
  );

/** The fake model broker: `eyes`, `fast`, and the main lane's script. */
function startBroker() {
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = parseJsonText(await request.text());
      const model = isRecord(body) ? (readString(body.model) ?? "") : "";
      const messages =
        isRecord(body) && Array.isArray(body.messages)
          ? body.messages.filter(isRecord)
          : [];
      brokerLog.push({ model, at: Date.now() });
      const system = messageText(
        messages.find((m) => m.role === "system")?.content,
      );
      if (model === "eyes")
        return Response.json({
          choices: [{ message: { role: "assistant", content: "1" } }],
        });
      if (model === "fast") {
        fastSystemPrompts.push(system);
        return Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                content:
                  "Psst… a Paris bakery made a **sofa-sized** croissant. I need one.",
              },
            },
          ],
        });
      }
      mainSystemPrompts.push(system);
      const users = messages.filter((m) => m.role === "user");
      lastUserMessages.push(messageText(users.at(-1)?.content));
      const step = mainCalls++;
      // The recipe turn: order, then (slowly) the dish, then a short line.
      // Data as a JSON string, as Gemini sent it in a real run.
      if (step === 0)
        return toolCall("update_scene", {
          name: "order",
          data: JSON.stringify({
            status: "cooking",
            ingredients: ["eggs", "spinach"],
            time: "20 minutes",
          }),
        });
      if (step === 1) {
        await Bun.sleep(4000); // a slow model: the fast lane should fill the gap
        return toolCall("update_scene", {
          name: "dish",
          data: {
            name: "Spinach Frittata",
            totalTime: "20 min",
            steps: [{ time: "0–5", text: "Whisk the eggs." }],
          },
        });
      }
      return sse(
        {
          content:
            "Ooh, a frittata is calling your name, honey! It's in the cookbook.",
        },
        "stop",
      );
    },
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

let webSearches = 0;
function startRuntime() {
  const rtInfo = {
    version: 1,
    config: {
      model: {
        type: "llm",
        available: true,
        id: "test/default",
        capabilities: ["tool_use"],
        contextWindow: 128000,
        maxTokens: 8192,
      },
      models: {
        default: {
          type: "llm",
          available: true,
          id: "test/default",
          capabilities: ["tool_use"],
          contextWindow: 128000,
          maxTokens: 8192,
        },
        fast: {
          type: "llm",
          available: true,
          id: "test/fast",
          capabilities: [],
          contextWindow: 64000,
          maxTokens: 4096,
        },
      },
    },
  };
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      if (request.headers.get("authorization") !== `Bearer ${TOKEN}`)
        return new Response(null, { status: 401 });
      const body = parseJsonText(await request.text());
      const id = isRecord(body)
        ? (readString(body.id) ?? readNumber(body.id) ?? null)
        : null;
      const reply = (result: JsonObject) =>
        Response.json({ jsonrpc: "2.0", id, result });
      switch (isRecord(body) ? readString(body.method) : undefined) {
        case "server/discover":
          return reply({
            resultType: "complete",
            supportedVersions: ["2026-07-28"],
            capabilities: { tools: {}, resources: {} },
          });
        case "resources/read":
          return reply({
            resultType: "complete",
            contents: [
              {
                uri: "pic://info/v3",
                mimeType: "application/json",
                text: JSON.stringify({
                  schemaVersion: 3,
                  runtimeVersion: "2026-12-11",
                  session: { id: "run-1" },
                  capabilities: {},
                  storage: { enabled: false },
                  requestable: {},
                  grants: { connectors: [], memory: { tier: "none" } },
                  models: rtInfo.config.models,
                }),
              },
            ],
          });
        case "resources/list":
          return reply({ resultType: "complete", resources: [] });
        case "tools/list":
          return reply({
            resultType: "complete",
            tools: [
              {
                name: "web_search",
                description: "Search the web.",
                inputSchema: {
                  type: "object",
                  properties: { query: { type: "string" } },
                },
              },
            ],
          });
        case "tools/call":
          webSearches++;
          return reply({
            resultType: "complete",
            content: [
              {
                type: "text",
                text: '1. "Paris bakery bakes a sofa-sized croissant" — https://example.com/croissant (2026-10-01)\nA bakery in Paris unveiled a croissant as long as a sofa.',
              },
            ],
          });
        default:
          return Response.json(
            {
              jsonrpc: "2.0",
              id,
              error: { code: -32601, message: "Method not found" },
            },
            { status: 404 },
          );
      }
    },
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

// ---------------------------------------------------------------- harness

const openverse = startFakeOpenverse([
  { id: "f1", title: "Spinach frittata", tags: ["food"] },
]);
servers.push({ stop: openverse.stop });

/** The bundle's text files, a fresh harness build, and the scene. */
async function assembleBundle(): Promise<void> {
  for (const path of ["agent.json", "SOUL.md", "SYSTEM.md", ".agents"])
    cpSync(join(SOURCE, path), join(ROOT, path), { recursive: true });
  await bundlePiAgent({
    entrypoint: join(SOURCE, "harness", "src", "server.ts"),
    outdir: join(ROOT, "dist"),
  });
  const scene = join(SOURCE, "scene");
  if (
    existsSync(join(scene, "kitchen", "index.html")) &&
    existsSync(join(scene, "rive.wasm.gz"))
  ) {
    cpSync(scene, join(ROOT, "scene"), { recursive: true });
    return;
  }
  console.warn(
    "e2e: scene/ is not built (./build.sh needs pnpm); using a stand-in scene",
  );
  const kitchen = join(ROOT, "scene", "kitchen");
  mkdirSync(join(kitchen, "assets"), { recursive: true });
  writeFileSync(
    join(kitchen, "index.html"),
    '<!doctype html><img src="./assets/Kitchen.webp"><script type="module">document.title = "kitchen";</script>',
  );
  writeFileSync(join(kitchen, "assets", "Kitchen.webp"), new Uint8Array(64));
  writeFileSync(
    join(ROOT, "scene", "rive.wasm.gz"),
    gzipSync(new Uint8Array(64)),
  );
}

beforeAll(async () => {
  await assembleBundle();
  const port = 20000 + Math.floor(Math.random() * 20000);
  harness = Bun.spawn(["bun", join(ROOT, "dist", "agent.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      TOKENS_URL: startBroker(),
      RT_URL: startRuntime(),
      AGRT_AUTH_TOKEN: TOKEN,
      WORKSPACE_ROOT: ROOT,
      FF_GOSSIP_FIRST_MS: "1200",
      FF_GOSSIP_BETWEEN_MS: "1500",
      FF_OPENVERSE_URL: openverse.url,
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  baseUrl = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${baseUrl}/portal.v1`)).status < 500) return;
    } catch {}
    await Bun.sleep(100);
  }
  throw new Error("the harness did not start");
}, 30_000);

afterAll(() => {
  harness?.kill();
  for (const s of servers) s.stop(true);
  rmSync(ROOT, { recursive: true, force: true });
});

function collect(session: AgentSession) {
  const events: AgentEvent[] = [];
  session.onEvent((e) => events.push(e));
  const waitFor = async (pred: (e: AgentEvent) => boolean, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = events.find(pred);
      if (hit) return hit;
      await Bun.sleep(50);
    }
    throw new Error("timed out waiting for an event");
  };
  return { events, waitFor };
}

const turnEnds = (events: AgentEvent[]) =>
  events.filter((e) => e.payload.type === "turnEnd").length;

/** The scene's custom events, in order. */
function customs(events: AgentEvent[]): { name: string; data: JsonValue }[] {
  const out: { name: string; data: JsonValue }[] = [];
  for (const e of events)
    if (e.payload.type === "custom")
      out.push({ name: e.payload.name, data: e.payload.data });
  return out;
}

/** The position in the log of the file announced at `path`, or -1. */
const fileAt = (events: AgentEvent[], path: string) =>
  events.findIndex(
    (e) => e.payload.type === "fileAdded" && e.payload.path === path,
  );

/** One field of a JSON object, or undefined. */
const field = (value: JsonValue | undefined, key: string) =>
  isRecord(value) ? value[key] : undefined;

test("opens the kitchen, cooks with gossip alongside, and answers idle gossip without the main model", async () => {
  const client = new AgentClient({ baseUrl });
  const session = await client.createSession();
  const { events, waitFor } = collect(session);
  await session.connect();

  // Opening: the scene, the first order and a greeting, with no model call.
  await waitFor((e) => e.payload.type === "turnEnd");
  const setAt = events.findIndex((e) => e.payload.type === "setScene");
  const set = events[setAt]?.payload;
  if (set?.type !== "setScene") throw new Error("no setScene");
  const sceneId = set.sceneId;
  expect(Object.keys(set.files ?? {})).toContain("index.html");
  // The greeting came before the scene. The scene's JS and CSS are inside
  // its index.html, sent inline, so only two binaries went first, as
  // session files: the kitchen picture (a bundle file) and Rive's runtime,
  // gzipped, which the scene reads under kitchen/. It may read the dish
  // photos too.
  const helloAt = events.findIndex((e) => e.payload.type === "messageEnd");
  expect(helloAt).toBeGreaterThan(-1);
  expect(helloAt).toBeLessThan(setAt);
  expect(set.fileAccess).toEqual(["photos/", "kitchen/"]);
  const sceneFiles = events.flatMap((e, i) =>
    e.payload.type === "fileAdded" && e.payload.path.startsWith("scene-files/")
      ? [i]
      : [],
  );
  expect(sceneFiles.length).toBe(1);
  sceneFiles.push(fileAt(events, "kitchen/rive.wasm.gz"));
  expect(set.files?.["index.html"]?.text).toContain('<script type="module">');
  expect(
    Object.keys(set.files ?? {}).filter((path) => /\.(js|css)$/.test(path)),
  ).toEqual([]);
  expect(sceneFiles.every((i) => i > -1 && i < setAt)).toBe(true);
  expect(
    customs(events).some((c) => JSON.stringify(c.data).includes("base64")),
  ).toBe(false);
  expect(customs(events).some((c) => c.name === "order")).toBe(true);
  expect(mainCalls).toBe(0);

  // A recipe turn: the main lane works slowly; the fast lane gossips meanwhile.
  const t0 = Date.now();
  const outcome = await session.promptAndWait(
    "I have eggs and spinach and 20 minutes",
  );
  const elapsed = Date.now() - t0;
  expect(outcome.text).toContain("frittata");
  const sent = customs(events);
  // The string came out the other side as an object.
  const order = sent.filter((c) => c.name === "order").at(-1);
  expect(isRecord(order?.data)).toBe(true);
  expect(field(order?.data, "ingredients")).toEqual(["eggs", "spinach"]);
  expect(sent.map((c) => c.name)).toEqual(
    expect.arrayContaining(["order", "dish", "gossip"]),
  );
  // The dish went out with a real photo of it, and who took it.
  const dish = sent.find((c) => c.name === "dish")?.data;
  expect(field(dish, "image")).toBe("files/photos/f1.jpg");
  expect(field(dish, "photoMatch")).toBe("exact");
  expect(field(field(dish, "photoCredit"), "url")).toBe(
    "https://example.com/photo/f1",
  );
  // The photo was published before the dish that names it.
  const dishAt = events.findIndex(
    (e) => e.payload.type === "custom" && e.payload.name === "dish",
  );
  expect(fileAt(events, "photos/f1.jpg")).toBeGreaterThan(-1);
  expect(fileAt(events, "photos/f1.jpg")).toBeLessThan(dishAt);
  const cooking = sent.filter(
    (c) => c.name === "gossip" && field(c.data, "lane") === "cooking",
  );
  expect(cooking.length).toBeGreaterThanOrEqual(1);
  expect(field(cooking[0]?.data, "text")).toContain("croissant");
  // The gossip arrived while the dish was still being written.
  const dishIndex = sent.findIndex((c) => c.name === "dish");
  const gossipIndex = sent.findIndex((c) => c.name === "gossip");
  expect(gossipIndex).toBeLessThan(dishIndex);
  // Both lanes ran, the fast one with the gossip prompt, not the recipe one.
  expect(brokerLog.some((r) => r.model === "fast")).toBe(true);
  expect(fastSystemPrompts[0]).toContain("Kitchen gossip");
  expect(fastSystemPrompts[0]).not.toContain("Operating Workflow");
  expect(mainSystemPrompts.at(-1)).toContain("Operating Workflow");
  console.log(
    `recipe turn took ${elapsed} ms with ${cooking.length} gossip line(s) alongside; web searches: ${webSearches}`,
  );

  // Idle gossip: scene input answered by the fast lane alone.
  const before = mainCalls;
  const endsBefore = turnEnds(events);
  await session.custom(sceneId, "gossip", {
    reason: "idle",
    lastDish: "Spinach Frittata",
  });
  await waitFor(() => turnEnds(events) > endsBefore);
  expect(mainCalls).toBe(before); // the main model was never called
  const idle = customs(events).filter((c) => field(c.data, "lane") === "idle");
  expect(idle.length).toBe(1);
  expect(webSearches).toBe(1); // news was cached between lines

  // The chat box inside the kitchen: its text reaches the main model as the
  // person's own words, not as "scene input".
  const endsBeforeMessage = turnEnds(events);
  await session.custom(sceneId, "message", { text: "Any quick dessert idea?" });
  await waitFor(() => turnEnds(events) > endsBeforeMessage);
  expect(mainCalls).toBeGreaterThan(before);
  expect(lastUserMessages.at(-1)).toBe("Any quick dessert idea?");
  session.dispose();
}, 60000);
