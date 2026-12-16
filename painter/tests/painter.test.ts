// Painter over real HTTP, on a fake model broker and a fake agrt runtime:
// the model's `generate_image` call reaches the broker's image routes for the
// `art` alias, with the alias's request schema as the tool's parameters, and
// the picture comes back to the person as a session file. An upload is sent
// to the edit route as a data URL. Without an image model there is no tool.

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import {
  AgentClient,
  type JsonObject,
  type JsonValue,
  MemoryFileStore,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { createPainter } from "../src/painter.ts";

const servers: Bun.Server<undefined>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

const DIALECT = "https://json-schema.org/draft/2020-12/schema";
/** The first bytes of a PNG: the picture the fake image model makes. */
const PICTURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
/** The person's upload. */
const UPLOAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/** The fields of an aspect model's request schema, as Agency serves them. */
const FIELDS: JsonObject = {
  model: { const: "art" },
  prompt: { type: "string", minLength: 1, maxLength: 32000 },
  n: { type: "integer", minimum: 1, maximum: 4, default: 1 },
  size: {
    default: "auto",
    anyOf: [
      { enum: ["auto", "1024x1024", "1360x768", "768x1360"] },
      { type: "string", pattern: "^[1-9][0-9]{0,4}x[1-9][0-9]{0,4}$" },
    ],
  },
  output_format: { enum: ["jpeg", "png"], default: "jpeg" },
  response_format: { const: "b64_json", default: "b64_json" },
};

const GENERATIONS: JsonObject = {
  $schema: DIALECT,
  type: "object",
  required: ["model", "prompt"],
  additionalProperties: false,
  properties: FIELDS,
};

const EDITS: JsonObject = {
  ...GENERATIONS,
  required: ["model", "prompt", "images"],
  properties: {
    ...FIELDS,
    images: {
      type: "array",
      minItems: 1,
      maxItems: 8,
      items: {
        type: "object",
        required: ["image_url"],
        additionalProperties: false,
        properties: {
          image_url: {
            type: "string",
            pattern: "^data:image/(png|jpeg|webp);base64,",
          },
        },
      },
    },
  },
};

/** rt://info with a text alias and, when `art` is true, an image alias that can edit. */
function runtimeInfo(art: boolean): JsonObject {
  const models: JsonObject = {
    default: { type: "llm", id: "test/model", capabilities: ["tool_use"] },
  };
  if (art) {
    models.art = {
      type: "image",
      id: "flux-3.1-fast",
      capabilities: ["edit"],
      requestSchemas: {
        "images/generations": GENERATIONS,
        "images/edits": EDITS,
      },
    };
  }
  return {
    schemaVersion: 3,
    runtimeVersion: "2026-12-11",
    session: { id: "run-1" },
    capabilities: {},
    storage: { enabled: false },
    requestable: {},
    grants: { connectors: [], memory: { tier: "none" } },
    models,
  };
}

/** A fake agrt runtime that serves rt://info and has no tools. */
function fakeRuntime(art: boolean) {
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = parseJsonText(await request.text());
      const rpc = Value.Check(RpcRequest, body) ? body : undefined;
      const id = rpc?.id ?? null;
      const method = rpc?.method;
      const result: JsonObject =
        method === "resources/read"
          ? {
              contents: [
                {
                  uri: "pic://info/v3",
                  text: JSON.stringify(runtimeInfo(art)),
                },
              ],
            }
          : method === "tools/list"
            ? { tools: [] }
            : {};
      return Response.json({ jsonrpc: "2.0", id, result });
    },
  });
  servers.push(server);
  return `http://localhost:${server.port}`;
}

/** A JSON-RPC request to the runtime, as far as the fake reads it. */
const RpcRequest = Type.Object({
  id: Type.Optional(Type.Union([Type.String(), Type.Number()])),
  method: Type.String(),
});

/** The parts of a chat request the fake broker and the tests read. */
const ChatRequest = Type.Object({
  messages: Type.Optional(Type.Array(Type.Object({ role: Type.String() }))),
  tools: Type.Optional(
    Type.Array(Type.Object({ function: Type.Object({ name: Type.String() }) })),
  ),
});

/** One request the fake broker got. */
type BrokerCall = {
  path: string;
  body: JsonValue | undefined;
  key: string | null;
};

/**
 * A fake model broker. A chat request with no tool result yet calls
 * `generate_image` with `call`; one with a result answers "Done." The image
 * routes answer with one PNG.
 */
