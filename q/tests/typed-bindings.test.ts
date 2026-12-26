import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";
import { readJsonRecord, readWire } from "./wire-fixture.ts";
// Typed tool bindings: compact TypeScript signatures, callable tool proxies and pre-dispatch argument checks.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { limits } from "../src/config.ts";
import { execute } from "../src/execute.ts";
import { callRuntime, searchTools } from "../src/runtime.ts";
import {
  resolveToolName,
  tsSignature,
  tsType,
  validateArgs,
} from "../src/tool-schema.ts";
import type {
  RuntimeTool,
  RuntimeTools,
} from "../vendor/axe-kit/runtime-tools.ts";

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));
const signal = () => new AbortController().signal;

// ---------- signatures ----------

test("signature: object with required and optional fields, enums, arrays and additionalProperties false", () => {
  const s = {
    type: "object",
    properties: {
      owner: { type: "string" },
      state: { type: "string", enum: ["open", "closed", "all"] },
      labels: { type: "array", items: { type: "string" } },
      limit: { type: "integer" },
    },
    required: ["owner"],
    additionalProperties: false,
  };
  expect(tsSignature("mcp_3p_github_list_issues", s)).toBe(
    'mcp_3p_github_list_issues(args: { owner: string; state?: "open" | "closed" | "all"; labels?: string[]; limit?: number })',
  );
});

test("signature: nested objects stop at bounded depth, unions, const, nullable types and refs", () => {
  const nested = {
    type: "object",
    properties: {
      a: {
        type: "object",
        properties: {
          b: {
            type: "object",
            properties: {
              c: {
                type: "object",
                properties: {
                  d: { type: "object", properties: { e: { type: "string" } } },
                },
              },
            },
          },
        },
      },
    },
  };
  expect(tsType(nested)).toContain("Record<string, unknown>");
  expect(tsType({ anyOf: [{ type: "string" }, { type: "null" }] })).toBe(
    "string | null",
  );
  expect(tsType({ type: ["string", "null"] })).toBe("string | null");
  expect(tsType({ const: "x" })).toBe('"x"');
  const ref = {
    type: "object",
    $defs: {
      tag: {
        type: "object",
        properties: { id: { type: "number" } },
        required: ["id"],
      },
    },
    properties: { tag: { $ref: "#/$defs/tag" } },
  };
  expect(tsType(ref)).toBe("{ tag?: { id: number } }");
  expect(tsType({ $ref: "https://example.com/remote.json" })).toBe("unknown");
});

test("signature: missing, empty and non-object schemas stay permissive", () => {
  expect(tsSignature("t", undefined)).toBe("t(args?: Record<string, unknown>)");
  expect(tsSignature("t", {})).toBe("t(args?: Record<string, unknown>)");
  expect(tsSignature("t", { type: "object" })).toBe(
    "t(args?: Record<string, unknown>)",
  );
  expect(tsSignature("t", true)).toBe("t(args?: Record<string, unknown>)");
});

test("signature: long signatures are bounded", () => {
  const properties = Object.fromEntries(
    Array.from({ length: 200 }, (_, i) => [
      "field_number_" + i,
      { type: "string" },
    ]),
  );
  expect(
    tsSignature("big", { type: "object", properties }).length,
  ).toBeLessThan(1300);
});

// ---------- validation ----------

