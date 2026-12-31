// Nested fork host: runs a built Q fork (`dist/server.js`) as a child agent, drives it with the Portal SDK, and
// gives it only two local servers: a metering model proxy and an empty runtime. Q's broker token never leaves this process.

import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";
import {
  AgentClient,
  isJsonObject,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";
import type { ModelAccess } from "../vendor/axe-kit/model.ts";
import { cloneTree } from "./bundle-cache.ts";
import {
  type Bridge,
  bridgeLoopbackToUnix,
  bridgeUnixToLoopback,
  SUPERVISOR_SOURCE,
  type SupervisorConfig,
} from "./fork-bridge.ts";
import {
  detectForkIsolation,
  detectThirdPartyForkIsolation,
  type IsolationPlan,
  type IsolationTool,
  prepareThirdPartyControl,
  reportOf,
  SYSTEM_PATHS,
  THIRD_PARTY_HOME,
  type ThirdPartyPlan,
  UNSHARE_UID,
  wrapCommand,
  wrapThirdParty,
} from "./fork-isolation.ts";
import {
  foldSceneBundle,
  isSceneBundle,
  scenePage,
  withoutPage,
  withoutPageText,
} from "./fork-relay.ts";
import {
  type RuntimeRelayOptions,
  startRuntimeRelay,
} from "./fork-runtime-relay.ts";
import {
  NO_INTERNET_FOR_TESTS,
  type TargetLaunch,
  TargetRefused,
} from "./fork-target.ts";
import { handOver } from "./hand-over.ts";
import { runBounded } from "./run-bounded.ts";
import { isNumber, isObjectValue, isString } from "./runtime-value.ts";
import { type Lease, type Scratch, sharedScratch } from "./scratch.ts";

export interface ForkTestPrompt {
  text: string;
  /** What Q expects, recorded next to the outcome. The host never judges it. */
  expect: string;
}

export type ForkTestOutcome =
  | "passed" // every prompt ran to a normal turn end (mechanical only: Q judges the answers against `expect`)
  | "failed" // the fork ran but at least one prompt ended in an error or a non-normal stop
  | "stopped_at_budget"
  | "stopped_at_deadline"
  | "stopped_unknown_usage"
  | "aborted" // Q's own abort signal (an addition to the planned list)
  | "error"; // the fork did not start or the host itself failed; see `error` and `childStderrTail`

export type PromptStatus = "completed" | "errored" | "stopped" | "not_run";

export type CostSource = "reported" | "estimated" | "mixed" | "none";

/** Per-million-token prices in USD. `cacheRead`/`cacheWrite` default to the table's multipliers when absent. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Above this many prompt tokens the request is billed at `long` instead (Haiku 5.5 only). */
  longPromptTokens?: number;
  long?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
}

/**
 * Pinned prices, USD per million tokens.
 * - Gemini 4 Neon: Google's Gemini API pricing page, paid tier (https://ai.google.dev/gemini-api/docs/pricing, read Dec 29 2026):
 *   $3 in / $15 out (thinking included), cached input $0.15. Its caching is implicit, with no write premium, so writes cost plain input ($3).
 * Sonnet and Haiku come from the bundled claude-api skill (Dec 1 2026, its "Current Models (cached
 * 2026-11-03)" table and shared/models.md, shared/prompt-caching.md "Economics"):
 * - Sonnet 5.5: $2 in / $10 out, cache reads $0.10 (0.05x), 5-minute cache writes 1.25x = $2.50.
 * - Haiku 5.5: $0.10 in / $0.50 out up to 100K prompt tokens, $0.50 / $2.50 above. The skill gives no cache-read
 *   figure for Haiku 5.5, only "~0.1x elsewhere", so reads use 0.1x ($0.01 / $0.05) and writes 1.25x. Both are
 *   inferred multipliers, not published prices.
 * Keys are normalized model ids (see `normalizeModelId`). Whoever bumps Q's model recommendations in agent.json owns this table.
 */
export const MODEL_PRICES = {
  "gemini-4-neon": {
    input: 3,
    output: 15,
    cacheRead: 0.15,
    cacheWrite: 3,
  },
  "claude-sonnet-5-5": {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  },
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    longPromptTokens: 100_000,
    long: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
} satisfies Readonly<Record<string, ModelPrice>>;

/** What each agent.json alias is recommended to be (agent.json `runtime.model.*.recommended`). Used only when the response names no priceable model. */
export const ALIAS_MODELS = {
  default: "gemini-4-neon",
  memory: "claude-haiku-5-5",
} satisfies Readonly<Record<string, string>>;

