// An agent's reach into the Agency runtime: the tools a session may use
// beyond the agent's own (web search, memory, and any service the user
// connected). The runtime serves them as a stateless MCP server at
// `$RT_URL/mcp` (axe/specs/RuntimeMCP.md); this file is the small client the
// harness needs, not a general MCP library.
//
// The set of tools is dynamic. It is assembled per request from the session's
// grants, so it differs between sessions and can change within one: the user
// may attach a service the manifest never asked for. Nothing here is cached
// across calls except pending approvals. The model never sees this list on
// every turn: the brain offers a `show_tools` catalog and a `use_tool` call,
// and asks the runtime only when the model asks.

import { isRecord, readString } from "@5d-tech/agent-core";
import {
  canonicalJson,
  type JsonObject,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";

/** The per-request envelope the profile requires (revision 2026-07-28). */
const ENVELOPE = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

/** A search or a connector call answers well within this. */
const RUNTIME_TIMEOUT_MS = 60_000;

/** The tool metadata keys the runtime's aggregation sets. */
const META_CONNECTOR = "agency.rt/connector";
const META_ORIGIN = "agency.rt/origin";
const META_APPROVAL = "agency.rt/approval";
/** The `input_required` result's card for the approval (RuntimeMCP.md,
 * "Approvals (MRTR)"). */
const META_CARD = "agency.rt/card";
/** Marks a tool the runtime serves to the HARNESS, not to a model:
 * `compact_context` is the one today. It registers for every authenticated
 * session, spends the chat's compaction budget, and carries a large
 * checkpoint schema. An agent built on this kit has no use for it. */
const META_INVOCATION = "agency.rt/invocation";

/** Where and how to reach the runtime's MCP endpoint. */
export interface RuntimeAccess {
  mcpUrl: string;
  bearer: string;
}

/** One tool as the runtime lists it. */
export interface RuntimeTool {
  name: string;
  description: string;
  inputSchema: JsonValue;
  /** "host" for the runtime's own tools, "external" for a connected service. */
  origin: "host" | "external";
  /** The connected service the tool belongs to, when it is external. */
  connector: string | undefined;
  /** True when each call waits for the owner's approval. */
  gated: boolean;
}

/** One image a tool returned. */
export interface RuntimeImage {
  mimeType: string;
  /** Base64. */
  data: string;
}

/** One audio clip a tool returned (an MCP `audio` block). */
export interface RuntimeAudio {
  mimeType: string;
  /** Base64. */
  data: string;
}

/** One file a tool returned as an embedded resource with a `blob` (a PDF
 * from `web_fetch`). */
export interface RuntimeBlobResource {
  /** The resource's URI: for `web_fetch`, the final URL. Untrusted. */
  uri: string;
  mimeType: string;
  /** Base64. */
  blob: string;
}

/** What one call produced. Every field is an outcome the model can read. */
export interface RuntimeToolOutcome {
  /** The text parts of the result, joined. */
  text: string;
  /** The tool ran and reported a failure. */
  isError: boolean;
  /** The call waits for the owner's approval; nothing ran. */
  awaitingApproval: boolean;
  /** The image parts of the result, base64, as the runtime sent them. */
  images?: RuntimeImage[];
  /** The audio parts of the result, base64, as the runtime sent them. */
  audio?: RuntimeAudio[];
  /** The embedded resources of the result that carry a `blob`. */
  blobs?: RuntimeBlobResource[];
  /** The result's `structuredContent`, when it has one. Untrusted JSON. */
  structured?: JsonObject;
  /** While it waits: the state a retry echoes (RuntimeMCP.md, "Approvals
   * (MRTR)"). Correlation only; it grants nothing. */
  requestState?: string;
  /** While it waits: the approval's card, as the runtime sent it
   * (`_meta["agency.rt/card"]`). A client that opens a block for the wait
   * copies it unchanged into the block's `payload.card` (Portal.md,
   * "Blocks"). Untrusted JSON. */
  card?: JsonObject;
}

/**
 * The payload of the block that a call parked on an approval opens
 * (RuntimeMCP.md, "Approvals (MRTR)"; Portal.md, "Blocks"): the approval
 * id, which is the `requestState`, and the runtime's card copied unchanged
 * when it sent one.
 */
export function approvalBlockBody(
  requestState: string,
  card: JsonObject | undefined,
): JsonObject {
  const payload: JsonObject = { approvalId: requestState };
  if (card !== undefined) payload.card = structuredClone(card);
  return payload;
}

/** The runtime's tools, as the brain uses them; tests inject a fake. */
export interface RuntimeTools {
  /** The tools this session may use, as the runtime reports them now.
   * Tools the runtime marks for the harness are left out: they are this
   * program's own maintenance verbs, not the model's. */
  listTools(signal: AbortSignal): Promise<RuntimeTool[]>;
  /** Calls one tool. A fault (no runtime, a refused token, a malformed
   * answer, a tool reserved for the harness) rejects; an outcome, including
   * an error the tool reported, resolves. */
  callTool(
    name: string,
    args: JsonObject,
    signal: AbortSignal,
  ): Promise<RuntimeToolOutcome>;
  /** Retries a call that waits for approval, echoing `requestState`. It
   * resolves to the result once the owner approved (the runtime runs the
   * call at most once), to an in-band error once the approval is denied,
   * expired or consumed, and to `awaitingApproval` while the owner has not
   * decided. Faults reject, as for `callTool`. */
  redeem(
    name: string,
    args: JsonObject,
    requestState: string,
    signal: AbortSignal,
  ): Promise<RuntimeToolOutcome>;
  /** Records a call that waits for approval, as read back from a session's
   * log, so that the same call made again echoes its state. */
  park(name: string, args: JsonObject, requestState: string): void;
  /** Whether a call still waits here: false once a retry resolved it. */
  isParked(name: string, args: JsonObject): boolean;
}

/** The part of `fetch` the client uses; tests pass a function. */
export type RuntimeFetcher = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

/**
 * Resolves runtime access from the environment. In a sandbox the platform
 * sets `RT_URL` and `AGRT_AUTH_TOKEN`, the same token that authorizes the
 * model broker. On a developer's machine neither is set, and the agent has no
 * runtime tools. The deprecated alias `AGENCY_RUNTIME_URL` is not read
 * (axe/specs/Harness.md).
 */
export function runtimeAccessFrom(
  env: Record<string, string | undefined>,
): RuntimeAccess | undefined {
  const root = env.RT_URL?.trim();
  const bearer = env.AGRT_AUTH_TOKEN?.trim();
  if (!root || !bearer) return undefined;
  return { mcpUrl: `${root.replace(/\/$/u, "")}/mcp`, bearer };
}

/** Says what an HTTP fault from the runtime means for the user. */
function runtimeFaultMessage(status: number): string {
  if (status === 401 || status === 403)
    return "the runtime refused my credentials";
  if (status === 429) return "the runtime is rate limited right now";
  return `the runtime answered HTTP ${status}`;
}

/** One listed entry: the tool, and whether the runtime marked it for the
 * harness rather than for a model. */
interface ListedTool {
  tool: RuntimeTool;
  harnessOnly: boolean;
}

/** Reads one listed tool, or nothing when the entry has no usable name. */
function runtimeToolFrom(value: JsonValue): ListedTool[] {
  if (!isRecord(value)) return [];
  const name = readString(value.name);
  if (!name) return [];
  const meta = isRecord(value._meta) ? value._meta : {};
  return [
    {
      harnessOnly: meta[META_INVOCATION] === "harness",
      tool: {
        name,
        description: readString(value.description) ?? "",
        inputSchema: value.inputSchema ?? { type: "object" },
        origin: meta[META_ORIGIN] === "external" ? "external" : "host",
        connector: readString(meta[META_CONNECTOR]),
        gated: meta[META_APPROVAL] === "gated",
      },
    },
  ];
}

/** The image parts of a call result that have a type and data. */
function resultImages(result: JsonObject): RuntimeImage[] {
  if (!Array.isArray(result.content)) return [];
  return result.content.flatMap((part) => {
    if (!isRecord(part) || part.type !== "image") return [];
    const mimeType = readString(part.mimeType);
    const data = readString(part.data);
    return mimeType && data ? [{ mimeType, data }] : [];
  });
}

/** The audio parts of a call result that have a type and data. */
function resultAudio(result: JsonObject): RuntimeAudio[] {
  if (!Array.isArray(result.content)) return [];
  return result.content.flatMap((part) => {
    if (!isRecord(part) || part.type !== "audio") return [];
    const mimeType = readString(part.mimeType);
    const data = readString(part.data);
    return mimeType && data ? [{ mimeType, data }] : [];
  });
}

/** The embedded resources of a call result that have a URI, a type and a
 * `blob`. A resource with `text` instead is not a blob. */
function resultBlobs(result: JsonObject): RuntimeBlobResource[] {
  if (!Array.isArray(result.content)) return [];
  return result.content.flatMap((part) => {
    if (!isRecord(part) || part.type !== "resource") return [];
    if (!isRecord(part.resource)) return [];
    const uri = readString(part.resource.uri);
    const mimeType = readString(part.resource.mimeType);
    const blob = readString(part.resource.blob);
    return uri && mimeType && blob ? [{ uri, mimeType, blob }] : [];
  });
}

/** The text of a call result: its text parts, in order. */
function resultText(result: JsonObject): string {
  if (!Array.isArray(result.content)) return "";
  return result.content
    .flatMap((part) =>
      isRecord(part) && part.type === "text"
        ? [readString(part.text) ?? ""]
        : [],
    )
    .join("\n");
}

/** The key under which a call's pending approval is remembered. The
 * arguments are canonicalized, because the runtime binds an approval to the
 * canonical argument hash: the same call with its keys in another order is
 * the same call, and must redeem the approval rather than raise a new one. */
const approvalKey = (name: string, args: JsonObject): string =>
  `${name} ${canonicalJson(args)}`;

/**
 * Sends one JSON-RPC request to the runtime's MCP endpoint, with the
 * per-request envelope and a deadline of its own. A fault (a refused token,
 * an HTTP error, a JSON-RPC error, a malformed answer) throws; the result
 * object comes back. `name` is the `Mcp-Name` header: the tool name of a
 * `tools/call`, the URI of a `resources/read`.
 */
export async function runtimeRpc(
  access: RuntimeAccess,
  fetcher: RuntimeFetcher,
  method: string,
  params: JsonObject,
  signal: AbortSignal,
  name?: string,
): Promise<JsonObject> {
  const headers = new Headers({
    authorization: `Bearer ${access.bearer}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": ENVELOPE["io.modelcontextprotocol/protocolVersion"],
    "mcp-method": method,
  });
  if (name !== undefined) headers.set("mcp-name", name);
  const deadline = AbortSignal.timeout(RUNTIME_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetcher(access.mcpUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: { ...params, _meta: ENVELOPE },
      }),
      signal: AbortSignal.any([signal, deadline]),
    });
  } catch (error) {
    if (deadline.aborted && !signal.aborted)
      throw new Error(
        `the runtime did not answer within ${RUNTIME_TIMEOUT_MS / 1000} seconds`,
      );
    throw error;
  }
  if (!response.ok) throw new Error(runtimeFaultMessage(response.status));
  const body = parseJsonText(await response.text());
  if (!isRecord(body))
    throw new Error("the runtime answered in no shape I know");
  if (isRecord(body.error)) {
    const message = readString(body.error.message) ?? "unknown error";
    throw new Error(`the runtime refused the request: ${message}`);
  }
  if (!isRecord(body.result))
    throw new Error("the runtime answered with no result");
  return body.result;
}

/** Builds the production client for one runtime access. */
export function createRuntimeTools(
  access: RuntimeAccess,
  fetcher: RuntimeFetcher = fetch,
): RuntimeTools {
  // Approvals are multi-round-trip: a gated call parks on the owner, and the
  // retry must echo the request state it was given. Keyed by the call, so a
  // repeated identical call redeems the approval instead of asking again.
  const pending = new Map<string, string>();
  // Names the runtime marked for the harness. The catalog never shows them,
  // so a model could only name one from its own training; the set closes
  // that path too. Refreshed by every listing.
  const harnessOnly = new Set<string>();
  let listedOnce = false;

  /** Lists, recording which names are the harness's. */
  async function listVisible(signal: AbortSignal): Promise<RuntimeTool[]> {
    const result = await runtimeRpc(access, fetcher, "tools/list", {}, signal);
    const listed = Array.isArray(result.tools)
      ? result.tools.flatMap(runtimeToolFrom)
      : [];
    harnessOnly.clear();
    for (const entry of listed)
      if (entry.harnessOnly) harnessOnly.add(entry.tool.name);
    listedOnce = true;
    return listed.flatMap((entry) => (entry.harnessOnly ? [] : [entry.tool]));
  }

  /** Makes sure one listing has happened, so the harness's own tools are
   * known before the first call. A listing that fails does not block the
   * call: the runtime is unreachable, and the call will say so itself. */
  async function ensureListed(signal: AbortSignal): Promise<void> {
    if (listedOnce) return;
    try {
      await listVisible(signal);
    } catch {
      // Left for the call to report.
    }
  }

  return {
    listTools: listVisible,
    async callTool(name, args, signal) {
      await ensureListed(signal);
      return call(name, args, pending.get(approvalKey(name, args)), signal);
    },
    async redeem(name, args, requestState, signal) {
      await ensureListed(signal);
      return call(name, args, requestState, signal);
    },
    park(name, args, requestState) {
      pending.set(approvalKey(name, args), requestState);
    },
    isParked(name, args) {
      return pending.has(approvalKey(name, args));
    },
  };

  /** One `tools/call`, echoing `state` when given. A call that waits keeps
   * its state under the call; any other answer drops it. */
  async function call(
    name: string,
    args: JsonObject,
    state: string | undefined,
    signal: AbortSignal,
  ): Promise<RuntimeToolOutcome> {
    if (harnessOnly.has(name))
      throw new Error(
        `${name} is the harness's own maintenance tool, not one this agent may call`,
      );
    const key = approvalKey(name, args);
    const params: JsonObject = { name, arguments: args };
    if (state !== undefined) params.requestState = state;
    const result = await runtimeRpc(
      access,
      fetcher,
      "tools/call",
      params,
      signal,
      name,
    );
    if (result.resultType === "input_required") {
      const requestState = readString(result.requestState) ?? state;
      if (requestState) pending.set(key, requestState);
      const outcome: RuntimeToolOutcome = {
        text: "",
        isError: false,
        awaitingApproval: true,
      };
      if (requestState) outcome.requestState = requestState;
      const card = isRecord(result._meta) ? result._meta[META_CARD] : undefined;
      if (isRecord(card)) outcome.card = card;
      return outcome;
    }
    pending.delete(key);
    const outcome: RuntimeToolOutcome = {
      text: resultText(result),
      isError: result.isError === true,
      awaitingApproval: false,
    };
    if (isRecord(result.structuredContent))
      outcome.structured = result.structuredContent;
    const images = resultImages(result);
    if (images.length > 0) outcome.images = images;
    const audio = resultAudio(result);
    if (audio.length > 0) outcome.audio = audio;
    const blobs = resultBlobs(result);
    if (blobs.length > 0) outcome.blobs = blobs;
    return outcome;
  }
}
