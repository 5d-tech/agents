// Upgrade 4: tools.search(query, options?) inside execute_code cells.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { execute } from "../src/execute.ts";
import { runTurn } from "../src/harness.ts";
import { searchTools } from "../src/runtime.ts";
import type {
  RuntimeTool,
  RuntimeTools,
} from "../vendor/axe-kit/runtime-tools.ts";
import { type FakeReply, fakeModel } from "./sse-fixture.ts";
import {
  readJsonRecord,
  readJsonRecords,
  readJsonText,
  readWire,
  readWireArray,
} from "./wire-fixture.ts";

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));

const CATALOG: RuntimeTool[] = [
  ...[
    "list_issues",
    "create_issue",
    "search_issues",
    "get_pull",
    "list_pulls",
    "search",
  ].map((a) => ({
    name: "mcp_3p_github_" + a,
    description: "GitHub " + a.replace(/_/g, " "),
    connector: "github",
  })),
  ...["search", "fetch", "list_events", "create_event"].map((a) => ({
    name: "mcp_3p_google_" + a,
    description: "Google " + a.replace(/_/g, " "),
    connector: "google",
  })),
  ...["query", "list_insights", "capture"].map((a) => ({
    name: "mcp_3p_posthog_" + a,
    description: "PostHog " + a,
    connector: "posthog",
  })),
  { name: "web_search", description: "Search the web" },
  {
    name: "search",
    description: "A real attached tool literally named search",
  },
].map(
  (t): RuntimeTool => ({
    origin: "connector" in t ? "external" : "host",
    connector: "connector" in t ? t.connector : undefined,
    gated: false,
    inputSchema: { type: "object", properties: { q: { type: "string" } } },
    ...t,
  }),
);

function catalogRuntime(tools: RuntimeTool[] = CATALOG) {
  const calls: { name: string; args: unknown }[] = [];
  let lists = 0;
  const runtime: RuntimeTools = {
    listTools: async () => {
      lists++;
      return tools;
    },
    callTool: async (name: string, args: JsonObject) => {
      calls.push({ name, args });
      return {
        text: JSON.stringify({ called: name, args }),
        isError: false,
        awaitingApproval: false,
      };
    },
    redeem: async () => ({
      text: "done",
      isError: false,
      awaitingApproval: false,
    }),
    park: () => {
      throw Error("This fixture has no pending call");
    },
    isParked: () => false,
  };
  return { runtime, calls, lists: () => lists };
}

/** Drive the real harness through Portal; scripted model replies run execute_code cells whose retrieve path serves tools.search. */
async function chat(codes: string[], runtime: RuntimeTools) {
  let n = 0;
  const replies = (_b: JsonObject): FakeReply => {
    const code = codes[n++];
    return code === undefined
      ? { pieces: ["Done."], finish: "stop" }
      : {
          finish: "tool_calls",
          calls: [
            {
              id: "c" + n,
              name: "execute_code",
              args: JSON.stringify({ code, purpose: "test " + n }),
            },
          ],
        };
  };
  const model = fakeModel(replies, true, {});
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime,
        model: {
          completionsUrl: model.url,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: "http://127.0.0.1:" + server.port,
  }).createSession({ platform: "test" });
  try {
    const events: AgentEvent[] = [];
    for await (const e of session.prompt("run")) events.push(e);
    const results = events
      .filter(
        (e) =>
          e.payload.type === "toolCall" &&
          readWire(
            e.payload,
            z.looseObject({ toolName: z.string().optional() }),
          ).toolName === "execute_code" &&
          ["completed", "failed"].includes(
            readWire(e.payload, z.looseObject({ status: z.string() })).status,
          ),
      )
      .map((e) => {
        const p = readWire(
          e.payload,
          z.looseObject({
            status: z.string(),
            content: z
              .array(z.looseObject({ type: z.string(), text: z.string() }))
              .optional(),
            output: z.looseObject({ text: z.string().optional() }).optional(),
          }),
        );
        const text =
          (p.content ?? []).map((b) => b.text).join("") || p.output?.text || "";
        try {
          return JSON.parse(text);
        } catch {
          return { status: p.status, raw: text };
        }
      });
    return { results, requests: model.requests };
  } finally {
    await session.close();
    server.stop(true);
    model.stop();
  }
}
const value = (r: { status: string; value?: unknown; error?: string }) => {
  if (r.status !== "completed")
    throw Error("cell failed: " + (r.error ?? JSON.stringify(r)));
  return readJsonRecord(r.value);
};