/** `anthropic/claude-sonnet-5.5` and `claude-sonnet-5-5-20261001` both become `claude-sonnet-5-5`; `google/gemini-4-neon` becomes `gemini-4-neon`. */
export function normalizeModelId(id: string): string {
  return id
    .toLowerCase()
    .replace(/^(?:anthropic|google)\//u, "")
    .replace(/\./gu, "-")
    .replace(/-\d{8}$/u, "");
}

export interface ProviderUsage {
  prompt_tokens?: JsonValue;
  completion_tokens?: JsonValue;
  cost?: JsonValue;
  prompt_tokens_details?: {
    cached_tokens?: JsonValue;
    cache_write_tokens?: JsonValue;
  } | null;
}

export interface Cost {
  usd: number;
  source: "reported" | "estimated";
}

const count = (v: JsonValue | undefined): number | undefined =>
  isNumber(v) && Number.isFinite(v) && v >= 0 ? v : undefined;

/**
 * The cost of one response: the provider's own `usage.cost` when present, else tokens times the pinned prices.
 * Undefined means unknown (no usable usage, or no price for the model). Never zero by default.
 */
export function costOf(
  usage: ProviderUsage | undefined,
  modelId: string | undefined,
  prices: Readonly<Record<string, ModelPrice>> = MODEL_PRICES,
): Cost | undefined {
  if (!usage || !isObjectValue(usage)) return undefined;
  const reported = count(usage.cost);
  if (reported !== undefined) return { usd: reported, source: "reported" };
  const prompt = count(usage.prompt_tokens);
  const completion = count(usage.completion_tokens);
  if (prompt === undefined || completion === undefined || modelId === undefined)
    return undefined;
  const price = prices[normalizeModelId(modelId)];
  if (!price) return undefined;
  const details = usage.prompt_tokens_details ?? undefined;
  const cached = count(details?.cached_tokens) ?? 0;
  const written = count(details?.cache_write_tokens) ?? 0;
  const fresh = Math.max(0, prompt - cached - written);
  const tier =
    price.long &&
    price.longPromptTokens !== undefined &&
    prompt > price.longPromptTokens
      ? price.long
      : price;
  // Cache-write tokens are billed only when the provider reports them; otherwise they count as plain input (a small underestimate).
  const usd =
    (fresh * tier.input +
      cached * tier.cacheRead +
      written * tier.cacheWrite +
      completion * tier.output) /
    1_000_000;
  return { usd, source: "estimated" };
}

export interface ProxyRequestRecord {
  index: number;
  alias: string | undefined;
  /** Model id the response named, if any. */
  model: string | undefined;
  status: number;
  /** `ok`: usage read and costed. `unknown_usage`: a 2xx response with no usable usage, cost or price. `upstream_error`: non-2xx, nothing billed. `refused`: not forwarded. `unsettled`: cut off before it finished. */
  result: "ok" | "unknown_usage" | "upstream_error" | "refused" | "unsettled";
  costUsd?: number;
  costSource?: "reported" | "estimated";
  /** The worst-case cost held against the budget while the request was in flight. */
  reservedUsd?: number;
  /** Set when the proxy lowered the request's output limit (or added one) so its worst case fit the budget: the limit that was forwarded. */
  clampedMaxTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
  ms: number;
}

export interface ForkTestPromptResult {
  text: string;
  expect: string;
  status: PromptStatus;
  /** Left empty here: Q judges the answer against `expect` later. */
  judgement: undefined;
  answer: string;
  stopReason?: string;
  toolCalls: {
    toolCallId: string;
    toolName: string;
    status: string;
    isError?: boolean;
  }[];
  errors: string[];
  ms: number;
}

export interface ForkTestResult {
  outcome: ForkTestOutcome;
  error?: string;
  prompts: ForkTestPromptResult[];
  totals: {
    requests: number;
    /** Model requests that finished without usable usage (unknown, never zero). */
    missingUsage: number;
    upstreamErrors: number;
    refused: number;
    /** Requests the proxy turned away with HTTP 429 because too many were already waiting (the queue was full). */
    queueRefused: number;
    /** Sum over requests whose cost is known. A lower bound while `costComplete` is false. */
    costUsd: number;
    costComplete: boolean;
    costSource: CostSource;
    budgetUsd: number;
    /** How far the known cost ended above the budget (requests already in flight when the cap was reached). */
    overshootUsd: number;
    durationMs: number;
  };
  requests: ProxyRequestRecord[];
  /** Every event the fork sent, in order. `setScene` pages are in `scenes` and appear here with `html` replaced by a size note. */
  events: AgentEvent[];
  eventsDropped: number;
  scenes: {
    sequence: number | undefined;
    sceneId: string;
    htmlBytes: number;
    html: string | undefined;
    payload: JsonObject;
  }[];
  runtime: {
    toolListCalls: number;
    infoReads: number;
    refusedToolCalls: string[];
    rejectedAuth: number;
  };
  childStderrTail: string;
  child: StopReport | undefined;
  /** `namespace`: the child ran in its own PID namespace with a fresh /proc, so it could not see Q's process or read its environment. `none`: it ran as an ordinary child and could read Q's credentials. */
  isolation: "namespace" | "none";
  isolationTool?: IsolationTool;
  isolationProfile?: "third-party";
}

export interface RunForkTestOptions {
  /** Where the host's temp folders are leased (default: the process-wide scratch). */
  scratch?: Scratch;
  /** A built fork: `dist/server.js` must exist. */
  forkDir: string;
  prompts: ForkTestPrompt[];
  budgetUsd: number;
  deadlineMs?: number;
  signal?: AbortSignal;
  /** Q's own model access (from `modelAccessFrom`). Only `completionsUrl` and `bearer` are used, and only by the proxy. */
  model: Pick<ModelAccess, "completionsUrl" | "bearer">;
  /** Alias to model id for pricing when a response names no priceable model. */
  aliasModels?: Record<string, string>;
  prices?: Readonly<Record<string, ModelPrice>>;
  /** Context window and output limit the fake runtime reports for each alias (Q's real values belong here). */
  modelLimits?: Partial<
    Record<"default" | "memory", { contextWindow: number; maxTokens: number }>
  >;
  startupTimeoutMs?: number;
  /** After a budget or unknown-usage stop, how long to wait for requests already in flight to report their usage. */
  drainMs?: number;
  /** Executable that runs the fork. */
  bun?: string;
  /** Decides how the child is isolated from Q. Default: probe once per process for bwrap, then unshare. Tests inject a plan. */
  isolation?: () => Promise<IsolationPlan>;
  /** Run somebody else's agent instead of Q's own fork: see `TargetLaunch`. `forkDir` is then the target's test directory. */
  target?: TargetLaunch;
  /** Decides the third-party sandbox for `target`. Default: probe once per process for bwrap. Tests inject a plan. */
  targetIsolation?: () => Promise<ThirdPartyPlan>;

  /** Spawn the child in its own process group. Default false. The group is signalled only if it really exists. */
  detached?: boolean;
  /** Give the child a stdin pipe from Q, so it exits when Q dies (a test that outlives its call: see ForkHostOptions.lifeline). */
  lifeline?: boolean;
  /** Called once the child is spawned, with its pid (a test that outlives its call records it so a restarted Q can clean the child up). */
  onLaunch?: (pid: number | undefined) => void;
  /** Process table reader for finding the child's descendants (`/proc`, then `ps`). Tests replace it. */
  listProcesses?: () => Promise<[number, number][]>;
  /** Live relay hooks. Called as the fork's data arrives; an exception in a hook never fails the test. Hooks get the data, never the model. */
  onScene?: (scene: {
    sceneId: string;
    html: string | undefined;
    payload: JsonObject;
    fileAccess?: string[];
    notShown?: string;
  }) => void;
  onEvent?: (event: AgentEvent) => void;
  onPrompt?: (
    index: number,
    phase: "start" | "end",
    result: ForkTestPromptResult,
  ) => void;
  /** Memory limits for kept events and pages; tests only. */
  retain?: { events: number; eventBytes: number; sceneBytes: number };
}

export type ModelLimits = Partial<
  Record<string, { contextWindow: number; maxTokens: number }>
>;
export const DEFAULT_DEADLINE_MS = 120_000;
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024;
const MAX_EVENTS = 5000;
/** A runaway fork must not grow Q's memory: events past 5,000 or 32 MiB, and pages past 16 MiB in total, are counted and not kept. */
export const RETAIN_LIMITS = {
  events: MAX_EVENTS,
  eventBytes: 32 * 1024 * 1024,
  sceneBytes: 16 * 1024 * 1024,
} as const;
/** Decides what the host keeps in memory from a fork's output. Dropped items are counted by the caller, never hidden. */
export class Retention {
  #events = 0;
  #eventBytes = 0;
  #sceneBytes = 0;
  constructor(
    private readonly limits: {
      events: number;
      eventBytes: number;
      sceneBytes: number;
    } = RETAIN_LIMITS,
  ) {}
  /** `bytes` is the event's serialized size. */
  keepEvent(bytes: number): boolean {
    if (
      this.#events >= this.limits.events ||
      this.#eventBytes + bytes > this.limits.eventBytes
    )
      return false;
    this.#events++;
    this.#eventBytes += bytes;
    return true;
  }
  keepScene(bytes: number): boolean {
    if (this.#sceneBytes + bytes > this.limits.sceneBytes) return false;
    this.#sceneBytes += bytes;
    return true;
  }
}
const MAX_REQUEST_RECORDS = 500;
const STDERR_TAIL_BYTES = 8 * 1024;
const DEFAULT_LIMITS = { contextWindow: 200_000, maxTokens: 8192 };
/** `TMPDIR` is the child's own job lease (never Q's temp folder); `BUN_INSTALL_CACHE_DIR` also reaches it, and tests ignore `BUN_` keys. */
const ALLOWED_ENV = [
  "PATH",
  "TMPDIR",
  "HOST",
  "PORT",
  "TOKENS_URL",
  "RT_URL",
  "AGRT_AUTH_TOKEN",
  "FILES_ROOT",
] as const;
/** Prefix of the per-run session-files folder made inside the fork's own directory (its `FILES_ROOT`); removed when the run closes. */
export const FORK_TEST_FILES_PREFIX = ".q-test-files-";

/** The environment keys the child is given. Exported so tests can compare against what the child saw. */
export const FORK_TEST_ENV_KEYS: readonly string[] = ALLOWED_ENV;

/** Run the fork's real harness against the prompts. Always stops the child and its descendants before returning or throwing. */
export async function runForkTest(
  options: RunForkTestOptions,
): Promise<ForkTestResult> {
  const { forkDir, prompts, budgetUsd, model } = options;
  if (!Number.isFinite(budgetUsd) || budgetUsd < 0)
    throw new TypeError("budgetUsd must be a finite number of at least 0");
  if (prompts.length === 0)
    throw new TypeError("at least one prompt is required");
  const deadlineMs = options.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const prices = options.prices ?? MODEL_PRICES;
  const aliasModels = options.aliasModels ?? ALIAS_MODELS;
  const startupTimeoutMs = options.startupTimeoutMs ?? 15_000;
  const drainMs = options.drainMs ?? 5_000;
  const started = Date.now();

  // Stop machinery. `halt` records the first reason and wakes the driver; `kill` cancels in-flight upstream calls at the end.
  type Reason = "deadline" | "budget" | "unknown_usage" | "abort";
  let stopReason: Reason | undefined;
  const stop = new AbortController();
  let finishing = false;
  const halt = (reason: Reason) => {
    if (stopReason || finishing) return;
    stopReason = reason;
    stop.abort();
  };

  const host = ForkHost.create({
    ...(options.scratch && { scratch: options.scratch }),
    forkDir,
    budgetUsd,
    model,
    prices,
    aliasModels,
    modelLimits: options.modelLimits,
    startupTimeoutMs,
    bun: options.bun,
    isolation: options.isolation,
    target: options.target,
    targetIsolation: options.targetIsolation,
    detached: options.detached,
    lifeline: options.lifeline,
    retain: options.retain,
    onScene: options.onScene,
    onEvent: options.onEvent,
    onHalt: (reason) => halt(reason),
  });
  let stats = host.proxy.snapshot();

  const promptResults: ForkTestPromptResult[] = prompts.map((p) => ({
    text: p.text,
    expect: p.expect,
    status: "not_run",
    judgement: undefined,
    answer: "",
    toolCalls: [],
    errors: [],
    ms: 0,
  }));
  const hook = (fn: () => void) => {
    try {
      fn();
    } catch {}
  };
  let child: ForkTestResult["child"];
  let errorMessage: string | undefined;

  const stopped = new Promise<"stopped">((resolve) =>
    stop.signal.addEventListener("abort", () => resolve("stopped"), {
      once: true,
    }),
  );
  const deadline = setTimeout(() => halt("deadline"), deadlineMs);
  const onAbort = () => halt("abort");
  if (options.signal?.aborted) halt("abort");
  else options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    await host.launch(stop.signal);
    hook(() => options.onLaunch?.(host.pid));
    const driver = (async () => {
      // Readiness, session, opening turn: false when a stop arrived before the fork was ready.
      if (!(await host.connect(() => stopReason !== undefined))) return;
      const session = host.session;
      if (!session) throw new Error("The fork has no open session");

      for (let i = 0; i < prompts.length; i++) {
        if (stopReason) {
          promptResults[i].status = "stopped";
          continue;
        }
        const result = promptResults[i];
        const t0 = Date.now();
        const firstRecord = host.turnRecords.length;
        hook(() => options.onPrompt?.(i, "start", result));
        try {
          const outcome = await Promise.race([
            session.promptAndWait(prompts[i].text),
            stopped,
          ]);
          if (outcome === "stopped") {
            result.status = "stopped";
            continue;
          }
          result.answer = outcome.text;
          result.stopReason = outcome.turnEnd.stopReason;
          if (outcome.turnEnd.error)
            result.errors.push(
              `${outcome.turnEnd.error.code}: ${outcome.turnEnd.error.message}`,
            );
          const turnId = outcome.turnEnd.turnId;
          collectTurn(result, host.turnRecords.slice(firstRecord), turnId);
          result.status =
            outcome.turnEnd.stopReason === "endTurn" &&
            result.errors.length === 0
              ? "completed"
              : "errored";
        } catch (error) {
          result.errors.push(
            (error instanceof Error ? error.message : String(error)).slice(
              0,
              500,
            ),
          );
          result.status = stopReason ? "stopped" : "errored";
        } finally {
          result.ms = Date.now() - t0;
          hook(() => options.onPrompt?.(i, "end", result));
        }
      }
    })();
    driver.catch(() => {}); // a driver error after a stop is the kill's doing
    await Promise.race([driver, stopped]);
    if (!stopReason)
      await driver; // surfaces a startup or driver error
    else if (stopReason === "budget" || stopReason === "unknown_usage") {
      // Let requests already in flight report their usage so the overshoot is measured, then stop.
      const until =
        Date.now() +
        Math.min(drainMs, Math.max(0, deadlineMs - (Date.now() - started)));
      await host.proxy.waitIdle(until - Date.now());
    }
  } catch (error) {
    if (!stop.signal.aborted || error !== stop.signal.reason)
      errorMessage = (
        error instanceof Error ? error.message : String(error)
      ).slice(0, 1000);
  } finally {
    finishing = true;
    clearTimeout(deadline);
    options.signal?.removeEventListener("abort", onAbort);
    const closed = await host.close(options.listProcesses);
    child = closed.child;
    stats = closed.stats;
  }

  // Requests cut off by the kill never reported usage: unknown, never zero.
  const missingUsage = stats.missingUsage + stats.unsettled;
  const costUsd = stats.costUsd;
  const complete = missingUsage === 0;
  const outcome: ForkTestOutcome = (() => {
    if (stopReason === "budget") return "stopped_at_budget";
    if (stopReason === "unknown_usage") return "stopped_unknown_usage";
    if (stopReason === "deadline") return "stopped_at_deadline";
    if (stopReason === "abort") return "aborted";
    if (errorMessage !== undefined) return "error";
    return promptResults.every((p) => p.status === "completed")
      ? "passed"
      : "failed";
  })();
  const record = { outcome };
  let withError: { error: string } | undefined;
  if (errorMessage !== undefined) withError = { error: errorMessage };
  return {
    ...record,
    ...withError,
    prompts: promptResults,
    totals: {
      requests: stats.requests,
      missingUsage,
      upstreamErrors: stats.upstreamErrors,
      refused: stats.refused,
      queueRefused: stats.queueRefused,
      costUsd,
      costComplete: complete,
      costSource:
        stats.reported + stats.estimated === 0
          ? "none"
          : stats.reported > 0 && stats.estimated > 0
            ? "mixed"
            : stats.reported > 0
              ? "reported"
              : "estimated",
      budgetUsd,
      overshootUsd: Math.max(0, costUsd - budgetUsd),
      durationMs: Date.now() - started,
    },
    requests: stats.records,
    events: host.events,
    eventsDropped: host.eventsDropped,
    scenes: host.scenes,
    runtime: host.runtime.log,
    childStderrTail: host.stderrTail,
    child,
    ...reportOf(host.plan),
  };
}

/** Preloaded into a session's child: the child's stdin is a pipe from Q, so when Q dies for any reason the pipe closes and the child exits with its directory's owner. */
export const LIFELINE_FILE = ".q-lifeline.js";
export const LIFELINE_SOURCE = `const gone = () => process.exit(0);\nprocess.stdin.on("end", gone);\nprocess.stdin.on("close", gone);\nprocess.stdin.on("error", gone);\nprocess.stdin.resume();\n`;

export interface ForkHostOptions {
  /** Where the host's control and socket folders and the child's `TMPDIR` are leased (default: the process-wide scratch). */
  scratch?: Scratch;
  /** A live session's runtime: borrowed tools with the user's consent and a scratch memory (fork-runtime-relay.ts). Absent: the empty runtime. */
  relay?: Omit<RuntimeRelayOptions, "token" | "info">;
  forkDir: string;
  budgetUsd: number;
  model: Pick<ModelAccess, "completionsUrl" | "bearer">;
  prices?: Readonly<Record<string, ModelPrice>>;
  aliasModels?: Record<string, string>;
  modelLimits?: RunForkTestOptions["modelLimits"];
  startupTimeoutMs?: number;
  bun?: string;
  isolation?: () => Promise<IsolationPlan>;
  /** Run somebody else's agent (see `TargetLaunch`): its own command, model aliases and the third-party sandbox. Absent: Q's own fork, exactly as before. */
  target?: TargetLaunch;
  targetIsolation?: () => Promise<ThirdPartyPlan>;
  detached?: boolean;
  /** Give the child a lifeline: it gets a pipe from this process on its stdin and exits when the pipe closes (this process crashed or was killed). */
  lifeline?: boolean;
  retain?: RunForkTestOptions["retain"];
  onScene?: RunForkTestOptions["onScene"];
  onEvent?: RunForkTestOptions["onEvent"];
  /** The proxy reached the budget (`budget`) or saw a response it could not cost (`unknown_usage`). */
  onHalt: (reason: "budget" | "unknown_usage") => void;
}

/**
 * One running fork: its metering proxy, empty runtime, isolated child process and the AgentClient session that drives it, with the events and pages it
 * sent. `runForkTest` and live test sessions (fork-session.ts) both run through this, so they share the same isolation, environment and budget rules.
 * `create` starts the two local servers, `launch` spawns the child, `connect` waits until the fork answered its opening turn, `close` stops everything.
 */
export class ForkHost {
  readonly events: AgentEvent[] = [];
  readonly scenes: ForkTestResult["scenes"] = [];
  eventsDropped = 0;
  /** Tool calls and errors are gathered as events arrive, before retention decides what to keep, so a prompt's verdict never depends on the event cap. */
  readonly turnRecords: TurnRecord[] = [];
  plan: IsolationPlan = { isolation: "none", reason: "not detected" };
  proc: ReturnType<typeof Bun.spawn> | undefined;
  session: Awaited<ReturnType<AgentClient["createSession"]>> | undefined;
  stderrTail = "";
  turnsOpen = 0;
  /** The child's pid, once spawned. */
  pid: number | undefined;
  private stderrDone: Promise<void> = Promise.resolve();
  private readonly retention: Retention;
  private constructor(
    private readonly options: ForkHostOptions,
    readonly token: string,
    readonly proxy: ModelProxy,
    readonly runtime: EmptyRuntime,
  ) {
    this.retention = new Retention(options.retain);
  }
  static create(options: ForkHostOptions): ForkHost {
    const token = randomBytes(24).toString("hex");
    const models = options.target?.models;
    // A target's aliases come from its manifest. Each alias takes the output limits of the Q alias that serves it.
    const modelLimits: ModelLimits | undefined = models
      ? Object.fromEntries(
          models.offered.map((alias) => {
            const upstream = models.upstreamAliases[alias];
            const limit =
              upstream === "default" || upstream === "memory"
                ? options.modelLimits?.[upstream]
                : undefined;
            return [alias, limit ?? DEFAULT_LIMITS];
          }),
        )
      : options.modelLimits;
    const proxy = startModelProxy({
      token,
      upstreamUrl: options.model.completionsUrl,
      upstreamBearer: options.model.bearer,
      budgetUsd: options.budgetUsd,
      prices: options.prices ?? MODEL_PRICES,
      aliasModels: models
        ? models.aliasModels
        : (options.aliasModels ?? ALIAS_MODELS),
      ...(models && { upstreamAliases: models.upstreamAliases }),
      modelLimits,
      halt: (reason) => options.onHalt(reason),
    });
    const runtime = options.relay
      ? startRuntimeRelay({
          ...options.relay,
          token,
          info: () => runtimeInfo(modelLimits, models?.offered),
        })
      : startEmptyRuntime(token, modelLimits, models?.offered);
    return new ForkHost(options, token, proxy, runtime);
  }
  private port = 0;
  private hook(fn: () => void) {
    try {
      fn();
    } catch {}
  }
  /** Spawn the child: isolated when a PID namespace is available, minimal environment, no connector or credential. */
  async launch(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const options = this.options;
    if (options.target) return this.launchTarget(options.target, signal);
    this.port = await freePort();
    this.plan = await (options.isolation ?? detectForkIsolation)();
    signal?.throwIfAborted();
    const argv = [options.bun ?? "bun"];
    if (options.lifeline) {
      writeFileSync(join(options.forkDir, LIFELINE_FILE), LIFELINE_SOURCE);
      argv.push("--preload", `./${LIFELINE_FILE}`);
    }
    const filesRoot = this.makeFilesRoot();
    const tmpDir = await this.lease("q-tmp");
    signal?.throwIfAborted();
    // The child is long-lived: the shared Bun install cache is held for as long as it runs, so eviction cannot take it from under its installs.
    const cacheHold = (this.options.scratch ?? sharedScratch()).holdShared(
      "bun-install-cache",
      "q-bun-cache",
      "cache",
    );
    this.holds.push(cacheHold.release);
    const bunCache = cacheHold.lease.dir;
    const hostBin = writeHostTools(options.forkDir);
    const proc = Bun.spawn(
      wrapCommand(this.plan, options.forkDir, [...argv, "dist/server.js"]),
      {
        cwd: options.forkDir,
        detached: options.detached === true, // off by default: hosted guests keep a child in the parent's group (stopChild checks one exists)
        stdin: options.lifeline ? "pipe" : "ignore",
        stdout: "ignore",
        stderr: "pipe",
        env: {
          PATH: [hostBin, process.env.PATH ?? ""].filter(Boolean).join(":"),
          TMPDIR: tmpDir,
          BUN_INSTALL_CACHE_DIR: bunCache,
          HOST: "127.0.0.1",
          PORT: String(this.port),
          TOKENS_URL: `http://127.0.0.1:${this.proxy.port}`,
          RT_URL: `http://127.0.0.1:${this.runtime.port}`,
          AGRT_AUTH_TOKEN: this.token,
          FILES_ROOT: filesRoot,
        },
      },
    );
    this.proc = proc;
    this.pid = proc.pid;
    this.stderrDone = drainTail(proc.stderr, (t) => (this.stderrTail = t));
  }
  /**
   * A fresh, empty session-files folder inside the fork's own directory, for the child's `FILES_ROOT`: the fork can save files (and so
   * `q.fork({action:"start"})` can store its snapshot) without a path outside its directory. Removed with the run. A fork's own run is
   * not told apart from a third-party one here: the folder is the only new place either can write.
   */
  private makeFilesRoot(): string {
    const dir = mkdtempSync(join(this.options.forkDir, FORK_TEST_FILES_PREFIX));
    this.tempDirs.push(dir);
    this.filesRoot = openSessionFilesRoot(dir);
    return dir;
  }
  private bridges: Bridge[] = [];
  private tempDirs: string[] = [];
  /** Pin the original `FILES_ROOT` while the child can modify its directory tree. */
  private filesRoot?: SessionFilesRoot;
  /** Folders leased from the scratch (control, socket and the child's TMPDIR): released when the host closes, after its child is stopped. */
  private leases: Lease[] = [];
  /** Holds on shared folders (the Bun install cache) kept for the child's life. */
  private holds: (() => void)[] = [];
  private async lease(kind: string): Promise<string> {
    const l = await (this.options.scratch ?? sharedScratch()).leaseOrRecover(
      kind,
      "job",
    );
    this.leases.push(l);
    return l.dir;
  }
  /** The tail of the target's `setup` output when it failed or printed anything, for the result. */
  setupTail = "";
  /** True when setup was skipped because its output was reused. */
  setupReused = false;
  /**
   * Start somebody else's agent in the third-party sandbox: the unpacked bundle directory is the only writable host path, system paths are
   * read-only, home is a tmpfs, and a manifest with `network: "none"` gets no network but two forwarded loopback ports and its portal.
   * Refuses (throws `TargetRefused`, spawns nothing) where the sandbox cannot be set up, or the network the manifest asks for is not allowed.
   */
  private async launchTarget(
    target: TargetLaunch,
    signal?: AbortSignal,
  ): Promise<void> {
    const options = this.options;
    const plan = await (
      options.targetIsolation ?? detectThirdPartyForkIsolation
    )();
    signal?.throwIfAborted();
    if (plan.isolation !== "namespace")
      throw new TargetRefused(
        "isolation",
        `Not run: this agent is somebody else's code and needs an isolated sandbox. ${plan.reason}.`,
      );
    const cut = target.network === "none";
    if (cut && !plan.canCutNetwork)
      throw new TargetRefused(
        "network",
        "Not run: this agent declares no network, and this machine cannot cut its network, so that could not be enforced.",
      );
    if (!cut)
      throw new TargetRefused("network", `Not run: ${NO_INTERNET_FOR_TESTS}.`);
    this.plan = {
      isolation: "namespace",
      tool: plan.tool,
      unprivileged: plan.unprivileged,
      path: plan.path,
      profile: "third-party",
    };
    const dir = options.forkDir;
    const hostBin = writeHostTools(dir);
    // Bun's own binary and its folder must exist inside; everything else a program needs is under the system paths.
    const bunPath = realpathSync(process.execPath);
    const underSystem = SYSTEM_PATHS.some(
      (p) => bunPath === p || bunPath.startsWith(`${p}/`),
    );
    const extraReadOnly = underSystem ? [] : [bunPath];
    const path = [
      hostBin,
      ...(underSystem ? [] : [dirname(bunPath)]),
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
    ].join(":");
    let filesRoot = "";
    const childEnv = (port: number, tokensUrl: string, rtUrl: string) => ({
      PATH: path,
      HOME: THIRD_PARTY_HOME,
      HOST: "127.0.0.1",
      PORT: String(port),
      TOKENS_URL: tokensUrl,
      RT_URL: rtUrl,
      AGRT_AUTH_TOKEN: this.token,
      FILES_ROOT: filesRoot,
    });
    const unshare = plan.tool === "unshare";
    // The unshare profile runs the child as an unprivileged user: it must own its directory.
    if (unshare) {
      if (!(await handOver(UNSHARE_UID, dir)))
        throw new TargetRefused(
          "isolation",
          "Not run: could not hand the test directory to the sandbox user.",
        );
    }
    const wrap = async (
      command: string[],
      extra: Partial<Parameters<typeof wrapThirdParty>[1]> = {},
    ) => {
      let ctlDir = extra.ctlDir;
      if (unshare && !ctlDir) {
        ctlDir = await this.lease("q-ctl");
      }
      const spec = {
        testDir: dir,
        command,
        cutNetwork: cut,
        extraReadOnly,
        ...extra,
        ...(ctlDir && { ctlDir }),
      };
      prepareThirdPartyControl(plan, spec);
      return wrapThirdParty(plan, spec);
    };
    // Setup runs first, in the same sandbox and with the same environment, bounded in time. It has no model or runtime access.
    if (target.setupArgv) {
      const cached = target.setupCache?.lookup();
      if (cached) {
        // The same bundle, setup command and network rule already ran setup: lay its output over this run's own copy (never shared), and skip it.
        await cloneTree(cached, dir, { overlay: true });
        if (unshare && !(await handOver(UNSHARE_UID, dir)))
          throw new TargetRefused(
            "isolation",
            "Not run: could not hand the test directory to the sandbox user.",
          );
        this.setupReused = true;
      } else {
        const setup = await wrap(target.setupArgv);
        signal?.throwIfAborted();
        await this.runSetup(
          setup,
          dir,
          { PATH: path, HOME: THIRD_PARTY_HOME },
          target.setupTimeoutMs ?? 120_000,
        );
        await target.setupCache?.store(dir).catch(() => {});
      }
    }
    signal?.throwIfAborted();
    // After setup (so a cached setup output never holds it): the child's session-files folder, inside the test directory, the only writable host path.
    filesRoot = this.makeFilesRoot();
    if (unshare && !(await handOver(UNSHARE_UID, filesRoot)))
      throw new TargetRefused(
        "isolation",
        "Not run: could not hand the session-files folder to the sandbox user.",
      );
    let argv: string[];
    type LaunchEnvironment =
      | ReturnType<typeof childEnv>
      | { PATH: string; HOME: string };
    let env: LaunchEnvironment;
    if (cut) {
      const sockDir = await this.lease("q-sock");
      const ctlDir = await this.lease("q-ctl");
      const ports = {
        portal: await freePort(),
        proxy: await freePort(),
        runtime: await freePort(),
      };
      const config: SupervisorConfig = {
        argv: target.argv,
        env: childEnv(
          ports.portal,
          `http://127.0.0.1:${ports.proxy}`,
          `http://127.0.0.1:${ports.runtime}`,
        ),
        sockDir,
        ports,
      };
      writeFileSync(join(ctlDir, "supervisor.js"), SUPERVISOR_SOURCE, {
        mode: 0o644,
      });
      writeFileSync(join(ctlDir, "config.json"), JSON.stringify(config), {
        mode: 0o644,
      });
      chmodSync(sockDir, 0o777); // sockets are made by the child's user
      this.bridges.push(
        await bridgeUnixToLoopback(
          join(sockDir, "proxy.sock"),
          this.proxy.port,
        ),
        await bridgeUnixToLoopback(
          join(sockDir, "runtime.sock"),
          this.runtime.port,
        ),
      );
      const portal = await bridgeLoopbackToUnix(join(sockDir, "portal.sock"));
      this.bridges.push(portal);
      this.port = portal.port;
      argv = await wrap(
        [bunPath, join(ctlDir, "supervisor.js"), join(ctlDir, "config.json")],
        { ctlDir, sockDir },
      );
      env = { PATH: path, HOME: THIRD_PARTY_HOME };
    } else {
      this.port = await freePort();
      argv = await wrap(target.argv);
      env = childEnv(
        this.port,
        `http://127.0.0.1:${this.proxy.port}`,
        `http://127.0.0.1:${this.runtime.port}`,
      );
    }
    signal?.throwIfAborted();
    // `lifeline` is not used: bwrap's --die-with-parent (unshare: --kill-child) ends the sandbox when Q dies.
    const proc = Bun.spawn(argv, {
      cwd: dir,
      detached: options.detached === true,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
      env,
    });
    this.proc = proc;
    this.pid = proc.pid;
    this.stderrDone = drainTail(proc.stderr, (t) => (this.stderrTail = t));
  }
  private async runSetup(
    argv: string[],
    cwd: string,
    env: Record<string, string>,
    timeoutMs: number,
  ): Promise<void> {
    const proc = Bun.spawn(argv, {
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    // On timeout end the whole tree, not just the wrapper: a child that dropped privileges is not killed with the process that started it.
    // Every wait is bounded (run-bounded.ts): a descendant that survives the kill holds the pipes open and the wrapper may never exit.
    const run = await runBounded(proc, {
      timeoutMs,
      stop: () => stopChild(proc, false, undefined, 300),
    });
    const { timedOut, code } = run;
    this.setupTail = `${run.stdout}${run.stderr}`.slice(-2000);
    if (timedOut)
      throw new TargetRefused(
        "setup",
        `The agent's setup did not finish within ${timeoutMs} ms.`,
      );
    if (code !== 0)
      throw new TargetRefused(
        "setup",
        `The agent's setup exited with code ${code}: ${this.setupTail.slice(-300)}`,
      );
  }
  /** One of the child's session files, from its `FILES_ROOT`, or undefined when it is missing, outside that folder, or not the pinned bytes. */
  private readSessionFile(
    path: string,
    sha256: string | undefined,
  ): Uint8Array | undefined {
    if (!this.filesRoot) return undefined;
    return readSessionFileFrom(this.filesRoot, path, sha256);
  }

  /** Read one file through Portal, with a byte budget already checked by the copy queue. */
  async readFile(
    path: string,
    sha256: string,
    size: number,
  ): Promise<Uint8Array> {
    if (!this.session) throw new Error("the fork has no open session");
    // The SDK builds the versioned URL. Fetch here to abort both the request and the body on timeout.
    const response = await fetch(this.session.fileUrl(path, sha256), {
      headers: { authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new Error(`the fork's file route answered HTTP ${response.status}`);
    }

    const bytes = new Uint8Array(size);
    const reader = response.body?.getReader();
    let received = 0;
    try {
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value.byteLength > size - received)
            throw new Error(`the download exceeded its declared ${size} bytes`);
          bytes.set(value, received);
          received += value.byteLength;
        }
      }
    } finally {
      if (reader) {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
    if (received !== size)
      throw new Error(`the download was ${received} bytes, expected ${size}`);
    if (createHash("sha256").update(bytes).digest("hex") !== sha256)
      throw new Error("the download did not match its SHA-256");
    return bytes;
  }
  /** Wait for the portal, open a session, record events, and let the opening turn finish. False when `stopped()` turned true before the fork was ready. Throws when the fork exits or never answers. */
  async connect(stopped: () => boolean): Promise<boolean> {
    const { options } = this;
    const proc = this.proc;
    if (!proc) throw new Error("The fork process has not started");
    const base = `http://127.0.0.1:${this.port}`;
    const readyBy = Date.now() + (options.startupTimeoutMs ?? 15_000);
    for (;;) {
      if (stopped()) return false;
      if (proc.exitCode !== null) {
        await Promise.race([this.stderrDone, Bun.sleep(300)]);
        const tail = this.stderrTail.trim().slice(-300);
        throw new Error(
          `The fork exited with code ${proc.exitCode} before it was ready.${tail ? ` Its last output: ${tail}` : ""}`,
        );
      }
      try {
        const r = await fetch(`${base}/portal.v1/`, {
          headers: { authorization: `Bearer ${this.token}` },
          signal: AbortSignal.timeout(2000),
        });
        if (r.status < 500) break;
      } catch {}
      if (Date.now() > readyBy)
        throw new Error(
          `The fork did not become ready within ${options.startupTimeoutMs ?? 15_000} ms.`,
        );
      await Bun.sleep(100);
    }
    if (stopped()) return false;
    // Portal can start the opening turn on the session POST. Its client probes the root first,
    // so check again at dispatch in case a stop arrived while the probe was in flight.
    const client = new AgentClient({
      baseUrl: base,
      bearerToken: this.token,
      fetch: Object.assign(
        async (...args: Parameters<typeof fetch>) => {
          if (!this.session && stopped())
            throw new Error("Fork stopped during startup");
          return fetch(...args);
        },
        { preconnect: fetch.preconnect },
      ),
    });
    // Every wait below shares the startup deadline, so a fork that answers the probe but never serves a session fails in seconds, naming the step.
    const left = () => Math.max(1, readyBy - Date.now());
    const session = await boundedWait(
      "opening a session with the fork",
      client.createSession(),
      left(),
    ).catch((error) => {
      if (stopped()) return undefined;
      throw error;
    });
    if (!session || stopped()) return false;
    this.session = session;
    // Subscribe before connecting to receive the opening turn and its scene.
    session.onEvent((event) => this.record(event));
    await boundedWait(
      "connecting to the fork's session",
      session.connect(),
      left(),
    );
    // Let the opening turn finish so the first prompt does not collide with it.
    await Bun.sleep(300);
    while (this.turnsOpen > 0 && !stopped()) {
      if (Date.now() > readyBy)
        throw new Error(
          `The fork's opening turn did not end within ${options.startupTimeoutMs ?? 15_000} ms.`,
        );
      await Bun.sleep(50);
    }
    return true;
  }
  private record(event: AgentEvent) {
    const payload = event.payload;
    if (payload.type === "turnStart") this.turnsOpen++;
    if (payload.type === "turnEnd") this.turnsOpen--;
    if (payload.type === "setScene") {
      if (!isJsonObject(payload))
        throw new Error("Portal sent a non-object scene");
      let page = scenePage(payload);
      // A scene sent as a bundle of files (Croaker's page plus three.js, for one) is folded into one document the nested frame can run.
      if (page.html === undefined && isSceneBundle(payload))
        page = foldSceneBundle(payload, (path, sha) =>
          this.readSessionFile(path, sha),
        );
      const html = page.html;
      const htmlBytes = html ? Buffer.byteLength(html) : 0;
      const keep = this.retention.keepScene(htmlBytes);
      if (this.scenes.length < 16)
        this.scenes.push({
          sequence: event.sequence,
          sceneId: payload.sceneId,
          htmlBytes,
          html: keep ? html : undefined,
          payload: keep ? payload : withoutPage(payload),
        });
      this.hook(() =>
        this.options.onScene?.({
          sceneId: payload.sceneId,
          html,
          payload,
          fileAccess: page.fileAccess,
          notShown: page.notShown,
        }),
      );
      const shown = {
        ...event,
        payload: withoutPageText(
          payload,
          html ? `[${htmlBytes} bytes, see scenes]` : undefined,
        ),
      };
      if (this.retention.keepEvent(JSON.stringify(shown).length))
        this.events.push(shown);
      else this.eventsDropped++;
      return;
    }
    if (payload.type === "toolCall" || payload.type === "errorEvent")
      noteTurnRecord(this.turnRecords, payload);
    if (this.retention.keepEvent(JSON.stringify(event).length))
      this.events.push(event);
    else this.eventsDropped++;
    this.hook(() => this.options.onEvent?.(event));
  }
  /** Close the session, stop the child and everything under it, close the proxy and runtime. Never throws; safe to call once. */
  async close(
    list?: () => Promise<[number, number][]>,
    graceMs?: number,
  ): Promise<{ child: StopReport | undefined; stats: ProxyStats }> {
    let child: StopReport | undefined;
    let stats: ProxyStats;
    try {
      await boundedWait(
        "closing the fork's session",
        Promise.resolve(this.session?.close()),
        2000,
      ).catch(() => {});
      if (this.proc)
        child = await stopChild(
          this.proc,
          this.options.detached === true,
          list,
          graceMs,
        );
    } finally {
      stats = this.proxy.close();
      this.runtime.stop(true);
      for (const bridge of this.bridges) bridge.close();
      // Holds and leases first, and no removal may throw past this point: close never throws, and a stuck folder must not leave the holds and leases behind.
      for (const release of this.holds) release();
      await Promise.all(this.leases.map((l) => l.release().catch(() => false)));
      if (this.filesRoot) {
        closeFileDescriptor(this.filesRoot.fd);
        this.filesRoot = undefined;
      }
      for (const dir of this.tempDirs) {
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch {
          /* left for the start-up sweep */
        }
      }
    }
    await Promise.race([this.stderrDone, Bun.sleep(500)]);
    return { child, stats };
  }
}

/** Largest session file folded into a nested scene bundle. */
export const MAX_SCENE_FILE_BYTES = 16 * 1024 * 1024;

type SessionFilesRoot = Readonly<{ path: string; fd: number }>;

/** Open the child's newly created files directory before launch. The caller owns the descriptor. */
export function openSessionFilesRoot(path: string): SessionFilesRoot {
  return {
    path,
    fd: openSync(
      path,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    ),
  };
}

function closeFileDescriptor(fd: number): void {
  try {
    closeSync(fd);
  } catch {}
}

/**
 * Read one session file under the original `filesRoot` without following symlinks or blocking on a FIFO.
 * Each folder is opened relative to the folder already opened, so a folder swapped for a symlink mid-read cannot lead outside the root.
 * Returns undefined when the root was replaced or the file is unsafe, missing, not regular, over the byte cap, or does not match the pinned hash.
 */
export function readSessionFileFrom(
  filesRoot: SessionFilesRoot,
  path: string,
  sha256: string | undefined,
  maxBytes = MAX_SCENE_FILE_BYTES,
): Uint8Array | undefined {
  if (
    !path ||
    path.includes("\0") ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
  )
    return undefined;
  const dirs: number[] = [];
  let fd: number | undefined;
  try {
    const current = lstatSync(filesRoot.path, { bigint: true });
    const original = fstatSync(filesRoot.fd, { bigint: true });
    if (
      !current.isDirectory() ||
      current.dev !== original.dev ||
      current.ino !== original.ino
    )
      return undefined;
    const segments = path.split("/");
    let dir = filesRoot.fd;
    for (const seg of segments.slice(0, -1)) {
      dir = openSync(
        `/proc/self/fd/${dir}/${seg}`,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      dirs.push(dir);
    }
    const name = segments.at(-1);
    if (!name) return undefined;
    fd = openSync(
      `/proc/self/fd/${dir}/${name}`,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) return undefined;
    const chunks: Buffer[] = [];
    let total = 0;
    const buf = Buffer.alloc(64 * 1024);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) return undefined;
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    const bytes = new Uint8Array(Buffer.concat(chunks, total));
    if (
      sha256 !== undefined &&
      createHash("sha256").update(bytes).digest("hex") !== sha256
    )
      return undefined;
    return bytes;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeFileDescriptor(fd);
    for (const d of dirs) closeFileDescriptor(d);
  }
}

/** Pull `model` and the last `usage` from an SSE stream or a JSON body, without holding the whole stream. */
class UsageScanner {
  #decoder = new TextDecoder();
  #line = "";
  #json = "";
  #model: string | undefined;
  #usage: ProviderUsage | undefined;
  #streamError = false;
  #done = false;
  constructor(private readonly sse: boolean) {}
  /** An SSE response is complete once its usage chunk and `[DONE]` were both seen, whatever the upstream does with the connection afterwards. */
  get complete() {
    return this.sse && this.#done && this.#usage !== undefined;
  }
  push(chunk: Uint8Array) {
    const text = this.#decoder.decode(chunk, { stream: true });
    if (!this.sse) {
      if (this.#json.length < MAX_JSON_BODY_BYTES) this.#json += text;
      return;
    }
    this.#line += text;
    for (;;) {
      const at = this.#line.indexOf("\n");
      if (at < 0) break;
      this.#data(this.#line.slice(0, at));
      this.#line = this.#line.slice(at + 1);
    }
    if (this.#line.length > MAX_JSON_BODY_BYTES) this.#line = "";
  }
  #data(line: string) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (payload === "") return;
    if (payload === "[DONE]") {
      this.#done = true;
      return;
    }
    this.#object(payload);
  }
  #object(payload: string) {
    const value = parseJsonObjectText(payload);
    if (!value) return;
    if (isString(value.model)) this.#model = value.model;
    if (isJsonObject(value.usage)) {
      const { cost, prompt_tokens, completion_tokens, prompt_tokens_details } =
        value.usage;
      this.#usage = {
        cost,
        prompt_tokens,
        completion_tokens,
        prompt_tokens_details: isJsonObject(prompt_tokens_details)
          ? prompt_tokens_details
          : undefined,
      };
    }
    if (value.error) this.#streamError = true;
  }
  result() {
    this.#line += this.#decoder.decode();
    if (this.sse) this.#data(this.#line);
    else if (this.#json) this.#object(this.#json);
    this.#line = "";
    this.#json = "";
    return {
      model: this.#model,
      usage: this.#usage,
      streamError: this.#streamError,
    };
  }
}

interface TurnRecord {
  type?: string;
  turnId?: string;
  toolCallId?: string;
  toolName?: string;
  status?: string;
  isError?: boolean;
  code?: string;
  message?: string;
}
const MAX_TURN_RECORDS = 20_000;
/** Keep the few fields collectTurn reads. Past the bound records are not kept; the retained-events counter still reports drops. */
function noteTurnRecord(records: TurnRecord[], p: TurnRecord) {
  if (records.length >= MAX_TURN_RECORDS) return;
  records.push({
    type: p.type,
    turnId: p.turnId,
    toolCallId: p.toolCallId,
    toolName: p.toolName,
    status: p.status,
    isError: p.isError,
    code: p.code,
    message: isString(p.message) ? p.message.slice(0, 300) : p.message,
  });
}

function collectTurn(
  result: ForkTestPromptResult,
  records: TurnRecord[],
  turnId: string,
) {
  const calls = new Map<string, ForkTestPromptResult["toolCalls"][number]>();
  for (const p of records) {
    if (p.turnId !== turnId) continue;
    if (p.type === "toolCall" && p.toolCallId)
      calls.set(p.toolCallId, {
        toolCallId: p.toolCallId,
        toolName: String(p.toolName),
        status: String(p.status),
        ...(p.isError !== undefined && { isError: p.isError }),
      });
    if (p.type === "errorEvent")
      result.errors.push(`${p.code}: ${String(p.message).slice(0, 300)}`);
  }
  result.toolCalls = [...calls.values()];
}

/**
 * Agency's guest gives an agent `agrt`, and an agent's file store runs `agrt files publish <path>` so the host has the bytes before its
 * `fileAdded` (axe-kit files-store.ts; Q's own `src/agency-files.ts`; Studio Session's server). A test session's files are served from its own
 * FILES_ROOT, so here that step has nothing to do: this stand-in, first on the child's PATH, says yes for a session-relative path and refuses
 * every other `agrt` command (a hosted chat, Dec 4, 2026: without it Studio Session's sound kit failed to save and the page had no sounds).
 */
export const HOST_AGRT = `#!/bin/sh
# Q's test host: a stand-in for Agency's agrt. Only "files publish <path>" is offered; the file is already in FILES_ROOT, which this host serves.
if [ "$1" = files ] && [ "$2" = publish ] && [ $# -eq 3 ]; then
  case "$3" in ""|/*|..|../*|*/..|*/../*) echo "agrt (Q test host): not a session file path: $3" >&2; exit 1;; esac
  exit 0
fi
echo "agrt (Q test host): only 'agrt files publish <path>' is available in a test session" >&2
exit 2
`;
/** Writes the test host's stand-in tools into the test directory and returns their folder, for the front of the child's PATH. */
export function writeHostTools(dir: string): string {
  const bin = join(dir, ".q-test-host");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "agrt"), HOST_AGRT, { mode: 0o755 });
  chmodSync(join(bin, "agrt"), 0o755);
  return bin;
}
/** Wait for `work` at most `ms`, then fail naming what was awaited (the work itself keeps running; callers close the session after). */
export async function boundedWait<T>(
  what: string,
  work: Promise<T>,
  ms: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>(
    (_, reject) =>
      (timer = setTimeout(
        () => reject(new Error(`Timed out after ${ms} ms ${what}.`)),
        ms,
      )),
  );
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(""),
  });
  const port = probe.port;
  await probe.stop(true);
  if (port === undefined) throw new Error("The TCP port probe did not bind");
  return port;
}

