// The run's description of itself: the `rt://info` resource the runtime
// serves on its MCP endpoint (axe/specs/RuntimeMCP.md). The parts an agent
// configures itself from are read into types here: the model aliases with
// their limits, the capability keys the run may ask for, the web grants it
// holds, and whether the run has internet (the `network` section). The whole
// document is kept as untrusted JSON for anything else.
//
// The resource is served with `ttlMs: 0`: a value read here holds for the
// turn it was read in. Read it again at the next turn boundary when a grant
// or an alias might have changed.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { parseJsonText } from "@portal-protocol/core/v1";
import {
  type RuntimeAccess,
  type RuntimeFetcher,
  runtimeRpc,
} from "./runtime-tools.ts";

const INFO_URI = "rt://info";

/** One model alias as the launch pinned it (`config.models`). */
export interface RuntimeModel {
  /** `llm` (chat completions) or `systemone` (typed decisions). */
  type: "llm" | "systemone";
  /** False for an optional alias the launch could not pin. */
  available: boolean;
  /** The catalog model the broker serves for the alias; absent when unavailable. */
  id: string | undefined;
  /** The manifest's own line about what the alias is for. */
  description: string | undefined;
  capabilities: string[];
  /** The model's context window in tokens, when the runtime knows it. A
   * missing window is unknown: never assume one (RuntimeMCP.md). */
  contextWindow: number | undefined;
  maxTokens: number | undefined;
  /** The sampling temperature the host suggests for the model. */
  temperature: number | undefined;
  /** Reasoning parameters to pass to the broker as they are (RuntimeMCP.md,
   * `config.model.reasoning`). Untrusted JSON. */
  reasoning: JsonObject | undefined;
}

/** Model aliases by name. */
export interface RuntimeModels {
  [alias: string]: RuntimeModel;
}

/**
 * Whether the run's guest has internet (`rt://info` `network`). Optional:
 * a host from before the section sends none.
 */
export interface RuntimeNetwork {
  /** True when the guest has unrestricted egress. */
  internet: boolean;
  /** Who decided: the manifest's `network`, or the owner at launch. */
  source: "manifest" | "owner";
  /** The host tool that reads a page when the guest cannot (`web_fetch`);
   * absent when the host offers none. */
  fetch: string | undefined;
}

/**
 * The web grants the run holds (`rt://info` `grants.web`). Each is the grant
 * and the host's ability to serve it: true exactly when the tool is
 * registered as granted. A missing section or field reads as false.
 */
export interface RuntimeWebGrants {
  /** `web_search` is granted. */
  search: boolean;
  /** `web_fetch` is granted. Each fetch still needs a rule for its host. */
  fetch: boolean;
}

/** The parts of `rt://info` an agent configures itself from. */
export interface RuntimeInfo {
  /** The document's `version`; fields are never removed within a version. */
  version: number | undefined;
  /** The run's model aliases. `default` is the entry `config.model` also
   * describes; a run with no pinned model has none. */
  models: RuntimeModels;
  /** Capability keys the run may ask for now (`web:search`, ...). */
  requestable: string[];
  /** The web grants the run holds now (`grants.web`). */
  web: RuntimeWebGrants;
  /** The run's internet mode; undefined when the host sent no valid
   * `network` section (an older host). */
  network: RuntimeNetwork | undefined;
  /** The whole document, untrusted, for fields not read above. */
  document: JsonObject;
}

/** Reads one alias entry, or nothing when it has no usable type. */
function runtimeModelFrom(value: JsonValue | undefined): RuntimeModel[] {
  if (!isRecord(value)) return [];
  const type = readString(value.type) ?? "llm";
  if (type !== "llm" && type !== "systemone") return [];
  return [
    {
      type,
      available: value.available !== false,
      id: readString(value.id),
      description: readString(value.description),
      capabilities: Array.isArray(value.capabilities)
        ? value.capabilities.flatMap((item) => readString(item) ?? [])
        : [],
      contextWindow: readNumber(value.contextWindow),
      maxTokens: readNumber(value.maxTokens),
      temperature: readNumber(value.temperature),
      reasoning: isRecord(value.reasoning) ? value.reasoning : undefined,
    },
  ];
}

