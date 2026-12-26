// Download an Open (public) agent's bundle from the Agency platform, with no login.
// Wire: Connect unary JSON with a handle or agent ID and an optional version.
// -> {agentId, bundleId, name, version, sha256, sizeBytes ("123" as a string), downloadUrl (a short-lived presigned URL), expiresAt}.
// The platform answers 404 for a missing, private, draft or deleted agent alike (so nothing can be probed), 400 for a malformed handle, 429 for rate limits.
// Neither Q's nor the user's credentials, cookies or tokens are ever sent: the requests carry only a content type and the Connect version header, and both fetches
// run with `credentials: "omit"`. The bundle is checked against the hash the lookup returned before anyone reads it.

import { createHash } from "node:crypto";
import { type JsonValue, parseJsonObjectText } from "@portal-protocol/core/v1";
import { isString } from "./runtime-value.ts";

export const DEFAULT_PLATFORM_URL = "https://app.agency";
export const OPEN_BUNDLE_LOOKUP_PATH =
  "/api/v1/rpc/silver.v1.AppService/ResolveBundleDownload";
const HANDLE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/u;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/u;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const SHA256 = /^[0-9a-f]{64}$/u;

export type AgentRef =
  | {
      kind: "handle";
      owner: string;
      name: string;
      version?: string;
      display: string;
    }
  | { kind: "agent-id"; agentId: string; version?: string; display: string };

export type AgentDownloadCode =
  | "bad_ref"
  | "not_found"
  | "rate_limited"
  | "bad_contract"
  | "too_large"
  | "hash_mismatch"
  | "unavailable";

/** A refusal with a stable code. The message is for the user and never contains a URL with a signature. */
export class AgentDownloadError extends Error {
  constructor(
    readonly code: AgentDownloadCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * `@owner/name[@version]`, `https://app.agency/@owner/name`, or `https://app.agency/agents/<uuid>`, with an optional separate `version`. Anything else is refused.
 * Only the platform's own host is accepted in a link, so a link cannot name another server.
 */
export function parseAgentRef(agent: JsonValue, version?: JsonValue): AgentRef {
  if (!isString(agent) || agent.length === 0 || agent.length > 300)
    throw new AgentDownloadError(
      "bad_ref",
      "agent must be an app.agency link or @handle/name",
    );
  if (version !== undefined && (!isString(version) || !VERSION.test(version)))
    throw new AgentDownloadError(
      "bad_ref",
      "version must be a version string such as 1.2.0",
    );
  let text = agent.trim();
  let embedded: string | undefined;
  if (/^https?:\/\//iu.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new AgentDownloadError(
        "bad_ref",
        "agent must be an app.agency link or @handle/name",
      );
    }
    if (
      !["app.agency", "www.app.agency"].includes(url.hostname.toLowerCase()) ||
      url.username ||
      url.password
    )
      throw new AgentDownloadError(
        "bad_ref",
        "agent links must be on app.agency",
      );
    let parts: string[];
    try {
      parts = url.pathname
        .split("/")
        .filter(Boolean)
        .map((p) => decodeURIComponent(p));
    } catch {
      throw new AgentDownloadError(
        "bad_ref",
        "That app.agency link has a malformed path; give @handle/name",
      );
    }
    if (parts[0]?.startsWith("@") && parts.length >= 2)
      text = `${parts[0]}/${parts[1]}`;
    else if (parts[0] === "agents" && parts[1] && UUID.test(parts[1]))
      text = `agency://agents/${parts[1]}`;
    else
      throw new AgentDownloadError(
        "bad_ref",
        "That app.agency link is not an agent page; give @handle/name",
      );
  }
  const dedupe = (v: string | undefined) => {
    if (v !== undefined && version !== undefined && v !== version)
      throw new AgentDownloadError(
        "bad_ref",
        "The version in the reference and the version argument differ",
      );
    return version ?? v;
  };
  if (text.startsWith("agency://agents/")) {
    const rest = text.slice("agency://agents/".length);
    const [id, v] = rest.split("@");
    if (!id || !UUID.test(id) || (v !== undefined && !VERSION.test(v)))
      throw new AgentDownloadError(
        "bad_ref",
        "agent must be an app.agency link or @handle/name",
      );
    embedded = v;
    const ver = dedupe(embedded);
    const result: AgentRef = {
      kind: "agent-id",
      agentId: id.toLowerCase(),
      display: text,
    };
    if (ver) result.version = ver;
    return result;
  }
  const m = /^@([^/@]+)\/([^/@]+)(?:@(.+))?$/u.exec(text);
  if (!m)
    throw new AgentDownloadError(
      "bad_ref",
      "agent must be an app.agency link or @handle/name",
    );
  const owner = m[1].toLowerCase();
  if (!HANDLE.test(owner) || owner.length > 40)
    throw new AgentDownloadError(
      "bad_ref",
      "The owner handle uses lowercase letters and digits, with _ between them",
    );
  if (!NAME.test(m[2]))
    throw new AgentDownloadError(
      "bad_ref",
      "The agent name uses letters, digits, . _ and -",
    );
  if (m[3] !== undefined && !VERSION.test(m[3]))
    throw new AgentDownloadError(
      "bad_ref",
      "version must be a version string such as 1.2.0",
    );
  const ver = dedupe(m[3]);
  const result: AgentRef = {
    kind: "handle",
    owner,
    name: m[2],
    display: `@${owner}/${m[2]}${ver ? `@${ver}` : ""}`,
  };
  if (ver) result.version = ver;
  return result;
}