/** Keep the last STDERR_TAIL_BYTES of the child's stderr (clipped on a character boundary), without letting the pipe fill. */
async function drainTail(
  stream: ReadableStream<Uint8Array>,
  set: (tail: string) => void,
) {
  const decoder = new TextDecoder();
  let tail = "";
  try {
    for await (const chunk of stream) {
      tail += decoder.decode(chunk, { stream: true });
      if (tail.length > STDERR_TAIL_BYTES)
        tail = tail.slice(tail.length - STDERR_TAIL_BYTES);
      set(tail);
    }
  } catch {}
}

/** True when the process no longer exists: `kill(pid,0)` says ESRCH, or `/proc` shows only a zombie. Never needs `ps`. */
export function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ESRCH";
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return (
      stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) === "Z"
    );
  } catch {
    return false; // alive per kill(); no /proc to say otherwise
  }
}

/**
 * True while some process of the group is running. `kill(-pgid, 0)` also succeeds for zombies (killed, not yet reaped), and the hosted sandbox has no `ps`/`kill`
 * and no init that reaps them, so "stopped" checks failed (a hosted chat, Dec 7, 2026): where `/proc` is readable, a group of only zombies is gone.
 * Where it is not, today's answer stands.
 */
export const groupAlive = (
  pgid: number,
  proc: { list: () => string[]; read: (pid: string) => string } = PROC,
) => {
  try {
    process.kill(-pgid, 0);
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
  try {
    let members = 0;
    for (const name of proc.list()) {
      if (!/^\d+$/u.test(name)) continue;
      let stat: string;
      try {
        stat = proc.read(name);
      } catch {
        continue; // exited while scanning
      }
      const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" "); // state, ppid, pgrp, ...
      if (Number(rest[2]) === pgid) {
        members++;
        if (rest[0] !== "Z") return true;
      }
    }
    return members === 0; // no member found in /proc although kill() says the group exists: trust kill()
  } catch {
    return true; // no /proc: as before
  }
};
const PROC = {
  list: () => readdirSync("/proc"),
  read: (pid: string) => readFileSync(`/proc/${pid}/stat`, "utf8"),
};