const strict = {
  type: "object",
  properties: {
    owner: { type: "string" },
    count: { type: "integer" },
    state: { enum: ["open", "closed"] },
    tags: { type: "array", items: { type: "string" } },
    nested: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  required: ["owner"],
  additionalProperties: false,
};
const messages = (schema: JsonValue | undefined, args: JsonValue | undefined) =>
  validateArgs(schema, args).map((p) => p.message);

test("validation: valid arguments pass", () => {
  expect(
    messages(strict, {
      owner: "a",
      count: 2,
      state: "open",
      tags: ["x"],
      nested: { id: "1" },
    }),
  ).toEqual([]);
});

test("validation: missing required, wrong types, bad enum, unknown keys", () => {
  expect(messages(strict, {})).toEqual(["missing required argument `owner`"]);
  expect(messages(strict, { owner: 3 })[0]).toContain(
    "must be string, got integer",
  );
  expect(messages(strict, { owner: "a", count: 1.5 })[0]).toContain(
    "must be integer, got number",
  );
  expect(messages(strict, { owner: "a", state: "merged" })[0]).toContain(
    'must be one of "open", "closed"',
  );
  expect(messages(strict, { owner: "a", tags: ["x", 2] })[0]).toContain(
    "`tags[1]`",
  );
  expect(messages(strict, { owner: "a", nested: {} })[0]).toContain(
    "nested.id",
  );
  expect(messages(strict, { owner: "a", extra: 1 })[0]).toContain(
    "unknown argument `extra`",
  );
  expect(messages(strict, "text")[0]).toContain(
    "arguments must be object, got string",
  );
  expect(messages(strict, [{ owner: "a" }])[0]).toContain("got array");
});

test("validation: permissive schemas never reject", () => {
  expect(messages(undefined, { anything: 1 })).toEqual([]);
  expect(messages({}, { anything: 1 })).toEqual([]);
  expect(messages({ type: "object" }, { anything: 1, more: [1] })).toEqual([]);
  expect(
    messages(
      { type: "object", properties: { a: { type: "string" } } },
      { a: "x", extra: true },
    ),
  ).toEqual([]);
  expect(
    messages({ type: "object", additionalProperties: true }, { extra: true }),
  ).toEqual([]);
  expect(
    messages(
      {
        type: "object",
        additionalProperties: { type: "number" },
        properties: {},
      },
      { extra: 2 },
    ),
  ).toEqual([]);
  expect(
    messages(
      {
        type: "object",
        additionalProperties: false,
        patternProperties: { "^x-": { type: "string" } },
      },
      { "x-id": "a" },
    ),
  ).toEqual([]);
  expect(
    messages({ anyOf: [{ type: "string" }, { type: "number" }] }, 4),
  ).toEqual([]);
  expect(messages({ type: ["string", "null"] }, null)).toEqual([]);
  expect(
    messages(
      { type: "object", properties: { a: { $ref: "#/missing" } } },
      { a: 1 },
    ),
  ).toEqual([]);
});

test("validation: unions report when no form matches", () => {
  expect(
    messages({ anyOf: [{ type: "string" }, { type: "number" }] }, true)[0],
  ).toContain("matches none of the allowed forms (string | number)");
});

// ---------- names ----------

test("proxy names resolve to attached tools; exact names win; ambiguity is reported", () => {
  const tools = [
    { name: "mcp_3p_github_list_issues" },
    { name: "mcp_3p_gmail_work_send" },
    { name: "web_search" },
    { name: "github.list_issues" },
  ];
  expect(resolveToolName("github.list_issues", tools)).toEqual({
    kind: "exact",
    name: "github.list_issues",
  });
  expect(resolveToolName("mcp_3p_github.list_issues", tools).kind).toBe(
    "ambiguous",
  );
  expect(
    resolveToolName(
      "mcp_3p_github.list_issues",
      tools.filter((t) => t.name !== "github.list_issues"),
    ),
  ).toEqual({ kind: "alias", name: "mcp_3p_github_list_issues" });
  expect(
    resolveToolName(
      "github.listIssues",
      tools.filter((t) => t.name !== "github.list_issues"),
    ),
  ).toEqual({ kind: "alias", name: "mcp_3p_github_list_issues" });
  expect(resolveToolName("gmail_work.send", tools)).toEqual({
    kind: "alias",
    name: "mcp_3p_gmail_work_send",
  });
  const ambiguous = resolveToolName("gh.issues", [
    { name: "gh_issues" },
    { name: "mcp_3p_gh_issues" },
  ]);
  expect(ambiguous.kind).toBe("ambiguous");
  const unknown = resolveToolName("web_serch", tools);
  expect(unknown).toEqual({ kind: "unknown", suggestions: ["web_search"] });
});

// ---------- proxies inside execute_code ----------

test("callable proxies dispatch like tools.call and keep call/data reserved", async () => {
  const seen: { name: string; args: unknown }[] = [];
  const result = await execute(
    'const a = await tools.call("mcp_3p_github_list_issues", {owner: "o"}); const b = await tools.mcp_3p_github_list_issues({owner: "o"}); const c = await tools.github.list_issues({owner: "o"}); const d = await tools["web_search"]({q: 1}); return {a, b, c, d, callType: typeof tools.call, dataType: typeof tools.data, thenable: tools.then === undefined, awaited: await Promise.resolve(1)};',
    {
      workerPath,
      signal: signal(),
      limits: { ...limits, executionMs: 5000 },
      invoke: async (name, args) => {
        seen.push({ name, args });
        return { text: "ok", isError: false };
      },
    },
  );
  expect(result.status).toBe("completed");
  expect(seen.map((s) => s.name)).toEqual([
    "mcp_3p_github_list_issues",
    "mcp_3p_github_list_issues",
    "github.list_issues",
    "web_search",
  ]);
  expect(seen[3]!.args).toEqual({ q: 1 });
  const v = readJsonRecord(result.value);
  expect(v.callType).toBe("function");
  expect(v.dataType).toBe("function");
  expect(v.thenable).toBe(true);
});

test("proxy calls to model-facing tools are rejected like tools.call", async () => {
  const result = await execute(
    'try { await tools.search_tools({query: "x"}); } catch (e) { return e.message; }',
    { workerPath, signal: signal(), invoke: async () => ({}) },
  );
  expect(String(result.value)).toContain("model-facing");
});

// ---------- runtime: pre-dispatch ----------

function catalogRuntime(tools: RuntimeTool[]) {
  const calls: { name: string; args: unknown }[] = [];
  const runtime: RuntimeTools = {
    listTools: async () => tools,
    callTool: async (name: string, args: JsonObject) => {
      calls.push({ name, args });
      return { text: "done", isError: false, awaitingApproval: false };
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
  return { runtime, calls };
}
const tool = (
  name: string,
  inputSchema: JsonValue | undefined,
  connector?: string,
): RuntimeTool => ({
  name,
  description: name,
  inputSchema: inputSchema ?? null,
  origin: connector ? "external" : "host",
  connector,
  gated: false,
});

test("invalid arguments fail before any provider call, with the signature", async () => {
  const f = catalogRuntime([
    tool("mcp_3p_github_create_issue", {
      type: "object",
      properties: { owner: { type: "string" }, title: { type: "string" } },
      required: ["owner", "title"],
      additionalProperties: false,
    }),
  ]);
  await expect(
    callRuntime(
      f.runtime,
      "mcp_3p_github_create_issue",
      { owner: "o" },
      signal(),
    ),
  ).rejects.toThrow(
    /missing required argument .title.*Signature: mcp_3p_github_create_issue\(args: \{ owner: string; title: string \}\).*No provider call was made/s,
  );
  await expect(
    callRuntime(
      f.runtime,
      "github.create_issue",
      { owner: "o", title: 4 },
      signal(),
    ),
  ).rejects.toThrow(/must be string/);
  expect(f.calls).toEqual([]);
  await callRuntime(
    f.runtime,
    "github.createIssue",
    { owner: "o", title: "t" },
    signal(),
  );
  expect(f.calls).toEqual([
    { name: "mcp_3p_github_create_issue", args: { owner: "o", title: "t" } },
  ]);
});

test("unknown tool names suggest close attached names and dispatch nothing", async () => {
  const f = catalogRuntime([
    tool("web_search", { type: "object" }),
    tool("mcp_3p_github_list_issues", { type: "object" }),
  ]);
  await expect(
    callRuntime(f.runtime, "web_serch", {}, signal()),
  ).rejects.toThrow(
    "Tool is not currently attached: web_serch. Did you mean web_search?",
  );
  expect(f.calls).toEqual([]);
});

test("tools without a schema or with permissive schemas dispatch unchanged", async () => {
  const f = catalogRuntime([
    tool("loose", { type: "object" }),
    tool("empty", {}),
    tool("none", undefined),
  ]);
  for (const name of ["loose", "empty", "none"])
    await callRuntime(
      f.runtime,
      name,
      { anything: [1, { x: null }] },
      signal(),
    );
  expect(f.calls.map((c) => c.name)).toEqual(["loose", "empty", "none"]);
});

// ---------- search_tools ----------

test("keyword search returns compact signatures; exact name and detail schema return full schemas", async () => {
  const schema = {
    type: "object",
    properties: { query: { type: "string", description: "Search text" } },
    required: ["query"],
  };
  const f = catalogRuntime([
    tool("web_search", schema),
    tool("web_fetch", {
      type: "object",
      properties: { url: { type: "string" } },
    }),
  ]);
  const keyword = JSON.parse(await searchTools(f.runtime, "web", signal()));
  expect(keyword.tools.length).toBe(2);
  for (const t of keyword.tools) {
    expect(t.inputSchema).toBeUndefined();
    expect(t.signature).toBeString();
  }
  expect(
    keyword.tools.find((t: { name: string }) => t.name === "web_search")
      .signature,
  ).toBe("web_search(args: { query: string })");
  const full = JSON.parse(
    await searchTools(f.runtime, "web", signal(), undefined, "schema"),
  );
  expect(full.tools[0].inputSchema).toBeDefined();
  const exact = JSON.parse(
    await searchTools(f.runtime, "web_search", signal()),
  );
  expect(exact.tools[0].inputSchema).toEqual(schema);
  expect(exact.tools[0].signature).toBe("web_search(args: { query: string })");
});

test("non-object arguments reject only that call, actionably, with zero broker calls", async () => {
  let invoked = 0;
  const r = await execute(
    'const out = []; for (const bad of ["text", 5, null, [1], true]) { try { await tools.call("echo", bad); out.push("ran"); } catch (e) { out.push(e.message); } } try { await tools.echo("text"); out.push("ran"); } catch (e) { out.push(e.message); } const ok = await tools.call("echo", { a: 1 }); return { out, ok };',
    {
      workerPath,
      signal: signal(),
      limits: { ...limits, executionMs: 5000 },
      invoke: async () => {
        invoked++;
        return { text: "ok", isError: false };
      },
    },
  );
  expect(r.status).toBe("completed");
  const v = readWire(r.value, z.looseObject({ out: z.array(z.string()) }));
  expect(v.out.length).toBe(6);
  for (const m of v.out) {
    expect(m).toContain("arguments must be an object");
    expect(m).toContain("No provider call was made");
  }
  expect(invoked).toBe(1);
});
