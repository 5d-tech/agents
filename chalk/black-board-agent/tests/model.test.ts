// The model turn, driven through the real SDK client with a fake model.
import { expect, test } from "bun:test";
import { FASTER, SLOWER } from "@agency/chalk/ops";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonValue,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";
import { fields } from "../src/board/decode.ts";
import { DRAW, ERASE, LOOK } from "../src/board/wire.ts";
import {
  type BlackboardDeps,
  blackboardAgent,
  CONTROL_EVENT,
  currentSceneId,
} from "../src/harness/agent.ts";
import {
  type ChatMessage,
  type ContentPart,
  createStreamChat,
  type ModelRole,
  modelAccessFrom,
  type StreamChat,
  type StreamPart,
} from "../src/harness/model.ts";
import {
  drawerSeesFrom,
  readModelAliases,
  runtimeAccessFrom,
} from "../src/harness/runtime.ts";

/** Replies by role; a list is used in order, its last reply repeating. */
type Script = { draw: string | string[]; look?: string | string[] };
interface Call {
  role: ModelRole;
  messages: ChatMessage[];
}

/** A script with replies by role, rather than draw replies alone. */
function isScript(script: string | string[] | Script): script is Script {
  return !Array.isArray(script) && Object(script) === script;
}

/** The parts of a message, or none when it is plain text. */
function partsOf(m: ChatMessage | undefined): ContentPart[] {
  const content = m?.content;
  return Array.isArray(content) ? content : [];
}

/** A fake model: each call streams the next reply for its role in awkward chunks (elements split mid-word). */
function fakeModel(
  script: string | string[] | Script,
  calls: Call[] = [],
): StreamChat {
  const s: Script = isScript(script) ? script : { draw: script };
  return async function* (messages, _signal, role = "draw") {
    const replies = [s[role] ?? "<done/>"].flat();
    const reply =
      replies[
        Math.min(
          calls.filter((c) => c.role === role).length,
          replies.length - 1,
        )
      ] ?? "<done/>";
    calls.push({ role, messages });
    for (let i = 0; i < reply.length; i += 7) {
      await Bun.sleep(1);
      yield { kind: "text", text: reply.slice(i, i + 7) } satisfies StreamPart;
    }
    yield { kind: "usage", inputTokens: 100, outputTokens: 20 };
  };
}

async function withAgent(
  streamChat: StreamChat,
  run: (prompt: (text: string) => Promise<AgentEvent[]>) => Promise<void>,
  deps: Partial<BlackboardDeps> = {},
) {
  const agent = createAgentServer(
    blackboardAgent({
      boardHtml: "<p>board</p>",
      debug: false,
      streamChat,
      log: () => {},
      ...deps,
    }),
  );
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const client = new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  });
  const session = await client.createSession();
  await session.connect();
  try {
    const deadline = Date.now() + 3000;
    while (!currentSceneId(session.log) && Date.now() < deadline)
      await Bun.sleep(10);
    await run(async (text) => {
      const before = session.log.length;
      await session.promptAndWait(text);
      return session.log.slice(before);
    });
  } finally {
    session.dispose();
    await server.stop(true);
  }
}

const custom = (events: AgentEvent[], name?: string) =>
  events.filter(
    (e) => e.payload.type === "custom" && (!name || e.payload.name === name),
  );
const dataOf = (e: AgentEvent | undefined) =>
  fields(e?.payload.type === "custom" ? e.payload.data : undefined);
const nameOf = (e: AgentEvent) =>
  e.payload.type === "custom" ? e.payload.name : "";
const chatText = (events: AgentEvent[]) =>
  events
    .flatMap((e) => (e.payload.type === "messageEnd" ? e.payload.content : []))
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("");

const HOUSE = [
  "<!-- plan: walls, roof, label -->",
  '<rect id="house" x="550" y="420" width="500" height="350"/>',
  '<polygon id="house.roof" points="510,420 800,220 1090,420" stroke="red"/>',
  '<text id="t" x="800" y="840" font-size="48" text-anchor="middle">Home</text>',
  "<say>Here you go!</say>",
].join("\n");
/** Board events by name, leaving out the looks' records. */
const names = (events: AgentEvent[]) =>
  custom(events)
    .map((e) => nameOf(e))
    .filter((n) => n !== LOOK);