/** `[pid, ppid]` pairs for every process, from the stat files under `/proc` where it exists, else from `ps` if it is installed, else nothing. */
export async function listProcesses(): Promise<[number, number][]> {
  try {
    const out: [number, number][] = [];
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/u.test(name)) continue;
      try {
        const stat = readFileSync(`/proc/${name}/stat`, "utf8");
        const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" "); // state, ppid, ...
        out.push([Number(name), Number(rest[1])]);
      } catch {} // exited while scanning
    }
    return out;
  } catch {}
  try {
    const ps = Bun.spawn(["ps", "-A", "-o", "pid=,ppid="], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const text = await new Response(ps.stdout).text();
    await ps.exited;
    const result: [number, number][] = [];
    for (const line of text.split("\n")) {
      const [pid, parent] = line.trim().split(/\s+/u).map(Number);
      if (Number.isInteger(pid) && Number.isInteger(parent))
        result.push([pid, parent]);
    }
    return result;
  } catch {
    return [];
  }
}

/** `known` plus every descendant of any of its members. Call before signalling: a killed parent re-parents its children out of reach. */
export async function trackTree(
  known: Set<number>,
  list: () => Promise<[number, number][]>,
) {
  const pairs = await list();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid] of pairs)
      if (known.has(ppid) && !known.has(pid)) {
        known.add(pid);
        grew = true;
      }
  }
}