function fakeBroker(call: JsonObject) {
  const calls: BrokerCall[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const body = parseJsonText(await request.text());
      calls.push({ path, body, key: request.headers.get("idempotency-key") });
      if (
        path.endsWith("/images/generations") ||
        path.endsWith("/images/edits")
      ) {
        return Response.json({
          created: 1,
          data: [{ b64_json: Buffer.from(PICTURE).toString("base64") }],
          size: "1360x768",
          output_format: "png",
        });
      }
      const chat = Value.Check(ChatRequest, body) ? body : {};
      const answered = (chat.messages ?? []).some((m) => m.role === "tool");
      const delta: JsonObject = answered
        ? { role: "assistant", content: "Done." }
        : {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call-1",
                type: "function",
                function: {
                  name: "generate_image",
                  arguments: JSON.stringify(call),
                },
              },
            ],
          };
      const chunk = (choice: JsonObject) =>
        `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "fake", choices: [choice], usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } })}\n\n`;
      return new Response(
        chunk({ index: 0, delta, finish_reason: null }) +
          chunk({
            index: 0,
            delta: {},
            finish_reason: answered ? "stop" : "tool_calls",
          }) +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  servers.push(server);
  return { url: `http://localhost:${server.port}`, calls };
}

/** Starts Painter on the fakes and opens a session. */
async function openPainter(options: { art: boolean; call: JsonObject }) {
  const broker = fakeBroker(options.call);
  const env = {
    TOKENS_URL: `${broker.url}/v1/`,
    AGRT_AUTH_TOKEN: "tok-0123456789abcdef",
    RT_URL: fakeRuntime(options.art),
  };
  const agent = createPainter({
    runtime: await connectPiRuntime(env),
    systemPrompt: "You are Painter.",
    cwd: mkdtempSync(join(tmpdir(), "painter-cwd-")),
    agentDir: mkdtempSync(join(tmpdir(), "painter-agent-")),
    files: { store: new MemoryFileStore() },
    env,
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch, idleTimeout: 60 });
  servers.push(server);
  const session = await new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  }).createSession();
  return { broker, session };
}

/** The tool names of the first chat request. */
function toolNames(calls: BrokerCall[]): string[] {
  const body = calls.find((c) => c.path.endsWith("/chat/completions"))?.body;
  const chat = Value.Check(ChatRequest, body) ? body : {};
  return (chat.tools ?? []).map((tool) => tool.function.name);
}

test("a description becomes a picture: the art alias is called and the picture is a session file", async () => {
  const { broker, session } = await openPainter({
    art: true,
    call: { prompt: "A red fox in fresh snow, watercolor", size: "1360x768" },
  });
  const outcome = await session.promptAndWait("paint a fox in the snow, wide");
  expect(outcome.text).toBe("Done.");
  expect(toolNames(broker.calls)).toContain("generate_image");

  const image = broker.calls.find((c) =>
    c.path.endsWith("/images/generations"),
  );
  expect(image?.body).toMatchObject({
    model: "art",
    prompt: "A red fox in fresh snow, watercolor",
    size: "1360x768",
  });
  // The tool leaves `response_format` out: b64_json is its default.
  expect(image?.body).not.toHaveProperty("response_format");
  expect(image?.key).toBeTruthy();

  const files = await session.listFiles();
  const made = files.files.filter((file) => file.path.startsWith("images/"));
  expect(made).toHaveLength(1);
  const path = made[0]?.path ?? "";
  const bytes = new Uint8Array(
    await (await session.readFile(path)).arrayBuffer(),
  );
  expect([...bytes]).toEqual([...PICTURE]);
  await session.close();
}, 30_000);

test("an upload is changed on the edit route, sent as a data URL", async () => {
  const { broker, session } = await openPainter({
    art: true,
    call: {
      prompt: "Make the sky pink, keep the cat",
      images: ["files:uploads/cat.png"],
    },
  });
  await session.uploadFile(new Blob([UPLOAD], { type: "image/png" }), {
    name: "cat.png",
  });
  const outcome = await session.promptAndWait("make the sky pink");
  expect(outcome.text).toBe("Done.");
  const edit = broker.calls.find((c) => c.path.endsWith("/images/edits"));
  expect(edit?.body).toMatchObject({
    model: "art",
    images: [
      {
        image_url: `data:image/png;base64,${Buffer.from(UPLOAD).toString("base64")}`,
      },
    ],
  });
  await session.close();
}, 30_000);

test("without an image model there is no generate_image tool", async () => {
  const { broker, session } = await openPainter({
    art: false,
    call: { prompt: "x" },
  });
  await session.promptAndWait("paint a fox");
  expect(toolNames(broker.calls)).not.toContain("generate_image");
  await session.close();
}, 30_000);