const textOf = (m: ChatMessage | undefined) => {
  const content = m?.content;
  return Array.isArray(content)
    ? content.map((p) => (p.type === "text" ? p.text : "")).join("")
    : (content ?? "");
};

test("each element becomes a draw event as it arrives; say goes to chat", async () => {
  await withAgent(fakeModel(HOUSE), async (prompt) => {
    const events = await prompt("draw a house");
    const draws = custom(events, DRAW);
    expect(draws.map((e) => dataOf(e).id)).toEqual([
      "house",
      "house.roof",
      "t",
    ]);
    expect(dataOf(draws[0]).bbox).toEqual([550, 420, 1050, 770]);
    expect(dataOf(draws[1]).line).toBe(
      '<polygon id="house.roof" points="510,420 800,220 1090,420" stroke="red"/>',
    );
    expect(chatText(events)).toBe("Here you go!");
    // Draw and look: both calls' tokens count.
    const end = events.find((e) => e.payload.type === "turnEnd")?.payload;
    expect(end?.type === "turnEnd" ? end.usage : undefined).toEqual({
      inputTokens: 200,
      outputTokens: 40,
    });
  });
});

test("the model sees earlier requests and the board as SVG; edits redraw or erase by id", async () => {
  const calls: Call[] = [];
  const edit =
    '<polygon id="house.roof" points="510,420 800,220 1090,420" stroke="blue"/>\n<erase id="house"/>';
  await withAgent(fakeModel([HOUSE, edit], calls), async (prompt) => {
    await prompt("draw a house");
    const events = await prompt("blue roof, then lose the house");
    expect(names(events)).toEqual([DRAW, ERASE]);
    expect(dataOf(custom(events, ERASE)[0]).ids).toEqual([
      "house",
      "house.roof",
    ]);
  });
  const second = calls.filter((c) => c.role === "draw")[1]?.messages ?? [];
  expect(second[0]?.role).toBe("system");
  // Earlier replies come as what they changed, never as lines to copy.
  expect(second).toHaveLength(2);
  const last = textOf(second.at(-1));
  expect(last).toContain(
    '- "draw a house" -> drew #house #t · said: Here you go!',
  );
  expect(last).toContain(
    'The board now (SVG, drawing order; it is already drawn):\n<rect id="house" x="550"',
  );
  expect(last).toContain('<polygon id="house.roof"');
  expect(last).toEndWith("Request: blue roof, then lose the house");
});

test("then it looks: a picture of the board, the plan; a fix is checked before and after", async () => {
  const calls: Call[] = [];
  const fix =
    '<!-- look: no windows -->\n<rect id="house.windowl" x="605" y="480" width="110" height="95"/>\n<rect id="house.windowr" x="885" y="480" width="110" height="95"/>';
  await withAgent(
    fakeModel(
      { draw: HOUSE, look: [fix, "<!-- check: windows added -->\n<done/>"] },
      calls,
    ),
    async (prompt) => {
      const events = await prompt("draw a house with two windows");
      // Each look and check leaves a record: what it saw and how many changes it made.
      expect(custom(events, LOOK).map((e) => dataOf(e))).toEqual([
        {
          round: 1,
          measured: [],
          kind: "look",
          critique: "no windows",
          fixes: 2,
        },
        {
          round: 1,
          measured: [],
          kind: "check",
          critique: "windows added",
          fixes: 0,
        },
      ]);
      expect(custom(events, DRAW).map((e) => dataOf(e).id)).toEqual([
        "house",
        "house.roof",
        "t",
        "house.windowl",
        "house.windowr",
      ]);
      // The chat reply goes out before the look's fixes.
      const sayAt = events.findIndex((e) => e.payload.type === "messageEnd");
      const fixAt = events.findIndex(
        (e) => e.payload.type === "custom" && dataOf(e).id === "house.windowl",
      );
      expect(sayAt).toBeLessThan(fixAt);
    },
  );
  expect(calls.map((c) => c.role)).toEqual(["draw", "look", "look"]);
  const look = calls[1]?.messages ?? [];
  expect(textOf(look[0])).toContain("NOW YOU ARE LOOKING");
  const parts = partsOf(look[1]);
  expect(textOf(look[1])).toContain(
    "Request: draw a house with two windows\nPlan written while drawing: walls, roof, label",
  );
  const image = parts.find((p) => p.type === "image_url");
  expect(
    image?.type === "image_url" &&
      image.image_url.url.startsWith("data:image/png;base64,iVBORw0KGgo"),
  ).toBe(true);
  // The check sees what the look saw and changed, and two pictures: before and after.
  const check = calls[2]?.messages[1];
  expect(textOf(check)).toContain(
    "You looked at the board and saw: no windows\nYou changed: drew #house.windowl · drew #house.windowr",
  );
  expect(partsOf(check).filter((p) => p.type === "image_url")).toHaveLength(2);
});