export interface StopReport {
  pid: number;
  exitCode: number | null;
  signal: string | null;
  /** A separate process group was used (only when the child was spawned detached and the group exists). */
  usedGroup: boolean;
  /** True when no group was used, or the group is gone. */
  groupGone: boolean;
  /** Child and descendants that were tracked. */
  tracked: number[];
  /** Tracked pids still alive after SIGKILL. Empty means the child and everything found under it is gone. */
  survivors: number[];
}

/**
 * Stop the child and what it started. The child's pid is tracked, plus its descendants found through `/proc` (or `ps`
 * where installed). Each gets SIGTERM, then SIGKILL after a grace period; exit is confirmed with `proc.exited` and
 * `kill(pid,0)` ESRCH / a missing `/proc/<pid>`, never with `ps`. A group kill is added only when a separate group
 * really exists (detached spawn and `kill(-pid,0)` succeeds); a hosted guest may keep the child in the parent's group.
 */
export async function stopChild(
  proc: ReturnType<typeof Bun.spawn>,
  detached: boolean,
  list: () => Promise<[number, number][]> = listProcesses,
  graceMs = 1500,
): Promise<StopReport> {
  const pid = proc.pid;
  const usedGroup = detached && groupAlive(pid);
  const tracked = new Set<number>([pid]);
  await trackTree(tracked, list);
  const signalAll = (sig: NodeJS.Signals) => {
    if (usedGroup)
      try {
        process.kill(-pid, sig);
      } catch {}
    for (const t of tracked)
      try {
        process.kill(t, sig);
      } catch {}
  };
  const allGone = () =>
    (proc.exitCode !== null || isGone(pid)) &&
    [...tracked].every((t) => t === pid || isGone(t)) &&
    (!usedGroup || !groupAlive(pid));
  const settleBy = async (ms: number) => {
    const until = Date.now() + ms;
    await Promise.race([proc.exited, Bun.sleep(ms)]);
    while (!allGone() && Date.now() < until) await Bun.sleep(50);
  };
  signalAll("SIGTERM");
  await settleBy(graceMs);
  if (!allGone()) {
    await trackTree(tracked, list); // anything started in the meantime
    signalAll("SIGKILL");
    await settleBy(graceMs);
  }
  await Promise.race([proc.exited, Bun.sleep(1000)]);
  const survivors = [...tracked].filter((t) =>
    t === pid ? proc.exitCode === null && !isGone(t) : !isGone(t),
  );
  return {
    pid,
    exitCode: proc.exitCode,
    signal: proc.signalCode,
    usedGroup,
    groupGone: !usedGroup || !groupAlive(pid),
    tracked: [...tracked],
    survivors,
  };
}

