// A target agent for the nested test host: somebody else's Agency agent, started from an unpacked bundle copy.
// This module reads and checks the packed manifest, splits its commands without a shell, copies or unpacks the bundle into a
// test directory, and works out which model aliases the test host must offer. It starts nothing itself. `ForkHost` does that
// inside the third-party sandbox (fork-isolation.ts, fork-bridge.ts).

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import {
  type AgentManifest,
  type ModelAliases,
  parseManifest,
  unpackBundle,
} from "@axe-protocol/core";
import { isJsonObject, type JsonValue } from "@portal-protocol/core/v1";
import { ALIAS_MODELS, normalizeModelId } from "./fork-test.ts";
import { isString } from "./runtime-value.ts";

/** A refusal with a stable `code`, so callers and tests do not match on prose. */
export class TargetRefused extends Error {
  constructor(
    readonly code:
      | "protocol"
      | "manifest"
      | "command"
      | "network"
      | "isolation"
      | "bundle"
      | "setup",
    message: string,
  ) {
    super(message);
  }
}

/**
 * Split a manifest command the way a plain argument list reads: spaces separate words, single or double quotes group them, a backslash
 * escapes the next character. The real platform runs the command through `sh -c`; the test host runs no shell, so anything a shell would
 * interpret (pipes, redirects, `;`, `&`, `$`, backticks, parentheses, globs, a leading `VAR=value`) is refused instead of reproduced wrongly.
 */
export function splitCommand(command: string): string[] {
  const words: string[] = [];
  let word = "";
  let started = false;
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = undefined;
      else if (c === "\\" && quote === '"' && i + 1 < command.length)
        word += command[++i];
      else if (c === "$" || c === "`")
        throw new TargetRefused(
          "command",
          `The command uses shell expansion (${c}); the test host runs commands without a shell.`,
        );
      else word += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      started = true;
    } else if (c === "\\" && i + 1 < command.length) {
      word += command[++i];
      started = true;
    } else if (/\s/u.test(c)) {
      if (started || word) words.push(word);
      word = "";
      started = false;
    } else if ("|&;<>()$`*?[]{}~!#\n".includes(c)) {
      throw new TargetRefused(
        "command",
        `The command uses shell syntax (${c}); the test host runs commands without a shell.`,
      );
    } else {
      word += c;
      started = true;
    }
  }
  if (quote)
    throw new TargetRefused("command", "The command has an unclosed quote.");
  if (started || word) words.push(word);
  if (words.length === 0)
    throw new TargetRefused("command", "The command is empty.");
  if (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(words[0]))
    throw new TargetRefused(
      "command",
      "The command starts with an environment assignment; the test host runs commands without a shell.",
    );
  return words;
}

/** How one manifest model alias is served by the test host. */
export interface AliasMapping {
  alias: string;
  /** The manifest's own recommendation, when it has one. */
  recommended: readonly string[];
  /** Q's alias that actually answers (`default` or `memory`). */
  servedBy: string;
  /** True when one of the recommended models is the model that Q alias runs; false: Q's default model stands in. */
  matchedRecommendation: boolean;
}

export interface ModelPlan {
  /** Alias → the model id used for price lookup and reservation (Q's table decides what is priced). */
  aliasModels: Record<string, string>;
  /** Alias → the Q alias the request is forwarded as. The upstream broker knows only Q's own aliases. */
  upstreamAliases: Record<string, string>;
  /** The aliases the proxy allows and `rt://info` offers. */
  offered: string[];
  mappings: AliasMapping[];
  /** Declared aliases the test host cannot serve (a `systemone` slot), with why. The target may fail without them; the result says so. */
  unserved: { alias: string; reason: string }[];
}

/**
 * Which aliases to offer a target: every `llm` alias its manifest declares, each mapped to the Q alias whose model equals one of the
 * alias's recommended models (first match), else to Q's `default`. Anything unpriced stays refused by the proxy; nothing is priced as zero.
 * A manifest that declares no model block gets `default` only.
 */