test("a check that finds the fix worse undoes it: the board is put back", async () => {
  const calls: Call[] = [];
  const worse =
    '<!-- look: roof too low -->\n<polygon id="house.roof" points="510,420 800,380 1090,420" stroke="red"/>\n<circle id="house.blob" cx="800" cy="300" r="40"/>\n<erase id="t"/>';
  await withAgent(
    fakeModel(
      {
        draw: HOUSE,
        look: [worse, "<!-- check: the roof is flat now -->\n<undo/>"],
      },
      calls,
    ),
    async (prompt) => {
      const events = await prompt("draw a house");
      const after = custom(events)
        .filter((e) => nameOf(e) !== LOOK)
        .slice(-3);
      // Undo: erase what the fix added, redraw what it changed or erased, as fixes.
      expect(
        after.map((e) => [
          nameOf(e),
          dataOf(e).ids ?? dataOf(e).id,
          dataOf(e).fix,
        ]),
      ).toEqual([
        [ERASE, ["house.blob"], true],
        [DRAW, "house.roof", true],
        [DRAW, "t", true],
      ]);
      expect(dataOf(after[1]).line).toBe(
        '<polygon id="house.roof" points="510,420 800,220 1090,420" stroke="red"/>',
      );
      expect(dataOf(custom(events, LOOK)[1])).toMatchObject({
        kind: "check",
        undone: true,
        critique: "the roof is flat now",
        fixes: 3,
      });
    },
    { looks: 3 },
  );
  // After an undo it stops: no second look.
  expect(calls.map((c) => c.role)).toEqual(["draw", "look", "look"]);
});

test("an older look's <better> notes draw nothing and aren't passed on", async () => {
  const calls: Call[] = [];
  const look =
    "<!-- look: fine -->\n<done/>\n<better>shade the roof (H3)</better>";
  await withAgent(
    fakeModel(
      { draw: [HOUSE, '<path id="path" d="M 800 770 L 800 880"/>'], look },
      calls,
    ),
    async (prompt) => {
      const first = await prompt("draw a house");
      expect(custom(first, DRAW)).toHaveLength(3);
      await prompt("make it better");
    },
  );
  expect(textOf(calls[2]?.messages[1])).not.toContain("shade the roof");
});

test("a drawing model that can see is shown the board, and does the looking itself", async () => {
  const calls: Call[] = [];
  await withAgent(
    fakeModel(
      {
        draw: [
          '<circle id="c" cx="800" cy="450" r="120"/>',
          "<!-- look: fine -->\n<done/>",
          '<circle id="d" cx="300" cy="450" r="60"/>',
        ],
      },
      calls,
    ),
    async (prompt) => {
      await prompt("a circle");
      await prompt("another one");
    },
    { drawerSees: () => ({ now: true, fresh: Promise.resolve(true) }) },
  );
  expect(calls.map((c) => c.role)).toEqual(["draw", "draw", "draw", "draw"]);
  // An empty board isn't shown; a board with something on it is.
  expect(calls[0]?.messages[1]?.content).toBeString();
  expect(
    partsOf(calls[2]?.messages[1]).some((p) => p.type === "image_url"),
  ).toBe(true);
  expect(textOf(calls[1]?.messages[0])).toContain("NOW YOU ARE LOOKING");
});