interface ProxyStats {
  records: ProxyRequestRecord[];
  requests: number;
  costUsd: number;
  reported: number;
  estimated: number;
  missingUsage: number;
  upstreamErrors: number;
  refused: number;
  /** Of `refused`, those answered with 429 because the queue was full. */
  queueRefused: number;
  /** Requests whose first upstream answer was 401 or 403 and were sent once more (see `authRetryMs`). Counted, never hidden. */
  authRetries: number;
  /** Requests still open when the stats were read. */
  unsettled: number;
}

/** The proxy forwards at most this many requests at once. A third waits: the fork's memory and answer calls overlap legitimately, so refusing with 429 would fail real tests, while a short queue still bounds what is outstanding. */
export const MAX_IN_FLIGHT = 2;
export const MAX_QUEUED = 4;
/** Used when a request names no output limit and Q's real limit for its alias is unknown; the fork test's placeholder limit. */
export const DEFAULT_MAX_OUTPUT_TOKENS = DEFAULT_LIMITS.maxTokens;
/** A request whose output limit the remaining budget cannot cover even at this many tokens is refused (or waits for room) instead of clamped lower. */
export const MIN_OUTPUT_TOKENS = 1024;

/**
 * The most one request can cost: input tokens estimated as characters / 2 (generous: real text runs 3 to 4 characters a token)
 * billed at the dearer of the input and cache-write price, plus the whole output limit at the output price.
 */
