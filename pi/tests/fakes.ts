// A fake agrt runtime (RuntimeMCP.md) for testing the Pi Portal proxy:
// serves rt://info and the runtime's MCP tools (memory, web search/fetch,
// scheduled resumes) and records every tool call.

import type { JsonObject } from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { Value } from "typebox/value";

const RuntimeRequest = Type.Object({
  id: Type.Union([Type.String(), Type.Number()]),
  method: Type.String(),
  params: Type.Optional(
    Type.Object({
      name: Type.Optional(Type.String()),
      uri: Type.Optional(Type.String()),
      arguments: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    }),
  ),
});

export const RUNTIME_TOOLS: JsonObject[] = [
  {
    name: "memory_search",
    description: "Search long-term memory for facts from prior conversations.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: { query: { type: "string" } },
    },
  },
  {
    name: "memory_capture",
    description: "Store one durable memory.",
    inputSchema: {
      type: "object",
      required: ["memory"],
      properties: { memory: { type: "string" } },
    },
  },
  {
    name: "web_search",
    description: "Search the web and return ranked results.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: { query: { type: "string" } },
    },
  },
  {
    name: "web_fetch",
    description: "Fetch a web page as text.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: { url: { type: "string" } },
    },
  },
  {
    name: "schedule_resume",
    description: "Resume this chat later with a prompt.",
    inputSchema: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string" },
        in_minutes: { type: "integer" },
      },
    },
  },
  {
    name: "list_scheduled_resumes",
    description: "List pending self-scheduled reminders in this chat.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

const INFO: JsonObject = {
  schemaVersion: 3,
  runtimeVersion: "2026-12-11",
  session: { id: "run-1" },
  capabilities: {},
  storage: { enabled: false },
  requestable: {},
  models: {
    default: {
      type: "llm",
      available: true,
      id: "test/model",
      capabilities: ["tool_use"],
    },
  },
  grants: {
    connectors: [],
    memory: { tier: "owned", write: true },
  },
};

export function fakeRuntime(memories: string[] = []) {
  const toolCalls: { name: string; arguments: unknown }[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = await request.json();
      if (!Value.Check(RuntimeRequest, body))
        return new Response("unexpected request", { status: 400 });
      const reply = (result: JsonObject) =>
        Response.json({ jsonrpc: "2.0", id: body.id, result });
      switch (body.method) {
        case "resources/read": {
          const uri = body.params?.uri ?? "rt://info";
          return reply({
            contents: [{ uri, text: JSON.stringify(INFO) }],
          });
        }
        case "tools/list":
          return reply({ tools: RUNTIME_TOOLS });
        case "tools/call": {
          const name = body.params?.name ?? "";
          toolCalls.push({ name, arguments: body.params?.arguments });
          if (name === "memory_search") {
            return reply({
              content: [{ type: "text", text: "found" }],
              structuredContent: {
                memories: memories.map((content, i) => ({
                  id: `m${i}`,
                  content,
                  occurredAt: "2026-11-01T00:00:00Z",
                })),
              },
            });
          }
          if (name === "web_search") {
            return reply({
              content: [{ type: "text", text: "result: pi-coding-agent" }],
            });
          }
          return reply({ content: [{ type: "text", text: "done" }] });
        }
        default:
          return reply({});
      }
    },
  });
  return { server, url: `http://localhost:${server.port}`, toolCalls };
}
