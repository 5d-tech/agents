// Q asks for a missing Agency connector inside the chat (Agency's `request_connector` card), instead of sending the user to
// Agency's Connectors page (a hosted chat, Dec 4, 2026: "On Agency's Connectors page, attach it to this chat").
// Agency offers `request_connector` only for MCP servers the manifest declares as optional (https://github.com/5d-tech/protocols/blob/main/axe/specs/RuntimeMCP.md).
import { expect, test } from "bun:test";
import agentJson from "../agent.json";
import { limits } from "../src/config.ts";
import { helpFor } from "../src/help-topics.ts";
import { callRuntime, searchTools } from "../src/runtime.ts";
import type {
  RuntimeTool,
  RuntimeTools,
} from "../vendor/axe-kit/runtime-tools.ts";

const system = await Bun.file(
  new URL("../prompts/system.md", import.meta.url),
).text();

test("Q declares Agency's MCP as its one optional connector, so Agency offers request_connector in every chat", () => {
  expect(agentJson.runtime.mcp).toEqual({
    agency: {
      type: "http",
      url: "https://app.agency/mcp",
      required: false,
      auth: "oauth",
    },
  });
});

test("the prompt says to request a missing connector in the chat, and to ask the user only when it cannot", () => {
  // Agency offers request_connector only for the manifest's declared servers (here `agency`), so other services are still attached by hand (last-pass review, Dec 4, 2026).
  expect(system).toContain(
    'If a needed Agency tool is absent, call `request_connector({key:"agency"})`: the user connects it here, so never send them to another page for it. For any other missing service, ask them to attach it.',
  );
});

test("the fork guide requests the Agency connector before any manual Connectors-page steps", () => {
  const guide = helpFor("fork").text;
  const request = guide.indexOf(
    'call `request_connector` with `{key:"agency"}`',
  );
  const manual = guide.indexOf("Open Agency's Connectors page");
  expect(request).toBeGreaterThan(0);
  expect(manual).toBeGreaterThan(request);
});

// Guard (passes on the code before this change): the existing approval wait and fresh catalog already carry the flow.
test("guard: Q waits on the request_connector card, and the connector's tools are found by the next search", async () => {
  const tool = (name: string, connector?: string): RuntimeTool => ({
    name,
    description: name,
    inputSchema: { type: "object" },
    origin: connector ? "external" : "host",
    connector,
    gated: false,
  });
  let connected = false;
  const seen: string[] = [];
  const runtime: RuntimeTools = {
    listTools: async () => [
      tool("request_connector"),
      ...(connected ? [tool("mcp_3p_agency_publish_agent", "agency")] : []),
    ],
    callTool: async (name, args) => (
      seen.push(`call ${name} ${JSON.stringify(args)}`),
      {
        text: "",
        isError: false,
        awaitingApproval: true,
        requestState: "card-1",
      }
    ),
    redeem: async (_name, _args, state) => {
      seen.push(`redeem ${state}`);
      connected = true;
      return {
        text: 'Your user connected "agency".',
        isError: false,
        awaitingApproval: false,
      };
    },
    park: () => {},
    isParked: () => false,
  };
  const signal = new AbortController().signal;
  expect(
    JSON.parse(await searchTools(runtime, "publish_agent", signal)).tools.map(
      (t: RuntimeTool) => t.name,
    ),
  ).not.toContain("mcp_3p_agency_publish_agent");
  const cards: string[] = [];
  const outcome = await callRuntime(
    runtime,
    "request_connector",
    { key: "agency" },
    signal,
    { waiting: (id) => cards.push(id), settled: () => {} },
    { ...limits, approvalPollMs: 5 },
  );
  expect(outcome).toMatchObject({ isError: false, awaitingApproval: false });
  expect(cards).toEqual(["card-1"]);
  expect(seen).toEqual([
    'call request_connector {"key":"agency"}',
    "redeem card-1",
  ]);
  expect(
    JSON.parse(await searchTools(runtime, "publish_agent", signal)).tools.map(
      (t: RuntimeTool) => t.name,
    ),
  ).toContain("mcp_3p_agency_publish_agent");
});