export function reservationUsd(
  price: ModelPrice,
  bodyChars: number,
  maxOutputTokens: number,
): number {
  const inputTokens = Math.ceil(bodyChars / 2);
  const tier =
    price.long &&
    price.longPromptTokens !== undefined &&
    inputTokens > price.longPromptTokens
      ? price.long
      : price;
  return (
    (inputTokens * Math.max(tier.input, tier.cacheWrite) +
      maxOutputTokens * tier.output) /
    1_000_000
  );
}

/** The most output tokens whose worst case, with the input estimate, stays within `usd`; zero or negative when the input alone does not fit. */
export function affordableOutputTokens(
  price: ModelPrice,
  bodyChars: number,
  usd: number,
): number {
  const inputTokens = Math.ceil(bodyChars / 2);
  const tier =
    price.long &&
    price.longPromptTokens !== undefined &&
    inputTokens > price.longPromptTokens
      ? price.long
      : price;
  if (tier.output <= 0) return Number.MAX_SAFE_INTEGER;
  let tokens = Math.floor(
    (usd * 1_000_000 - inputTokens * Math.max(tier.input, tier.cacheWrite)) /
      tier.output,
  );
  while (tokens > 0 && reservationUsd(price, bodyChars, tokens) > usd) tokens--;
  return tokens;
}

/** Validate a parsed model request and price its worst case. A refusal is a sentence for the fork's log. */
export function checkModelRequest(
  body: {
    model?: unknown;
    n?: unknown;
    max_tokens?: unknown;
    max_completion_tokens?: JsonValue;
  },
  bodyChars: number,
  ctx: {
    prices: Readonly<Record<string, ModelPrice>>;
    aliasModels: Readonly<Record<string, string>>;
    modelLimits?: ModelLimits;
  },
):
  | { reserveUsd: number; price: ModelPrice; outputTokens: number }
  | { refusal: string } {
  const model = body.model;
  if (!isString(model) || !model)
    return {
      refusal: `A fork test request must name its model alias (${Object.keys(ctx.aliasModels).join(" or ")}).`,
    };
  const viaAlias = Object.hasOwn(ctx.aliasModels, model);
  const priceKey = viaAlias
    ? normalizeModelId(ctx.aliasModels[model])
    : normalizeModelId(model);
  if (!viaAlias && !Object.hasOwn(ctx.prices, priceKey))
    return {
      refusal: `The model "${model.slice(0, 80)}" is not allowed in a fork test.`,
    };
  const price = Object.hasOwn(ctx.prices, priceKey)
    ? ctx.prices[priceKey]
    : undefined;
  if (!price)
    return {
      refusal: `The model "${model.slice(0, 80)}" has no known price, so its cost cannot be bounded.`,
    };
  if (body.n !== undefined && body.n !== 1)
    return {
      refusal:
        "A fork test request may ask for one completion only (n must be 1).",
    };
  const limits = [body.max_tokens, body.max_completion_tokens].filter(
    (v) => v !== undefined,
  );
  const parsedLimits = limits.filter(
    (v): v is number => isNumber(v) && Number.isFinite(v) && v > 0,
  );
  if (parsedLimits.length !== limits.length)
    return { refusal: "max_tokens must be a positive number." };
  const named = parsedLimits.length ? Math.max(...parsedLimits) : undefined;
  const known = viaAlias ? ctx.modelLimits?.[model]?.maxTokens : undefined;
  const outputTokens = named ?? known ?? DEFAULT_MAX_OUTPUT_TOKENS;
  return {
    reserveUsd: reservationUsd(price, bodyChars, outputTokens),
    price,
    outputTokens,
  };
}

/**
 * The output limit a request is forwarded with: what it asked for, lowered to what `availableUsd` covers beside its input estimate.
 * `fits` is false when even the floor ({@link MIN_OUTPUT_TOKENS}, or the request's own smaller limit) does not fit now.
 * Beside another request a request may hold at most an even share of the budget (budget / maxInFlight); the proxy passes maxInFlight 1 when nothing is in flight.
 */
export function clampOutput(
  price: ModelPrice,
  bodyChars: number,
  requested: number,
  availableUsd: number,
  budgetUsd: number,
  maxInFlight: number,
) {
  const share = Math.max(
    budgetUsd / maxInFlight,
    reservationUsd(price, bodyChars, MIN_OUTPUT_TOKENS),
  );
  const cap = affordableOutputTokens(
    price,
    bodyChars,
    Math.min(availableUsd, share),
  );
  const tokens = Math.min(requested, cap);
  return { tokens, fits: tokens >= Math.min(requested, MIN_OUTPUT_TOKENS) };
}

export interface ModelProxy {
  port: number;
  snapshot(): ProxyStats;
  /** Resolves when no request is in flight, or after `ms`. */
  waitIdle(ms: number): Promise<void>;
  /** Refuse everything further, cut off open upstream calls, stop the server, and return the final stats. */
  close(): ProxyStats;
  /** Add to the budget (a live session the user chose to continue); requests waiting for budget room are woken. */
  raiseBudget(byUsd: number): void;
}

export const AUTH_RETRY_MS = 300;

export interface ModelProxyOptions {
  /** The only bearer the proxy accepts. */
  token: string;
  /**
   * A 401 or 403 from the upstream generated nothing and cost nothing. The request is sent once more after this pause (default AUTH_RETRY_MS) before the
   * refusal reaches the fork: a new session's first request was seen refused ("the model service refused my credentials", 161 ms) and accepted on the next try.
   * The retry is counted in the stats; a second refusal passes through unchanged.
   */
  authRetryMs?: number;
  upstreamUrl: string;
  upstreamBearer: string;
  budgetUsd: number;
  prices: Readonly<Record<string, ModelPrice>>;
  aliasModels: Readonly<Record<string, string>>;
  /** Q's real output limits per alias; the worst-case output of a request that names no `max_tokens`. */
  modelLimits?: ModelLimits;
  /** Alias → the alias the forwarded request names instead. Absent (Q's own fork): the body is forwarded as it came. A target's aliases are its own; the broker knows only Q's. */
  upstreamAliases?: Readonly<Record<string, string>>;
  /** Requests forwarded at once. Default 2. */
  maxInFlight?: number;
  /** Requests allowed to wait for a slot or for budget room; one more is refused with 429. Default 4. */
  maxQueued?: number;
  /** Called once a response made the test unprovable (`unknown_usage`) or the cap was reached (`budget`). */
  halt: (reason: "budget" | "unknown_usage") => void;
}

/**
 * The fork's only way to a model. It checks the per-test token, forwards the request body to Q's real endpoint (unchanged, except an output limit lowered or added to fit the budget)
 * with Q's broker token (which the fork never sees), streams the answer back unchanged, and reads usage off the way past.
 */