/** A JSON boolean, or undefined. */
function readBoolean(value: JsonValue | undefined): boolean | undefined {
  return value === true || value === false ? value : undefined;
}

/** Reads the `network` section, or nothing when it is absent or malformed. */
function runtimeNetworkFrom(
  value: JsonValue | undefined,
): RuntimeNetwork | undefined {
  if (!isRecord(value)) return undefined;
  const internet = readBoolean(value.internet);
  const source = readString(value.source);
  if (internet === undefined) return undefined;
  if (source !== "manifest" && source !== "owner") return undefined;
  return { internet, source, fetch: readString(value.fetch) };
}

/** Reads `grants.web`; anything but `true` is not granted. */
function runtimeWebGrantsFrom(grants: JsonValue | undefined): RuntimeWebGrants {
  const web = isRecord(grants) ? grants.web : undefined;
  if (!isRecord(web)) return { search: false, fetch: false };
  return { search: web.search === true, fetch: web.fetch === true };
}

/** Reads the typed parts of an `rt://info` document. */
export function runtimeInfoFrom(document: JsonObject): RuntimeInfo {
  const config = isRecord(document.config) ? document.config : {};
  const models: RuntimeModels = {};
  if (isRecord(config.models)) {
    for (const [alias, entry] of Object.entries(config.models)) {
      for (const model of runtimeModelFrom(entry)) models[alias] = model;
    }
  }
  if (models.default === undefined) {
    for (const model of runtimeModelFrom(config.model)) models.default = model;
  }
  // `config.model` is the default alias's entry, and the only one that
  // carries `reasoning`.
  const defaultModel = models.default;
  if (
    defaultModel &&
    defaultModel.reasoning === undefined &&
    isRecord(config.model) &&
    isRecord(config.model.reasoning)
  )
    defaultModel.reasoning = config.model.reasoning;
  return {
    version: readNumber(document.version),
    models,
    requestable: Array.isArray(document.requestable)
      ? document.requestable.flatMap((item) => readString(item) ?? [])
      : [],
    web: runtimeWebGrantsFrom(document.grants),
    network: runtimeNetworkFrom(document.network),
    document,
  };
}

/** A resource read that waits for the owner's grant (`input_required`):
 * the read was the grant request (RuntimeMCP.md, "Requestable grants"). */
export class ResourcePendingError extends Error {
  override readonly name = "ResourcePendingError";

  constructor(uri: string) {
    super(`${uri} waits for the owner's grant`);
  }
}

/**
 * Reads `rt://info` from the runtime. A fault (no runtime, a refused token, a
 * resource that is not a JSON object) rejects.
 */
export async function readRuntimeInfo(
  access: RuntimeAccess,
  signal: AbortSignal,
  fetcher: RuntimeFetcher = fetch,
): Promise<RuntimeInfo> {
  return runtimeInfoFrom(
    await readRuntimeResource(access, INFO_URI, signal, fetcher),
  );
}

/**
 * Reads one JSON resource of the runtime (`rt://info`, `rt://user-summary`)
 * as untrusted JSON. A fault, or a resource that is not a JSON object,
 * rejects; so does one that waits for the owner's grant (`input_required`).
 */
export async function readRuntimeResource(
  access: RuntimeAccess,
  uri: string,
  signal: AbortSignal,
  fetcher: RuntimeFetcher = fetch,
): Promise<JsonObject> {
  const result = await runtimeRpc(
    access,
    fetcher,
    "resources/read",
    { uri },
    signal,
    uri,
  );
  if (result.resultType === "input_required")
    throw new ResourcePendingError(uri);
  const contents = Array.isArray(result.contents) ? result.contents : [];
  const entry = contents.find((item) => isRecord(item) && item.uri === uri);
  const text = isRecord(entry) ? readString(entry.text) : undefined;
  const document = text === undefined ? undefined : parseJsonText(text);
  if (!isRecord(document))
    throw new Error(`the runtime's ${uri} is not a JSON object`);
  return document;
}
