// Runs morphy end to end over real HTTP, against a fake broker and a fake
// runtime: the model alias, the runtime tools through Pi's MCP client,
// approvals, and the canvas (its installation, its tools, its input, and the
// screen outline). Turns, steering, rebuilds and compaction are tested in
// @portal-protocol/core/pi.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  type JsonObject,
  MemoryFileStore,
  OPENING_TURN_ID,
} from "@portal-protocol/core/v1";
import type { PiAgentOptions } from "../src/agent.ts";
import { type DesignAsk, Designer } from "../src/designer.ts";
import type { ImageFetcher } from "../src/images.ts";
import { describeCalls } from "../src/memory/describe.ts";
import { Memory } from "../src/memory/memory.ts";
import { MemoryFiles } from "../src/memory/store.ts";
import { Summarizer } from "../src/memory/summarizer.ts";
import { createMorphyServer } from "../src/morphy.ts";
import { ScreenStore } from "../src/saved.ts";
import {
  type BrokerRequest,
  fakeBroker,
  fakeRuntime,
  type ModelStep,
  type RtInfo,
  stopFakes,
} from "./fakes.ts";

const TOKEN = "test-token";

afterEach(stopFakes);

const CANVAS_HTML = "<!doctype html><title>canvas</title><main></main>";

/** Starts morphy against the given fakes and returns its Portal base URL. */
async function startMorphy(
  env: Record<string, string>,
  fetchImage?: ImageFetcher,
  screens?: ScreenStore,
  memory?: Memory,
  canvasHtml = CANVAS_HTML,
  designer?: Designer,
  files?: Pick<PiAgentOptions, "files" | "filesRoot">,
): Promise<string> {
  const agent = createMorphyServer({
    ...files,
    fetchImage,
    memory,
    runtime: await connectPiRuntime({ AGRT_AUTH_TOKEN: TOKEN, ...env }),
    systemPrompt: "You are morphy.",
    cwd: mkdtempSync(join(tmpdir(), "morphy-cwd-")),
    agentDir: mkdtempSync(join(tmpdir(), "morphy-pi-")),
    canvas: {
      html: canvasHtml,
      suggestions: ["Plan a trip"],
      libraries: new Map([["three", "/* three.js */"]]),
      screens,
      designer,
    },
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch, idleTimeout: 30 });
  afterEach(() => server.stop(true));
  return `http://localhost:${server.port}`;
}

/** Waits until the session's log has ended the turn `turnId`. */
async function turnEnded(session: AgentSession, turnId: string) {
  await session.connect();
  while (
    !session.log.some(
      (event) =>
        event.payload.type === "turnEnd" && event.payload.turnId === turnId,
    )
  )
    await Bun.sleep(10);
}

/** A new session, once its opening turn has installed the canvas. */
async function openSession(baseUrl: string): Promise<AgentSession> {
  const session = await new AgentClient({ baseUrl }).createSession();
  await turnEnded(session, OPENING_TURN_ID);
  return session;
}

/** The payloads of one type in a session's log. */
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

/** The canvas's scene id, from the log. */
function canvasId(session: AgentSession): string {
  const sceneId = payloads(session, "setScene").at(-1)?.sceneId;
  if (!sceneId) throw new Error("the canvas was not installed");
  return sceneId;
}

/** Sends canvas input and waits for the turn it starts. */
async function canvasInput(
  session: AgentSession,
  name: string,
  data: JsonObject,
) {
  const turnId = crypto.randomUUID();
  await session.custom(canvasId(session), name, data, { turnId });
  await turnEnded(session, turnId);
}

/** The request at `index`; a missing one fails the test. */
function nth(requests: BrokerRequest[], index: number): BrokerRequest {
  const request = requests.at(index);
  if (!request) throw new Error(`the broker got no request ${index}`);
  return request;
}

/** The text of each user message the model was sent, without the canvas
 * outline morphy adds to every request. */
function userTexts(request: BrokerRequest): string[] {
  return request.messages
    .filter((message) => message.role === "user")
    .map((message) =>
      Array.isArray(message.content)
        ? message.content.map((part) => part.text ?? "").join("")
        : (message.content ?? ""),
    )
    .filter((text) => !text.startsWith("<canvas_screen>"));
}

/** The last tool result the model was sent. */
function lastToolResult(request: BrokerRequest): string {
  return JSON.stringify(
    request.messages.filter((message) => message.role === "tool").at(-1),
  );
}

const RT_INFO: RtInfo = {
  version: 2,
  config: {
    model: {
      type: "llm",
      available: true,
      id: "acme/model-1",
      capabilities: ["tool_use"],
      contextWindow: 64_000,
      maxTokens: 2_000,
    },
    models: {
      default: {
        type: "llm",
        available: true,
        id: "acme/model-1",
        capabilities: ["tool_use"],
        contextWindow: 64_000,
        maxTokens: 2_000,
      },
    },
  },
};