export function startModelProxy(options: ModelProxyOptions): ModelProxy {
  const { token, prices, aliasModels, halt } = options;
  let budgetUsd = options.budgetUsd;
  const records: ProxyRequestRecord[] = [];
  const upstreamAbort = new AbortController();
  const inFlight = new Set<number>();
  let idle: (() => void) | undefined;
  let costUsd = 0;
  let reported = 0;
  let estimated = 0;
  let missingUsage = 0;
  let upstreamErrors = 0;
  let authRetries = 0;
  let refused = 0;
  let queueRefused = 0;
  let requests = 0;
  let unknown = false;
  let closed = false;
  let reservedUsd = 0;
  const maxInFlight = options.maxInFlight ?? MAX_IN_FLIGHT;
  const maxQueued = options.maxQueued ?? MAX_QUEUED;
  const waiters: (() => void)[] = [];
  const wake = () => {
    for (const resolve of waiters.splice(0)) resolve();
  };
  const refuse = (status: number, type: string, message: string) => {
    refused++;
    return Response.json({ error: { type, message } }, { status });
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: MAX_BODY_BYTES,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.headers.get("authorization") !== `Bearer ${token}`)
        return new Response("unauthorized", { status: 401 });
      if (req.method !== "POST" || url.pathname !== "/chat/completions")
        return new Response("not found", { status: 404 });
      if (closed)
        return refuse(503, "fork_test_finished", "The fork test has ended.");
      if (costUsd >= budgetUsd) {
        halt("budget");
        return refuse(
          402,
          "fork_test_budget",
          `Fork test budget reached ($${costUsd.toFixed(4)} of $${budgetUsd.toFixed(4)}). Further model requests are refused.`,
        );
      }
      if (unknown)
        return refuse(
          503,
          "fork_test_unknown_usage",
          "A model response carried no usable usage, so the fork test cannot prove it is under budget. Further model requests are refused.",
        );
      const body = new Uint8Array(await req.arrayBuffer());
      if (body.byteLength > MAX_BODY_BYTES)
        return refuse(
          413,
          "fork_test_body",
          "Model request too large for the fork test proxy.",
        );
      const text = new TextDecoder().decode(body);
      let parsed: {
        model?: JsonValue;
        n?: JsonValue;
        max_tokens?: JsonValue;
        max_completion_tokens?: JsonValue;
      };
      try {
        parsed = JSON.parse(text);
      } catch {
        return refuse(
          400,
          "fork_test_body",
          "A model request must be a JSON object.",
        );
      }
      if (!parsed || !isObjectValue(parsed) || Array.isArray(parsed))
        return refuse(
          400,
          "fork_test_body",
          "A model request must be a JSON object.",
        );
      const alias = isString(parsed.model) ? parsed.model : undefined;
      const checked = checkModelRequest(parsed, text.length, {
        prices,
        aliasModels,
        modelLimits: options.modelLimits,
      });
      if ("refusal" in checked)
        return refuse(400, "fork_test_request", checked.refusal);
      // Admission: at most `maxInFlight` requests run at once, and settled spend plus every outstanding reservation plus this one must fit the budget.
      // The request's output limit is lowered (or set) to what the budget left can cover, so a large `max_tokens` does not block everything else: what is reserved is what the forwarded request can really cost.
      // A request that does not fit yet waits for one to settle (its real cost is usually far below its reservation); one that cannot fit even alone is refused like an over-budget request.
      let index = 0;
      let reserve = 0;
      let outputTokens = checked.outputTokens;
      for (;;) {
        if (closed)
          return refuse(503, "fork_test_finished", "The fork test has ended.");
        if (unknown)
          return refuse(
            503,
            "fork_test_unknown_usage",
            "A model response carried no usable usage, so the fork test cannot prove it is under budget. Further model requests are refused.",
          );
        if (req.signal.aborted) return new Response(null, { status: 499 });
        // The even share applies only beside another request: alone, a request may use the whole remaining budget, so its output is not cut short for concurrency it does not need.
        const clamp = clampOutput(
          checked.price,
          text.length,
          checked.outputTokens,
          budgetUsd - costUsd - reservedUsd,
          budgetUsd,
          inFlight.size > 0 ? maxInFlight : 1,
        );
        if (inFlight.size < maxInFlight && clamp.fits) {
          outputTokens = clamp.tokens;
          reserve = reservationUsd(checked.price, text.length, outputTokens);
          index = ++requests;
          reservedUsd += reserve;
          inFlight.add(index);
          break;
        }
        if (inFlight.size === 0) {
          halt("budget");
          return refuse(
            402,
            "fork_test_budget",
            `This model request could cost at least $${reservationUsd(checked.price, text.length, Math.min(checked.outputTokens, MIN_OUTPUT_TOKENS)).toFixed(4)}, which does not fit the remaining fork test budget ($${Math.max(0, budgetUsd - costUsd).toFixed(4)} of $${budgetUsd.toFixed(4)}). It was not forwarded.`,
          );
        }
        if (waiters.length >= maxQueued) {
          queueRefused++;
          return refuse(
            429,
            "fork_test_busy",
            "Too many model requests are waiting in the fork test. Retry later.",
          );
        }
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
      const t0 = Date.now();
      const record: ProxyRequestRecord = {
        index,
        alias,
        model: undefined,
        status: 0,
        result: "unsettled",
        reservedUsd: reserve,
        ms: 0,
      };
      let forwarded = body;
      const unlimited =
        parsed.max_tokens === undefined &&
        parsed.max_completion_tokens === undefined;
      const clamped = outputTokens < checked.outputTokens || unlimited;
      const upstreamAlias =
        alias !== undefined ? options.upstreamAliases?.[alias] : undefined;
      if (clamped || (upstreamAlias !== undefined && upstreamAlias !== alias)) {
        const next: JsonObject = { ...parsed };
        if (clamped) {
          if (parsed.max_tokens !== undefined || unlimited)
            next.max_tokens = outputTokens;
          if (parsed.max_completion_tokens !== undefined)
            next.max_completion_tokens = outputTokens;
          record.clampedMaxTokens = outputTokens;
        }
        if (upstreamAlias !== undefined) next.model = upstreamAlias;
        forwarded = new TextEncoder().encode(JSON.stringify(next));
      }
      if (records.length < MAX_REQUEST_RECORDS) records.push(record);
      let settled = false;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
        record.ms = Date.now() - t0;
        inFlight.delete(index);
        reservedUsd =
          inFlight.size === 0 ? 0 : Math.max(0, reservedUsd - reserve);
        if (inFlight.size === 0) idle?.();
        wake();
      };
      let upstream: Response;
      const forward = () =>
        fetch(options.upstreamUrl, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.upstreamBearer}`,
            "content-type":
              req.headers.get("content-type") ?? "application/json",
            accept: req.headers.get("accept") ?? "*/*",
          },
          body: forwarded,
          signal: upstreamAbort.signal,
        });
      try {
        upstream = await forward();
        if (
          (upstream.status === 401 || upstream.status === 403) &&
          !closed &&
          !req.signal.aborted
        ) {
          authRetries++;
          await upstream.body?.cancel().catch(() => {});
          await Bun.sleep(options.authRetryMs ?? AUTH_RETRY_MS);
          if (!closed && !req.signal.aborted) upstream = await forward();
        }
      } catch {
        settle(() => {
          record.result = "upstream_error";
          upstreamErrors++;
        });
        return Response.json(
          {
            error: {
              type: "fork_test_upstream",
              message: "The model request could not reach the upstream.",
            },
          },
          { status: 502 },
        );
      }
      record.status = upstream.status;
      const headers = new Headers();
      for (const name of ["content-type", "cache-control"]) {
        const v = upstream.headers.get(name);
        if (v) headers.set(name, v);
      }
      if (!upstream.ok || !upstream.body) {
        // An error response generated nothing: recorded, not costed, passed through.
        let text = "";
        try {
          text = upstream.body ? await upstream.text() : "";
        } catch {}
        settle(() => {
          record.result = "upstream_error";
          upstreamErrors++;
        });
        return new Response(text, { status: upstream.status, headers });
      }
      const scan = new UsageScanner(
        (upstream.headers.get("content-type") ?? "").includes(
          "text/event-stream",
        ),
      );
      const reader = upstream.body.getReader();
      const finish = (complete: boolean) =>
        settle(() => {
          const found = scan.result();
          record.model = found.model;
          const priced =
            found.model && prices[normalizeModelId(found.model)]
              ? found.model
              : ((alias !== undefined ? aliasModels[alias] : undefined) ??
                found.model);
          const cost =
            complete && !found.streamError
              ? costOf(found.usage, priced, prices)
              : undefined;
          const prompt = count(found.usage?.prompt_tokens);
          const completion = count(found.usage?.completion_tokens);
          if (prompt !== undefined) record.promptTokens = prompt;
          if (completion !== undefined) record.completionTokens = completion;
          if (!cost) {
            record.result = complete ? "unknown_usage" : "unsettled";
            missingUsage++;
            if (!closed) {
              unknown = true;
              halt("unknown_usage");
            }
            return;
          }
          record.result = "ok";
          record.costUsd = cost.usd;
          record.costSource = cost.source;
          costUsd += cost.usd;
          if (cost.source === "reported") reported++;
          else estimated++;
          if (costUsd >= budgetUsd) halt("budget");
        });
      const out = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const { done, value } = await reader.read();
            if (done) {
              finish(true);
              controller.close();
              return;
            }
            scan.push(value);
            controller.enqueue(value);
            // Usage and [DONE] are in: the response is complete now, so a later cancel (the client is done) is not a cut-off.
            if (scan.complete) finish(true);
          } catch (error) {
            finish(false);
            controller.error(error);
          }
        },
        cancel() {
          finish(false);
          reader.cancel().catch(() => {});
        },
      });
      return new Response(out, { status: upstream.status, headers });
    },
  });
  const snapshot = (): ProxyStats => ({
    records: records.map((r) => ({ ...r })),
    requests,
    costUsd,
    reported,
    estimated,
    missingUsage,
    upstreamErrors,
    authRetries,
    refused,
    queueRefused,
    unsettled: inFlight.size,
  });
  if (server.port === undefined)
    throw new Error("The test host has no TCP port");
  return {
    port: server.port,
    snapshot,
    raiseBudget(byUsd) {
      if (!Number.isFinite(byUsd) || byUsd <= 0)
        throw new RangeError("a budget raise is a positive number of dollars");
      budgetUsd += byUsd;
      wake();
    },
    waitIdle: (ms) =>
      inFlight.size === 0 || ms <= 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, ms);
            idle = () => {
              clearTimeout(timer);
              resolve();
            };
          }),
    close() {
      closed = true;
      wake();
      const final = snapshot();
      upstreamAbort.abort();
      server.stop(true);
      return final;
    },
  };
}

export interface EmptyRuntime {
  port: number;
  log: {
    toolListCalls: number;
    infoReads: number;
    refusedToolCalls: string[];
    rejectedAuth: number;
    borrowedCalls?: number;
    memoryCalls?: number;
  };
  stop(force: boolean): void;
}
/** `rt://info` for a test host: the models it offers with their limits, no web grants and no internet. */
export function runtimeInfo(
  modelLimits?: ModelLimits,
  offered: readonly string[] = ["default", "memory"],
): JsonObject {
  const limits = (name: string) => modelLimits?.[name] ?? DEFAULT_LIMITS;
  const alias = (name: string) => ({
    type: "llm",
    available: true,
    id: name,
    capabilities: [],
    contextWindow: limits(name).contextWindow,
    maxTokens: limits(name).maxTokens,
  });
  return {
    version: 1,
    requestable: [],
    grants: { web: { search: false, fetch: false } },
    network: { internet: false, source: "owner" },
    config: {
      models: Object.fromEntries(offered.map((name) => [name, alias(name)])),
    },
  };
}

/** The fork's whole connector world: an MCP endpoint that lists no tools and refuses every call, plus `rt://info`. */
export function startEmptyRuntime(
  token: string,
  modelLimits?: ModelLimits,
  offered: readonly string[] = ["default", "memory"],
): EmptyRuntime {
  const log: EmptyRuntime["log"] = {
    toolListCalls: 0,
    infoReads: 0,
    refusedToolCalls: [],
    rejectedAuth: 0,
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: MAX_BODY_BYTES,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.headers.get("authorization") !== `Bearer ${token}`) {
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
      const ok = (result: JsonObject) =>
        Response.json({ jsonrpc: "2.0", id, result });
      if (body.method === "tools/list") {
        log.toolListCalls++;
        return ok({ tools: [] });
      }
      if (body.method === "tools/call") {
        log.refusedToolCalls.push(String(params.name ?? "").slice(0, 200));
        return ok({
          isError: true,
          content: [
            {
              type: "text",
              text: "Refused: this runtime has no tools and no connectors.",
            },
          ],
        });
      }
      if (body.method === "resources/read" && params.uri === "rt://info") {
        log.infoReads++;
        const info = runtimeInfo(modelLimits, offered);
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
      return Response.json({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: "Unsupported method" },
      });
    },
  });
  if (server.port === undefined)
    throw new Error("The test host has no TCP port");
  return {
    port: server.port,
    log,
    stop: (force) => void server.stop(force),
  };
}
