// A runtime for Angie's tests (RuntimeMCP.md): `rt://info` with a SystemOne
// alias and the `userSummary` grant, `rt://user-summary`, and the runtime
// tools today's Angie is granted (memory, web search, scheduled resumes),
// with Agency's descriptions and the spec's input schemas, so the size of
// the first request is close to what a run on Agency sends.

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
    }),
  ),
});

const QUERY = { type: "string", description: "What to look for." };

/** Angie's runtime tools as Agency lists them for a run with her grants. */
export const RUNTIME_TOOLS: JsonObject[] = [
  {
    name: "memory_search",
    description:
      "Search long-term memory across every agent the person works with: anything any of their agents remembered, plus your own. Set synthesize to true for one synthesized answer with citations instead of raw matches — both read the same memories.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: QUERY,
        synthesize: {
          type: "boolean",
          description:
            "True for one synthesized answer instead of raw matches.",
        },
      },
    },
  },
  {
    name: "memory_capture",
    description:
      "Store one durable memory: a self-contained fact worth recalling in later conversations. It is saved under this agent's name; which agents may read it back is decided by grants the person controls, not by anything you pass here.",
    inputSchema: {
      type: "object",
      required: ["memory"],
      properties: {
        memory: { type: "string", description: "One self-contained fact." },
      },
    },
  },
  {
    name: "web_search",
    description:
      "Search the web and get ranked results: titles, URLs, short excerpts, and publication dates. Results point at pages — use web_fetch to read one in full. Each search costs real money, so search deliberately: one well-chosen query beats several vague ones.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        max_results: { type: "integer" },
        include_domains: { type: "array", items: { type: "string" } },
        exclude_domains: { type: "array", items: { type: "string" } },
        published_after: {
          type: "string",
          pattern: "^\\d{4}-\\d{2}-\\d{2}$",
        },
        published_before: {
          type: "string",
          pattern: "^\\d{4}-\\d{2}-\\d{2}$",
        },
      },
    },
  },
  {
    name: "schedule_resume",
    description:
      "Resume this chat later with a prompt. Supply exactly one absolute at (RFC 3339 with offset) or integer in_minutes. The time must be 1 minute to 366 days ahead; at most 25 reminders may be pending. Absolute reminders do not move when the user travels. The user's time zone is Europe/Stockholm; their local date is 2026-11-02 and their UTC offset is +01:00.",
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
    description: "List pending self-scheduled reminders in this chat.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "cancel_scheduled_resume",
    description:
      "Cancel one pending self-scheduled reminder in this chat by its id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string", format: "uuid" } },
      additionalProperties: false,
    },
  },
];

/** What `rt://info` says: a default model, a SystemOne alias for `decide`,
 * and the `userSummary` grant. */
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
    triage: { type: "systemone", available: true, id: "jev", capabilities: [] },
  },
  grants: {
    connectors: [],
    memory: { tier: "shared", write: true },
    userSummary: { read: true },
  },
};

const USER_SUMMARY: JsonObject = {
  summary: "Erik builds agent protocols at 5D.",
  aspects: { timezone: "Europe/Stockholm" },
};

/** Starts the runtime. `memories` are what `memory_search` finds. */
export function fakeAngieRuntime(memories: string[] = []) {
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
          const document = uri === "rt://user-summary" ? USER_SUMMARY : INFO;
          return reply({
            contents: [{ uri, text: JSON.stringify(document) }],
          });
        }
        case "tools/list":
          return reply({ tools: RUNTIME_TOOLS });
        case "tools/call":
          if (body.params?.name === "memory_search")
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
          return reply({ content: [{ type: "text", text: "done" }] });
        default:
          return reply({});
      }
    },
  });
  return { server, url: `http://localhost:${server.port}` };
}