describe("morphy", () => {
  test("with a files folder, the model can publish the files it writes there", async () => {
    const runtime = fakeRuntime({ token: TOKEN, rtInfo: RT_INFO });
    const root = mkdtempSync(join(tmpdir(), "morphy-files-"));
    writeFileSync(join(root, "notes.txt"), "notes");
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "publish_file",
                arguments: { path: "notes.txt" },
              },
            }
          : { text: "Here: [notes](files:notes.txt)" },
    );
    const env = { TOKENS_URL: broker.url, RT_URL: runtime.url };
    const baseUrl = await startMorphy(
      env,
      undefined,
      undefined,
      undefined,
      CANVAS_HTML,
      undefined,
      { files: { store: new MemoryFileStore() }, filesRoot: root },
    );
    const session = await openSession(baseUrl);
    await session.promptAndWait("Write me notes.");
    const tools = nth(broker.requests, 0).tools?.map((t) => t.function.name);
    expect(tools).toContain("publish_file");
    // The file is announced before the message that names it.
    const added = session.log.findIndex(
      (event) =>
        event.payload.type === "fileAdded" &&
        event.payload.path === "notes.txt",
    );
    const named = session.log.findIndex(
      (event) =>
        event.payload.type === "messageEnd" &&
        JSON.stringify(event.payload).includes("files:notes.txt"),
    );
    expect(added).toBeGreaterThan(-1);
    expect(named).toBeGreaterThan(added);

    // Without a files folder, there is no publish_file.
    const plain = await startMorphy(env);
    await (await openSession(plain)).promptAndWait("Hi.");
    expect(
      nth(broker.requests, -1).tools?.map((t) => t.function.name),
    ).not.toContain("publish_file");
  });

  test("uses rt://info aliases and calls runtime tools through Pi's MCP client", async () => {
    const runtime = fakeRuntime({ token: TOKEN, rtInfo: RT_INFO });
    const broker = fakeBroker(
      (request, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "mcp__rt__memory_search",
                arguments: { query: "drinks" },
              },
            }
          : { text: `saw: ${lastToolResult(request)}` },
    );
    const baseUrl = await startMorphy({
      TOKENS_URL: broker.url,
      RT_URL: runtime.url,
    });
    const session = await openSession(baseUrl);

    const outcome = await session.promptAndWait("What do I drink?");

    expect(outcome.text).toContain("memory for drinks: likes tea");
    // The broker gets the alias, and the runtime tools are declared (the
    // reminder tools too, which SYSTEM.md names); its compaction tool is
    // hidden.
    const first = nth(broker.requests, 0);
    expect(first.model).toBe("default");
    const tools = first.tools?.map((tool) => tool.function.name) ?? [];
    expect(tools).toContain("mcp__rt__memory_search");
    expect(tools).toContain("mcp__rt__schedule_resume");
    expect(tools).toContain("mcp__rt__list_scheduled_resumes");
    expect(tools).toContain("mcp__rt__cancel_scheduled_resume");
    expect(tools).not.toContain("mcp__rt__compact_context");
    // Every request the runtime accepted was modern: it refuses the rest.
    // rt://info is read at startup and again at the turn's start, since the
    // host can switch the model between turns.
    expect(runtime.calls.map((call) => call.method)).toEqual([
      "resources/read",
      "resources/read",
      "tools/list",
      "tools/call",
    ]);
    const call = runtime.calls.find((c) => c.method === "tools/call");
    expect(call?.name).toBe("memory_search");
    const toolEvent = session.log.find(
      (event) =>
        event.payload.type === "toolCall" &&
        event.payload.status === "completed",
    );
    expect(toolEvent).toBeDefined();
  });

  test("parks a gated call and redeems the approval on retry", async () => {
    const runtime = fakeRuntime({
      token: TOKEN,
      rtInfo: RT_INFO,
      gatedTool: "memory_search",
    });
    const call: ModelStep = {
      toolCall: {
        name: "mcp__rt__memory_search",
        arguments: { query: "drinks" },
      },
    };
    const broker = fakeBroker((_, index) =>
      index === 0 || index === 2 ? call : { text: "ok" },
    );
    const baseUrl = await startMorphy({
      TOKENS_URL: broker.url,
      RT_URL: runtime.url,
    });
    const session = await openSession(baseUrl);

    await session.promptAndWait("What do I drink?");
    await session.promptAndWait("Approved, try again.");

    const toolCalls = runtime.calls.filter((c) => c.method === "tools/call");
    expect(toolCalls.map((c) => c.requestState)).toEqual([
      undefined,
      "approval-1",
    ]);
    expect(lastToolResult(nth(broker.requests, 1))).toContain("approval");
    expect(lastToolResult(nth(broker.requests, 3))).toContain("likes tea");
  });

  test("installs the canvas when a session opens, without the model", async () => {
    const broker = fakeBroker(() => ({ text: "hi" }));
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );

    const scene = payloads(session, "setScene").at(-1);
    expect(scene?.html).toBe(CANVAS_HTML);
    expect(scene?.initialState).toEqual({
      suggestions: ["Plan a trip"],
      saved: [],
    });
    expect(broker.requests).toHaveLength(0);
  });

  test("draws with screen and patch, and refuses a patch to a missing id", async () => {
    const broker = fakeBroker((_, index): ModelStep => {
      const steps: ModelStep[] = [
        {
          toolCall: {
            name: "screen",
            arguments: {
              pattern: "custom",
              title: "Trip",
              html: '<h1 id="title">Lisbon</h1><div id="days" class="skeleton"></div>',
            },
          },
        },
        {
          toolCall: {
            name: "patch",
            arguments: {
              ops: [{ op: "fill", target: "days", html: "<p>Day 1</p>" }],
            },
          },
        },
        {
          toolCall: {
            name: "patch",
            arguments: { ops: [{ op: "remove", target: "nowhere" }] },
          },
        },
      ];
      return steps[index] ?? { text: "Your plan is on the canvas." };
    });
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );

    await session.promptAndWait("Plan Lisbon");

    const ui = payloads(session, "custom").filter((c) => c.name === "ui");
    expect(ui.map((c) => c.data)).toEqual([
      {
        ops: [
          {
            op: "screen",
            html: '<h1 id="title">Lisbon</h1><div id="days" class="skeleton"></div>',
            title: "Trip",
            pattern: "custom",
            mood: "default",
            layout: "column",
          },
        ],
      },
      { ops: [{ op: "fill", target: "days", html: "<p>Day 1</p>" }] },
    ]);
    const refused = payloads(session, "toolCall").find(
      (c) => c.toolName === "patch" && c.status === "failed",
    );
    expect(JSON.stringify(refused?.output)).toContain(
      'no element with id \\"nowhere\\"',
    );
    // The model sees the screen's outline, with the patched content.
    expect(JSON.stringify(nth(broker.requests, 2).messages)).toContain(
      '#days <div> \\"Day 1\\"',
    );
  });

  test("draw: the designer writes the screen while the model replies, and the turn waits for it", async () => {
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "draw",
                arguments: { title: "Trip", brief: "Three days in Lisbon." },
              },
            }
          : { text: "Your Lisbon plan is coming up." },
    );
    const asked: string[] = [];
    // The designer answers only once the model has replied: the two run
    // side by side.
    const ask: DesignAsk = async (_system, user) => {
      asked.push(user);
      while (broker.requests.length < 2) await Bun.sleep(5);
      return '{"pattern":"timeline","mood":"sunset"}\n<h1 id="title">Lisbon</h1>';
    };
    const session = await openSession(
      await startMorphy(
        { TOKENS_URL: broker.url },
        undefined,
        undefined,
        undefined,
        CANVAS_HTML,
        new Designer("Design.", ask),
      ),
    );

    const outcome = await session.promptAndWait("Plan Lisbon");

    expect(outcome.text).toBe("Your Lisbon plan is coming up.");
    expect(asked).toEqual(["Title: Trip\n\nBrief:\nThree days in Lisbon."]);
    const ui = payloads(session, "custom").filter((c) => c.name === "ui");
    expect(ui.map((c) => c.data)).toEqual([
      {
        ops: [
          {
            op: "screen",
            html: '<h1 id="title">Lisbon</h1>',
            title: "Trip",
            pattern: "timeline",
            mood: "sunset",
            layout: "column",
          },
        ],
      },
    ]);
    // The model never sees a screen tool: the designer writes the markup.
    const tools = nth(broker.requests, 0).tools?.map((t) => t.function.name);
    expect(tools).toContain("draw");
    expect(tools).not.toContain("screen");
    expect(broker.requests).toHaveLength(2);
    // It only talks and briefs, so it thinks little.
    expect(nth(broker.requests, 0).reasoning_effort).toBe("minimal");
  });

  test("draw: the screen goes onto the canvas in parts as it is written", async () => {
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "draw",
                arguments: { title: "Trip", brief: "Three days in Lisbon." },
              },
            }
          : { text: "Coming up." },
    );
    const answer =
      '{"pattern":"timeline"}\n<div id="plan"><h1 id="title">Lisbon</h1><p id="day-1">Alfama</p></div><script>go()</script>';
    const session = await openSession(
      await startMorphy(
        { TOKENS_URL: broker.url },
        undefined,
        undefined,
        undefined,
        CANVAS_HTML,
        new Designer(
          "Design.",
          async (_system, _user, _signal, onText) => {
            onText?.(answer.slice(0, 64));
            await Bun.sleep(20);
            return answer;
          },
          { partMs: 0, partBytes: 0 },
        ),
      ),
    );

    await session.promptAndWait("Plan Lisbon");

    const ui = payloads(session, "custom").filter((c) => c.name === "ui");
    expect(ui.map((c) => c.data)).toEqual([
      {
        ops: [
          {
            op: "screen",
            html: '<div id="plan"><h1 id="title">Lisbon</h1></div>',
            title: "Trip",
            pattern: "timeline",
            mood: "default",
            layout: "column",
          },
        ],
      },
      { ops: [{ op: "part", html: answer.slice(23) }] },
    ]);
  });

  test("draw: a change replaces only the elements the designer sends", async () => {
    const draw: ModelStep = {
      toolCall: {
        name: "draw",
        arguments: { title: "Trip", brief: "Three days in Lisbon." },
      },
    };
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0 || index === 2 ? draw : { text: "Done." },
    );
    const answers = [
      '{"pattern":"timeline"}\n<div id="plan"><h1 id="title">Lisbon</h1><p id="day-2">Belem</p><ul><li>Tram</li></ul></div>',
      '{"change":true}\n<p id="day-2">Quiet Belem</p>\n<script>go()</script>\n<p id="nowhere">x</p>',
    ];
    const session = await openSession(
      await startMorphy(
        { TOKENS_URL: broker.url },
        undefined,
        undefined,
        undefined,
        CANVAS_HTML,
        new Designer("Design.", async () => answers.shift() ?? ""),
      ),
    );

    await session.promptAndWait("Plan Lisbon");
    await session.promptAndWait("Make day two quieter");

    const ui = payloads(session, "custom").filter((c) => c.name === "ui");
    // Lists and their items get ids, for later changes.
    expect(JSON.stringify(ui[0]?.data)).toContain(
      '<ul id=\\"ul-1\\"><li id=\\"li-1\\">Tram</li></ul>',
    );
    // The script is left out, and an element with no place is skipped: the
    // rest of the change is still made, and the model is not asked again.
    expect(ui.at(-1)?.data).toEqual({
      ops: [
        {
          op: "replace",
          target: "day-2",
          html: '<p id="day-2">Quiet Belem</p>',
        },
      ],
    });
    expect(broker.requests).toHaveLength(4);
  });

  test("draw: a second drawing in one turn is refused", async () => {
    const draw: ModelStep = {
      toolCall: {
        name: "draw",
        arguments: { title: "Trip", brief: "Three days in Lisbon." },
      },
    };
    const broker = fakeBroker(
      (_, index): ModelStep => (index < 2 ? draw : { text: "Coming up." }),
    );
    let asked = 0;
    const session = await openSession(
      await startMorphy(
        { TOKENS_URL: broker.url },
        undefined,
        undefined,
        undefined,
        CANVAS_HTML,
        new Designer("Design.", async () => {
          asked += 1;
          return '<h1 id="title">Lisbon</h1>';
        }),
      ),
    );

    await session.promptAndWait("Plan Lisbon");

    expect(asked).toBe(1);
    expect(lastToolResult(nth(broker.requests, 2))).toContain(
      "already drawing",
    );
  });

  test("draw: a failed drawing is told to the model, which answers again", async () => {
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "draw",
                arguments: { title: "Trip", brief: "Three days in Lisbon." },
              },
            }
          : { text: index === 1 ? "Coming up." : "Sorry, it did not draw." },
    );
    const session = await openSession(
      await startMorphy(
        { TOKENS_URL: broker.url },
        undefined,
        undefined,
        undefined,
        CANVAS_HTML,
        new Designer("Design.", async () => "I cannot draw that."),
      ),
    );

    await session.promptAndWait("Plan Lisbon");

    expect(broker.requests).toHaveLength(3);
    expect(JSON.stringify(nth(broker.requests, 2).messages)).toContain(
      'The screen \\"Trip\\" could not be drawn',
    );
    expect(payloads(session, "custom").filter((c) => c.name === "ui")).toEqual(
      [],
    );
  });

  test("canvas text is the person's words, and a button press is an action", async () => {
    const broker = fakeBroker(() => ({ text: "ok" }));
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );

    await canvasInput(session, "say", { text: "Make it cheaper" });
    await canvasInput(session, "action", {
      action: "book",
      value: "hotel-2",
    });

    expect(userTexts(nth(broker.requests, 0))).toEqual(["Make it cheaper"]);
    expect(userTexts(nth(broker.requests, 1)).at(-1)).toContain(
      'The person used `book` on the canvas, with {"value":"hotel-2"}',
    );
  });

  test("a rebuilt session keeps the screen and reads canvas text as words", async () => {
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "screen",
                arguments: {
                  pattern: "custom",
                  title: "Notes",
                  html: '<ul id="notes"></ul>',
                },
              },
            }
          : index === 2
            ? {
                toolCall: {
                  name: "patch",
                  arguments: {
                    ops: [
                      { op: "append", target: "notes", html: "<li>milk</li>" },
                    ],
                  },
                },
              }
            : { text: "done" },
    );
    const first = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );
    await canvasInput(first, "say", { text: "Start a list" });

    // A second process adopts the log, as after a restart.
    const resumed = await new AgentClient({
      baseUrl: await startMorphy({ TOKENS_URL: broker.url }),
    }).resumeSession(first.id, first.log);
    await canvasInput(resumed, "say", { text: "Add milk" });

    expect(userTexts(nth(broker.requests, 2))).toEqual([
      "Start a list",
      "Add milk",
    ]);
    const patched = payloads(resumed, "toolCall").filter(
      (c) => c.toolName === "patch",
    );
    expect(patched.at(-1)?.status).toBe("completed");
    // The same canvas build: it is not installed again.
    expect(payloads(resumed, "setScene")).toHaveLength(1);
  });

  test("a chat begun on an older canvas gets the new one, with its screen", async () => {
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "screen",
                arguments: {
                  pattern: "custom",
                  title: "Notes",
                  html: '<ul id="notes"></ul><script>morphy.use("three")</script>',
                },
              },
            }
          : index === 2
            ? {
                toolCall: {
                  name: "patch",
                  arguments: {
                    ops: [
                      { op: "append", target: "notes", html: "<li>milk</li>" },
                    ],
                  },
                },
              }
            : { text: "done" },
    );
    const first = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );
    await canvasInput(first, "say", { text: "Start a list" });
    const oldScene = canvasId(first);

    // A newer morphy, with a newer canvas, adopts the log.
    const newer = "<!doctype html><title>canvas 2</title><main></main>";
    const resumed = await new AgentClient({
      baseUrl: await startMorphy(
        { TOKENS_URL: broker.url },
        undefined,
        undefined,
        undefined,
        newer,
      ),
    }).resumeSession(first.id, first.log);
    await canvasInput(resumed, "say", { text: "Add milk" });

    const installs = payloads(resumed, "setScene");
    expect(installs).toHaveLength(2);
    const newScene = installs.at(-1)?.sceneId;
    expect(newScene).not.toBe(oldScene);
    expect(installs.at(-1)?.html).toBe(newer);
    // On the new canvas: the library again, the screen drawn again, then
    // the patch.
    const sent = payloads(resumed, "custom").filter(
      (event) => event.sceneId === newScene,
    );
    expect(sent.map((event) => event.name)).toEqual(["library", "ui", "ui"]);
    expect(JSON.stringify(sent[1]?.data)).toContain('"title":"Notes"');
    expect(JSON.stringify(sent[1]?.data)).toContain('id=\\"notes\\"');
    expect(JSON.stringify(sent[2]?.data)).toContain("milk");
    const patched = payloads(resumed, "toolCall").filter(
      (c) => c.toolName === "patch",
    );
    expect(patched.at(-1)?.status).toBe("completed");
  });

  test("patches a number and an attribute, and thinks less after a patch", async () => {
    const steps: ModelStep[] = [
      {
        toolCall: {
          name: "screen",
          arguments: {
            pattern: "dashboard",
            title: "Weather",
            html: '<p>Now <span id="temp">65°</span></p><input id="units" value="F">',
          },
        },
      },
      {
        toolCall: {
          name: "patch",
          arguments: {
            ops: [
              { op: "text", target: "temp", text: "66° <warm>" },
              { op: "attr", target: "units", name: "value", value: "C" },
            ],
          },
        },
      },
      {
        toolCall: {
          name: "patch",
          arguments: {
            ops: [{ op: "attr", target: "temp", name: "src", value: "x" }],
          },
        },
      },
    ];
    const broker = fakeBroker(
      (_, index): ModelStep => steps[index] ?? { text: "Updated." },
    );
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );
    await session.promptAndWait("Weather now");

    const sent = payloads(session, "custom").filter((e) => e.name === "ui");
    expect(sent.at(-1)?.data).toEqual({
      ops: [
        { op: "text", target: "temp", text: "66° <warm>" },
        { op: "attr", target: "units", name: "value", value: "C" },
      ],
    });
    const patches = payloads(session, "toolCall").filter(
      (c) => c.toolName === "patch",
    );
    expect(
      patches
        .map((c) => c.status)
        .filter((status) => status === "completed" || status === "failed"),
    ).toEqual(["completed", "failed"]);
    // The outline the model reads has the new text, as text.
    expect(JSON.stringify(nth(broker.requests, 3).messages)).toContain(
      '#temp <span> \\"66° <warm>\\"',
    );
    // It thinks less only after a patch that worked.
    expect(broker.requests.map((r) => r.reasoning_effort)).toEqual([
      "medium",
      "medium",
      "low",
      "medium",
    ]);
  });

  test("publishes the images on a screen as session files, each one once", async () => {
    const photo = new Uint8Array(100_000).fill(7);
    const fetchImage: ImageFetcher = async (url) =>
      url === "https://img.test/tram.jpg"
        ? new Response(photo, { headers: { "content-type": "image/jpeg" } })
        : new Response("missing", { status: 404 });
    const html =
      '<img id="a" class="cover" src="https://img.test/tram.jpg" alt="Tram"><img id="b" src="https://img.test/gone.jpg" alt="Gone">';
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "screen",
                arguments: { pattern: "custom", title: "One", html },
              },
            }
          : index === 2
            ? {
                toolCall: {
                  name: "screen",
                  arguments: { pattern: "custom", title: "Two", html },
                },
              }
            : { text: "done" },
    );
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }, fetchImage),
    );

    await session.promptAndWait("Show me Lisbon");

    // The canvas may read the image folder.
    expect(payloads(session, "setScene").at(-1)?.fileAccess).toEqual([
      "images/",
    ]);
    const added = payloads(session, "fileAdded");
    expect(added).toHaveLength(1);
    const file = added[0];
    expect(file?.path).toMatch(/^images\/[0-9a-f]{16}\.jpg$/);
    expect(file?.size).toBe(100_000);
    expect(file?.mimeType).toBe("image/jpeg");
    const stored = await session.readFile(file?.path ?? "");
    expect((await stored.arrayBuffer()).byteLength).toBe(100_000);
    // No image bytes in the log, and the file comes before the change.
    expect(JSON.stringify(session.log)).not.toContain("BwcHBwcH");
    const kinds = session.log.map((event) =>
      event.payload.type === "custom" ? event.payload.name : event.payload.type,
    );
    expect(kinds.indexOf("fileAdded")).toBeLessThan(kinds.indexOf("ui"));
    const ui = payloads(session, "custom").filter((c) => c.name === "ui");
    const sent = JSON.stringify(ui.at(-1)?.data);
    expect(sent).toContain(`src=\\"files/${file?.path}\\"`);
    expect(sent).toContain("data-missing");
    // The URL stays only in data-src, which the canvas does not load.
    expect(sent).not.toMatch(/(?<!data-)src=\\"https:/);
    expect(lastToolResult(nth(broker.requests, 1))).toContain(
      "1 image could not be loaded",
    );

    await session.promptAndWait("Again");
    expect(payloads(session, "fileAdded")).toHaveLength(1);
  });

  test("find_images returns real photos with their credits", async () => {
    const fetchImage: ImageFetcher = async () =>
      Response.json({
        results: [
          {
            title: "Lisbon Tram",
            creator: "szeke",
            license: "by-nc-sa",
            license_version: "2.0",
            thumbnail: "https://img.test/thumb/1",
            width: 687,
            height: 1024,
          },
        ],
      });
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "find_images",
                arguments: { queries: ["lisbon tram"] },
              },
            }
          : { text: "done" },
    );
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }, fetchImage),
    );

    await session.promptAndWait("Find a tram photo");

    const result = lastToolResult(nth(broker.requests, 1));
    expect(result).toContain("https://img.test/thumb/1");
    expect(result).toContain('\\"Lisbon Tram\\" by szeke (CC BY-NC-SA 2.0)');
  });

  test("sends a library once, before the first change that uses it", async () => {
    const script =
      '<div id="v"></div><script type="module">const THREE = await morphy.use("three");</script>';
    const broker = fakeBroker((_, index): ModelStep => {
      const steps: ModelStep[] = [
        {
          toolCall: {
            name: "screen",
            arguments: { pattern: "custom", title: "3D", html: script },
          },
        },
        {
          toolCall: {
            name: "screen",
            arguments: { pattern: "custom", title: "Again", html: script },
          },
        },
        {
          toolCall: {
            name: "screen",
            arguments: {
              pattern: "custom",
              title: "Other",
              html: '<script type="module">await morphy.use("d3");</script>',
            },
          },
        },
      ];
      return steps[index] ?? { text: "done" };
    });
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );

    await session.promptAndWait("Show it in 3D");

    const custom = payloads(session, "custom");
    const names = custom.map((c) => c.name);
    expect(names.filter((n) => n === "library")).toHaveLength(1);
    expect(names.indexOf("library")).toBeLessThan(names.indexOf("ui"));
    expect(custom.filter((c) => c.name === "ui")).toHaveLength(2);
    const refused = payloads(session, "toolCall").find(
      (c) => c.toolName === "screen" && c.status === "failed",
    );
    expect(JSON.stringify(refused?.output)).toContain('no library \\"d3\\"');
  });

  test("a screen carries its pattern, mood and layout, and a repeated pattern is pointed out", async () => {
    const step = (title: string): ModelStep => ({
      toolCall: {
        name: "screen",
        arguments: {
          title,
          pattern: "timeline",
          mood: "night",
          layout: "full",
          html: '<div id="days"></div>',
        },
      },
    });
    const broker = fakeBroker((_, index) =>
      index === 0 ? step("One") : index === 1 ? step("Two") : { text: "done" },
    );
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );

    await session.promptAndWait("Plan my week");

    const ui = payloads(session, "custom").filter((c) => c.name === "ui");
    expect(JSON.stringify(ui.at(-1)?.data)).toContain('"mood":"night"');
    expect(JSON.stringify(ui.at(-1)?.data)).toContain('"layout":"full"');
    expect(lastToolResult(nth(broker.requests, 2))).toContain(
      'also \\"timeline\\"',
    );
    expect(JSON.stringify(nth(broker.requests, 2).messages)).toContain(
      "pattern timeline, mood night, layout full",
    );
  });

  test("saves each screen, offers it in the next chat, and opens it with its images", async () => {
    const photo = new Uint8Array(1_000).fill(7);
    const fetchImage: ImageFetcher = async () =>
      new Response(photo, { headers: { "content-type": "image/jpeg" } });
    const screens = new ScreenStore(
      mkdtempSync(join(tmpdir(), "morphy-state-")),
    );
    const broker = fakeBroker((_, index): ModelStep => {
      if (index === 0)
        return {
          toolCall: {
            name: "screen",
            arguments: {
              pattern: "dashboard",
              title: "Skincare tracker",
              html: '<div id="shelf"><img src="https://img.test/serum.jpg" alt="Serum"></div>',
            },
          },
        };
      if (index === 2)
        return {
          toolCall: {
            name: "patch",
            arguments: {
              ops: [{ op: "append", target: "shelf", html: "<p>Toner</p>" }],
            },
          },
        };
      if (index === 4)
        return { toolCall: { name: "saved_screens", arguments: {} } };
      if (index === 5)
        return {
          toolCall: {
            name: "open_screen",
            arguments: { title: "skincare TRACKER" },
          },
        };
      return { text: "done" };
    });
    const baseUrl = await startMorphy(
      { TOKENS_URL: broker.url },
      fetchImage,
      screens,
    );

    const first = await openSession(baseUrl);
    await first.promptAndWait("Make me a skincare tracker");
    await first.promptAndWait("Add toner");
    const saved = await screens.load("Skincare tracker");
    expect(saved?.pattern).toBe("dashboard");
    expect(saved?.html).toContain("Toner");
    expect(saved?.html).toContain('data-src="https://img.test/serum.jpg"');

    const second = await openSession(baseUrl);
    expect(payloads(second, "setScene").at(-1)?.initialState).toEqual({
      suggestions: ["Plan a trip"],
      saved: ["Skincare tracker"],
    });
    await second.promptAndWait("Open my skincare tracker");
    expect(lastToolResult(nth(broker.requests, 5))).toContain(
      '\\"Skincare tracker\\" (dashboard, saved',
    );
    const ui = payloads(second, "custom").filter((c) => c.name === "ui");
    const shown = JSON.stringify(ui.at(-1)?.data);
    expect(shown).toContain("Skincare tracker");
    expect(shown).toContain("Toner");
    expect(shown).toContain("files/images/");
    // Session files belong to one chat: the new chat publishes it again.
    expect(payloads(second, "fileAdded")).toHaveLength(1);
  });

  test("field values are saved without the model, reach the outline, and survive a rebuild", async () => {
    const screens = new ScreenStore(
      mkdtempSync(join(tmpdir(), "morphy-state-")),
    );
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "screen",
                arguments: {
                  pattern: "steps",
                  title: "Routine",
                  html: '<label><input type="checkbox" id="am-1"> Cleanser</label><label><input type="checkbox"> Serum</label><input id="note" name="note">',
                },
              },
            }
          : { text: "done" },
    );
    const baseUrl = await startMorphy(
      { TOKENS_URL: broker.url },
      undefined,
      screens,
    );
    const session = await openSession(baseUrl);
    await session.promptAndWait("Make me a routine");
    const requests = broker.requests.length;

    await canvasInput(session, "state", {
      screen: "Routine",
      fields: [
        { index: 0, id: "am-1", kind: "input:checkbox", checked: true },
        { index: 1, kind: "input:checkbox", checked: false },
        { index: 2, id: "note", kind: "input:text", value: "oily by noon" },
      ],
    });
    await canvasInput(session, "state", {
      screen: "Another screen",
      fields: [{ index: 1, kind: "input:checkbox", checked: true }],
    });

    // No model request for either.
    expect(broker.requests).toHaveLength(requests);
    const saves = payloads(session, "toolCall").filter(
      (c) => c.toolName === "save_state",
    );
    expect(saves.map((c) => c.status).filter((s) => s !== "pending")).toEqual([
      "completed",
      "failed",
    ]);
    const saved = await screens.load("Routine");
    expect(saved?.html).toContain('id="am-1" checked');
    expect(saved?.html).toContain('value="oily by noon"');

    // The next model request lists what the person entered.
    await session.promptAndWait("How am I doing?");
    const outline = JSON.stringify(nth(broker.requests, -1).messages);
    expect(outline).toContain("#am-1 (checkbox) ticked");
    expect(outline).toContain('#note: \\"oily by noon\\"');
    expect(outline).not.toContain("field 2 (checkbox) ticked");
    // The state turns are not part of the conversation.
    expect(outline).not.toContain("save_state");

    // A server that rebuilds the session from the log has them too.
    const resumed = await new AgentClient({
      baseUrl: await startMorphy({ TOKENS_URL: broker.url }),
    }).resumeSession(session.id, session.log);
    await resumed.promptAndWait("And now?");
    expect(JSON.stringify(nth(broker.requests, -1).messages)).toContain(
      "#am-1 (checkbox) ticked",
    );
  });

  test("an image in a refused change is published with the next change that uses it", async () => {
    const fetchImage: ImageFetcher = async () =>
      new Response(new Uint8Array(1_000).fill(7), {
        headers: { "content-type": "image/jpeg" },
      });
    const img = '<img src="https://img.test/tram.jpg" alt="Tram">';
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "screen",
                arguments: {
                  pattern: "custom",
                  title: "Too big",
                  html: `${img}<p>${"x".repeat(70_000)}</p>`,
                },
              },
            }
          : index === 1
            ? {
                toolCall: {
                  name: "screen",
                  arguments: { pattern: "gallery", title: "Small", html: img },
                },
              }
            : { text: "done" },
    );
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }, fetchImage),
    );
    await session.promptAndWait("Show me a tram");

    expect(lastToolResult(nth(broker.requests, 1))).toContain("Split it");
    // The refused change published nothing, so the image goes with the
    // next one.
    expect(payloads(session, "fileAdded")).toHaveLength(1);
    const ui = payloads(session, "custom").filter((c) => c.name === "ui");
    expect(ui).toHaveLength(1);
    expect(JSON.stringify(ui[0]?.data)).toContain("files/images/");
  });

  test("screen markup is left out of the log's tool input and of later model requests", async () => {
    const screens = new ScreenStore(
      mkdtempSync(join(tmpdir(), "morphy-state-")),
    );
    const markup = `<div id="list">${"<p>row</p>".repeat(200)}</div>`;
    const broker = fakeBroker((_, index): ModelStep => {
      if (index === 0)
        return {
          toolCall: {
            name: "screen",
            arguments: { pattern: "steps", title: "Long list", html: markup },
          },
        };
      if (index === 1)
        return {
          toolCall: {
            name: "patch",
            arguments: {
              ops: [{ op: "append", target: "list", html: "<p>one more</p>" }],
            },
          },
        };
      return { text: "done" };
    });
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }, undefined, screens),
    );
    await session.promptAndWait("Make a long list");

    // The ui event carries the markup; the tool call's input only its size.
    const calls = payloads(session, "toolCall").filter(
      (c) => c.status === "pending",
    );
    expect(JSON.stringify(calls)).not.toContain("<p>row</p>");
    expect(JSON.stringify(calls)).not.toContain("one more");
    expect(JSON.stringify(calls)).toMatch(/\[\d+ bytes\]/);
    expect(
      JSON.stringify(
        payloads(session, "custom").filter((c) => c.name === "ui"),
      ),
    ).toContain("<p>row</p>");

    // The model's next request has a fixed line with the saved file instead.
    const sent = JSON.stringify(nth(broker.requests, -1).messages);
    expect(sent).not.toContain("<p>row</p>");
    expect(sent).toContain("of markup of screen");
    // The screen was saved, so the line names its file.
    expect(sent).toContain(screens.pathOf("Long list") ?? "not saved");
    expect(sent).toContain("placeholder, not markup");
  });

  test("remembers across chats, and keeps only a chat's latest turns word for word", async () => {
    const memory = new Memory({
      files: new MemoryFiles(mkdtempSync(join(tmpdir(), "morphy-memory-"))),
      // The summary model, faked: the line keeps what the person said.
      summarizer: new Summarizer(async (_system, user) => {
        const said = /The person: (.*)/.exec(user)?.[1] ?? user;
        return `The person said: ${said}`;
      }),
      describe: describeCalls(() => undefined),
    });
    const broker = fakeBroker((): ModelStep => ({ text: "Noted." }));
    const baseUrl = await startMorphy(
      { TOKENS_URL: broker.url },
      undefined,
      undefined,
      memory,
    );

    const first = await openSession(baseUrl);
    await first.promptAndWait("My name is Ada and I take my tea black.");
    await memory.settled();

    // Another chat: the memory comes first in its request.
    const second = await openSession(baseUrl);
    await second.promptAndWait("What do you know about me?");
    const asked = JSON.stringify(nth(broker.requests, -1).messages);
    expect(asked).toContain("<memory>");
    expect(asked).toContain("My name is Ada and I take my tea black.");
    expect(JSON.stringify(nth(broker.requests, -1).tools)).toContain('"zoom"');

    // A long chat: its early turns leave the request and are in the view.
    for (let n = 1; n <= 8; n += 1) {
      await second.promptAndWait(`Turn number ${n}.`);
      await memory.settled();
    }
    const last = nth(broker.requests, -1);
    const plain = userTexts(last);
    expect(plain).not.toContain("Turn number 1.");
    expect(plain).toContain("Turn number 8.");
    expect(JSON.stringify(last.messages)).toContain(
      "The person said: Turn number 1.",
    );
  });

  test("a long chat checkpoints its canvas, and a cut-seed resume keeps screen and memory", async () => {
    const memory = new Memory({
      files: new MemoryFiles(mkdtempSync(join(tmpdir(), "morphy-memory-"))),
      summarizer: new Summarizer(async (_system, user) => {
        const said = /The person: (.*)/.exec(user)?.[1] ?? user;
        return `The person said: ${said}`;
      }),
      describe: describeCalls(() => undefined),
    });
    const broker = fakeBroker(
      (_, index): ModelStep =>
        index === 0
          ? {
              toolCall: {
                name: "screen",
                arguments: {
                  pattern: "steps",
                  title: "Plan",
                  html: '<ol id="plan"><li>Start</li></ol>',
                },
              },
            }
          : { text: "ok" },
    );
    const first = await openSession(
      await startMorphy(
        { TOKENS_URL: broker.url },
        undefined,
        undefined,
        memory,
      ),
    );
    for (let n = 1; n <= 22; n += 1) {
      await first.promptAndWait(`Step ${n}.`);
      await memory.settled();
    }
    const checkpoints = payloads(first, "checkpoint");
    expect(checkpoints).toHaveLength(1);
    const through = checkpoints[0]?.throughSequence ?? 0;
    expect(checkpoints[0]?.data).toContain('"title":"Plan"');

    // A new server, given only what the checkpoint does not cover.
    const resumed = await new AgentClient({
      baseUrl: await startMorphy(
        { TOKENS_URL: broker.url },
        undefined,
        undefined,
        memory,
      ),
    }).resumeSession(
      first.id,
      first.log.filter(
        (e) => (e.sequence ?? 0) > through || e.payload.type === "checkpoint",
      ),
      { coveredPrefix: "omitted", lastSequence: first.log.at(-1)?.sequence },
    );
    await resumed.promptAndWait("Where are we?");
    const sent = JSON.stringify(nth(broker.requests, -1).messages);
    // The canvas came back from the checkpoint: the outline knows the plan.
    expect(sent).toContain('The canvas shows the screen \\"Plan\\"');
    expect(sent).toContain("#plan <ol>");
    // The early turns are in the memory, not in the request word for word.
    expect(sent).toContain("The person said: Step 1.");
    expect(userTexts(nth(broker.requests, -1))).not.toContain("Step 1.");
  });

  test("a placeholder copied into a call is refused, and the canvas never sees it", async () => {
    const broker = fakeBroker((request, index): ModelStep => {
      if (index === 0)
        return {
          toolCall: {
            name: "screen",
            arguments: {
              pattern: "custom",
              title: "Green",
              html: '<div id="box"><p>green</p></div>',
            },
          },
        };
      if (index === 1) {
        // The model copies what it sees of its earlier call.
        const seen = JSON.stringify(request.messages);
        const copied = /\[placeholder, not markup[^\]]*\]/.exec(
          seen.replaceAll('\\"', '"'),
        )?.[0];
        return {
          toolCall: {
            name: "patch",
            arguments: {
              ops: [{ op: "fill", target: "box", html: copied ?? "missing" }],
            },
          },
        };
      }
      return { text: "done" };
    });
    const session = await openSession(
      await startMorphy({ TOKENS_URL: broker.url }),
    );
    await session.promptAndWait("Make it green");

    const ui = payloads(session, "custom").filter((c) => c.name === "ui");
    expect(ui).toHaveLength(1);
    expect(JSON.stringify(ui)).not.toContain("placeholder");
    expect(lastToolResult(nth(broker.requests, 2))).toContain(
      "Write the HTML itself",
    );
  });
});
