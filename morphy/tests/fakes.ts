// Local stand-ins for the two services a run reaches: the OpenAI-compatible
// model broker and the runtime's stateless MCP profile. Both are real HTTP
// servers, so the tests exercise Pi's provider and MCP client unchanged.

import type { JsonObject } from "@portal-protocol/core/v1";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

const servers: Bun.Server<undefined>[] = [];

/** Stops every fake started by a test. */
export function stopFakes(): void {
  for (const server of servers.splice(0)) server.stop(true);
}

/** What the scripted model does on one request, and the prompt size it reports. */
export type ModelStep = (
  | { text: string }
  | { toolCall: { name: string; arguments: JsonObject } }
) & { promptTokens?: number };

/** The parts of a chat completions request the tests look at. */
const BrokerRequestBody = Type.Object({
  model: Type.String(),
  reasoning_effort: Type.Optional(Type.String()),
  reasoning: Type.Optional(
    Type.Object({
      effort: Type.Optional(Type.String()),
      enabled: Type.Optional(Type.Boolean()),
    }),
  ),
  messages: Type.Array(
    Type.Object({
      role: Type.String(),
      content: Type.Optional(
        Type.Union([
          Type.String(),
          Type.Null(),
          Type.Array(Type.Object({ text: Type.Optional(Type.String()) })),
        ]),
      ),
    }),
  ),
  tools: Type.Optional(
    Type.Array(Type.Object({ function: Type.Object({ name: Type.String() }) })),
  ),
});

/** One chat completions request as the broker saw it. */
export type BrokerRequest = Static<typeof BrokerRequestBody>;

/** Starts a broker that answers with `script`, one step per request. */
export function fakeBroker(
  script: (
    request: BrokerRequest,
    index: number,
  ) => ModelStep | Promise<ModelStep>,
) {
  const requests: BrokerRequest[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = await request.json();
      if (!Value.Check(BrokerRequestBody, body)) {
        return new Response("unexpected request body", { status: 400 });
      }
      requests.push(body);
      return sse(chatChunks(await script(body, requests.length - 1)));
    },
  });
  servers.push(server);
  return { url: `http://localhost:${server.port}`, requests };
}

/** One streamed choice delta. */
type Delta = {
  role?: "assistant";
  content?: string;
  tool_calls?: {
    index: number;
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
};

type Usage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
};

type Chunk = {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: { index: number; delta: Delta; finish_reason: string | null }[];
  usage?: Usage;
};

/** OpenAI streaming chunks for one scripted step, with usage. */
function chatChunks(step: ModelStep): Chunk[] {
  const chunk = (delta: Delta, finish: string | null): Chunk => ({
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 0,
    model: "test-model",
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const promptTokens = step.promptTokens ?? 100;
  const usage = {
    prompt_tokens: promptTokens,
    completion_tokens: 10,
    total_tokens: promptTokens + 10,
  };
  const first =
    "text" in step
      ? chunk({ role: "assistant", content: step.text }, null)
      : chunk(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call_1",
                type: "function",
                function: {
                  name: step.toolCall.name,
                  arguments: JSON.stringify(step.toolCall.arguments),
                },
              },
            ],
          },
          null,
        );
  const last = chunk({}, "text" in step ? "stop" : "tool_calls");
  last.usage = usage;
  return [first, last];
}

