// Permission contracts over real HTTP/SDK and Bun; synthetic host. True/false accepted,
// missing/malformed/refused metadata unknown. Pins HELPERS.md; no authorization granted.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import details from "../docs/PROMPT-DETAILS.md" with { type: "text" };
import system from "../prompts/system.md" with { type: "text" };
import { execute } from "../src/execute.ts";
import { networkState } from "../src/network.ts";
import { readWire } from "./wire-fixture.ts";

// Rarely needed detail sits behind q.help topics (docs/PROMPT-DETAILS.md); the rules that protect the user stay in the prompt itself.
const withDetails = system + "\n" + details;
test("network permission refreshes and absent or refused metadata stays unknown", async () => {
  let network:
    | { internet: boolean | string; source: string }
    | null
    | undefined = { internet: true, source: "owner" };
  let refused = false;
  let calls = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      calls++;
      if (refused) return new Response("refused", { status: 403 });
      const b = readWire(
        await req.json(),
        z.looseObject({
          id: z.number(),
          method: z.string(),
          params: z.looseObject({ uri: z.string() }),
        }),
      );
      expect(b.method).toBe("resources/read");
      expect(b.params.uri).toBe("rt://info");
      return Response.json({
        jsonrpc: "2.0",
        id: b.id,
        result: {
          contents: [{ uri: "rt://info", text: JSON.stringify({ network }) }],
        },
      });
    },
  });
  const access = { mcpUrl: server.url.href, bearer: "synthetic" };
  const signal = new AbortController().signal;
  try {
    expect(await networkState(access, signal)).toEqual({
      internet: true,
      source: "owner",
    });
    network = { internet: false, source: "owner" };
    expect(await networkState(access, signal)).toEqual({
      internet: false,
      source: "owner",
    });
    for (const value of [
      undefined,
      null,
      { internet: "true", source: "owner" },
      { internet: true, source: "untrusted" },
    ]) {
      network = value;
      expect(await networkState(access, signal)).toEqual({
        internet: null,
        source: null,
        reason: "metadata_unavailable",
      });
    }
    refused = true;
    expect(await networkState(access, signal)).toEqual({
      internet: null,
      source: null,
      reason: "metadata_request_failed",
    });
    expect(calls).toBe(7);
    const abort = new AbortController();
    abort.abort(new Error("cancelled"));
    await expect(networkState(access, abort.signal)).rejects.toThrow(
      "cancelled",
    );
  } finally {
    server.stop(true);
  }
});
test("code reads network status through the local bridge without a connector", async () => {
  let calls = 0;
  const r = await execute("return await q.network();", {
    workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
    signal: new AbortController().signal,
    invoke: async () => {
      throw Error("No connectors");
    },
    retrieve: async (name, args) => {
      calls++;
      expect(name).toBe("network_status");
      expect(args).toEqual({});
      return { internet: false, source: "owner" };
    },
  });
  expect(r.status).toBe("completed");
  expect(r.value).toEqual({ internet: false, source: "owner" });
  expect(calls).toBe(1);
  expect(r.calls).toEqual([]);
});
// Public HTTP goes ahead unless the owner turned Internet off (false) or the lookup failed (an off cannot be ruled out);
// a host that does not report the setting (metadata_unavailable) no longer stops it.
test("download instructions check the owner setting in each execution, stop on false or a failed lookup, and preserve account boundaries", () => {
  expect(system).toContain(
    "is fine for the task unless `await q.network()` in that execution returns internet === false (the owner turned Internet off) or reason `metadata_request_failed`",
  );
  expect(system).not.toContain("Only internet === true permits");
  expect(withDetails).toContain("internet === false stops these requests");
  expect(withDetails).toContain(
    "A failed lookup (null with reason metadata_request_failed) stops them too",
  );
  expect(withDetails).toContain(
    "true, or null with reason metadata_unavailable (the host does not report the setting), lets them go ahead",
  );
  expect(withDetails).toContain("Recheck q.network() before a later execution");
  expect(system).toContain("It never authorizes account access");
  expect(system).not.toContain("Do not install packages, download datasets");
});

test("the harness routes fresh network checks without saving them as connector or retrieval activity", async () => {
  const { AgentClient, createAgentServer } = await import(
    "@portal-protocol/core/v1"
  );
  const { runTurn } = await import("../src/harness.ts");
  const { runtimeFixture } = await import("./runtime-fixture.ts");
  const fixture = runtimeFixture();
  let reads = 0;
  let rounds = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      rounds++;
      return Response.json({
        choices: [
          {
            message:
              rounds === 1
                ? {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "network",
                        type: "function",
                        function: {
                          name: "execute_code",
                          arguments: JSON.stringify({
                            code: "return [await q.network(),await q.network()];",
                          }),
                        },
                      },
                    ],
                  }
                : { role: "assistant", content: "Checked." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const agent = createAgentServer({
    name: "Network test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: model.url.href,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        network: async () => ({ internet: ++reads === 1, source: "owner" }),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: server.url.href,
  }).createSession({ platform: "synthetic-network" });
  try {
    await session.promptAndWait("Check network twice.");
    expect(reads).toBe(2);
    expect(fixture.state.requests).toEqual([]);
    const event = session.log
      .map((e) => e.payload)
      .find(
        (p) =>
          p.type === "toolCall" &&
          p.toolName === "execute_code" &&
          p.status === "completed",
      );
    if (event?.type !== "toolCall") throw Error("Missing execution");
    const text = event.content?.find((b) => b.type === "text")?.text ?? "{}";
    expect(JSON.parse(text).value).toEqual([
      { internet: true, source: "owner" },
      { internet: false, source: "owner" },
    ]);
    expect(event.output?.metrics).toEqual({ savedReads: 0, retrievalBytes: 0 });
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

test("unknown permission guidance does not mislabel missing host support as disabled Internet", () => {
  expect(withDetails).toContain(
    "null with reason metadata_unavailable (the host does not report the setting)",
  );
  expect(withDetails).toContain("continue independent local work");
  expect(withDetails).toContain("metadata_request_failed");
  expect(system).toContain(
    "Static `import ... from ...`, export declarations and CommonJS require are not available",
  );
});