test("pic://info/v3: whether the drawing model can see", async () => {
  const info = {
    config: {
      models: {
        default: {
          type: "llm",
          available: true,
          id: "anthropic/claude-haiku-5.5",
          capabilities: ["vision", "tool_use"],
        },
        vision: { type: "llm", available: false, capabilities: [] },
      },
    },
  };
  let headers: Headers | undefined;
  const aliases = await readModelAliases(
    { mcpUrl: "http://rt/mcp", bearer: "t" },
    new AbortController().signal,
    async (_url, init) => {
      headers = new Headers(init.headers);
      return Response.json({
        jsonrpc: "2.0",
        id: parseJsonObjectText(String(init.body))?.id,
        result: {
          contents: [
            {
              uri: "pic://info/v3",
              text: JSON.stringify({
                schemaVersion: 3,
                runtimeVersion: "2026-12-11",
                session: { id: "run-1" },
                capabilities: {},
                storage: { enabled: false },
                requestable: {},
                grants: { connectors: [], memory: { tier: "none" } },
                models: info.config.models,
              }),
            },
          ],
        },
      });
    },
  );
  expect(aliases.default).toEqual({
    id: "anthropic/claude-haiku-5.5",
    available: true,
    capabilities: ["vision", "tool_use"],
  });
  expect(aliases.vision?.available).toBe(false);
  expect(headers?.get("mcp-method")).toBe("resources/read");
  expect(
    runtimeAccessFrom({ RT_URL: "http://rt/", AGRT_AUTH_TOKEN: "t" }),
  ).toEqual({ mcpUrl: "http://rt/mcp", bearer: "t" });
  // No runtime: the fallback, at once.
  expect(
    drawerSeesFrom(undefined, true)(new AbortController().signal).now,
  ).toBe(true);
  // With a runtime: the drawing goes on the last answer at once; the look gets this turn's.
  const seen = drawerSeesFrom(
    { mcpUrl: "http://127.0.0.1:9/mcp", bearer: "t" },
    false,
    () => {},
  )(new AbortController().signal);
  expect(seen.now).toBe(false);
  expect(await seen.fresh).toBe(false);
});

test("the looker is told what the board measured: crossed writing, overlaps, the edge", async () => {
  const calls: Call[] = [];
  const messy =
    '<rect id="house" x="550" y="420" width="500" height="350"/>\n<text id="t" x="500" y="600" font-size="48">Home</text>\n<circle id="sun" cx="1580" cy="100" r="80"/>';
  await withAgent(fakeModel({ draw: messy }, calls), async (prompt) => {
    await prompt("a house and a sun");
  });
  const told = textOf(calls[1]?.messages[1]);
  expect(told).toContain(
    "Measured on the board (some may be meant):\n- #sun runs off the right edge\n- writing #t is crossed by #house",
  );
});

test("looking is bounded, skipped when nothing was drawn, and a failed look keeps the drawing", async () => {
  const calls: Call[] = [];
  const nudge = '<circle id="c" cx="800" cy="450" r="120"/>';
  const bigger = '<circle id="c" cx="800" cy="450" r="130"/>';
  // Each look "fixes" the circle, each check tries to draw (ignored) and keeps it: two rounds, then stop.
  await withAgent(
    fakeModel(
      { draw: [nudge, "<say>Hi!</say>"], look: [bigger, nudge, nudge, bigger] },
      calls,
    ),
    async (prompt) => {
      expect(names(await prompt("a circle"))).toEqual([DRAW, DRAW, DRAW]);
      expect(names(await prompt("say hi"))).toEqual([]);
    },
    { looks: 2 },
  );
  expect(calls.map((c) => c.role)).toEqual([
    "draw",
    "look",
    "look",
    "look",
    "look",
    "draw",
  ]);

  const failingLook: StreamChat = async function* (_m, _s, role) {
    if (role === "look") throw new Error("the model service answered HTTP 400");
    yield { kind: "text", text: '<circle id="c" cx="800" cy="450" r="120"/>' };
  };
  await withAgent(failingLook, async (prompt) => {
    const events = await prompt("a circle");
    expect(names(events)).toEqual([DRAW]);
    expect(dataOf(custom(events, LOOK)[0])).toMatchObject({
      fixes: 0,
      error: "the model service answered HTTP 400",
    });
    expect(chatText(events)).toBe("");
  });

  const never: Call[] = [];
  await withAgent(
    fakeModel(nudge, never),
    async (prompt) => {
      await prompt("a circle");
    },
    { looks: 0 },
  );
  expect(never.map((c) => c.role)).toEqual(["draw"]);
});

