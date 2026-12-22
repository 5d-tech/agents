// Stand-ins for what the platform gives a harness: the model broker
// (TOKENS_URL) and the runtime (RT_URL). The fake model answers in canned
// lines, but with real tool calls, so the scene moves the way it would with a
// model.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import {
  type JsonObject,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";

/** One chat message the broker received, reduced to its role and text. */
export type Msg = { role: string; text: string };

/** One request to the broker: the system prompt, every message, and how
 * many images it carried. */
export type BrokerCall = {
  system: string;
  messages: Msg[];
  images: number;
  /** The names of the tools the model was given. */
  tools: string[];
};

/** One streamed tool call, in the OpenAI chat-completions format. */
type ToolCallDelta = {
  index: number;
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

/** What the canned model says in one reply: text, tool calls, or both. */
type Delta = { content?: string; tool_calls?: ToolCallDelta[] };

/** The text of a chat message's content: a string, or the text of its parts. */
export function textOf(content: JsonValue | undefined): string {
  const text = readString(content);
  if (text !== undefined) return text;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (isRecord(part) ? (readString(part.text) ?? "") : ""))
    .join("");
}

/** The messages of a chat-completions request body; anything malformed is dropped. */
function parseMessages(body: JsonValue | undefined): Msg[] {
  if (!isRecord(body) || !Array.isArray(body.messages)) return [];
  return body.messages
    .filter(isRecord)
    .map((m) => ({ role: readString(m.role) ?? "", text: textOf(m.content) }));
}

/** One server-sent-events chunk of a streamed completion. */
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

/** How many characters of tool arguments go in each chunk, as a provider
 * streams them. Small, so a tool call arrives in pieces. */
const ARG_CHUNK = 48;

/** A whole streamed reply: the text, then each tool call's arguments in
 * pieces, then the finish reason and usage. */
function sse(delta: Delta, finish: string): Response {
  const usage = {
    prompt_tokens: 100,
    completion_tokens: 10,
    total_tokens: 110,
  };
  const parts = [
    chunk(
      delta.content === undefined
        ? { role: "assistant" }
        : { role: "assistant", content: delta.content },
      null,
    ),
  ];
  for (const t of delta.tool_calls ?? []) {
    const args = t.function.arguments;
    parts.push(
      chunk(
        {
          tool_calls: [
            { ...t, function: { name: t.function.name, arguments: "" } },
          ],
        },
        null,
      ),
    );
    for (let i = 0; i < args.length; i += ARG_CHUNK)
      parts.push(
        chunk(
          {
            tool_calls: [
              {
                index: t.index,
                function: { arguments: args.slice(i, i + ARG_CHUNK) },
              },
            ],
          },
          null,
        ),
      );
  }
  return new Response(
    `${parts.join("")}${chunk({}, finish, usage)}data: [DONE]\n\n`,
    {
      headers: { "content-type": "text/event-stream" },
    },
  );
}

