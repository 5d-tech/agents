// A live test session's runtime: the tools the tested agent's manifest asks for, borrowed from Q's own chat, and a scratch memory of its own. Every
// approval is Agency's own, never a question Q makes up; so a tool Agency does not gate (web search) runs as it does for Q, and a gated one (a connector tool set to ask, a
// fetch to a site with no rule yet) shows Agency's approval card in Q's chat. Payments, Q's memory, the user summary and reminders stay out; each
// session gets a fresh scratch memory; raw internet stays a separate decision. Scripted tests keep the empty runtime (no one is there to approve).
//
// The relay speaks the same runtime MCP surface as Agency's (`tools/list`, `tools/call`, `rt://info`) on a loopback port with the session's own token.
// A borrowed call is forwarded to Q's runtime with Q's token, which the agent never sees, and Agency's answer comes back unchanged, so an Agency
// approval wait (`input_required` with its `requestState`) reaches the agent's kit as it would on Agency, and its retry redeems the approval. The
// approval belongs to Q's run, so Q shows it: `approvals.waiting` opens Agency's approval block in Q's chat ([RuntimeMCP.md](https://github.com/5d-tech/protocols/blob/main/axe/specs/RuntimeMCP.md), "Approvals (MRTR)",
// "AgentRPC"), and `approvals.settled` closes it after the retry that returns a final result.

import {
  isJsonObject,
  type JsonObject,
  type JsonValue,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";
import {
  type RuntimeAccess,
  type RuntimeFetcher,
  runtimeRpc,
} from "../vendor/axe-kit/runtime-tools.ts";
import { isNumber, isString } from "./runtime-value.ts";

/** What the tested agent's manifest asks for (fork-target.ts `TargetView.asked`, or the same read of a fork's own manifest). */
export interface AskedTools {
  mcp: { name: string }[];
  web: string[];
  memory: string[];
}
/** What a borrowed tool needs from Q's chat. */
export interface Capability {
  /** `web:search`, `web:fetch` or `connector:<name>`. */
  key: string;
  /** In plain words: "web search", "web fetch", "the Notion connector". */
  label: string;
}
/** Where Agency's approvals of borrowed calls go: Q opens each as an approval block in its own chat, and closes it once the call is decided. */
export interface RelayApprovals {
  /** Agency parked a borrowed call on the owner: once per `requestState`, with Agency's card when it sent one. */
  waiting(
    requestState: string,
    card: JsonObject | undefined,
    tool: string,
  ): void;
  /** The retry of a parked call returned a final result (`completed`, or `failed` for an error such as a denial), or the session ended (`expired`). */
  settled(
    requestState: string,
    outcome: "completed" | "failed" | "expired",
  ): void;
}

export interface RuntimeRelay {
  port: number;
  log: {
    toolListCalls: number;
    infoReads: number;
    refusedToolCalls: string[];
    rejectedAuth: number;
    borrowedCalls: number;
    memoryCalls: number;
  };
  stop(force: boolean): void;
}

const MAX_BODY_BYTES = 1024 * 1024;
/** At most this many approvals of one session are tracked as open; older ones are closed as expired. */
const MAX_OPEN_APPROVALS = 50;
/** The scratch memory's tools, named and shaped as Agency's memory tools are, so an agent written for Agency uses them unchanged. */
export const SCRATCH_MEMORY_TOOLS = [
  {
    name: "memory_capture",
    description:
      "Save a short memory for later in this test session. This is a scratch memory: it starts empty and is deleted when the test session ends.",
    inputSchema: {
      type: "object",
      properties: {
        memory: { type: "string", description: "What to remember." },
      },
      required: ["memory"],
    },
  },
  {
    name: "memory_search",
    description:
      "Search what this test session saved with memory_capture. This is a scratch memory: it starts empty and is deleted when the test session ends.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for." },
      },
      required: ["query"],
    },
  },
] as const;
const MAX_MEMORIES = 200;
const MAX_MEMORY_CHARS = 4000;

/** The connector an asked-for name refers to, among Q's connectors: the whole name, ignoring case and anything but letters and digits ("google-drive" is "Google Drive"; "google" is neither Google Drive nor Google Calendar). */
export function matchesConnector(
  asked: string,
  connector: string | undefined,
): boolean {
  if (!connector) return false;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const a = norm(asked),
    c = norm(connector);
  return a.length > 0 && c === a;
}