export function planModels(
  manifest: AgentManifest,
  qAliasModels: Readonly<Record<string, string>> = ALIAS_MODELS,
): ModelPlan {
  const slots: ModelAliases = manifest.runtime?.model ?? {};
  const entries = Object.entries(slots);
  const plan: ModelPlan = {
    aliasModels: {},
    upstreamAliases: {},
    offered: [],
    mappings: [],
    unserved: [],
  };
  const qAliases = Object.keys(qAliasModels);
  const serve = (alias: string, recommended: readonly string[]) => {
    let servedBy = "default";
    let matched = false;
    for (const rec of recommended) {
      const hit = qAliases.find(
        (q) => normalizeModelId(qAliasModels[q]) === normalizeModelId(rec),
      );
      if (hit) {
        servedBy = hit;
        matched = true;
        break;
      }
    }
    plan.aliasModels[alias] = qAliasModels[servedBy];
    plan.upstreamAliases[alias] = servedBy;
    plan.offered.push(alias);
    plan.mappings.push({
      alias,
      recommended,
      servedBy,
      matchedRecommendation: matched,
    });
  };
  if (entries.length === 0) serve("default", []);
  for (const [alias, slot] of entries) {
    if (slot.type !== "llm")
      plan.unserved.push({
        alias,
        reason: `a ${slot.type} model slot is not offered by the test host`,
      });
    else serve(alias, slot.recommended ?? []);
  }
  return plan;
}

export interface TargetManifest {
  manifest: AgentManifest;
  /** The entrypoint, split. */
  argv: string[];
  /** The optional `setup`, split. */
  setupArgv: string[] | undefined;
  /** `none`: the network is cut. Anything else (`*` or a host list) is the open internet as far as the test host can enforce. */
  network: "none" | "internet";
  models: ModelPlan;
}

/** Read and check the PACKED `agent.json` in an unpacked bundle directory (a source manifest can differ: `aex pack` rewrites some fields). */
export function readTargetManifest(dir: string): TargetManifest {
  const file = join(dir, "agent.json");
  if (!existsSync(file))
    throw new TargetRefused("manifest", "The bundle has no agent.json.");
  let manifest: AgentManifest;
  try {
    manifest = parseManifest(readFileSync(file, "utf8"));
  } catch (error) {
    throw new TargetRefused(
      "manifest",
      error instanceof Error ? error.message : String(error),
    );
  }
  // `portal.v1` and `agentrpc.v1` are one protocol under two names (the axe manifest), and AgentClient speaks it, falling back to the old root. Any other value is not a protocol this host can drive.
  if (manifest.protocol !== "portal.v1" && manifest.protocol !== "agentrpc.v1")
    throw new TargetRefused(
      "protocol",
      `The test host drives portal.v1 (agentrpc.v1) agents; this one declares ${manifest.protocol}.`,
    );
  return {
    manifest,
    argv: splitCommand(manifest.entrypoint),
    setupArgv:
      manifest.setup === undefined ? undefined : splitCommand(manifest.setup),
    network: manifest.network === "none" ? "none" : "internet",
    models: planModels(manifest),
  };
}

/** A bundle to test: a `.axe` file's bytes, or a directory that is already unpacked. */
export type TargetSource = { axe: Uint8Array } | { dir: string };

/** Said when an agent asks for network access: tested agents never get it. */
export const NO_INTERNET_FOR_TESTS =
  "this agent needs internet, which Q can't give tested agents yet";
/**
 * The one set of size limits for another agent's bundle, used everywhere it is read: download, attach, test, session, fork `start`, restore, review and save.
 * A bundle that can be downloaded or tested can therefore also be forked, and one that is too large is refused at the first step, never later.
 * (Stricter than the publish caps, because it is unpacked into a guest.)
 */
export const FORK_LIMITS = {
  compressedBytes: 100 * 1024 * 1024,
  unpackedBytes: 200 * 1024 * 1024,
  entries: 5000,
  pathLength: 500,
} as const;
export type ForkLimitOverrides = {
  compressedBytes?: number;
  unpackedBytes?: number;
};
export const unpackLimitsFor = (o: ForkLimitOverrides = {}) => ({
  maxBundleEntries: FORK_LIMITS.entries,
  maxPathLength: FORK_LIMITS.pathLength,
  maxTotalDecompressedBytes: o.unpackedBytes ?? FORK_LIMITS.unpackedBytes,
});
export const TARGET_UNPACK_LIMITS = unpackLimitsFor();

/**
 * Put a fresh copy of the bundle in `testDir` (which must not exist yet). A directory is copied with the system `cp -R`: Bun's `cpSync`
 * hung on a real unpacked tree. An `.axe` is unpacked with the platform's own reader, which refuses unsafe paths, symlinks and zip bombs,
 * and each file keeps its recorded mode. The source is never modified.
 */