test("a model failure keeps what was drawn and says why", async () => {
  const failing: StreamChat = async function* (_m, _s, role) {
    expect(role).toBe("draw");
    yield {
      kind: "text",
      text: '<circle id="c" cx="1" cy="1" r="2"/>\n<rect id="d" x="1"',
    };
    throw new Error("the model service answered HTTP 500");
  };
  await withAgent(failing, async (prompt) => {
    const events = await prompt("draw");
    expect(custom(events, DRAW)).toHaveLength(1);
    expect(chatText(events)).toContain("HTTP 500");
  });
});

test("the stream client reads OpenRouter-style SSE and names the role's model", async () => {
  const sse = [
    ": OPENROUTER PROCESSING",
    `data: ${JSON.stringify({ choices: [{ delta: { content: "<circle " } }] })}`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: 'r="2"/>' } }] })}`,
    `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 9, completion_tokens: 4 } })}`,
    "data: [DONE]",
    "",
  ].join("\n\n");
  const bodies: JsonValue[] = [];
  const chat = createStreamChat(
    {
      completionsUrl: "http://x/chat/completions",
      bearer: "secret",
      models: { draw: "default", look: "vision" },
      via: "broker",
    },
    {
      maxTokens: 50,
      fetcher: async (_url, init) => {
        bodies.push(JSON.parse(String(init.body)));
        // Split the body at odd places, as a network would.
        const bytes = new TextEncoder().encode(sse);
        const stream = new ReadableStream({
          start(c) {
            for (let i = 0; i < bytes.length; i += 13)
              c.enqueue(bytes.slice(i, i + 13));
            c.close();
          },
        });
        return new Response(stream, { status: 200 });
      },
    },
  );
  const parts: StreamPart[] = [];
  for await (const p of chat(
    [{ role: "user", content: "hi" }],
    new AbortController().signal,
  ))
    parts.push(p);
  for await (const _ of chat(
    [{ role: "user", content: [{ type: "text", text: "look" }] }],
    new AbortController().signal,
    "look",
  ));
  expect(parts.map((p) => (p.kind === "text" ? p.text : "")).join("")).toBe(
    '<circle r="2"/>',
  );
  expect(parts.at(-1)).toEqual({
    kind: "usage",
    inputTokens: 9,
    outputTokens: 4,
  });
  expect(bodies[0]).toMatchObject({
    model: "default",
    stream: true,
    max_tokens: 50,
  });
  expect(bodies[1]).toMatchObject({
    model: "vision",
    messages: [{ role: "user", content: [{ type: "text", text: "look" }] }],
  });
});

test("model access: aliases through the broker, model ids directly", () => {
  expect(
    modelAccessFrom({ TOKENS_URL: "http://broker/v1/", AGRT_AUTH_TOKEN: "t" }),
  ).toMatchObject({
    completionsUrl: "http://broker/v1/chat/completions",
    models: { draw: "default", look: "vision" },
  });
  expect(
    modelAccessFrom({ OPENROUTER_API_KEY: "k", LOOK_MODEL: "google/x" })
      ?.models,
  ).toEqual({ draw: "deepseek/deepseek-v4-flash", look: "google/x" });
  expect(modelAccessFrom({})).toBeUndefined();
});

test("instant commands skip the model", async () => {
  const calls: Call[] = [];
  await withAgent(fakeModel('<circle r="2"/>', calls), async (prompt) => {
    const events = await prompt("text faster, shapes slower");
    expect(dataOf(custom(events, CONTROL_EVENT)[0])).toEqual({
      controls: [
        { action: "speed", scope: "text", factor: FASTER },
        { action: "speed", scope: "shapes", factor: SLOWER },
      ],
    });
    expect(chatText(events)).toBe("Text faster. Shapes slower.");
  });
  expect(calls).toHaveLength(0);
});

test("controls go out at once; an opening clear is immediate, a later one in order", async () => {
  await withAgent(
    fakeModel(
      '<clear/>\n<speed value="slower"/>\n<circle id="c" cx="9" cy="9" r="5"/>\n<clear/>',
    ),
    async (prompt) => {
      const events = await prompt("wipe it and slow down, then a circle");
      expect(names(events)).toEqual([
        CONTROL_EVENT,
        CONTROL_EVENT,
        DRAW,
        "board.ops",
      ]);
      expect(dataOf(custom(events)[0])).toEqual({
        controls: [{ action: "clear" }],
      });
    },
  );
});

test("the model's view of the board honours an instant clear", async () => {
  const calls: Call[] = [];
  await withAgent(
    fakeModel('<circle id="c" cx="9" cy="9" r="5"/>', calls),
    async (prompt) => {
      await prompt("draw a circle");
      await prompt("clear");
      await prompt("draw a square");
    },
  );
  expect(
    textOf(calls.filter((c) => c.role === "draw")[1]?.messages.at(-1)),
  ).toContain("\nThe board is empty.\n");
});

test("a look on an edit sees the board from before the request too", async () => {
  const calls: Call[] = [];
  await withAgent(
    fakeModel(
      {
        draw: [
          '<circle id="c" cx="400" cy="450" r="100"/>',
          '<circle id="c" cx="1200" cy="450" r="100"/>',
        ],
        look: "<!-- look: fine -->\n<done/>",
      },
      calls,
    ),
    async (prompt) => {
      await prompt("a circle");
      await prompt("move it to the other side");
    },
  );
  const images = (i: number) =>
    partsOf(calls[i]?.messages[1]).filter((p) => p.type === "image_url").length;
  expect(calls.map((c) => c.role)).toEqual(["draw", "look", "draw", "look"]);
  // An empty board before: one picture. An edit: before and now.
  expect(images(1)).toBe(1);
  expect(images(3)).toBe(2);
  expect(textOf(calls[3]?.messages[1])).toContain("BEFORE this request");
  // And it is told what the request did, in plain terms.
  expect(textOf(calls[3]?.messages[1])).toContain(
    "- c: moved right 800 (was x 300-500, y 350-550, now x 1100-1300, y 350-550)",
  );
});

test("a model that must reason is asked again with light reasoning, and remembered", async () => {
  const bodies: JsonValue[] = [];
  const ok = `data: ${JSON.stringify({ choices: [{ delta: { content: "<done/>" } }] })}\n\ndata: [DONE]\n\n`;
  const chat = createStreamChat(
    {
      completionsUrl: "http://x/chat/completions",
      bearer: "t",
      models: { draw: "default", look: "vision" },
      via: "broker",
    },
    {
      maxTokens: 50,
      fetcher: async (_url, init) => {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (body.reasoning?.enabled === false)
          return Response.json(
            {
              error: {
                message:
                  "Reasoning is mandatory for this endpoint and cannot be disabled.",
              },
            },
            { status: 400 },
          );
        return new Response(ok, { status: 200 });
      },
    },
  );
  for (let i = 0; i < 2; i++)
    for await (const _ of chat(
      [{ role: "user", content: "hi" }],
      new AbortController().signal,
    ));
  expect(bodies.map((b) => fields(b).reasoning)).toEqual([
    { enabled: false },
    { effort: "low" },
    { effort: "low" },
  ]);
});

test("a drawing pass that writes nothing says so", async () => {
  await withAgent(fakeModel({ draw: "" }), async (prompt) => {
    const events = await prompt("draw the Mona Lisa");
    const said = events
      .flatMap((e) =>
        e.payload.type === "messageEnd" ? e.payload.content : [],
      )
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("");
    expect(said).toContain("wrote nothing");
  });
});