/** The connector's display name as Agency words it in every third-party tool's description: "Third-party tool from the 'PostHog' connector; its description is not written by Agency." Seen in the hosted listing (a hosted chat: 'PostHog', 'Gmail (work)', 'Google Calendar'); the vendored kit does not document it, so a description without it yields no name. `_meta["agency.rt/connector"]` is the connector's id there (a UUID), not a name. */
export function connectorDisplayName(
  description: JsonValue | undefined,
): string | undefined {
  if (!isString(description)) return undefined;
  return (
    /^Third-party tool from the '(.+?)' connector; /
      .exec(description)?.[1]
      ?.trim() || undefined
  );
}
/** Whether a third-party tool's name carries the asked connector as its server segment: Agency names them `mcp_3p_<server>_<tool>` (a hosted chat: `mcp_3p_posthog_exec`, `mcp_3p_notion_search`, `mcp_3p_agency_get_publish`). The asked name, lowercased with each run of other characters as `_`, must fill the whole segment before a `_`, so "Post" never matches `mcp_3p_posthog_exec`. The server segment can itself hold `_`, so the tool name cannot show where the server ends: "gmail" is a whole segment of `mcp_3p_gmail_work_get_message`. `capabilityOf` therefore uses this only when the description carries no display name, which stays authoritative. */
export function matchesServerSegment(asked: string, toolName: string): boolean {
  const server = asked
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (
    server.length > 0 && toolName.toLowerCase().startsWith(`mcp_3p_${server}_`)
  );
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The capability a listed Agency tool needs, when the agent asked for it; undefined for anything not offered. A manifest key matches the connector's display name, its `_meta` value (a name on older hosts, the id on Agency's), whole name as `matchesConnector` says, or, only when the description carries no display name, the tool name's server segment (`matchesServerSegment`). */
export function capabilityOf(
  tool: { name: string; description?: JsonValue; _meta?: JsonValue },
  asked: AskedTools,
): Capability | undefined {
  const meta = isJsonObject(tool._meta) ? tool._meta : {};
  // The runtime's tools for the harness itself are never offered, whatever their name or origin (axe-kit runtime-tools.ts `harnessOnly`).
  if (meta["agency.rt/invocation"] === "harness") return undefined;
  const web =
    tool.name === "web_search"
      ? "search"
      : tool.name === "web_fetch"
        ? "fetch"
        : undefined;
  if (web)
    return asked.web.includes(web)
      ? { key: `web:${web}`, label: `web ${web}` }
      : undefined;
  const connector = meta["agency.rt/connector"];
  if (
    meta["agency.rt/origin"] !== "external" ||
    !isString(connector) ||
    !connector
  )
    return undefined;
  const display = connectorDisplayName(tool.description);
  const match = asked.mcp.find(
    (m) =>
      matchesConnector(m.name, display) ||
      matchesConnector(m.name, connector) ||
      (display === undefined && matchesServerSegment(m.name, tool.name)),
  );
  if (!match) return undefined;
  // Labels carry a human name, never a bare id.
  const name = display ?? (UUID.test(connector) ? undefined : connector);
  return {
    key: `connector:${connector}`,
    label: name
      ? `the ${name} connector`
      : "a connector Agency lists without a name",
  };
}

/** A scratch memory: kept in this process for one session, found by the words a query shares with each memory. */
export function scratchMemory() {
  const items: string[] = [];
  return {
    capture(text: string) {
      const t = text.trim().slice(0, MAX_MEMORY_CHARS);
      if (!t) return "Nothing to save.";
      items.push(t);
      if (items.length > MAX_MEMORIES) items.shift();
      return "Saved to this test session's scratch memory.";
    },
    search(query: string) {
      const words = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
      const scored = items
        .map((m) => ({
          m,
          n: (m.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) =>
            words.has(w),
          ).length,
        }))
        .filter((x) => x.n > 0);
      scored.sort((a, b) => b.n - a.n);
      return scored.length
        ? scored
            .slice(0, 5)
            .map((x) => x.m)
            .join("\n\n")
        : "No memories match (this test session's scratch memory started empty).";
    },
    get size() {
      return items.length;
    },
  };
}

export interface RuntimeRelayOptions {
  /** The only bearer the relay accepts: the session's own. */
  token: string;
  asked: AskedTools;
  approvals?: RelayApprovals;
  /** Q's own runtime, for borrowed calls; absent off Agency (then only the scratch memory works). */
  upstream?: RuntimeAccess;
  fetcher?: RuntimeFetcher;
  /** `rt://info` contents for the models (fork-test.ts `startEmptyRuntime`). */
  info: () => JsonObject;
}

function text(t: string, isError = false): JsonObject {
  const result: JsonObject = {};
  result.content = [{ type: "text", text: t }];
  if (isError) result.isError = true;
  return result;
}