test("keyword, connector and exact-name searches match search_tools ranking; compact drops schemas, schema keeps them", async () => {
  const f = catalogRuntime();
  const { results } = await chat(
    [
      `return { kw: await tools.search("issues"), conn: await tools.search("posthog"), exact: await tools.search("mcp_3p_github_list_issues"), exactSchema: await tools.search("mcp_3p_github_list_issues", { detail: "schema" }), kwSchema: await tools.search("issues", { detail: "schema" }) };`,
    ],
    f.runtime,
  );
  const v = value(results[0]);
  const outer = async (q: string, d?: "schema") =>
    JSON.parse(
      await searchTools(
        f.runtime,
        q,
        new AbortController().signal,
        undefined,
        d,
      ),
    );
  for (const [key, q] of [
    ["kw", "issues"],
    ["conn", "posthog"],
  ] as const) {
    const o = await outer(q);
    expect(
      readJsonRecords(readJsonRecord(v[key]).tools).map((t: any) => t.name),
    ).toEqual(o.tools.map((t: any) => t.name));
    expect(
      readJsonRecords(readJsonRecord(v[key]).tools).map(
        (t: any) => t.signature,
      ),
    ).toEqual(o.tools.map((t: any) => t.signature));
    expect(
      readJsonRecords(readJsonRecord(v[key]).tools).every(
        (t: any) => t.inputSchema === undefined,
      ),
    ).toBe(true);
  }
  expect(readJsonRecords(readJsonRecord(v.kw).tools)[0].connector).toBe(
    "github",
  );
  // Exact-name lookup: same match and signature as search_tools, but compact by default.
  const ex = await outer("mcp_3p_github_list_issues");
  expect(
    readJsonRecords(readJsonRecord(v.exact).tools).map((t: any) => t.name),
  ).toEqual(["mcp_3p_github_list_issues"]);
  expect(readJsonRecords(readJsonRecord(v.exact).tools)[0].signature).toBe(
    ex.tools[0].signature,
  );
  expect(
    readJsonRecords(readJsonRecord(v.exact).tools)[0].inputSchema,
  ).toBeUndefined();
  expect(
    readJsonRecords(readJsonRecord(v.exactSchema).tools)[0].inputSchema,
  ).toEqual(ex.tools[0].inputSchema);
  expect(
    readJsonRecords(readJsonRecord(v.kwSchema).tools).every(
      (t: any) => t.inputSchema !== undefined,
    ),
  ).toBe(true);
  expect(f.calls).toEqual([]);
});

test("limit, empty query, no matches, and invalid inputs", async () => {
  const f = catalogRuntime();
  const { results } = await chat(
    [
      `const out = {};
 out.two = await tools.search("github", { limit: 2 });
 out.all = await tools.search("");
 out.none = await tools.search("zzqqxx");
 out.bad = [];
 for (const args of [[5], ["x", 3], ["x", { limit: 0 }], ["x", { limit: 51 }], ["x", { limit: 2.5 }], ["x", { detail: "full" }], ["x".repeat(1001)]]) { try { await tools.search(...args); out.bad.push("ran"); } catch (e) { out.bad.push(e.message); } }
 return out;`,
    ],
    f.runtime,
  );
  const v = value(results[0]);
  expect(readJsonRecords(readJsonRecord(v.two).tools).length).toBe(2);
  expect(readJsonRecord(v.two).omitted).toBe(4);
  expect(readJsonRecords(readJsonRecord(v.all).tools).length).toBe(8);
  expect(readJsonRecords(readJsonRecord(v.none).tools)).toEqual([]);
  expect(readWireArray(v.bad).length).toBe(7);
  for (const m of readWireArray(v.bad)) expect(m).not.toBe("ran");
  expect(readWireArray(v.bad)[0]).toContain("query string");
  expect(readWireArray(v.bad)[1]).toContain("options must be an object");
  expect(readWireArray(v.bad)[2]).toContain("limit");
  expect(readWireArray(v.bad)[5]).toContain("detail");
});

