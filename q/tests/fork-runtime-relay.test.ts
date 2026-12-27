// A live test session's runtime (Dec 4, 2026, the user's design): the tested agent borrows from Q's chat only the tools its manifest asks for, and
// every approval is Agency's own: its approval waits pass through unchanged and are reported to Q (to show in its chat), never replaced by a question
// of Q's; payments, Q's memory, the user summary and the harness's tools are never offered; the agent gets a scratch memory of its own. A fake of
// Agency's runtime MCP stands in for Q's.
import { afterAll, expect, test } from "bun:test";
import {
  isJsonObject,
  type JsonObject,
  type JsonValue,
} from "@portal-protocol/core/v1";
import {
  capabilityOf,
  connectorDisplayName,
  matchesConnector,
  matchesServerSegment,
  scratchMemory,
  startRuntimeRelay,
} from "../src/fork-runtime-relay.ts";
import { startEmptyRuntime } from "../src/fork-test.ts";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

interface CatalogTool {
  name: string;
  description: string;
  inputSchema: JsonObject;
  _meta: JsonObject;
}

const AGENCY_TOOLS: CatalogTool[] = [
  {
    name: "web_search",
    description: "Search the web",
    inputSchema: { type: "object" },
    _meta: { "agency.rt/origin": "host" },
  },
  {
    name: "web_fetch",
    description: "Fetch a page",
    inputSchema: { type: "object" },
    _meta: { "agency.rt/origin": "host" },
  },
  {
    name: "pay",
    description: "Pay",
    inputSchema: { type: "object" },
    _meta: { "agency.rt/origin": "host" },
  },
  {
    name: "memory_search",
    description: "Q's memory",
    inputSchema: { type: "object" },
    _meta: { "agency.rt/origin": "host" },
  },
  {
    name: "compact_context",
    description: "harness only",
    inputSchema: { type: "object" },
    _meta: { "agency.rt/invocation": "harness" },
  },
  {
    name: "notion_search",
    description: "Search Notion",
    inputSchema: { type: "object" },
    _meta: { "agency.rt/origin": "external", "agency.rt/connector": "Notion" },
  },
  {
    name: "gmail_send",
    description: "Send mail",
    inputSchema: { type: "object" },
    _meta: { "agency.rt/origin": "external", "agency.rt/connector": "Gmail" },
  },
];
const calls: { auth: string | null; params: JsonObject }[] = [];
let approvalWaits = 0;
const agency = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const body = readJsonRecord(await req.json());
    const params = isJsonObject(body.params) ? body.params : {};
    calls.push({ auth: req.headers.get("authorization"), params });
    const ok = <T>(result: T) =>
      Response.json({ jsonrpc: "2.0", id: body.id, result });
    if (body.method === "tools/list") return ok({ tools: AGENCY_TOOLS });
    if (body.method === "tools/call") {
      if (
        params.name === "notion_search" &&
        !params.requestState &&
        approvalWaits-- > 0
      )
        return ok({
          resultType: "input_required",
          requestState: "agency-approval-1",
          _meta: { "agency.rt/card": { title: "Notion search" } },
        });
      return ok({
        content: [
          {
            type: "text",
            text: `agency ran ${params.name} ${JSON.stringify(params.arguments)}${params.requestState ? ` with ${params.requestState}` : ""}`,
          },
        ],
      });
    }
    return ok({});
  },
});
afterAll(() => agency.stop(true));
const upstream = {
  mcpUrl: `http://127.0.0.1:${agency.port}/mcp`,
  bearer: "q-runtime-secret",
};
const asked = { mcp: [{ name: "notion" }], web: ["search"], memory: ["owned"] };