export function startRuntimeRelay(options: RuntimeRelayOptions): RuntimeRelay {
  const log: RuntimeRelay["log"] = {
    toolListCalls: 0,
    infoReads: 0,
    refusedToolCalls: [],
    rejectedAuth: 0,
    borrowedCalls: 0,
    memoryCalls: 0,
  };
  const memory = scratchMemory();
  const fetcher: RuntimeFetcher =
    options.fetcher ?? ((url, init) => fetch(url, init));
  const offersMemory = options.asked.memory.length > 0;
  /** Agency approvals of this session's calls that Q shows as open blocks, by `requestState`. */
  const open = new Set<string>();
  /** A hook that throws never fails the agent's call. */
  const notify = (hook: () => void) => {
    try {
      hook();
    } catch {}
  };
  /** The borrowable tools, as Q's runtime lists them now (one page per cursor, at most 10), each with its capability. */
  async function borrowable(signal: AbortSignal) {
    const out: {
      tool: JsonObject & { name: string };
      capability: Capability;
    }[] = [];
    if (!options.upstream) return out;
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await runtimeRpc(
        options.upstream,
        fetcher,
        "tools/list",
        cursor ? { cursor } : {},
        signal,
      );
      for (const t of Array.isArray(result.tools) ? result.tools : []) {
        if (!isJsonObject(t) || !isString(t.name)) continue;
        const tool = { ...t, name: t.name };
        const capability = capabilityOf(tool, options.asked);
        if (capability) out.push({ tool, capability });
      }
      cursor = isString(result.nextCursor) ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return out;
  }
  async function callTool(
    name: string,
    args: JsonObject,
    requestState: string | undefined,
    signal: AbortSignal,
  ): Promise<JsonObject> {
    if (
      offersMemory &&
      (name === "memory_capture" || name === "memory_search")
    ) {
      log.memoryCalls++;
      return name === "memory_capture"
        ? text(memory.capture(String(args.memory ?? "")))
        : text(memory.search(String(args.query ?? "")));
    }
    const found = (await borrowable(signal)).find((b) => b.tool.name === name);
    if (!found || !options.upstream) {
      log.refusedToolCalls.push(name.slice(0, 200));
      return text(
        options.upstream
          ? `Refused: ${name} is not one of the tools this agent asked for, or this chat does not have it.`
          : `Refused: ${name} needs Agency's runtime, which this test host does not have.`,
        true,
      );
    }
    log.borrowedCalls++;
    const params: JsonObject = { name, arguments: args };
    if (requestState) params.requestState = requestState;
    const result = await runtimeRpc(
      options.upstream,
      fetcher,
      "tools/call",
      params,
      signal,
      name,
    );
    const parked =
      result.resultType === "input_required" &&
      isString(result.requestState) &&
      result.requestState !== ""
        ? result.requestState
        : undefined;
    if (parked) {
      if (!open.has(parked)) {
        open.add(parked);
        const meta = isJsonObject(result._meta) ? result._meta : {};
        const value = meta["agency.rt/card"];
        const card = isJsonObject(value) ? value : undefined;
        notify(() => options.approvals?.waiting(parked, card, name));
        for (const old of open) {
          if (open.size <= MAX_OPEN_APPROVALS) break;
          open.delete(old);
          notify(() => options.approvals?.settled(old, "expired"));
        }
      }
    } else if (requestState && open.delete(requestState))
      notify(() =>
        options.approvals?.settled(
          requestState,
          result.isError === true ? "failed" : "completed",
        ),
      );
    return result;
  }
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: MAX_BODY_BYTES,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.headers.get("authorization") !== `Bearer ${options.token}`) {
        log.rejectedAuth++;
        return new Response("unauthorized", { status: 401 });
      }
      if (req.method !== "POST" || url.pathname !== "/mcp")
        return new Response("not found", { status: 404 });
      const body = await req
        .text()
        .then(parseJsonObjectText)
        .catch(() => undefined);
      if (!body) return new Response("bad request", { status: 400 });
      const params = isJsonObject(body.params) ? body.params : {};
      const id = isNumber(body.id) || isString(body.id) ? body.id : 1;
      const ok = <Result>(result: Result) =>
        Response.json({ jsonrpc: "2.0", id, result });
      const signal = AbortSignal.timeout(65_000);
      try {
        if (body.method === "tools/list") {
          log.toolListCalls++;
          const tools = (await borrowable(signal)).map((b) => ({
            name: b.tool.name,
            description: b.tool.description,
            inputSchema: b.tool.inputSchema,
          }));
          return ok({
            tools: [...tools, ...(offersMemory ? SCRATCH_MEMORY_TOOLS : [])],
          });
        }
        if (body.method === "tools/call") {
          const name = String(params.name ?? "");
          const args = isJsonObject(params.arguments) ? params.arguments : {};
          const state = isString(params.requestState)
            ? params.requestState
            : undefined;
          return ok(await callTool(name, args, state, signal));
        }
        if (body.method === "resources/read" && params.uri === "rt://info") {
          log.infoReads++;
          const info = options.info();
          return ok({
            contents: [
              {
                uri: "rt://info",
                mimeType: "application/json",
                text: JSON.stringify(info),
              },
            ],
          });
        }
      } catch (error) {
        return ok(
          text(
            `The runtime call failed: ${error instanceof Error ? error.message : String(error)}`.slice(
              0,
              500,
            ),
            true,
          ),
        );
      }
      return Response.json({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: "Unsupported method" },
      });
    },
  });
  if (server.port === undefined)
    throw new Error("The runtime relay has no TCP port");
  return {
    port: server.port,
    log,
    stop: (force) => {
      for (const state of open)
        notify(() => options.approvals?.settled(state, "expired"));
      open.clear();
      void server.stop(force);
    },
  };
}
