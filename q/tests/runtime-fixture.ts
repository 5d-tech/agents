import type { JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";

// Stateful synthetic Agency runtime over real HTTP. Owns approvals, writes, grants and revocation for adapter tests.

import type { JsonObject } from "@portal-protocol/core/v1";
import { createRuntimeTools } from "../vendor/axe-kit/runtime-tools.ts";
import {
  readJsonRecord,
  readJsonRecords,
  readOptionalJsonRecord,
  readWire,
} from "./wire-fixture.ts";

/** A disposable host fake: no accounts, external writes, credentials, or mocked HTTP calls. */
export function runtimeFixture() {
  const state = {
    attached: true,
    revoked: false,
    decision: readWire(
      "pending",
      z.union([
        z.literal("pending"),
        z.literal("approved"),
        z.literal("denied"),
      ]),
    ),
    writes: readJsonRecords([]),
    requests: readJsonRecords([]),
    captured: readOptionalJsonRecord(undefined),
    ambiguous: false,
    skipApproval: false,
    large: false,
    countEveryWrite: false,
    schemaDetail: "",
    text: "written",
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (
        state.revoked ||
        request.headers.get("authorization") !== "Bearer synthetic"
      )
        return new Response("Refused", { status: 401 });
      const body = readWire(
        await request.json(),
        z.looseObject({
          id: z.number(),
          method: z.string(),
          params: z.record(z.string(), z.json()),
        }),
      );
      const reply = (result: JsonValue) =>
        Response.json({ jsonrpc: "2.0", id: body.id, result });
      if (body.method === "tools/list")
        return reply({
          tools: state.attached
            ? [
                {
                  name: "fixture_write",
                  description: "Write one synthetic record",
                  inputSchema: {
                    type: "object",
                    properties: {
                      value: {
                        type: "string",
                        description: state.schemaDetail,
                      },
                    },
                    required: ["value"],
                  },
                },
              ]
            : [],
        });
      if (body.method !== "tools/call")
        return new Response("Unknown method", { status: 400 });
      const params = body.params;
      state.requests.push(structuredClone(params));
      if (!state.attached)
        return new Response("Grant revoked", { status: 403 });
      if (params.name !== "fixture_write")
        return new Response("Unknown tool", { status: 400 });
      if (!state.captured)
        state.captured = structuredClone(readJsonRecord(params.arguments));
      if (!params.requestState && !state.skipApproval)
        return reply({
          resultType: "input_required",
          requestState: "synthetic-approval",
        });
      if (
        (!state.skipApproval && params.requestState !== "synthetic-approval") ||
        JSON.stringify(params.arguments) !== JSON.stringify(state.captured)
      )
        return new Response("Argument mismatch", { status: 403 });
      if (state.decision === "pending")
        return reply({
          resultType: "input_required",
          requestState: "synthetic-approval",
        });
      if (state.decision === "denied")
        return reply({
          isError: true,
          content: [{ type: "text", text: "Approval denied" }],
        });
      if (state.countEveryWrite || !state.writes.length)
        state.writes.push(structuredClone(state.captured));
      if (state.ambiguous)
        return new Response("Response lost after write", { status: 502 });
      return reply({
        content: [
          { type: "text", text: state.large ? "x".repeat(10000) : state.text },
        ],
      });
    },
  });
  return {
    state,
    server,
    runtime: createRuntimeTools({
      mcpUrl: `http://127.0.0.1:${server.port}/mcp`,
      bearer: "synthetic",
    }),
  };
}