export interface DownloadOptions {
  /** The platform's origin (default https://app.agency). */
  platformUrl?: string;
  fetch?: typeof fetch;
  /** Largest bundle accepted, in bytes. */
  maxBytes: number;
  /** Each of the two requests is cut off after this long (default 60 s). */
  timeoutMs?: number;
  /** Accept an http download URL (a fake platform in tests). Production: https only. */
  allowInsecure?: boolean;
  /** Bytes already held for a hash the lookup returned (a cache): the download is skipped. They were hash-checked when they were stored, and are checked again here. */
  known?: (sha256: string) => Uint8Array | undefined;
}

export interface DownloadedAgent {
  agentId: string;
  bundleId: string;
  name: string;
  version: string;
  sha256: string;
  sizeBytes: number;
  /** The owner handle as asked (the lookup does not return it); undefined for an id lookup. */
  owner?: string;
  bytes: Uint8Array;
}

const notFound = (ref: AgentRef) =>
  new AgentDownloadError(
    "not_found",
    `${ref.display} was not found, or it is not an Open agent. Q reads only Open (public) agents, and never sends the user's login or its own to reach a private one. Ask the user to attach the .axe instead.`,
  );

/** Resolve and download one Open agent bundle. Throws `AgentDownloadError`; a network failure is `unavailable`. */
export async function downloadOpenAgent(
  ref: AgentRef,
  opts: DownloadOptions,
): Promise<DownloadedAgent> {
  const doFetch = opts.fetch ?? fetch;
  const timeout = opts.timeoutMs ?? 60_000;
  const base = (opts.platformUrl ?? DEFAULT_PLATFORM_URL).replace(/\/+$/u, "");
  const body = {
    ...(ref.kind === "handle"
      ? { handle: { owner: ref.owner, name: ref.name } }
      : { agentId: ref.agentId }),
    version: ref.version ?? "",
  };
  let response: Response;
  try {
    response = await doFetch(`${base}${OPEN_BUNDLE_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "connect-protocol-version": "1",
      },
      body: JSON.stringify(body),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new AgentDownloadError(
      "unavailable",
      "Q could not reach the Agency platform to look the agent up (Q needs network access from its host, and the platform must be up). Nothing was downloaded.",
    );
  }
  if (response.status === 404) throw notFound(ref);
  if (response.status === 429)
    throw new AgentDownloadError(
      "rate_limited",
      "The platform rate-limited the lookup; try again in about a minute.",
    );
  if (response.status === 400)
    throw new AgentDownloadError(
      "bad_ref",
      `The platform did not accept ${ref.display} as a reference.`,
    );
  if (!response.ok)
    throw new AgentDownloadError(
      "unavailable",
      `The platform answered the lookup with HTTP ${response.status}. Nothing was downloaded.`,
    );
  const r = await response
    .text()
    .then(parseJsonObjectText)
    .catch(() => undefined);
  if (!r)
    throw new AgentDownloadError(
      "bad_contract",
      "The platform's answer to the lookup was not JSON.",
    );
  const str = (key: string) => {
    const value = r[key];
    return isString(value) ? value : "";
  };
  const size = Number(str("sizeBytes"));
  if (
    !UUID.test(str("agentId")) ||
    !UUID.test(str("bundleId")) ||
    !str("name") ||
    !str("version") ||
    !SHA256.test(str("sha256")) ||
    !Number.isSafeInteger(size) ||
    size <= 0
  )
    throw new AgentDownloadError(
      "bad_contract",
      "The platform's answer to the lookup was malformed, so nothing was downloaded.",
    );
  if (size > opts.maxBytes)
    throw new AgentDownloadError(
      "too_large",
      `${ref.display} is ${(size / 1048576).toFixed(1)} MiB; the limit for a download is ${Math.round(opts.maxBytes / 1048576)} MiB. Nothing was downloaded.`,
    );
  function downloaded(bytes: Uint8Array): DownloadedAgent {
    const result: DownloadedAgent = {
      agentId: str("agentId"),
      bundleId: str("bundleId"),
      name: str("name"),
      version: str("version"),
      sha256: str("sha256"),
      sizeBytes: size,
      bytes,
    };
    if (ref.kind === "handle") result.owner = ref.owner;
    return result;
  }

  const held = opts.known?.(str("sha256"));
  if (
    held &&
    held.byteLength === size &&
    createHash("sha256").update(held).digest("hex") === str("sha256")
  )
    return downloaded(held);
  let url: URL;
  try {
    url = new URL(str("downloadUrl"));
  } catch {
    throw new AgentDownloadError(
      "bad_contract",
      "The platform's download address was not a URL, so nothing was downloaded.",
    );
  }
  if (
    (url.protocol !== "https:" &&
      !(opts.allowInsecure && url.protocol === "http:")) ||
    url.username ||
    url.password
  )
    throw new AgentDownloadError(
      "bad_contract",
      "The platform's download address was not a plain https URL, so nothing was downloaded.",
    );
  let file: Response;
  try {
    file = await doFetch(url.toString(), {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new AgentDownloadError(
      "unavailable",
      "The bundle download failed (network). Nothing was kept.",
    );
  }
  if (!file.ok || !file.body)
    throw new AgentDownloadError(
      "unavailable",
      `The bundle download answered HTTP ${file.status}. Nothing was kept.`,
    );
  const declared = Number(file.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > opts.maxBytes)
    throw new AgentDownloadError(
      "too_large",
      "The bundle is larger than the limit. Nothing was kept.",
    );
  // Read with a hard cap: the declared size is not trusted.
  const chunks: Uint8Array[] = [];
  let total = 0;
  const hash = createHash("sha256");
  try {
    for await (const chunk of file.body) {
      total += chunk.byteLength;
      if (total > opts.maxBytes || total > size)
        throw new AgentDownloadError(
          "too_large",
          "The bundle is larger than the platform said or than the limit. Nothing was kept.",
        );
      hash.update(chunk);
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof AgentDownloadError) throw error;
    throw new AgentDownloadError(
      "unavailable",
      "The bundle download was cut off. Nothing was kept.",
    );
  }
  if (total !== size || hash.digest("hex") !== str("sha256"))
    throw new AgentDownloadError(
      "hash_mismatch",
      "The downloaded bundle does not match the hash the platform gave, so it was discarded unread.",
    );
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return downloaded(bytes);
}