let callN = 0;
/** A tool call with a fresh id. */
const toolCall = (name: string, args: JsonObject): ToolCallDelta => ({
  index: 0,
  id: `call_${++callN}`,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
/** A reply that is only text. */
const say = (text: string) => sse({ content: text }, "stop");
/** A reply that is only a tool call. */
const call = (name: string, args: JsonObject) =>
  sse({ tool_calls: [toolCall(name, args)] }, "tool_calls");
/** A brief for the canned model's `make` calls. */
export function brief(id: string, title: string): JsonObject {
  return {
    id,
    title,
    idea: `${title}, as a thing to look at`,
    on_screen: ["the thing itself"],
    feel: "calm",
    interaction: "watch only",
    checklist: ["the thing is in the middle"],
  };
}

/** A creation's file, as the fake maker writes it: a word on the stage.
 * `tag` marks the version. */
export const creationFile = (tag: string) =>
  `Bob.creation((kit, THREE) => {\n  // ${tag}\n  for (let i = 0; i < 3; i++) kit.text.dom("${tag}", { y: 0.3 + i * 0.15 });\n  return {};\n});`;

/** The fake maker: what it writes for one round, read from the request. A
 * brief whose title says "fetch" gets a file the harness refuses first; a
 * look round passes. */
function maker(messages: Msg[]): Response {
  const last = messages.findLast((m) => m.role === "user")?.text ?? "";
  const fenced = (tag: string) => say(`\`\`\`js\n${creationFile(tag)}\n\`\`\``);
  if (last.includes("answer exactly PASS")) return say("PASS");
  if (last.includes("didn't pass the harness's checks"))
    return fenced("cleaned");
  if (last.includes("It found problems"))
    return fenced(
      `fixed ${messages.filter((m) => m.role === "assistant").length}`,
    );
  if (last.includes("The change the person asked for"))
    return fenced("revised");
  if (last.includes("# Make:") && /fetch/i.test(last))
    return say(
      "```js\nBob.creation((kit) => { fetch('/x'); return {}; });\n```",
    );
  return fenced("first");
}

/** The canned model: what it does with the conversation so far. It reads the
 * note (direct.ts `note`) the way the real model should. */
function respond(messages: Msg[]): Response {
  // The note is added after everything else on each request; read past it.
  const isNote = (m: Msg) => m.text.includes("<bob_stage>");
  const note = messages.findLast(isNote)?.text ?? "";
  const real = messages.filter((m) => !isNote(m));
  const last = real.at(-1);
  if (last?.role === "tool") {
    if (last.text.includes("say nothing more")) return say("");
    if (last.text.includes("being checked")) return say("Give me a minute.");
    if (last.text.includes("chat is back")) return say("Back to the chat.");
    return say("Done.");
  }
  const said = real.findLast((m) => m.role === "user")?.text ?? "";
  // A first aside during the welcome (onboarding/aside.ts): a question, or
  // a quick reply to anything else.
  const system = messages.find((m) => m.role === "system")?.text ?? "";
  if (system.includes("reply with exactly the word QUESTION"))
    return say(
      said.includes("?") ? "QUESTION" : "Ha, right. Let's keep going.",
    );
  // What to call them (onboarding/name.ts): "I'm X" is a name.
  if (system.includes('{"kind": "name"')) {
    const name = said.match(/\bI'm (\w+)/i)?.[1];
    return say(
      JSON.stringify(
        name
          ? { kind: "name", name, reply: `Nice to meet you, ${name}!` }
          : said.includes("?")
            ? { kind: "question", name: "", reply: "I'll get to that soon." }
            : { kind: "other", name: "", reply: "No worries!" },
      ),
    );
  }
  // After Welcome's tour, its moments to play again (onboarding/play/).
  const again = said.match(/let's play (hockey|globe|beat)\b/i);
  if (again?.[1]) return call("play", { moment: again[1].toLowerCase() });
  if (/take me back to the chat/i.test(said))
    return call("play", { moment: "chat" });
  if (note.includes("The scene isn't running"))
    return /make|show|play/i.test(said)
      ? say("I can make that once you allow the scene. Meanwhile, in words:")
      : say("Here's a plain answer, in chat.");
  const example = said.match(/show me the (pendulum|battleship)/i);
  if (example?.[1] && note.includes("show_example"))
    return call("show_example", { key: example[1].toLowerCase() });
  if (/On stage|Being made/.test(note) && /skip|stop|enough/i.test(said))
    return call("stop", {});
  const made = said.match(/make me (?:a |an )?(.+)/i);
  if (made?.[1]) {
    const title = made[1].trim();
    return call("make", brief(title.replace(/\W+/g, "-").toLowerCase(), title));
  }
  const change = said.match(/change it: (.+)/i);
  if (change?.[1]) {
    const id = note.match(/On stage: "[^"]*" \(([^)]+)\)/)?.[1] ?? "?";
    return call("revise", { id, change: change[1] });
  }
  if (/how do you work|how does (this|it) work/i.test(said))
    return say(
      "I'm an agent: a model, some instructions, and a scene I can draw on.",
    );
  return say(
    "Good question. (This is a canned model; a real model answers here.)",
  );
}

/** The names of the tools in a chat-completions request. */
function toolNames(json: JsonValue | undefined): string[] {
  if (!isRecord(json) || !Array.isArray(json.tools)) return [];
  return json.tools.flatMap((t) => {
    const name =
      isRecord(t) && isRecord(t.function) ? readString(t.function.name) : "";
    return name ? [name] : [];
  });
}

/** The fake model broker. Records each request in `calls`; `delayMs` makes
 * the canned model take a moment, like a real one. */
export function startBroker(calls: BrokerCall[] = [], delayMs = 0) {
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = await request.text();
      const json = parseJsonText(body);
      const messages = parseMessages(json);
      calls.push({
        system: messages.find((m) => m.role === "system")?.text ?? "",
        messages,
        images: body.split('"type":"image_url"').length - 1,
        tools: toolNames(json),
      });
      if (delayMs) await Bun.sleep(delayMs);
      return messages[0]?.text.includes("You make creations for Bob")
        ? maker(messages)
        : respond(messages);
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  };
}

/** The fake runtime: just enough MCP to describe one model and no tools. */
export function startRuntime(token: string) {
  const model = {
    type: "llm",
    available: true,
    id: "test/default",
    capabilities: ["tool_use"],
    contextWindow: 128000,
    maxTokens: 8192,
  };
  const maker = {
    ...model,
    id: "test/maker",
    capabilities: ["vision"],
    maxTokens: 32000,
  };
  const rtInfo = {
    schemaVersion: 3,
    runtimeVersion: "2026-12-11",
    session: { id: "run-1" },
    capabilities: {},
    storage: { enabled: false },
    requestable: {},
    grants: { connectors: [], memory: { tier: "none" } },
    models: { default: model, maker },
  };
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      if (request.headers.get("authorization") !== `Bearer ${token}`)
        return new Response(null, { status: 401 });
      const body = parseJsonText(await request.text());
      const id = isRecord(body)
        ? (readString(body.id) ?? readNumber(body.id) ?? null)
        : null;
      const method = isRecord(body) ? readString(body.method) : undefined;
      /** A JSON-RPC result for this request. */
      const reply = (result: JsonObject) =>
        Response.json({ jsonrpc: "2.0", id, result });
      switch (method) {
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
                text: JSON.stringify(rtInfo),
              },
            ],
          });
        case "resources/list":
          return reply({ resultType: "complete", resources: [] });
        case "tools/list":
          return reply({ resultType: "complete", tools: [] });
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
  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  };
}

/** The built harness (dist/agent.js) as a real process, against a fake
 * broker and runtime. Resolves once it answers. */
export async function startHarness(root: string, calls: BrokerCall[]) {
  const token = "test-token";
  const broker = startBroker(calls);
  const runtime = startRuntime(token);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proc = Bun.spawn(["bun", `${root}/dist/agent.js`], {
    cwd: root,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      TOKENS_URL: broker.url,
      RT_URL: runtime.url,
      AGRT_AUTH_TOKEN: token,
      WORKSPACE_ROOT: root,
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const stop = () => {
    proc.kill();
    broker.stop();
    runtime.stop();
  };
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${baseUrl}/agentrpc.v1`)).status < 500)
        return { baseUrl, stop };
    } catch {}
    await Bun.sleep(100);
  }
  stop();
  throw new Error("the harness did not start");
}