test("discover and call in the same cell, via tools.call and via typed proxies; a tool named search stays reachable", async () => {
  const f = catalogRuntime();
  const { results } = await chat(
    [
      `const found = await tools.search("github list issues");
 const a = await tools.call(found.tools[0].name, { q: "a" });
 const b = await tools.github.list_issues({ q: "b" });
 const lit = await tools.call("search", { q: "literal" });
 return { first: found.tools[0].name, a: a.text, b: b.text, lit: lit.text, searchType: typeof tools.search, thenable: tools.then === undefined };`,
    ],
    f.runtime,
  );
  const v = value(results[0]);
  expect(v.first).toBe("mcp_3p_github_list_issues");
  expect(JSON.parse(readJsonText(v.a)).called).toBe(
    "mcp_3p_github_list_issues",
  );
  expect(JSON.parse(readJsonText(v.b)).called).toBe(
    "mcp_3p_github_list_issues",
  );
  expect(JSON.parse(readJsonText(v.lit)).called).toBe("search");
  expect(v.searchType).toBe("function");
  expect(v.thenable).toBe(true);
  expect(f.calls.length).toBe(3);
});

test("concurrent Promise.all of searches and calls; deterministic ranking", async () => {
  const f = catalogRuntime();
  const { results } = await chat(
    [
      `const qs = ["issues", "posthog", "google", "web", "pull", "events"];
 const runs = await Promise.all(Array.from({ length: 20 }, (_, i) => tools.search(qs[i % qs.length])));
 const calls = await Promise.all(runs.slice(0, 6).map(r => tools.call(r.tools[0].name, { q: "x" })));
 return { names: runs.map(r => r.tools.map(t => t.name)), calls: calls.map(c => JSON.parse(c.text).called) };`,
    ],
    f.runtime,
  );
  const v = value(results[0]);
  for (let i = 0; i < 20; i++)
    expect(readWireArray(v.names)[i]).toEqual(readWireArray(v.names)[i % 6]);
  expect(readWireArray(v.calls).length).toBe(6);
});

test("search_tools, the outer model tool, is unchanged", async () => {
  const f = catalogRuntime();
  const exact = JSON.parse(
    await searchTools(
      f.runtime,
      "mcp_3p_github_list_issues",
      new AbortController().signal,
    ),
  );
  expect(exact.tools[0].inputSchema).toBeDefined();
  const kw = JSON.parse(
    await searchTools(f.runtime, "github", new AbortController().signal),
  );
  expect(kw.tools.length).toBe(6);
});

test("child rejects bad tools.search input before sending, and tools.search is not treated as a provider call", async () => {
  const local: string[] = [];
  const r = await execute(
    'const errs = []; try { await tools.search(7); } catch (e) { errs.push(e.message); } const s = await tools.search("abc"); return { errs, s };',
    {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => {
        throw Error("no provider");
      },
      retrieve: async (name, args) => {
        local.push(name);
        return { tools: [{ name: "echo", got: args }], omitted: 0 };
      },
    },
  );
  expect(r.status).toBe("completed");
  expect(local).toEqual(["tool_search"]);
  expect(readWireArray(readJsonRecord(r.value).errs)[0]).toContain(
    "query string",
  );
  expect(r.calls).toEqual([]);
});