function relay(over: Partial<Parameters<typeof startRuntimeRelay>[0]> = {}) {
  const asks: string[] = [];
  const r = startRuntimeRelay({
    token: "session-token",
    asked,
    approvals: {
      waiting: (state, card, tool) =>
        void asks.push(`waiting ${state} ${tool} ${JSON.stringify(card)}`),
      settled: (state, outcome) =>
        void asks.push(`settled ${state} ${outcome}`),
    },
    upstream,
    info: () => ({ version: 1 }),
    ...over,
  });
  const rpc = async (
    method: string,
    params: JsonValue = {},
    token = "session-token",
  ) => {
    const res = await fetch(`http://127.0.0.1:${r.port}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }),
    });
    if (res.status !== 200) {
      const fault: JsonObject = {};
      fault.httpStatus = res.status;
      return fault;
    }
    return readJsonRecord(readJsonRecord(await res.json()).result);
  };
  return { r, rpc, asks };
}

const toolNames = (result: JsonObject) =>
  readJsonRecords(result.tools).map((tool) => tool.name);
const firstText = (result: JsonObject) =>
  readJsonRecords(result.content)[0]?.text;

test("only what the agent asked for is offered: its web capability and its connector; never pay, Q's memory, other connectors or the harness's tools", () => {
  const offered = AGENCY_TOOLS.map((t) => [
    t.name,
    capabilityOf(t, asked)?.key ?? null,
  ]);
  expect(offered).toEqual([
    ["web_search", "web:search"],
    ["web_fetch", null],
    ["pay", null],
    ["memory_search", null],
    ["compact_context", null],
    ["notion_search", "connector:Notion"],
    ["gmail_send", null],
  ]);
  const webFetch = AGENCY_TOOLS.find((tool) => tool.name === "web_fetch");
  if (!webFetch) throw Error("Missing web fetch fixture");
  expect(
    capabilityOf(webFetch, { ...asked, web: ["search", "fetch"] })?.label,
  ).toBe("web fetch");
  // A tool the runtime marks for the harness stays out even under an offered name or connector.
  expect(
    capabilityOf(
      { name: "web_search", _meta: { "agency.rt/invocation": "harness" } },
      asked,
    ),
  ).toBeUndefined();
  expect(
    capabilityOf(
      {
        name: "notion_admin",
        _meta: {
          "agency.rt/invocation": "harness",
          "agency.rt/origin": "external",
          "agency.rt/connector": "Notion",
        },
      },
      asked,
    ),
  ).toBeUndefined();
  expect(matchesConnector("notion", "Notion")).toBe(true);
  expect(matchesConnector("google-drive", "Google Drive")).toBe(true);
  expect(matchesConnector("notion", "Gmail")).toBe(false);
  expect(matchesConnector("", "Gmail")).toBe(false);
  // Whole names only: a prefix names no connector, either way round.
  expect(matchesConnector("google", "Google Drive")).toBe(false);
  expect(matchesConnector("g", "Gmail")).toBe(false);
  expect(matchesConnector("google-drive-extra", "Google Drive")).toBe(false);
});

// The hosted shape (a hosted chat, Dec 3, 2026): `_meta["agency.rt/connector"]` is the connector's id; its name is only in the description's prefix.
const hosted = (name: string, id: string, tool: string) => ({
  name,
  description: `Third-party tool from the '${tool}' connector; its description is not written by Agency. Runs a query.`,
  inputSchema: { type: "object" },
  _meta: { "agency.rt/origin": "external", "agency.rt/connector": id },
});
const POSTHOG_ID = "10000000-0000-4000-8000-000000000002";
const want = (...names: string[]) => ({
  mcp: names.map((name) => ({ name })),
  web: [],
  memory: [],
});
test("a manifest key names the connector by its display name when Agency's meta carries an id (regression: posthog never matched)", () => {
  const posthog = hosted("mcp_3p_posthog_exec", POSTHOG_ID, "PostHog");
  expect(capabilityOf(posthog, want("posthog"))).toEqual({
    key: `connector:${POSTHOG_ID}`,
    label: "the PostHog connector",
  });
  // Two connectors sharing a display name keep different keys (the id, stable across renames).
  expect(
    capabilityOf(hosted("t", "id-one", "Notes"), want("notes"))?.key,
  ).not.toBe(capabilityOf(hosted("t", "id-two", "Notes"), want("notes"))?.key);
  // The id still works as a key; the label still has the name, never the bare id.
  expect(capabilityOf(posthog, want(POSTHOG_ID))?.label).toBe(
    "the PostHog connector",
  );
  // Normalized whole names: "Gmail (work)" is "gmail-work"; "gmail" and "google" name neither it nor Google Calendar.
  const gmail = hosted("mcp_3p_gmail_work_get_message", "a1", "Gmail (work)");
  expect(capabilityOf(gmail, want("gmail-work"))?.label).toBe(
    "the Gmail (work) connector",
  );
  expect(capabilityOf(gmail, want("gmail"))).toBeUndefined();
  expect(
    capabilityOf(
      hosted("mcp_3p_google_calendar_list_events", "a2", "Google Calendar"),
      want("google"),
    ),
  ).toBeUndefined();
  // Other connectors and harness-only tools stay out; a tool Agency does not name never shows its id.
  expect(
    capabilityOf(hosted("mcp_3p_linear_x", "a3", "Linear"), want("posthog")),
  ).toBeUndefined();
  expect(
    capabilityOf(
      {
        ...posthog,
        _meta: { ...posthog._meta, "agency.rt/invocation": "harness" },
      },
      want("posthog"),
    ),
  ).toBeUndefined();
  const bare = { name: "t", description: "no prefix", _meta: posthog._meta };
  expect(capabilityOf(bare, want("posthog"))).toBeUndefined();
  expect(capabilityOf(bare, want(POSTHOG_ID))?.label).not.toContain(POSTHOG_ID);
  expect(
    connectorDisplayName("Third-party tool from the 'PostHog' connector; x"),
  ).toBe("PostHog");
  expect(connectorDisplayName(undefined)).toBeUndefined();
});

test("a manifest key also matches the tool name's mcp_3p_<server> segment, whole segment only, when the description carries no name", () => {
  const plain = (name: string, id: string) => ({
    name,
    description: "Runs a query.",
    _meta: { "agency.rt/origin": "external", "agency.rt/connector": id },
  });
  expect(
    capabilityOf(plain("mcp_3p_posthog_exec", POSTHOG_ID), want("posthog")),
  ).toEqual({
    key: `connector:${POSTHOG_ID}`,
    label: "a connector Agency lists without a name",
  });
  expect(
    capabilityOf(
      plain("mcp_3p_google_calendar_list_events", "a2"),
      want("Google Calendar"),
    )?.key,
  ).toBe("connector:a2");
  expect(
    capabilityOf(plain("mcp_3p_posthog_exec", POSTHOG_ID), want("post")),
  ).toBeUndefined();
  // Without a display name the tool name cannot show where the server ends, so "google" does match a Google Calendar tool here; with the name (above) it does not.
  expect(
    capabilityOf(
      plain("mcp_3p_google_calendar_list_events", "a2"),
      want("google"),
    )?.key,
  ).toBe("connector:a2");
  expect(
    capabilityOf(
      hosted("mcp_3p_google_calendar_list_events", "a2", "Google Calendar"),
      want("google"),
    ),
  ).toBeUndefined();
  expect(
    capabilityOf(plain("posthog_exec", POSTHOG_ID), want("posthog")),
  ).toBeUndefined();
  expect(
    matchesServerSegment("Gmail (work)", "mcp_3p_gmail_work_get_message"),
  ).toBe(true);
  expect(matchesServerSegment("", "mcp_3p__x")).toBe(false);
});

test("the list shows the borrowable tools and the scratch memory; a wrong token gets nothing", async () => {
  const { r, rpc } = relay();
  try {
    const list = await rpc("tools/list");
    expect(toolNames(list)).toEqual([
      "web_search",
      "notion_search",
      "memory_capture",
      "memory_search",
    ]);
    expect((await rpc("tools/list", {}, "wrong")).httpStatus).toBe(401);
    expect(r.log.rejectedAuth).toBe(1);
    // Q's own token goes to Agency; the session's token never does.
    expect(calls.every((c) => c.auth === "Bearer q-runtime-secret")).toBe(true);
  } finally {
    r.stop(true);
  }
});

test("a tool Agency does not gate runs on Agency at once: Q asks nothing of its own", async () => {
  const { r, rpc, asks } = relay();
  try {
    const ran = await rpc("tools/call", {
      name: "web_search",
      arguments: { query: "bad bunny" },
    });
    expect(firstText(ran)).toBe('agency ran web_search {"query":"bad bunny"}');
    expect(ran.resultType).toBeUndefined();
    expect(asks).toEqual([]);
    expect(r.log.borrowedCalls).toBe(1);
  } finally {
    r.stop(true);
  }
});

test("an Agency approval wait reaches the agent unchanged, and its retry carries Agency's requestState back", async () => {
  approvalWaits = 1;
  const { r, rpc, asks } = relay();
  try {
    const wait = await rpc("tools/call", {
      name: "notion_search",
      arguments: { q: "notes" },
    });
    expect(wait).toMatchObject({
      resultType: "input_required",
      requestState: "agency-approval-1",
      _meta: { "agency.rt/card": { title: "Notion search" } },
    });
    // Q is told once, with Agency's own card, so it can show Agency's approval in its chat.
    expect(asks).toEqual([
      'waiting agency-approval-1 notion_search {"title":"Notion search"}',
    ]);
    const done = await rpc("tools/call", {
      name: "notion_search",
      arguments: { q: "notes" },
      requestState: "agency-approval-1",
    });
    expect(firstText(done)).toBe(
      'agency ran notion_search {"q":"notes"} with agency-approval-1',
    );
    expect(asks).toEqual([
      'waiting agency-approval-1 notion_search {"title":"Notion search"}',
      "settled agency-approval-1 completed",
    ]);
    // A parked call left open when the session ends is closed as expired.
    approvalWaits = 1;
    await rpc("tools/call", {
      name: "notion_search",
      arguments: { q: "later" },
    });
    r.stop(true);
    expect(asks.at(-1)).toBe("settled agency-approval-1 expired");
  } finally {
    r.stop(true);
  }
});

test("a tool the agent did not ask for is refused without asking; without Agency's runtime only the scratch memory works", async () => {
  const { r, rpc, asks } = relay();
  const off = relay({ upstream: undefined });
  try {
    for (const name of ["pay", "gmail_send", "compact_context", "web_fetch"]) {
      const out = await rpc("tools/call", { name, arguments: {} });
      expect(out.isError).toBe(true);
    }
    expect(asks).toEqual([]);
    expect(toolNames(await off.rpc("tools/list"))).toEqual([
      "memory_capture",
      "memory_search",
    ]);
    expect(
      firstText(
        await off.rpc("tools/call", { name: "web_search", arguments: {} }),
      ),
    ).toContain("needs Agency's runtime");
  } finally {
    r.stop(true);
    off.r.stop(true);
  }
});

test("each session's scratch memory starts empty, keeps what it saves, finds it by shared words, and is its own", async () => {
  const a = relay(),
    b = relay();
  try {
    expect(
      firstText(
        await a.rpc("tools/call", {
          name: "memory_search",
          arguments: { query: "bad bunny" },
        }),
      ),
    ).toContain("started empty");
    await a.rpc("tools/call", {
      name: "memory_capture",
      arguments: { memory: "Bad Bunny: dembow at 90 bpm, reggaeton" },
    });
    expect(
      firstText(
        await a.rpc("tools/call", {
          name: "memory_search",
          arguments: { query: "bunny tempo" },
        }),
      ),
    ).toContain("dembow at 90 bpm");
    expect(
      firstText(
        await b.rpc("tools/call", {
          name: "memory_search",
          arguments: { query: "bunny" },
        }),
      ),
    ).toContain("started empty");
    expect(
      calls.some(
        (c) =>
          c.params?.name === "memory_capture" ||
          c.params?.name === "memory_search",
      ),
    ).toBe(false); // never Agency's memory
    const m = scratchMemory();
    expect(m.capture("   ")).toBe("Nothing to save.");
    expect(m.size).toBe(0);
    // A manifest that asks for no memory gets no memory tools.
    const none = relay({ asked: { ...asked, memory: [] } });
    expect(toolNames(await none.rpc("tools/list"))).toEqual([
      "web_search",
      "notion_search",
    ]);
    none.r.stop(true);
  } finally {
    a.r.stop(true);
    b.r.stop(true);
  }
});

test("the nested runtimes reject non-object requests without forwarding them", async () => {
  const { r } = relay();
  const empty = startEmptyRuntime("session-token");
  const before = calls.length;
  try {
    for (const port of [r.port, empty.port]) {
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: {
          authorization: "Bearer session-token",
          "content-type": "application/json",
        },
        body: "null",
      });
      expect(response.status).toBe(400);
    }
    expect(calls).toHaveLength(before);
  } finally {
    r.stop(true);
    empty.stop(true);
  }
});