function sse(chunks: Chunk[]): Response {
  const events = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`);
  return new Response(`${events.join("")}data: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

/** The `rt://info` document a fake runtime serves. */
export type RtInfo = {
  version: number;
  config: {
    model: ModelInfo;
    models: Record<string, ModelInfo>;
  };
};

type ModelInfo = {
  type: "llm";
  available: boolean;
  id: string;
  capabilities: string[];
  contextWindow: number;
  maxTokens: number;
};

/** The parts of a runtime MCP request the fake reads. */
const RuntimeRequestBody = Type.Object({
  id: Type.Union([Type.String(), Type.Number()]),
  method: Type.String(),
  params: Type.Optional(
    Type.Object({
      name: Type.Optional(Type.String()),
      requestState: Type.Optional(Type.String()),
      arguments: Type.Optional(
        Type.Object({ query: Type.Optional(Type.String()) }),
      ),
      _meta: Type.Object({
        "io.modelcontextprotocol/protocolVersion": Type.Literal("2026-07-28"),
        "io.modelcontextprotocol/clientCapabilities": Type.Object({}),
      }),
    }),
  ),
});

/** One request as the runtime saw it. */
export type RuntimeCall = {
  method: string;
  /** The `Mcp-Name` header. */
  name: string | null;
  requestState: string | undefined;
};

/**
 * Starts a modern-only runtime MCP profile: it rejects `initialize` and any
 * request without the per-request envelope, as RuntimeMCP.md requires.
 */
export function fakeRuntime(options: {
  token: string;
  rtInfo: RtInfo;
  /** Gate the next call to this tool behind one approval round. */
  gatedTool?: string;
}) {
  const calls: RuntimeCall[] = [];
  let approved = false;
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      if (request.headers.get("authorization") !== `Bearer ${options.token}`) {
        return new Response(null, { status: 401 });
      }
      const body = await request.json();
      const modern =
        Value.Check(RuntimeRequestBody, body) &&
        body.params !== undefined &&
        body.method !== "initialize" &&
        request.headers.get("mcp-method") === body.method;
      if (!modern) {
        return Response.json(
          { jsonrpc: "2.0", error: { code: -32602, message: "modern only" } },
          { status: 400 },
        );
      }
      const params = body.params;
      calls.push({
        method: body.method,
        name: request.headers.get("mcp-name"),
        requestState: params?.requestState,
      });
      const reply = (result: JsonObject) =>
        Response.json({ jsonrpc: "2.0", id: body.id, result });
      switch (body.method) {
        case "server/discover":
          return reply({
            resultType: "complete",
            supportedVersions: ["2026-07-28"],
            capabilities: { tools: {}, resources: {} },
            _meta: {
              "io.modelcontextprotocol/serverInfo": {
                name: "agency-runtime",
                version: "mcp:1",
              },
            },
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
                  models: options.rtInfo.config.models,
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
                name: "memory_search",
                description: "Search the user's memories.",
                inputSchema: {
                  type: "object",
                  properties: { query: { type: "string" } },
                },
              },
              // The three tools a schedule:resume grant enables, with the
              // input schemas of RuntimeMCP.md, "Scheduled resumes".
              {
                name: "schedule_resume",
                description: "Schedule a later turn in this chat.",
                inputSchema: {
                  type: "object",
                  required: ["prompt"],
                  properties: {
                    prompt: { type: "string", minLength: 1, maxLength: 4000 },
                    at: {
                      type: "string",
                      description:
                        "RFC 3339 with an offset; exactly one of at and in_minutes.",
                    },
                    in_minutes: {
                      type: "integer",
                      description:
                        "Minutes after the host receives the call; exactly one of at and in_minutes.",
                    },
                  },
                  additionalProperties: false,
                },
              },
              {
                name: "list_scheduled_resumes",
                description: "List this chat's pending reminders.",
                inputSchema: {
                  type: "object",
                  properties: {},
                  additionalProperties: false,
                },
              },
              {
                name: "cancel_scheduled_resume",
                description: "Cancel one pending reminder.",
                inputSchema: {
                  type: "object",
                  required: ["id"],
                  properties: { id: { type: "string" } },
                  additionalProperties: false,
                },
              },
              {
                name: "compact_context",
                description: "Summarize a transcript.",
                inputSchema: { type: "object" },
                _meta: { "agency.rt/invocation": "harness" },
              },
            ],
          });
        case "tools/call": {
          if (params?.name === options.gatedTool && !approved) {
            if (params?.requestState !== "approval-1") {
              return reply({
                resultType: "input_required",
                requestState: "approval-1",
              });
            }
            approved = true;
          }
          const query = params?.arguments?.query;
          return reply({
            resultType: "complete",
            content: [{ type: "text", text: `memory for ${query}: likes tea` }],
          });
        }
        default:
          return Response.json(
            {
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32601, message: "Method not found" },
            },
            { status: 404 },
          );
      }
    },
  });
  servers.push(server);
  return { url: `http://localhost:${server.port}`, calls };
}