export async function prepareTargetDir(
  source: TargetSource,
  testDir: string,
  limits: ReturnType<typeof unpackLimitsFor> = TARGET_UNPACK_LIMITS,
): Promise<void> {
  if (!isAbsolute(testDir) || normalize(testDir) === "/")
    throw new TargetRefused(
      "bundle",
      "The test directory must be an absolute path other than /.",
    );
  if (existsSync(testDir))
    throw new TargetRefused("bundle", "The test directory already exists.");
  if ("dir" in source) {
    mkdirSync(dirname(testDir), { recursive: true });
    const copy = Bun.spawn(["cp", "-R", source.dir, testDir], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    });
    const [code, err] = await Promise.all([
      copy.exited,
      new Response(copy.stderr).text(),
    ]);
    if (code !== 0)
      throw new TargetRefused(
        "bundle",
        `Copying the bundle failed: ${err.slice(0, 200)}`,
      );
    return;
  }
  let unpacked: Awaited<ReturnType<typeof unpackBundle>>;
  try {
    unpacked = await unpackBundle(source.axe, limits);
  } catch (error) {
    throw new TargetRefused(
      "bundle",
      `The bundle could not be unpacked: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  mkdirSync(testDir, { recursive: true });
  for (const [path, data] of unpacked.files) {
    const out = join(testDir, path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, data);
    chmodSync(out, unpacked.modes.get(path) ?? 0o644);
  }
}

/** What `ForkHost` needs to start a target: its commands, its network need and its model aliases. `readTargetManifest` supplies the first three. */
export interface TargetLaunch {
  argv: string[];
  setupArgv?: string[];
  /** `none` cuts the network. `internet` is refused: no tested agent gets network access (it would share Q's loopback and its unauthenticated portal). */
  network: "none" | "internet";
  models: ModelPlan;
  /** Default 120 s. */
  setupTimeoutMs?: number;
  /** Reuse a setup's output: when `lookup` finds a tree for these inputs it is laid over the run's directory and setup is skipped; after a successful setup `store` keeps the result. */
  setupCache?: {
    lookup(): string | undefined;
    store(dir: string): Promise<void>;
  };
}

/** "claude-sonnet-5-5" and "anthropic/claude-sonnet-5.5" both read "Sonnet 5.5"; "google/gemini-4-neon" reads "Gemini 4 Neon". */
export function modelName(id: string): string {
  const lower = id.toLowerCase();
  const m = /^(?:anthropic\/)?claude-([a-z]+)-(\d+)[-.](\d+)/u.exec(lower);
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}`;
  const g = /^(?:google\/)?gemini-(\d+)-([a-z]+)$/u.exec(lower);
  return g ? `Gemini ${g[1]} ${g[2][0].toUpperCase()}${g[2].slice(1)}` : id;
}

export type TargetModelView = {
  alias: string;
  /** The model it runs as here. */
  runsAs: string;
  /** What the manifest recommends, when it names anything. */
  recommended: string[];
  /** False: none of the recommended models is one Q serves, so Q's default model stands in. */
  asRecommended: boolean;
};

/** What the window and the results show about a target: who it is, what it asked for, what it can get here, and how its models map. All plain data. */
export type TargetView = {
  displayName: string;
  name: string;
  version: string;
  source: "bundle" | "agent";
  sha256: string;
  size: number;
  network: "none" | "internet";
  /** Always false: tested agents get no network. Kept so older results and panels read the same. */
  internetAllowed: boolean;
  models: TargetModelView[];
  unservedModels: { alias: string; reason: string }[];
  /** Requested by the manifest, by kind. */
  asked: {
    mcp: { name: string; required: boolean }[];
    web: string[];
    pay: string[];
    memory: string[];
    userSummary: string[];
    internet: boolean;
  };
  /** What the test host cannot give, in plain words. The empty runtime has no connectors, web search, pay, memory or user summary, and no internet. */
  missing: string[];
  /** One sentence for the window. */
  summary: string;
  /** The agent is the user's edited copy of another agent (a fork), not a bundle taken as it is. */
  edited?: boolean;
  /** Whose agent it was forked from. */
  forkedFrom?: {
    name: string;
    version: string;
    sha256: string;
    source?: string;
    agentId?: string;
    owner?: string;
  };
  /** Set when the agent was downloaded from the platform: its handle and ids. */
  origin?: { owner?: string; name: string; version: string; agentId: string };
};

/** What a manifest asks the runtime for, by kind (`runtime.mcp`, `web`, `pay`, `memory`, `userSummary`, and the network). */
export function askedOf(
  m: { runtime?: JsonValue | AgentManifest["runtime"] },
  network: "none" | "internet" = "none",
): TargetView["asked"] {
  const rt = isJsonObject(m.runtime) ? m.runtime : {};
  const list = (value: JsonValue | undefined) =>
    Array.isArray(value) ? value.filter(isString) : [];
  return {
    mcp: Object.entries(isJsonObject(rt.mcp) ? rt.mcp : {}).map(
      ([name, v]) => ({
        name,
        required: isJsonObject(v) && v.required === true,
      }),
    ),
    web: list(rt.web),
    pay: (Array.isArray(rt.pay) ? rt.pay : []).map((p) =>
      isString(p) ? p : JSON.stringify(p).slice(0, 60),
    ),
    memory: list(rt.memory),
    userSummary: list(rt.userSummary),
    internet: network === "internet",
  };
}
/** Build the view from the read manifest. */
export function targetView(
  read: TargetManifest,
  info: {
    source: "bundle" | "agent";
    sha256: string;
    size: number;
    edited?: boolean;
    forkedFrom?: {
      name: string;
      version: string;
      sha256: string;
      source?: string;
      agentId?: string;
      owner?: string;
    };
    origin?: { owner?: string; name: string; version: string; agentId: string };
    live?: boolean;
  },
): TargetView {
  const m = read.manifest;
  const asked = askedOf(m, read.network);
  const models: TargetModelView[] = read.models.mappings.map((x) => ({
    alias: x.alias,
    runsAs: modelName(read.models.aliasModels[x.alias] ?? x.servedBy),
    recommended: [...x.recommended],
    asRecommended: x.matchedRecommendation || x.recommended.length === 0,
  }));
  const missing: string[] = [];
  // A live session borrows connectors and web tools from Q's chat under Agency's own approvals, and has a scratch memory (fork-runtime-relay.ts); a scripted test has none of them.
  const borrows: string[] = [];
  for (const c of asked.mcp)
    (info.live ? borrows : missing).push(
      `connector ${c.name}${c.required ? " (required)" : ""}`,
    );
  if (asked.web.length)
    (info.live ? borrows : missing).push(`web ${asked.web.join(" and ")}`);
  if (asked.pay.length) missing.push("payments");
  if (asked.memory.length)
    (info.live ? borrows : missing).push(
      info.live ? "a scratch memory" : "memory",
    );
  if (asked.userSummary.length) missing.push("user summary");
  if (asked.internet) missing.push("internet");
  for (const u of read.models.unserved)
    missing.push(`model ${u.alias} (${u.reason})`);
  const name = m.displayName ?? m.name;
  const ran = models
    .map(
      (x) =>
        `${x.alias} runs as ${x.runsAs}${x.asRecommended ? "" : ` (not ${x.recommended.map(modelName).join(" or ")})`}`,
    )
    .join("; ");
  const summary = [
    info.forkedFrom
      ? `Edited copy of ${info.forkedFrom.owner ? `@${info.forkedFrom.owner}/` : ""}${info.forkedFrom.name} ${info.forkedFrom.version}.`
      : info.origin
        ? `${info.origin.owner ? `@${info.origin.owner}/` : ""}${info.origin.name} ${info.origin.version}, downloaded from Agency.`
        : "",
    missing.length
      ? `Runs without: ${missing.join(", ")}.`
      : "Needs nothing the test host lacks.",
    borrows.length
      ? `Borrows from this chat (Agency asks you where it gates a call): ${borrows.join(", ")}.`
      : "",
    ran ? `${ran[0].toUpperCase()}${ran.slice(1)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const view: TargetView = {
    displayName: name,
    name: m.name,
    version: m.version,
    source: info.source,
    sha256: info.sha256,
    size: info.size,
    network: read.network,
    internetAllowed: false,
    models,
    unservedModels: read.models.unserved,
    asked,
    missing,
    summary,
  };
  if (info.edited) view.edited = true;
  if (info.forkedFrom) view.forkedFrom = info.forkedFrom;
  if (info.origin) view.origin = info.origin;
  return view;
}
