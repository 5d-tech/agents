import { errorMessage } from "./runtime-value.ts";
import { object } from "./wire.ts";
// Live fork test sessions: one fork child that stays alive between Q's turns, owned by the server process (not by an execution, whose worker dies with
// its turn). A session copies the built fork tree into its own temp directory, runs it through the same host as `runForkTest` (isolation, minimal
// environment, metering proxy), with tools from the chat through the runtime relay. `stop` checks for leftover processes and files.

import { randomUUID } from "node:crypto";
import { existsSync, readlinkSync, realpathSync } from "node:fs";
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  type AgentEvent,
  fileResource,
  type JsonObject,
  type JsonValue,
  textBlock,
} from "@portal-protocol/core/v1";
import type { ModelAccess } from "../vendor/axe-kit/model.ts";
import {
  approvalBlockBody,
  type RuntimeAccess,
} from "../vendor/axe-kit/runtime-tools.ts";
import { cloneTree } from "./bundle-cache.ts";
import {
  detectForkIsolation,
  type IsolationPlan,
  type ThirdPartyPlan,
} from "./fork-isolation.ts";
import { ForkRelay } from "./fork-relay.ts";
import type { AskedTools } from "./fork-runtime-relay.ts";
import { type LogInfo, SessionLog } from "./fork-session-log.ts";
import type { TargetLaunch, TargetView } from "./fork-target.ts";
import {
  boundedWait,
  ForkHost,
  type ForkHostOptions,
  groupAlive,
  isGone,
  listProcesses,
  type RunForkTestOptions,
  trackTree,
} from "./fork-test.ts";
import { isBoolean, isNumber, isString } from "./runtime-value.ts";
import { NoSpaceError, ROOT_RE, Scratch, sharedScratch } from "./scratch.ts";

/** `stopping` is shown from the moment a stop begins until the cleanup has been verified. */
export type SessionState =
  | "starting"
  | "ready"
  | "busy"
  | "stopping"
  | "stopped";
/**
 * `unknown_usage`: a model response carried no usable usage. `turn_timeout` / `turn_cancelled`: a window turn was cut off (the 120 s cap, or a cancel from Agency),
 * which aborts the model request in flight, so its cost is unknown too. Both stop the session for the same budget reason; the name tells the user which it was.
 */
const SESSION_STOP_REASONS = [
  "user",
  "idle",
  "budget",
  "unknown_usage",
  "turn_timeout",
  "turn_cancelled",
  "crash",
  "shutdown",
  "q_restarted",
  "start_failed",
] as const;
export type SessionStopReason = (typeof SESSION_STOP_REASONS)[number];
export type SessionCleanup = {
  /** Child and descendants still alive after the stop, checked by pid and process group. */
  processesLeft: number;
  /** The session's directory no longer exists, checked after removing it. */
  dirRemoved: boolean;
};
/** What the tool, the scene and the records all show about one session. */
export type SessionView = {
  sessionId: string;
  state: SessionState;
  sourceStamp: string;
  /** The current fork source differs from the one this session runs. */
  stale: boolean;
  /** Cost of the requests whose usage is known. A lower bound while `costComplete` is false. */
  spentUsd: number;
  /** Model requests that ended without usable usage, or were cut off. Their cost is unknown, never zero. */
  missingUsage: number;
  /** False when `missingUsage` is above zero: the real spend may be higher than `spentUsd`. */
  costComplete: boolean;
  budgetUsd: number;
  /** The effective limits of this session (the defaults unless the user raised them at start). */
  idleMinutes: number;
  answerSeconds: number;
  isolation: "namespace" | "none";
  /** `third-party`: somebody else's agent, in the stricter sandbox (read-only system, one writable directory, no network when its manifest says none). Absent: Q's own fork. */
  isolationProfile?: "third-party";
  /** Set when the session runs another agent, not Q's fork: who it is, what it asked for and what it could not get, and how its models map. */
  target?: TargetView & { refusedCalls: string[] };
  startedAt: string;
  lastInputAt?: string;
  /** The fork replaced the page the window shows; page input is refused. */
  pageReplaced?: boolean;
  pageNotShown?: string;
  /** The session used its budget and waits, still running, for the user to add more (`addBudget`) or stop it. */
  outOfBudget?: boolean;
  /** Where the fork's files are copied in Q's chat (`forks/<id>/files/`); the window reads them there. */
  filesFolder?: string;
  /** What the agent may borrow here, in plain words (from its manifest): "web search", "the notion connector", "a scratch memory". */
  canBorrow?: string[];
  /** Borrowed calls waiting for the user's decision on Agency's approval card in Q's chat: the tool, and the card's title when Agency sent one. */
  approvals?: { tool: string; title?: string }[];
  stopReason?: SessionStopReason;
  cleanup?: SessionCleanup;
};

/** Where relayed messages and durable records go while a Q turn is driving the session. */
export interface SessionSink {
  /** `ctx.custom` bound to Q's scene. May throw; the relay counts a failure and the manager drops the message. */
  custom(name: string, data: JsonObject): void;
  /** Writes a durable local record (`recordLocal`). */
  record(record: JsonObject): void;
}

export class SessionError extends Error {
  constructor(
    readonly code:
      | "unknown"
      | "stopped"
      | "busy"
      | "starting"
      | "replaced"
      | "invalid",
    message: string,
    readonly sessionId?: string,
  ) {
    super(message);
    this.name = "SessionError";
  }
}

export interface ForkSessionManagerOptions {
  /** Stop a session this long after its last input (default 10 minutes). */
  idleMs?: number;
  /** A fork turn started by `send` or `sceneInput` is cancelled after this long (default 120 s). */
  turnMs?: number;
  /** Messages kept while no Q turn is driving the session; beyond either bound further events are dropped, counted, and never given a seq. */
  buffer?: { events: number; bytes: number };
  /** The folder the session directories are made in (default: a scratch root under the OS temp directory). */
  rootDir?: string;
  /** The scratch the session directories are leased from (default: the process-wide one, or a private one under `rootDir`). */
  scratch?: Scratch;
  startupTimeoutMs?: number;
  bun?: string;
  detached?: boolean;
  isolation?: () => Promise<IsolationPlan>;
  /** Sandbox detection for third-party agents (tests inject one). */
  targetIsolation?: () => Promise<ThirdPartyPlan>;
  listProcesses?: () => Promise<[number, number][]>;
  /** SIGTERM-to-SIGKILL grace when stopping the child. */
  graceMs?: number;
  /** Reads a process's working directory, to recognise an orphan of an earlier Q process. Default: `/proc/<pid>/cwd`, else `lsof`. */
  processCwd?: (pid: number) => Promise<string | undefined>;
  /** Prices and alias models for the proxy (tests). */
  prices?: ForkHostOptions["prices"];
  aliasModels?: ForkHostOptions["aliasModels"];
  now?: () => number;
  /** Q's own session files (the Portal server's `publishFile`, which works outside a turn). Without it a fork's files are not copied. */
  files?: ChatFiles;
  /** Q's own runtime: a live session borrows from it the tools its agent asks for (fork-runtime-relay.ts). */
  runtime?: RuntimeAccess;
  /** Blocks in Q's chat (the Portal server's `block`/`unblock`, which work during or outside a turn): Agency's approval of a borrowed call shows there as Agency's own card. */
  blocks?: ChatBlocks;
  /** A fork's file larger than this is not copied (default `MAX_COPIED_FILE_BYTES`; tests lower it). */
  maxCopiedFileBytes?: number;
  /** Per session: at most this many files and bytes are copied (defaults `MAX_COPIED_FILES`, `MAX_COPIED_TOTAL_BYTES`; tests lower them). */
  maxCopiedFiles?: number;
  maxCopiedTotalBytes?: number;
}
/** Publishing into Q's chat files, for copying what a fork creates into its folder. */
export interface ChatFiles {
  publish(
    chatId: string,
    path: string,
    bytes: Uint8Array,
    mimeType?: string,
  ): Promise<AgentEvent | void>;
}
/** Opening and closing blocks in Q's chat. */
export interface ChatBlocks {
  open(
    chatId: string,
    blockId: string,
    kind: string,
    payload: JsonObject,
  ): void;
  close(chatId: string, blockId: string, outcome: string): void;
}
/** What a session's agent may borrow, in plain words, for the window and for Q. */
export function borrowWords(asked: AskedTools): string[] {
  return [
    ...asked.web
      .filter((w) => w === "search" || w === "fetch")
      .map((w) => `web ${w}`),
    ...asked.mcp.map((m) => `the ${m.name} connector`),
    ...(asked.memory.length ? ["a scratch memory"] : []),
  ];
}
/** What the window's "Add" adds at once, and the most a test session's budget may reach in all. */
export const MAX_BUDGET_STEP_USD = 1;
export const MAX_SESSION_BUDGET_USD = 10;
/** A fork's file larger than this is not copied into Q's chat; the session log says so. */
export const MAX_COPIED_FILE_BYTES = 100 * 1024 * 1024;
/** One session copies at most this many files and bytes into Q's chat, so a fork that keeps making files cannot fill it; past either, the log says so once. */
export const MAX_COPIED_FILES = 200;
export const MAX_COPIED_TOTAL_BYTES = 500 * 1024 * 1024;

export interface StartParams {
  /** The Portal session (chat) that owns the test session. Only that chat sees, drives or stops it, and one chat has at most one live session. */
  chatId?: string;
  /** A built fork: `dist/server.js` exists. Copied, never run in place. */
  builtDir: string;
  sourceStamp: string;
  budgetUsd: number;
  /** Stop after this long without input; default `idleMs` of the manager. */
  idleMs?: number;
  /** Cancel a fork turn after this long; default `turnMs` of the manager. */
  turnMs?: number;
  model: Pick<ModelAccess, "completionsUrl" | "bearer">;
  modelLimits?: RunForkTestOptions["modelLimits"];
  /** Run somebody else's agent: `builtDir` is its prepared (unpacked) bundle, `sourceStamp` its sha256. */
  target?: { launch: TargetLaunch; view: TargetView };
  /** The fork's folder for what it creates (`forks/<id>/files/`): each file the fork publishes is copied there in Q's chat, then announced to the window. */
  filesFolder?: string;
  /** What the agent's manifest asks the runtime for: the tools it may borrow from Q's chat with the user's consent, and whether it gets a scratch memory. */
  asked?: AskedTools;
}

/** What a test run gets from the manager. */
export interface TestEnv {
  /** The test's id: the manager's record id, and the relay's. */
  testId: string;
  /** The manager's own copy of the built fork; removed when the run ends. */
  dir: string;
  /** Aborted by `cancel` and on shutdown. Not tied to the code call that started the test. */
  signal: AbortSignal;
  /** Delivers a relayed message to the chat's scene (buffered while no Q turn is driving it). */
  send(name: string, data: JsonObject): void;
  /** Reports the child's pid once it is spawned. */
  onLaunch(pid: number | undefined): void;
}
export interface TestStartParams {
  chatId?: string;
  builtDir: string;
  budgetUsd: number;
  deadlineMs: number;
  promptCount: number;
  run: (env: TestEnv) => Promise<JsonObject>;
}
export type TestRunView = {
  testId: string;
  state: "running" | "finished";
  startedAt: string;
  budgetUsd: number;
  deadlineMs: number;
  promptCount: number;
  finishedAt?: string;
  outcome?: string;
};
interface TestRun {
  id: string;
  chatId: string;
  dir: string;
  pid?: number;
  state: "running" | "finished";
  startedAt: string;
  finishedAt?: string;
  budgetUsd: number;
  deadlineMs: number;
  promptCount: number;
  abort: AbortController;
  done: Promise<JsonObject>;
  result?: JsonObject;
}

export interface TurnResult {
  view: SessionView;
  answer: string;
  /** The fork's turn end reason; absent when the session stopped first. */
  stopReason?: string;
  ms: number;
  /** The fork's turn passed the cap and was cancelled. */
  timedOut?: boolean;
  /** The session ended while the turn ran. */
  stoppedDuring?: boolean;
  /** The caller's wait ran out while the fork was still answering. The turn goes on under the session's own `answerSeconds`; the answer arrives in the session log. */
  pending?: boolean;
  errors: string[];
}

export const DEFAULT_IDLE_MS = 10 * 60_000;
export const DEFAULT_TURN_MS = 120_000;
export const DEFAULT_BUFFER = { events: 200, bytes: 2 * 1024 * 1024 } as const;
const DIR_PREFIX = "q-fork-session-";
const TEST_DIR_PREFIX = "q-fork-test-";
const KEEP_STOPPED = 20;
/** What a review's check job ends with: the commands that passed, or why the review's checks failed. */
export type CheckOutcome =
  | { ok: true; commands: string[][] }
  | { ok: false; error: string };
interface CheckJob {
  key: string;
  abort: AbortController;
  done: Promise<CheckOutcome>;
}
const MAX_LISTED = 10;

interface Live {
  id: string;
  /** The chat that owns the session. */
  chatId: string;
  dir: string;
  host?: ForkHost;
  relay: ForkRelay;
  state: SessionState;
  sourceStamp: string;
  budgetUsd: number;
  idleMs: number;
  turnMs: number;
  spentUsd: number;
  /** Fixed when the stop is verified; while live, the proxy's own count. */
  missingUsage: number;
  isolation: "namespace" | "none";
  target?: TargetView;
  startedAt: string;
  lastInputAt?: string;
  pid?: number;
  /** The tool calls the empty runtime refused, kept after the host is gone. */
  refusedCalls?: string[];
  /** The first page's scene id: the page the window shows, and the one `scene.send` input is addressed to. */
  sceneId?: string;
  /** The newest page's scene id. When it differs from `sceneId` the shown page was replaced and its input is refused. */
  latestSceneId?: string;
  /** Copies of the fork's files: where they go, the Portal chat they go to, and the queue that keeps them in order. */
  filesFolder?: string;
  portalChat?: string;
  copying?: Promise<void>;
  /** Files and bytes copied so far (counted when a copy starts), and whether the session's copy limit was already logged. */
  copied?: { files: number; bytes: number; limitLogged?: boolean };
  /** Why the fork's page cannot be shown in the window (`scenePage`), when it cannot. */
  pageNotShown?: string;
  /** Its budget is used up: model requests are refused, the session keeps running until the user adds more or stops it. */
  outOfBudget?: boolean;
  /** Agency approvals of the agent's borrowed calls, open in Q's chat, by `requestState`. */
  approvals: Map<string, { tool: string; title?: string }>;
  /** What its manifest asks the runtime for (StartParams.asked). */
  asked?: AskedTools;
  /** Why a window turn was cut off, set before the cancel so the halt that follows is named for it. */
  cancelCause?: "turn_timeout" | "turn_cancelled";
  /** Everything that passed through the session, for Q to read as a saved result. Kept in memory until the session is trimmed; durable records carry it across restarts. */
  log: SessionLog;
  idle?: ReturnType<typeof setTimeout>;
  stopReason?: SessionStopReason;
  cleanup?: SessionCleanup;
  stopPromise?: Promise<SessionView>;
  /** Resolves when a stop begins, so a waiting turn returns instead of hanging until its cap. */
  stopping: Promise<void>;
  beginStop: () => void;
  turnEnds: Map<string, (end: { stopReason: string; error?: string }) => void>;
  /** Files on their way in from the window, by upload id: the pieces so far, staged inside the session's own folder. */
  uploads: Map<
    string,
    {
      name: string;
      mimeType: string;
      size: number;
      count: number;
      next: number;
      received: number;
      path: string;
    }
  >;
  /** Files the window added to the fork's own session files (its FILES_ROOT, inside the session folder), by path: only these may be attached to a message. */
  files: Map<
    string,
    { name: string; mimeType: string; size: number; sha256: string }
  >;
}

/** The most a file added from the test window may be. Each piece is a scene command, and every command is echoed into Q's chat log (Portal), so this stays small. */
export const SESSION_FILE_MAX_BYTES = 2 * 1024 * 1024;
/** One piece of a file, as base64 characters: 36 KiB of bytes, well inside a scene command's limit with its envelope. */
export const SESSION_FILE_PIECE_CHARS = 48_000;
/** Files a session may hold from the window, and files one message may carry. */
export const SESSION_FILES_MAX = 20;
export const MESSAGE_FILES_MAX = 10;
/** Where pieces are staged, inside the session's own folder (deleted with it). */
const UPLOAD_STAGING = ".q-window-uploads";

/** A record may carry `onLost`, called when it is finally given up on (a session log part: the log then says so). */
type Outgoing =
  | { kind: "custom"; name: string; data: JsonObject; bytes: number }
  | { kind: "record"; record: JsonObject; onLost?: () => void; tries?: number };
/** A buffered record whose delivery to a driving turn fails is kept for the next turn, and given up on after this many failures. */
const RECORD_DELIVERY_TRIES = 3;

/** True when `dir` is a session directory of this module: its name and parent are exactly what `start` creates. Nothing else is ever removed. `root` is this process's scratch root; a directory a dead Q process left in its own root (`q-<pid>-<start>`, beside ours) is one too, so a restart can still remove what a recorded session left. */
const isSessionDir = (dir: string, root: string) => {
  if (
    !isString(dir) ||
    !(
      basename(dir).startsWith(DIR_PREFIX) ||
      basename(dir).startsWith(TEST_DIR_PREFIX)
    )
  )
    return false;
  const parent = dirname(dir);
  return (
    parent === root ||
    (dirname(parent) === dirname(root) && ROOT_RE.test(basename(parent))) ||
    osTmpdirs().includes(parent)
  );
};
/** Releases up to 0.2.50 made these folders directly in the OS temp folder: a record of one of those is still removed (by its name, which is the check above). */
const osTmpdirs = (): string[] => {
  const raw = tmpdir();
  try {
    return [raw, realpathSync(raw)];
  } catch {
    return [raw];
  }
};

async function copyTree(from: string, to: string) {
  // The cheapest safe copy (a clone where the filesystem has one), made writable: `from` may be a read-only bundle-cache entry. The fork runs from dist/ and needs no node_modules, as when it is published.
  for (const name of await readdir(from)) {
    if (name === "node_modules" || name === ".git" || name === "check.log")
      continue;
    await cloneTree(join(from, name), join(to, name));
  }
}

const sameDir = (a: string, b: string) => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
};

/** The working directory of `pid`: from `/proc` where it exists, else `lsof`. Undefined when unknown. */
export async function processCwd(pid: number): Promise<string | undefined> {
  try {
    return readlinkSync(`/proc/${pid}/cwd`);
  } catch {}
  try {
    const p = Bun.spawn(["lsof", "-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const timer = setTimeout(() => p.kill("SIGKILL"), 3000);
    const text = await new Response(
      p.stdout satisfies ReadableStream<Uint8Array>,
    ).text();
    await p.exited;
    clearTimeout(timer);
    return text
      .split("\n")
      .find((l) => l.startsWith("n"))
      ?.slice(1);
  } catch {
    return undefined;
  }
}

/** Sessions are keyed by chat; code that has no chat (tests) is the default chat "". */
const chatKey = (chatId?: string) => chatId ?? "";
const finite = (n: JsonValue | undefined, fallback = 0) =>
  isNumber(n) && Number.isFinite(n) ? n : fallback;

export class ForkSessionManager {
  private readonly o: Required<
    Pick<ForkSessionManagerOptions, "idleMs" | "turnMs" | "graceMs">
  > &
    ForkSessionManagerOptions;
  private readonly root: string;
  private readonly scratch: Scratch;
  private readonly all = new Map<string, Live>();
  /** Sessions known only from durable records (an earlier Q process), by id, with the chat whose history held them. */
  private readonly recorded = new Map<
    string,
    { view: SessionView; chatId: string }
  >();
  /** The live (starting, ready, busy or stopping) session of each chat. */
  private readonly lives = new Map<string, Live>();
  /** The Q turn that now drives each chat's sessions, and what waits for the next one. */
  private readonly sinks = new Map<string, SessionSink>();
  private readonly buffers = new Map<
    string,
    { items: Outgoing[]; bytes: number }
  >();
  /** Next seq of each session's relayed events, assigned when an event is delivered, so a delivery that fails never leaves a gap. */
  private readonly seqs = new Map<string, number>();
  /** Messages that could not be buffered or delivered. */
  dropped = 0;
  private readonly stamps = new Map<string, string | undefined>();

  constructor(options: ForkSessionManagerOptions = {}) {
    this.o = {
      idleMs: DEFAULT_IDLE_MS,
      turnMs: DEFAULT_TURN_MS,
      graceMs: 1500,
      ...options,
    };
    this.scratch =
      options.scratch ??
      (options.rootDir
        ? new Scratch({ root: options.rootDir })
        : sharedScratch());
    this.root = this.scratch.root;
  }

  // ---- sink and buffer ----

  /** The Q turn that now drives this chat's sessions. Whatever was buffered since the last driving turn is delivered first, in order. */
  setSink(sink: SessionSink, chatId?: string) {
    const chat = chatKey(chatId);
    this.sinks.set(chat, sink);
    const pending = this.buffers.get(chat)?.items ?? [];
    this.buffers.delete(chat);
    const kept: Outgoing[] = [];
    for (const message of pending)
      try {
        if (message.kind === "custom")
          this.sendCustom(sink, message.name, message.data);
        else sink.record(message.record);
      } catch {
        // A log part is never dropped silently: it waits for the next driving turn, and after a few failures the log itself says it was lost.
        if (message.kind === "record" && message.onLost) {
          message.tries = (message.tries ?? 0) + 1;
          if (message.tries < RECORD_DELIVERY_TRIES) kept.push(message);
          else message.onLost();
        } else this.dropped++;
      }
    if (kept.length) {
      const buffer = this.buffers.get(chat) ?? { items: [], bytes: 0 };
      buffer.items.unshift(...kept);
      this.buffers.set(chat, buffer);
    }
  }
  /** Detach `sink` (the driving turn ended). A newer sink is left alone. */
  clearSink(sink: SessionSink, chatId?: string) {
    const chat = chatKey(chatId);
    if (this.sinks.get(chat) === sink) this.sinks.delete(chat);
  }
  /** How many messages wait for the next driving turn of a chat (tests, diagnostics). */
  buffered(chatId?: string) {
    const b = this.buffers.get(chatKey(chatId));
    return { messages: b?.items.length ?? 0, bytes: b?.bytes ?? 0 };
  }
  /** One delivery. A relayed event gets its seq here, once the sink took it: the scene needs contiguous seqs, and a failure between the relay and the sink must not use one up. */
  private sendCustom(sink: SessionSink, name: string, data: JsonObject) {
    if (name === "q.forkEvent" && isString(data.sessionId)) {
      const seq = this.seqs.get(data.sessionId) ?? 0;
      sink.custom(name, { ...data, seq });
      this.seqs.set(data.sessionId, seq + 1);
      return;
    }
    sink.custom(name, data);
  }
  private deliver(chat: string, name: string, data: JsonObject) {
    const sink = this.sinks.get(chat);
    if (sink) return this.sendCustom(sink, name, data);
    const buffer = this.buffers.get(chat) ?? { items: [], bytes: 0 };
    this.buffers.set(chat, buffer);
    if (name === "q.forkSession") {
      // Status is always kept and only the newest of each session matters.
      buffer.items = buffer.items.filter(
        (m) =>
          !(
            m.kind === "custom" &&
            m.name === name &&
            m.data.sessionId === data.sessionId
          ),
      );
      buffer.items.push({ kind: "custom", name, data, bytes: 0 });
      return;
    }
    const bytes = Buffer.byteLength(JSON.stringify(data));
    const max = this.o.buffer ?? DEFAULT_BUFFER;
    if (buffer.items.length >= max.events || buffer.bytes + bytes > max.bytes) {
      this.dropped++;
      throw new Error("session message buffer is full"); // the relay then does not use up a seq
    }
    buffer.items.push({ kind: "custom", name, data, bytes });
    buffer.bytes += bytes;
  }
  /**
   * `strict` (session log parts): a failing sink throws to the caller, which keeps the part and retries it, instead of the failure being counted and
   * forgotten. With no sink the record is buffered for the next driving turn, with `onLost` for the case where that delivery keeps failing.
   */
  private emitRecord(
    chat: string,
    record: JsonObject,
    o: { strict?: boolean; onLost?: () => void } = {},
  ) {
    // Records are few (a start and a stop per session) and durable, so they are never dropped for size.
    const sink = this.sinks.get(chat);
    if (sink)
      try {
        return sink.record(record);
      } catch (error) {
        if (o.strict) throw error;
        this.dropped++;
        return;
      }
    const buffer = this.buffers.get(chat) ?? { items: [], bytes: 0 };
    this.buffers.set(chat, buffer);
    buffer.items.push(
      (() => {
        const record1 = { kind: "record" as const, record };
        if (o.onLost) return { ...record1, onLost: o.onLost };
        return record1;
      })(),
    );
  }

  // ---- views ----

  /** The fork's current source stamp for a chat, as last computed by the caller; its sessions built from another source are stale. */
  noteCurrentStamp(stamp: string | undefined, chatId?: string) {
    const chat = chatKey(chatId);
    const live = this.lives.get(chat);
    const before = live ? this.stale(live) : false;
    this.stamps.set(chat, stamp);
    if (
      live &&
      live.state !== "starting" &&
      !live.stopPromise &&
      this.stale(live) !== before
    )
      this.status(live);
  }
  /** Frozen once stopped: a dead session is not "out of date". */
  private stale(s: Live) {
    const current = this.stamps.get(s.chatId);
    return (
      (!s.target || s.target.edited === true) &&
      s.state !== "stopped" &&
      current !== undefined &&
      current !== s.sourceStamp
    );
  }
  private view(s: Live): SessionView {
    const stopped = s.state === "stopped";
    const stats = stopped ? undefined : s.host?.proxy.snapshot();
    const missingUsage = stats ? stats.missingUsage : s.missingUsage;
    const targetFields: Pick<SessionView, "isolationProfile" | "target"> = {};
    if (s.target) {
      targetFields.isolationProfile = "third-party";
      targetFields.target = {
        ...s.target,
        refusedCalls: (
          s.host?.runtime.log.refusedToolCalls ??
          s.refusedCalls ??
          []
        ).slice(0, 20),
      };
    }
    const view: SessionView = {
      sessionId: s.id,
      state: stopped || !s.stopPromise ? s.state : "stopping",
      sourceStamp: s.sourceStamp,
      stale: this.stale(s),
      spentUsd: stats ? stats.costUsd : s.spentUsd,
      missingUsage,
      costComplete: missingUsage === 0,
      budgetUsd: s.budgetUsd,
      idleMinutes: s.idleMs / 60_000,
      answerSeconds: s.turnMs / 1000,
      isolation: s.isolation,
      ...targetFields,
      startedAt: s.startedAt,
    };
    if (s.lastInputAt) view.lastInputAt = s.lastInputAt;
    if (s.latestSceneId !== undefined && s.latestSceneId !== s.sceneId)
      view.pageReplaced = true;
    if (s.pageNotShown) view.pageNotShown = s.pageNotShown;
    if (s.outOfBudget && !s.stopPromise) view.outOfBudget = true;
    if (s.asked) view.canBorrow = borrowWords(s.asked);
    if (s.approvals.size && !s.stopPromise)
      view.approvals = [...s.approvals.values()].map((a) => ({ ...a }));
    if (s.filesFolder) view.filesFolder = s.filesFolder;
    if (s.stopReason) view.stopReason = s.stopReason;
    if (s.cleanup) view.cleanup = s.cleanup;
    return view;
  }
  private status(s: Live, extra: JsonObject = {}) {
    s.relay.sessionStatus({
      ...this.view(s),
      ...extra,
    });
  }
  private record(s: Live, phase: "started" | "stopped") {
    this.emitRecord(
      s.chatId,
      (() => {
        const record = {
          kind: "forkSession",
          phase,
          ...this.view(s),
          dir: s.dir,
        };
        if (s.pid !== undefined) return { ...record, pid: s.pid };
        return record;
      })(),
    );
  }
  private owned(id: string, chatId?: string): Live | undefined {
    const s = this.all.get(id);
    return s && s.chatId === chatKey(chatId) ? s : undefined;
  }
  private recordedView(id: string, chatId?: string): SessionView | undefined {
    const r = this.recorded.get(id);
    return r && r.chatId === chatKey(chatId) ? r.view : undefined;
  }

  /** Send the session's current status to the scene (a window that missed an event, or learned of a stop), with `extra` fields such as `refusedInput`. A session recorded by an earlier process sends its recorded view. Another chat's session sends nothing. */
  announce(id: string, chatId?: string, extra: JsonObject = {}) {
    const s = this.owned(id, chatId);
    if (s) return this.status(s, extra);
    const known = this.recordedView(id, chatId);
    if (known)
      try {
        this.deliver(chatKey(chatId), "q.forkSession", {
          ...known,
          ...extra,
        });
      } catch {
        this.dropped++;
      }
  }
  /** The chat's one live (starting, ready, busy or stopping) session, if any. */
  liveView(chatId?: string): SessionView | undefined {
    const live = this.lives.get(chatKey(chatId));
    return live ? this.view(live) : undefined;
  }
  /** One of the chat's sessions by id: live or stopped in this process, or known from records. */
  find(id: string, chatId?: string): SessionView | undefined {
    const s = this.owned(id, chatId);
    return s ? this.view(s) : this.recordedView(id, chatId);
  }
  /** The chat's live and stopped sessions, newest first. */
  list(chatId?: string): SessionView[] {
    const chat = chatKey(chatId);
    const mine = [...this.all.values()]
      .filter((s) => s.chatId === chat)
      .map((s) => this.view(s));
    const old = [...this.recorded.values()]
      .filter((r) => r.chatId === chat && !this.all.has(r.view.sessionId))
      .map((r) => r.view);
    return [...mine, ...old]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, MAX_LISTED);
  }

  // ---- session log ----

  /** The log id and one summary line of a session this process holds a log for (live, or stopped and not yet trimmed). Never the body. */
  logInfo(id: string, chatId?: string): LogInfo | undefined {
    const s = this.owned(id, chatId);
    return s ? s.log.info(this.view(s)) : undefined;
  }
  /** The full log text of one of the chat's sessions, as this process holds it. Undefined for a session only the durable records know. */
  logText(id: string, chatId?: string): string | undefined {
    return this.owned(id, chatId)?.log.body();
  }
  /** Ids (`fork-log:<sessionId>`) of the logs this process holds for the chat. */
  logIds(chatId?: string): string[] {
    return [...this.all.values()]
      .filter((s) => s.chatId === chatKey(chatId))
      .map((s) => s.log.id);
  }
  /** A window input that was refused (stopped, busy, replaced page) goes in the log too. */
  noteRefused(id: string, kind: string, reason: string, chatId?: string) {
    const s = this.owned(id, chatId);
    if (!s) return;
    s.log.add("refused", `${kind} input refused: ${reason}`);
    s.log.flush();
  }

  // ---- lifecycle ----

  /** Start a session. With one already live in the chat, nothing starts and the live view comes back with `refused`. Throws (after cleaning up) when the fork does not come up. */
  async start(
    p: StartParams,
  ): Promise<{ view: SessionView; refused?: "live" }> {
    const chat = chatKey(p.chatId);
    const already = this.lives.get(chat);
    if (already) return { view: this.view(already), refused: "live" };
    const id = randomUUID();
    let resolveStopping!: () => void;
    const relay = new ForkRelay(
      (n, d) => this.deliver(chat, n, d),
      id,
      undefined,
      "sessionId",
    );
    const s: Live = {
      id,
      chatId: chat,
      dir: "",
      state: "starting",
      sourceStamp: p.sourceStamp,
      budgetUsd: p.budgetUsd,
      idleMs: p.idleMs ?? this.o.idleMs,
      turnMs: p.turnMs ?? this.o.turnMs,
      spentUsd: 0,
      missingUsage: 0,
      isolation: "none",
      startedAt: new Date((this.o.now ?? Date.now)()).toISOString(),
      relay,
      log: new SessionLog(
        id,
        (record, onLost) =>
          this.emitRecord(chat, record, { strict: true, onLost }),
        this.o.now,
      ),
      stopping: new Promise<void>((resolve) => {
        resolveStopping = resolve;
      }),
      beginStop: () => resolveStopping(),
      turnEnds: new Map(),
      uploads: new Map(),
      files: new Map(),
      approvals: new Map(),
    };
    if (p.target) s.target = p.target.view;
    if (p.asked) s.asked = p.asked;
    if (p.filesFolder && this.o.files && p.chatId !== undefined) {
      s.filesFolder = p.filesFolder;
      s.portalChat = p.chatId;
    }
    // Reserved before any await, so a second start in the same tick is refused too.
    this.lives.set(chat, s);
    this.all.set(id, s);
    try {
      // A third-party agent is judged by its own sandbox, inside the host; Q's own fork by the PID-namespace probe.
      const plan: IsolationPlan = p.target
        ? { isolation: "none", reason: "decided by the third-party sandbox" }
        : await (this.o.isolation ?? detectForkIsolation)();
      s.isolation = p.target ? "namespace" : plan.isolation;
      this.status(s);
      await this.scratch.ensureHeadroom(); // room before the copy and the child
      s.dir = (
        await this.scratch.leaseOrRecover(DIR_PREFIX.slice(0, -1), "chat")
      ).dir;
      await copyTree(p.builtDir, s.dir);
      const host = ForkHost.create(
        (() => {
          const record2 = {
            scratch: this.scratch,
            forkDir: s.dir,
            budgetUsd: p.budgetUsd,
            model: p.model,
            modelLimits: p.modelLimits,
            startupTimeoutMs: this.o.startupTimeoutMs,
            bun: this.o.bun,
            isolation: async () => plan,
          };
          let withTarget:
            | {
                target: TargetLaunch;
                targetIsolation: (() => Promise<ThirdPartyPlan>) | undefined;
              }
            | undefined;
          if (p.target)
            withTarget = {
              target: p.target.launch,
              targetIsolation: this.o.targetIsolation,
            };
          const record3 = {
            // Its own process group by default: a fork that dies on its own leaves grandchildren that pid tracking cannot find, but the group can.
            detached: this.o.detached ?? true,
            // A pipe from Q on the child's stdin: if Q is killed the pipe closes and the child exits instead of outliving its owner.
            lifeline: true,
            prices: this.o.prices,
            aliasModels: this.o.aliasModels,
          };
          // The agent's runtime: the tools it asked for, borrowed from Q's chat under Agency's own approvals, and a scratch memory of its own.
          let withRelay:
            | {
                relay:
                  | {
                      asked: AskedTools;
                      approvals: {
                        waiting: (
                          state: string,
                          card: JsonObject | undefined,
                          tool: string,
                        ) => void;
                        settled: (state: string, outcome: string) => void;
                      };
                    }
                  | {
                      upstream: RuntimeAccess;
                      asked: AskedTools;
                      approvals: {
                        waiting: (
                          state: string,
                          card: JsonObject | undefined,
                          tool: string,
                        ) => void;
                        settled: (state: string, outcome: string) => void;
                      };
                    };
              }
            | undefined;
          if (p.asked)
            withRelay = {
              relay: (() => {
                const record = {
                  asked: p.asked,
                  approvals: {
                    waiting: (
                      state: string,
                      card: JsonObject | undefined,
                      tool: string,
                    ) => this.approvalWaiting(s, p.chatId, state, card, tool),
                    settled: (state: string, outcome: string) =>
                      this.approvalSettled(s, p.chatId, state, outcome),
                  },
                };
                if (this.o.runtime)
                  return { ...record, upstream: this.o.runtime };
                return record;
              })(),
            };
          return {
            ...record2,
            ...withTarget,
            ...record3,
            ...withRelay,
            // Nothing is kept in memory from a long session: the relay and the scene see events and pages as they arrive.
            retain: { events: 0, eventBytes: 0, sceneBytes: 0 },
            onScene: (scene) => {
              // Only the first page is relayed to the window, so input is addressed to that one; a newer page is noted, and input is refused.
              s.latestSceneId = scene.sceneId;
              if (s.sceneId === undefined) s.sceneId = scene.sceneId;
              s.relay.scene(scene.sceneId, scene.html, scene.fileAccess);
              if (scene.notShown && s.sceneId === scene.sceneId) {
                s.pageNotShown = scene.notShown;
                if (s.state !== "starting") this.status(s);
              }
              if (
                s.sceneId !== scene.sceneId &&
                s.state !== "starting" &&
                !s.stopPromise
              )
                this.status(s);
            },
            onEvent: (event) => this.onEvent(s, event),
            // A cut-off window turn aborts its model request, whose usage is then unknown: it stops the session like any unknown usage, but under its own name.
            // A used-up budget pauses the session instead of ending it, so the user can add more and keep the fork's chat and page (Dec 4, 2026).
            onHalt: (reason) =>
              reason === "budget"
                ? this.budgetUsedUp(s)
                : void this.finish(s, s.cancelCause ?? "unknown_usage"),
          };
        })(),
      );
      s.host = host;
      await host.launch();
      s.pid = host.pid;
      if (p.target) s.isolation = host.plan.isolation; // what the sandbox really was
      this.record(s, "started");
      s.log.add(
        "started",
        `Session ${id} started. Budget $${p.budgetUsd}; idle limit ${s.idleMs / 60_000} min; answer limit ${s.turnMs / 1000} s; fork source ${p.sourceStamp.slice(0, 12)}.`,
      );
      s.log.flush();
      void host.proc!.exited.then(() => {
        if ((s.state === "ready" || s.state === "busy") && !s.stopPromise)
          void this.finish(s, "crash");
      });
      const up = await host.connect(() => s.stopPromise !== undefined);
      if (!up) throw new Error("the session was stopped while it started");
      if (s.stopPromise)
        throw new Error("the session was stopped while it started");
      s.state = "ready";
      this.arm(s);
      this.status(s);
      return { view: this.view(s) };
    } catch (error) {
      const stderr = s.host?.stderrTail
        ? ` Child output: ${s.host.stderrTail.slice(-300)}`
        : "";
      await this.finish(s, "start_failed");
      throw new SessionError(
        "invalid",
        error instanceof NoSpaceError
          ? error.message
          : `The fork did not start: ${errorMessage(error).slice(0, 300)}.${stderr}`,
        id,
      ); // a full disk says what holds the space: whole
    }
  }

  private onEvent(s: Live, event: AgentEvent) {
    s.relay.event(event);
    const p = event.payload;
    // A file the fork made (not one Q sent it) is copied into the fork's folder, in order, and announced only once it is there.
    if (
      p.type === "fileAdded" &&
      event.sequence !== undefined &&
      s.filesFolder &&
      !p.path.startsWith("uploads/")
    )
      s.copying = (s.copying ?? Promise.resolve()).then(() =>
        this.copyFile(s, p),
      );
    if (event.sequence !== undefined) this.logEvent(s, p);
    if (p.type === "turnEnd")
      s.turnEnds.get(p.turnId)?.(
        (() => {
          const record = { stopReason: p.stopReason };
          if (p.error)
            return { ...record, error: `${p.error.code}: ${p.error.message}` };
          return record;
        })(),
      );
  }

  /** Agency parked one of the agent's borrowed calls on the user: show Agency's approval in Q's chat, as Q shows its own ([RuntimeMCP.md](https://github.com/5d-tech/protocols/blob/main/axe/specs/RuntimeMCP.md), "Approvals (MRTR)"). */
  private approvalWaiting(
    s: Live,
    chatId: string | undefined,
    state: string,
    card: JsonObject | undefined,
    tool: string,
  ) {
    const title =
      card && isString(card.title)
        ? String(card.title).slice(0, 200)
        : undefined;
    s.approvals.set(
      state,
      (() => {
        const record = { tool: tool.slice(0, 200) };
        if (title) return { ...record, title };
        return record;
      })(),
    );
    s.log.add(
      "refused",
      `The agent's ${tool.slice(0, 200)} call waits for the user's approval in Q's chat.`,
    );
    if (chatId !== undefined && this.o.blocks) {
      try {
        this.o.blocks.open(
          chatId,
          state,
          "approval",
          approvalBlockBody(state, card),
        );
      } catch (error) {
        s.log.add(
          "refused",
          `The approval could not be shown in Q's chat: ${errorMessage(error).slice(0, 200)}`,
        );
      }
    }
    if (!s.stopPromise) this.status(s);
  }
  /** The parked call was decided (its retry returned a final result) or the session ended: close the block. */
  private approvalSettled(
    s: Live,
    chatId: string | undefined,
    state: string,
    outcome: string,
  ) {
    const entry = s.approvals.get(state);
    if (!entry) return;
    s.approvals.delete(state);
    if (outcome !== "expired")
      s.log.add(
        "user",
        `The agent's ${entry.tool} call was ${outcome === "completed" ? "approved and ran" : "not run (denied or failed)"}.`,
      );
    if (chatId !== undefined && this.o.blocks) {
      try {
        this.o.blocks.close(chatId, state, outcome);
      } catch {}
    }
    if (!s.stopPromise) this.status(s);
  }
  /** The meter refused a request for want of budget: say so once; the session waits for `addBudget` or a stop (the idle limit still applies). */
  private budgetUsedUp(s: Live) {
    if (s.outOfBudget || s.stopPromise) return;
    s.outOfBudget = true;
    s.log.add(
      "budget",
      `The budget ($${s.budgetUsd}) is used up; model requests are refused until the user adds more.`,
    );
    this.status(s);
  }
  /** The user's choice in the window: add `usd` to a live session's budget (at most `MAX_SESSION_BUDGET_USD` in all). Returns the session's view. */
  addBudget(id: string, usd: number, chatId?: string): SessionView {
    const s = this.owned(id, chatId);
    if (!s || s.stopPromise || s.state === "stopped")
      throw new SessionError(
        "stopped",
        "That test session is not running.",
        id,
      );
    if (!Number.isFinite(usd) || usd <= 0 || usd > MAX_BUDGET_STEP_USD)
      throw new SessionError(
        "invalid",
        `Add between $0 and $${MAX_BUDGET_STEP_USD} at a time.`,
        id,
      );
    if (s.budgetUsd + usd > MAX_SESSION_BUDGET_USD + 1e-9)
      throw new SessionError(
        "invalid",
        `A test session's budget stops at $${MAX_SESSION_BUDGET_USD}.`,
        id,
      );
    s.host?.proxy.raiseBudget(usd);
    s.budgetUsd = Math.round((s.budgetUsd + usd) * 1e6) / 1e6;
    s.outOfBudget = false;
    s.log.add(
      "budget",
      `The user added $${usd}; the budget is now $${s.budgetUsd}.`,
    );
    this.arm(s);
    this.status(s);
    return this.view(s);
  }
  /** Copy one fork file into Q's chat, then tell the window (`q.forkFile`): the page reads it at `files/<filesFolder><path>`. Never throws. */
  private async copyFile(
    s: Live,
    file: { path: string; sha256: string; size: number; mimeType?: string },
  ) {
    const files = this.o.files,
      folder = s.filesFolder,
      chat = s.portalChat;
    // A stopping session copies nothing more: its stop waits only for the copy already being saved.
    if (!files || !folder || chat === undefined || !s.host || s.stopPromise)
      return;
    try {
      const max = this.o.maxCopiedFileBytes ?? MAX_COPIED_FILE_BYTES;
      if (file.size > max)
        throw new Error(
          `it is ${file.size} bytes, over the ${max}-byte limit for copies`,
        );
      s.copied ??= { files: 0, bytes: 0 };
      const copied = s.copied;
      const maxFiles = this.o.maxCopiedFiles ?? MAX_COPIED_FILES,
        maxBytes = this.o.maxCopiedTotalBytes ?? MAX_COPIED_TOTAL_BYTES;
      if (copied.files >= maxFiles || copied.bytes + file.size > maxBytes) {
        if (!copied.limitLogged)
          s.log.add(
            "error",
            `This session reached its limit for copies (${maxFiles} files or ${maxBytes} bytes): ${file.path} is not copied for the window, nor any later file past the limit.`,
          );
        copied.limitLogged = true;
        return;
      }
      copied.files++;
      copied.bytes += file.size;
      const bytes = new Uint8Array(
        await boundedWait(
          `reading ${file.path} from the fork`,
          s.host.readFile(file.path, file.sha256),
          30_000,
        ),
      );
      await boundedWait(
        `saving ${file.path} in Q's chat`,
        Promise.resolve(
          files.publish(chat, folder + file.path, bytes, file.mimeType),
        ),
        60_000,
      );
    } catch (error) {
      s.log.add(
        "error",
        `The fork's file ${file.path} was not copied for the window: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    try {
      this.deliver(s.chatId, "q.forkFile", {
        sessionId: s.id,
        path: file.path,
        sha256: file.sha256,
        size: file.size,
      });
    } catch {
      /* the copy is stored; only the window's notice was lost */
    }
  }
  /** The fork's durable events that Q may want to read later: its messages, finished tool calls and errors, in full (the cap is the log's). */
  private logEvent(s: Live, p: AgentEvent["payload"]) {
    try {
      if (p.type === "messageEnd") {
        const text = p.content
          .flatMap((b) => (b.type === "text" ? [b.text] : []))
          .join("");
        if (text) s.log.add("fork", text);
      } else if (
        p.type === "toolCall" &&
        (p.status === "completed" || p.status === "failed")
      ) {
        const body = [
          `${p.toolName} ${p.status}${p.isError ? " (error)" : ""}`,
          p.input ? `input: ${JSON.stringify(p.input)}` : "",
          p.output ? `output: ${JSON.stringify(p.output)}` : "",
          ...(p.content ?? []).flatMap((b) =>
            b.type === "text" ? [`content: ${b.text}`] : [],
          ),
        ];
        s.log.add("tool", body.filter(Boolean).join("\n"));
      } else if (p.type === "errorEvent")
        s.log.add("error", `${p.code}: ${p.message}`);
    } catch {
      /* a log entry never breaks the session */
    }
  }

  private arm(s: Live) {
    clearTimeout(s.idle);
    if (s.stopPromise) return;
    s.idle = setTimeout(() => void this.finish(s, "idle"), s.idleMs);
    (s.idle satisfies { unref?: () => void }).unref?.();
  }

  private ready(id: string, chatId?: string): Live {
    const s = this.owned(id, chatId);
    if (!s) {
      // Known from records, so it was stopped when its Q process ended: say so instead of "unknown".
      if (this.recordedView(id, chatId))
        throw new SessionError(
          "stopped",
          "That test session is stopped (q_restarted). Start a new one.",
          id,
        );
      throw new SessionError("unknown", "Unknown test session", id);
    }
    if (s.state === "stopped" || s.stopPromise)
      throw new SessionError(
        "stopped",
        `That test session is stopped (${s.stopReason ?? "stopping"}). Start a new one.`,
        id,
      );
    if (s.state === "starting")
      throw new SessionError(
        "starting",
        "That test session is still starting",
        id,
      );
    if (s.state === "busy")
      throw new SessionError(
        "busy",
        "The fork is still answering the last input",
        id,
      );
    return s;
  }

  /**
   * Prompt the fork and wait for its turn to end (capped at `turnMs`, then cancelled). Resolves with the stopped view if the session ends first.
   * `from` says who typed it (the window's user, or Q through `sessionSend`), for the log. With `waitMs`, a turn still running after that long is not
   * waited for: the result says `pending`, the turn goes on under `turnMs`, and its answer is read from the session log.
   */
  async send(
    id: string,
    text: string,
    signal?: AbortSignal,
    chatId?: string,
    opts: {
      from?: "user" | "q";
      waitMs?: number;
      files?: readonly string[];
    } = {},
  ): Promise<TurnResult> {
    const s = this.ready(id, chatId);
    // As Agency sends attachments: the text, then one `files:` resource block per file. Only files added to this session may be named.
    const files = [...new Set(opts.files ?? [])];
    if (files.length > MESSAGE_FILES_MAX)
      throw new SessionError(
        "invalid",
        `A message may carry at most ${MESSAGE_FILES_MAX} files`,
        id,
      );
    const attached = files.map((path) => {
      const f = s.files.get(path);
      if (!f)
        throw new SessionError(
          "invalid",
          `${path.slice(0, 120)} is not a file of this test session`,
          id,
        );
      return fileResource(path, { sha256: f.sha256, mimeType: f.mimeType });
    });
    s.log.add(
      opts.from === "user" ? "user" : "q",
      files.length ? `${text}\n[files: ${files.join(", ")}]` : text,
    );
    const content = [textBlock(text), ...attached];
    return this.runTurn(
      s,
      signal,
      true,
      opts.waitMs,
      async (turnId, session) => {
        const generator = session.prompt(content, { turnId });
        for (;;) {
          const next = await generator.next();
          if (next.done)
            return {
              answer: next.value.text,
              stopReason: next.value.turnEnd.stopReason,
              errors: next.value.turnEnd.error
                ? [
                    `${next.value.turnEnd.error.code}: ${next.value.turnEnd.error.message}`,
                  ]
                : [],
            };
        }
      },
    );
  }

  /**
   * One piece of a file the window adds. Pieces arrive in order and are staged in the session's own folder; the last one hands the whole file to the fork's
   * own Portal file store (`uploadFile`: its FILES_ROOT, inside the session folder), as Agency's upload would. Nothing is written anywhere else.
   * Accepted while the fork answers (adding a file starts no turn). Returns the stored file once the last piece is in, else the progress.
   */
  async addFilePiece(
    id: string,
    piece: {
      uploadId: string;
      name: string;
      mimeType: string;
      size: number;
      index: number;
      count: number;
      b64: string;
    },
    chatId?: string,
  ): Promise<{
    received: number;
    file?: {
      path: string;
      sha256: string;
      size: number;
      mimeType: string;
      name: string;
    };
  }> {
    const s = this.owned(id, chatId);
    if (!s || s.state === "stopped" || s.stopPromise)
      throw new SessionError("stopped", "That test session is stopped", id);
    if (s.state === "starting" || !s.host?.session)
      throw new SessionError(
        "starting",
        "That test session is still starting",
        id,
      );
    const { uploadId, index, count } = piece;
    let u = s.uploads.get(uploadId);
    if (index === 0) {
      if (u)
        throw new SessionError("invalid", "That upload already started", id);
      if (s.files.size + s.uploads.size >= SESSION_FILES_MAX)
        throw new SessionError(
          "invalid",
          `A test session holds at most ${SESSION_FILES_MAX} added files`,
          id,
        );
      if (
        !Number.isInteger(piece.size) ||
        piece.size < 0 ||
        piece.size > SESSION_FILE_MAX_BYTES
      )
        throw new SessionError(
          "invalid",
          `A file added here is at most ${SESSION_FILE_MAX_BYTES / 1024 / 1024} MB`,
          id,
        );
      if (
        !Number.isInteger(count) ||
        count < 1 ||
        count !==
          Math.max(
            1,
            Math.ceil(
              (Math.ceil(piece.size / 3) * 4) / SESSION_FILE_PIECE_CHARS,
            ),
          )
      )
        throw new SessionError(
          "invalid",
          "The file's piece count does not match its size",
          id,
        );
      const staging = join(s.dir, UPLOAD_STAGING);
      // Not recursive: if a stop already removed the session folder, this fails instead of recreating it.
      await mkdir(staging).catch((e) => {
        if (e?.code !== "EEXIST") throw this.stoppedOr(s, id, e);
      });
      this.alive(s, id);
      u = {
        name: piece.name,
        mimeType: piece.mimeType,
        size: piece.size,
        count,
        next: 0,
        received: 0,
        path: join(staging, randomUUID()),
      };
      s.uploads.set(uploadId, u);
      await writeFile(u.path, new Uint8Array(0));
    }
    if (!u)
      throw new SessionError(
        "invalid",
        "Unknown upload; start again from the first piece",
        id,
      );
    if (index !== u.next || count !== u.count) {
      this.dropUpload(s, uploadId);
      throw new SessionError(
        "invalid",
        "A piece arrived out of order; the upload was cancelled",
        id,
      );
    }
    const bytes = Buffer.from(piece.b64, "base64");
    if (
      piece.b64.length > SESSION_FILE_PIECE_CHARS ||
      u.received + bytes.length > u.size
    ) {
      this.dropUpload(s, uploadId);
      throw new SessionError(
        "invalid",
        "A piece is larger than the file said; the upload was cancelled",
        id,
      );
    }
    await appendFile(u.path, bytes).catch((e) => {
      throw this.stoppedOr(s, id, e);
    });
    this.alive(s, id);
    if (s.uploads.get(uploadId) !== u)
      throw new SessionError("invalid", "That upload was cancelled", id);
    u.received += bytes.length;
    u.next++;
    if (u.next < u.count) return { received: u.received };
    s.uploads.delete(uploadId);
    try {
      if (u.received !== u.size)
        throw new SessionError(
          "invalid",
          "The file arrived incomplete; nothing was added",
          id,
        );
      const whole = await readFile(u.path).catch((e) => {
        throw this.stoppedOr(s, id, e);
      });
      this.alive(s, id);
      const { file } = await s.host.session
        .uploadFile(whole, { name: u.name, mimeType: u.mimeType })
        .catch((e) => {
          throw this.stoppedOr(s, id, e);
        });
      s.files.set(file.path, {
        name: u.name,
        mimeType: u.mimeType,
        size: u.size,
        sha256: file.sha256,
      });
      s.log.add(
        "user",
        `added file ${file.path} (${u.size} bytes, ${u.mimeType})`,
      );
      return {
        received: u.received,
        file: {
          path: file.path,
          sha256: file.sha256,
          size: u.size,
          mimeType: u.mimeType,
          name: u.name,
        },
      };
    } finally {
      await rm(u.path, { force: true });
    }
  }

  /** Takes back a file the window added (the user removed its chip): the fork's `removeFile`, so it does not stay in the session. */
  async removeFile(id: string, path: string, chatId?: string): Promise<void> {
    const s = this.owned(id, chatId);
    if (!s?.files.has(path)) return;
    s.files.delete(path);
    if (s.state !== "stopped" && !s.stopPromise && s.host?.session)
      await s.host.session.removeFile(path);
    s.log.add("user", `removed file ${path}`);
  }

  /** Files the window added to this session, for Q (sessionList) and for attaching to a message. */
  sessionFiles(
    id: string,
    chatId?: string,
  ): { path: string; name: string; size: number; mimeType: string }[] {
    const s = this.owned(id, chatId);
    return s
      ? [...s.files].map(([path, f]) => ({
          path,
          name: f.name,
          size: f.size,
          mimeType: f.mimeType,
        }))
      : [];
  }

  /** The user removed a chip whose file was still uploading: forget the upload and its staged bytes, so it no longer counts toward the session's limit. */
  cancelUpload(id: string, uploadId: string, chatId?: string): void {
    const s = this.owned(id, chatId);
    if (s?.uploads.has(uploadId)) this.dropUpload(s, uploadId);
  }

  /** A stop that began while a file piece was being written ends the upload as "stopped", never by recreating the removed folder. */
  private alive(s: Live, id: string): void {
    if (s.state === "stopped" || s.stopPromise || !s.host?.session)
      throw new SessionError("stopped", "That test session is stopped", id);
  }

  private stoppedOr<Cause>(
    s: Live,
    id: string,
    cause: Cause,
  ): Cause | SessionError {
    return s.state === "stopped" || s.stopPromise || !s.host?.session
      ? new SessionError("stopped", "That test session is stopped", id)
      : cause;
  }

  private dropUpload(s: Live, uploadId: string) {
    const u = s.uploads.get(uploadId);
    s.uploads.delete(uploadId);
    if (u) void rm(u.path, { force: true });
  }

  /**
   * Send the fork's page's own `scene.send(name, data)` to the fork as Agency would (a scene `custom` command) and wait for its turn to end.
   * `gesture` says the user did something in the page shortly before: only then does the input count as the user being active (it resets the idle
   * timer). Input without a gesture runs but never keeps the session alive. It is addressed to the page the window shows, and refused once that page was replaced.
   */
  async sceneInput(
    id: string,
    name: string,
    data: JsonValue,
    signal?: AbortSignal,
    chatId?: string,
    gesture = true,
  ): Promise<TurnResult> {
    const s = this.ready(id, chatId);
    if (!s.sceneId)
      throw new SessionError(
        "invalid",
        "The fork has not shown a page yet, so it has nothing to send scene input to",
        id,
      );
    if (s.latestSceneId !== s.sceneId)
      throw new SessionError(
        "replaced",
        "The fork replaced the page this window shows, so the window's page input is off. Stop the session and start a new one.",
        id,
      );
    const sceneId = s.sceneId;
    s.log.add(
      "page",
      `${name}${gesture ? "" : " (no user gesture)"}: ${JSON.stringify(data)}`,
    );
    return this.runTurn(
      s,
      signal,
      gesture,
      undefined,
      async (turnId, session) => {
        const ended = new Promise<{ stopReason: string; error?: string }>(
          (resolve) => s.turnEnds.set(turnId, resolve),
        );
        await session.custom(sceneId, name, data, { turnId });
        const end = await ended;
        return {
          answer: "",
          stopReason: end.stopReason,
          errors: end.error ? [end.error] : [],
        };
      },
    );
  }

  private async runTurn(
    s: Live,
    signal: AbortSignal | undefined,
    userActive: boolean,
    waitMs: number | undefined,
    body: (
      turnId: string,
      session: NonNullable<ForkHost["session"]>,
    ) => Promise<{ answer: string; stopReason: string; errors: string[] }>,
  ): Promise<TurnResult> {
    const session = s.host!.session!;
    const turnId = session.newTurnId();
    const t0 = Date.now();
    s.state = "busy";
    s.cancelCause = undefined; // a cut-off turn's name applies until the next turn starts, so a halt that lands late is still named for it
    if (userActive) {
      s.lastInputAt = new Date((this.o.now ?? Date.now)()).toISOString();
      clearTimeout(s.idle);
    }
    this.status(s);
    const work = body(turnId, session);
    work.catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cap = new Promise<"cap">(
      (resolve) => (timer = setTimeout(() => resolve("cap"), s.turnMs)),
    );
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<"abort">((resolve) => {
      onAbort = () => resolve("abort");
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    const stopped = s.stopping.then(() => "stopped" as const);
    // Back to ready before the view is taken, unless a stop has begun. Only a turn the user drove starts the idle clock again.
    const settle = () => {
      clearTimeout(timer);
      s.turnEnds.delete(turnId);
      if (!s.stopPromise && s.state === "busy") {
        s.state = "ready";
        if (userActive) this.arm(s);
        this.status(s);
      }
    };
    // What the log keeps of each turn's end: how it ended, how long it took, and the spend so far (unknown spend is said, never shown as zero).
    const ended = (r: TurnResult, how: string): TurnResult => {
      const v = r.view;
      s.log.add(
        "turn",
        `${how}${r.stopReason ? ` (${r.stopReason})` : ""} after ${r.ms} ms; spent $${v.spentUsd.toFixed(4)}${v.costComplete ? "" : ` or more (${v.missingUsage} requests unpriced)`}${r.errors.length ? `; errors: ${r.errors.join(" | ")}` : ""}`,
      );
      s.log.flush();
      return r;
    };
    const outcomeOf = async (): Promise<TurnResult> => {
      try {
        const outcome = await Promise.race([work, cap, aborted, stopped]);
        if (outcome === "stopped") {
          settle();
          return ended(
            {
              view: this.view(s),
              answer: "",
              ms: Date.now() - t0,
              stoppedDuring: true,
              errors: [],
            },
            "the session stopped during the turn",
          );
        }
        if (outcome === "cap" || outcome === "abort") {
          // Cancelling aborts the fork's model request, whose usage is then unknown and which stops the session (the budget cannot be proven). Name the cause first.
          s.cancelCause = outcome === "cap" ? "turn_timeout" : "turn_cancelled";
          await session.cancel(turnId).catch(() => {});
          const until = Date.now() + 5000;
          while (s.host!.turnsOpen > 0 && Date.now() < until && !s.stopPromise)
            await Bun.sleep(50);
          settle();
          return ended(
            (() => {
              const record = {
                view: this.view(s),
                answer: "",
                ms: Date.now() - t0,
              };
              let withTimedOut: { timedOut: true } | undefined;
              if (outcome === "cap") withTimedOut = { timedOut: true };
              return { ...record, ...withTimedOut, errors: [] };
            })(),
            outcome === "cap" ? "cancelled at the answer limit" : "cancelled",
          );
        }
        settle();
        return ended(
          { view: this.view(s), ...outcome, ms: Date.now() - t0 },
          "ended",
        );
      } catch (error) {
        settle();
        if (s.stopPromise)
          return ended(
            {
              view: this.view(s),
              answer: "",
              ms: Date.now() - t0,
              stoppedDuring: true,
              errors: [],
            },
            "the session stopped during the turn",
          );
        s.log.add("error", errorMessage(error).slice(0, 300));
        s.log.flush();
        throw new SessionError(
          "invalid",
          errorMessage(error).slice(0, 300),
          s.id,
        );
      }
    };
    const result = outcomeOf();
    if (waitMs === undefined) return result;
    let waiter: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<"wait">(
      (resolve) =>
        (waiter = setTimeout(() => resolve("wait"), Math.max(0, waitMs))),
    );
    result.catch(() => {});
    const first = await Promise.race([result, wait]);
    clearTimeout(waiter);
    if (first !== "wait") return first;
    // The caller's time is up but the fork's is not. The turn keeps its own cap; the caller's signal (the end of its execution) no longer cancels it.
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    s.log.add(
      "turn",
      `still answering after ${waitMs} ms; the caller stopped waiting. The turn continues up to the answer limit of ${s.turnMs / 1000} s.`,
    );
    return {
      view: this.view(s),
      answer: "",
      ms: Date.now() - t0,
      pending: true,
      errors: [],
    };
  }

  /** Stop one of the chat's sessions and verify the cleanup. Safe to call again: a stopped session returns its final view. */
  async stop(
    id: string,
    reason: SessionStopReason,
    chatId?: string,
  ): Promise<SessionView> {
    const s = this.owned(id, chatId);
    if (!s) {
      const known = this.recordedView(id, chatId);
      if (known) return known;
      throw new SessionError("unknown", "Unknown test session", id);
    }
    return this.finish(s, reason);
  }

  /** Stop every live session of every chat (server shutdown). Never throws. */
  async stopAll(
    reason: SessionStopReason = "shutdown",
  ): Promise<SessionView[]> {
    const out: SessionView[] = [];
    // Capture the sessions present at shutdown before awaiting individual stops.
    const sessions = Array.from(this.all.values());
    for (const s of sessions)
      if (!s.stopPromise || s.state !== "stopped")
        out.push(await this.finish(s, reason).catch(() => this.view(s)));
    await this.stopTests();
    await this.stopChecks();
    return out;
  }

  private finish(s: Live, reason: SessionStopReason): Promise<SessionView> {
    s.stopPromise ??= this.doStop(s, reason);
    return s.stopPromise;
  }

  private async doStop(
    s: Live,
    reason: SessionStopReason,
  ): Promise<SessionView> {
    s.stopReason = reason;
    s.beginStop();
    clearTimeout(s.idle);
    // The cleanup takes a few seconds; the window and the tool see `stopping` meanwhile (the view reads it from `stopPromise`, set by `finish`).
    queueMicrotask(() => {
      if (s.state !== "stopped") this.status(s);
    });
    let processesLeft = 0;
    try {
      const closed = await s.host?.close(this.o.listProcesses, this.o.graceMs);
      if (closed) {
        s.spentUsd = closed.stats.costUsd;
        // Requests still in flight when the proxy closed never reported usage: unknown, never zero.
        s.missingUsage = closed.stats.missingUsage + closed.stats.unsettled;
        const child = closed.child;
        // Verified independently of the kill: each pid is probed again with kill(pid, 0), and the process group if one was used.
        if (child)
          processesLeft =
            child.tracked.filter((pid) => !isGone(pid)).length +
            (child.usedGroup && groupAlive(child.pid) ? 1 : 0);
      }
    } catch {
      s.missingUsage = Math.max(s.missingUsage, 1);
      processesLeft = Math.max(
        processesLeft,
        s.pid !== undefined && !isGone(s.pid) ? 1 : 0,
      );
    }
    // A copy being saved when the stop began lands before the stop ends, so a discard right after it sees every file in the fork's folder.
    if (s.copying)
      await boundedWait("the fork's last file copy", s.copying, 5_000).catch(
        () => {},
      );
    const dirRemoved = await this.removeDir(s.dir);
    s.cleanup = { processesLeft, dirRemoved };
    s.state = "stopped";
    if (this.lives.get(s.chatId) === s) this.lives.delete(s.chatId);
    const v = this.view(s);
    s.log.add(
      "stopped",
      `Stopped: ${s.stopReason}. Spent $${v.spentUsd.toFixed(4)} of $${v.budgetUsd}; ${v.costComplete ? "every request was priced" : `${v.missingUsage} requests had no usable usage, so the real spend may be higher`}. Cleanup: ${processesLeft} processes left, directory ${dirRemoved ? "removed" : "NOT removed"}.`,
      true,
    );
    s.log.flush();
    this.status(s);
    this.record(s, "stopped");
    this.trim();
    return this.view(s);
  }

  private async removeDir(dir: string): Promise<boolean> {
    if (!dir) return true; // never created
    if (!isSessionDir(dir, this.root)) return !existsSync(dir);
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.scratch.releaseDir(dir).catch(() => {});
      if (!existsSync(dir)) return true;
      await Bun.sleep(100);
    }
    return false;
  }

  private trim() {
    const stopped = [...this.all.values()].filter((s) => s.state === "stopped");
    for (const s of stopped.slice(
      0,
      Math.max(0, stopped.length - KEEP_STOPPED),
    ))
      this.all.delete(s.id);
  }

  // ---- long tests ----
  // A scripted `test` that outlives the code call that started it. The manager, not the call, owns the run: its own copy of the built fork, its abort
  // controller, the records of its start and end, and the cleanup. runForkTest still does the metering and kills its child; this adds a copy of the
  // fork that survives the turn (the turn's own directory is removed when it ends), a lifeline so a killed Q takes the child with it, and orphan cleanup.

  private readonly tests = new Map<string, TestRun>();
  private readonly testsRunning = new Map<string, TestRun>();
  /** Tests known only from durable records (an earlier Q process), by id. */
  private readonly recordedTests = new Map<
    string,
    { view: TestRunView; chatId: string }
  >();

  private testView(t: TestRun): TestRunView {
    const record: TestRunView = {
      testId: t.id,
      state: t.state,
      startedAt: t.startedAt,
      budgetUsd: t.budgetUsd,
      deadlineMs: t.deadlineMs,
      promptCount: t.promptCount,
    };
    if (t.finishedAt) {
      record.finishedAt = t.finishedAt;
    }
    if (t.result) {
      record.outcome = String(t.result.outcome ?? "");
    }
    return record;
  }
  private testRecord(
    t: TestRun,
    phase: "started" | "finished",
    result?: JsonObject,
    cleanup?: SessionCleanup,
  ) {
    this.emitRecord(
      t.chatId,
      (() => {
        type RecordFields = {
          cleanup?: SessionCleanup | undefined;
          result?: JsonObject | undefined;
          finishedAt?: string | undefined;
          pid?: number | undefined;
          kind: string;
          phase: "started" | "finished";
          testId: string;
          startedAt: string;
          budgetUsd: number;
          deadlineMs: number;
          promptCount: number;
          dir: string;
        };
        const record: RecordFields = {
          kind: "forkTest",
          phase,
          testId: t.id,
          startedAt: t.startedAt,
          budgetUsd: t.budgetUsd,
          deadlineMs: t.deadlineMs,
          promptCount: t.promptCount,
          dir: t.dir,
        };
        if (t.pid !== undefined) {
          record.pid = t.pid;
        }
        if (t.finishedAt) {
          record.finishedAt = t.finishedAt;
        }
        if (result) {
          record.result = result;
        }
        if (cleanup) {
          record.cleanup = cleanup;
        }
        return record;
      })(),
    );
  }
  /** The chat's running test, or the tests of the chat that this process (or its records) knows, newest first. */
  listTests(chatId?: string): TestRunView[] {
    const chat = chatKey(chatId);
    const mine = [...this.tests.values()]
      .filter((t) => t.chatId === chat)
      .map((t) => this.testView(t));
    const old = [...this.recordedTests.values()]
      .filter((r) => r.chatId === chat && !this.tests.has(r.view.testId))
      .map((r) => r.view);
    return [...mine, ...old]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, MAX_LISTED);
  }
  /** Ids (`fork-test:<id>`) of the finished tests this process holds a result for. */
  testResultIds(chatId?: string): string[] {
    return [...this.tests.values()]
      .filter((t) => t.chatId === chatKey(chatId) && t.result)
      .map((t) => `fork-test:${t.id}`);
  }
  testResultText(id: string, chatId?: string): string | undefined {
    const t = this.tests.get(id);
    return t && t.chatId === chatKey(chatId) && t.result
      ? JSON.stringify(t.result)
      : undefined;
  }

  /**
   * Start a test under the manager. `run` does the work (runForkTest and shaping its result) in `env`: the manager's copy of the built fork, a signal that
   * ends on `cancel` or shutdown, the scene relay and a hook for the child's pid. One running test per chat: with one running, nothing starts and its view
   * comes back as `refused`. `done` never rejects: a run that throws becomes an `error` result.
   */
  async startTest(
    p: TestStartParams,
  ): Promise<
    | { testId: string; done: Promise<JsonObject>; cancel: () => void }
    | { refused: TestRunView }
  > {
    const chat = chatKey(p.chatId);
    const running = this.testsRunning.get(chat);
    if (running) return { refused: this.testView(running) };
    const id = randomUUID();
    const t: TestRun = {
      id,
      chatId: chat,
      dir: "",
      state: "running",
      startedAt: new Date((this.o.now ?? Date.now)()).toISOString(),
      budgetUsd: p.budgetUsd,
      deadlineMs: p.deadlineMs,
      promptCount: p.promptCount,
      abort: new AbortController(),
      done: Promise.resolve({}),
    };
    this.testsRunning.set(chat, t); // reserved before any await, so a second start in the same tick is refused too
    this.tests.set(id, t);
    const end = async (result: JsonObject, cleanup?: SessionCleanup) => {
      t.result = result;
      t.state = "finished";
      t.finishedAt = new Date((this.o.now ?? Date.now)()).toISOString();
      if (this.testsRunning.get(chat) === t) this.testsRunning.delete(chat);
      this.testRecord(t, "finished", result, cleanup);
      this.trimTests();
      return result;
    };
    try {
      await this.scratch.ensureHeadroom(); // room before the copy and the child
      t.dir = (
        await this.scratch.leaseOrRecover(TEST_DIR_PREFIX.slice(0, -1), "chat")
      ).dir;
      await copyTree(p.builtDir, t.dir);
    } catch (error) {
      const dirRemoved = await this.removeDir(t.dir);
      t.done = end(
        {
          outcome: "error",
          testId: id,
          error:
            error instanceof NoSpaceError
              ? error.message
              : `The test could not start: ${errorMessage(error).slice(0, 300)}`,
        },
        { processesLeft: 0, dirRemoved },
      );
      return { testId: id, done: t.done, cancel: () => {} };
    }
    this.testRecord(t, "started");
    t.done = (async () => {
      let result: JsonObject;
      try {
        result = await p.run({
          testId: id,
          dir: t.dir,
          signal: t.abort.signal,
          send: (name, data) => this.deliver(chat, name, data),
          onLaunch: (pid) => {
            t.pid = pid;
            this.testRecord(t, "started"); // the pid, for a restarted Q to find the child
          },
        });
      } catch (error) {
        result = {
          outcome: "error",
          testId: id,
          error: `The test failed: ${errorMessage(error).slice(0, 300)}`,
        };
      }
      // runForkTest killed its child and closed its proxy before returning; the copy of the fork is removed here, and a child still alive is reported.
      const left = t.pid !== undefined && !isGone(t.pid) ? 1 : 0;
      const dirRemoved = await this.removeDir(t.dir);
      return end(
        { ...result, cleanup: { processesLeft: left, dirRemoved } },
        { processesLeft: left, dirRemoved },
      );
    })();
    t.done.catch(() => {});
    return { testId: id, done: t.done, cancel: () => t.abort.abort() };
  }

  /** Cancel this chat's running test, if any, and wait (bounded) for its own cleanup. Returns its id. Never throws. */
  async cancelChatTests(chatId?: string): Promise<string | undefined> {
    const running = this.testsRunning.get(chatKey(chatId));
    if (!running) return undefined;
    running.abort.abort();
    await Promise.race([
      Promise.resolve(running.done).catch(() => {}),
      Bun.sleep(15_000),
    ]);
    return running.id;
  }

  // ---- review checks ----
  // A fork of Q is reviewed by running its install, tests, typecheck and build. That takes longer than one code execution (180 s) in a chat sandbox, so the
  // manager, not the call, owns the run: `review` starts it, waits what its own call has left and, if it is not done, returns pending. The next `review`
  // collects it. One job per chat, identified by the fork's source stamp: a job for other source is stopped and replaced; a job that failed is delivered
  // once and forgotten (a failure is never reused); one that passed is kept for the same source.

  private readonly checkJobs = new Map<string, CheckJob>();

  /** The chat's check job for `key` (the source stamp): the running or finished one, else a new one started with `run`. A job for other source is stopped first. */
  startChecks(
    chatId: string | undefined,
    key: string,
    run: (signal: AbortSignal) => Promise<CheckOutcome>,
  ) {
    const chat = chatKey(chatId);
    const kept = this.checkJobs.get(chat);
    if (kept && kept.key === key) return { done: kept.done, reused: true };
    kept?.abort.abort();
    const abort = new AbortController();
    const job: CheckJob = {
      key,
      abort,
      done: Promise.resolve({ ok: false, error: "" }),
    };
    job.done = (async (): Promise<CheckOutcome> => {
      try {
        return await run(abort.signal);
      } catch (error) {
        return {
          ok: false,
          error: errorMessage(error).slice(0, 4000),
        };
      }
    })().then((outcome) => {
      if (!outcome.ok && this.checkJobs.get(chat) === job)
        this.checkJobs.delete(chat); // never reused: the next review runs the checks again
      return outcome;
    });
    this.checkJobs.set(chat, job);
    return { done: job.done, reused: false };
  }
  /** Stop every running check job and wait (bounded) for each to end. Never throws. */
  async stopChecks() {
    const jobs = [...this.checkJobs.values()];
    this.checkJobs.clear();
    for (const j of jobs) j.abort.abort();
    await Promise.race([
      Promise.allSettled(jobs.map((j) => j.done)),
      Bun.sleep(15_000),
    ]);
  }

  /** Cancel every running test and wait (bounded) for each to finish its own cleanup. Never throws. */
  async stopTests() {
    const running = [...this.testsRunning.values()];
    for (const t of running) t.abort.abort();
    await Promise.race([
      Promise.allSettled(running.map((t) => t.done)),
      Bun.sleep(15_000),
    ]);
  }
  private trimTests() {
    const finished = [...this.tests.values()].filter(
      (t) => t.state === "finished",
    );
    for (const t of finished.slice(
      0,
      Math.max(0, finished.length - KEEP_STOPPED),
    ))
      this.tests.delete(t.id);
  }

  /**
   * Fold a chat's durable test records (`kind: "forkTest"`, oldest first). A test recorded as started and never finished that this process does not own is an
   * orphan of an earlier Q process: its child is killed if it is still ours (working directory is the test's directory), the directory is removed, and a
   * finished record with outcome `q_restarted` is written. Its spend was never recorded: unknown, not zero.
   */
  private async reconcileTests(records: readonly JsonObject[], chat: string) {
    const last = new Map<string, JsonObject>();
    for (const r of records)
      if (r.kind === "forkTest" && isString(r.testId)) last.set(r.testId, r);
    for (const [id, r] of last) {
      if (this.tests.has(id) || this.recordedTests.has(id)) continue;
      const base = {
        testId: id,
        state: "finished" as const,
        startedAt: String(r.startedAt ?? ""),
        budgetUsd: finite(r.budgetUsd),
        deadlineMs: finite(r.deadlineMs),
        promptCount: finite(r.promptCount),
      };
      if (r.phase === "finished") {
        const outcome = object(r.result) ? String(r.result.outcome ?? "") : "";
        this.recordedTests.set(id, {
          chatId: chat,
          view: (() => {
            const record = { ...base };
            let withFinishedAt: { finishedAt: string } | undefined;
            if (isString(r.finishedAt))
              withFinishedAt = { finishedAt: r.finishedAt };
            return { ...record, ...withFinishedAt, outcome };
          })(),
        });
        continue;
      }
      const cleanup = await this.cleanOrphan(
        String(r.dir ?? ""),
        Number(r.pid),
      );
      const result: JsonObject = {
        outcome: "q_restarted",
        testId: id,
        error:
          "Q restarted while this test was running. Its child was cleaned up; its answers and its spend were never recorded, so the cost is unknown, not zero.",
        cost: { complete: false },
        cleanup: cleanup,
      };
      const finishedAt = new Date((this.o.now ?? Date.now)()).toISOString();
      this.emitRecord(chat, {
        ...r,
        phase: "finished",
        finishedAt,
        result,
        cleanup: cleanup,
      } satisfies JsonObject);
      this.recordedTests.set(id, {
        chatId: chat,
        view: { ...base, finishedAt, outcome: "q_restarted" },
      });
    }
  }

  // ---- after a Q restart ----

  /**
   * Fold the chat's durable session records (`kind: "forkSession"`, oldest first) into what this process knows. A session recorded as started that this
   * process does not own is an orphan: its child is killed if it is still ours (its working directory is the session directory), its directory is
   * removed, and it is recorded as stopped with `q_restarted`. Its spend was never recorded and its proxy died with Q, so its cost is unknown, not zero.
   * The scene is told with a stopped status for each such session, so a window that still shows it ready closes it. Sessions already stopped in the records are listed as they were.
   */
  async reconcile(
    records: readonly JsonObject[],
    chatId?: string,
  ): Promise<SessionView[]> {
    const chat = chatKey(chatId);
    const last = new Map<string, JsonObject>();
    for (const r of records)
      if (r.kind === "forkSession" && isString(r.sessionId))
        last.set(r.sessionId, r);
    const out: SessionView[] = [];
    for (const [id, r] of last) {
      if (this.all.has(id) || this.recorded.has(id)) continue;
      const missing = Math.max(0, Math.floor(finite(r.missingUsage)));
      const view: SessionView = (() => {
        const record: SessionView = {
          sessionId: id,
          state: "stopped",
          sourceStamp: String(r.sourceStamp ?? ""),
          stale: false,
          spentUsd: finite(r.spentUsd),
          missingUsage: missing,
          costComplete: r.costComplete === true && missing === 0,
          budgetUsd: finite(r.budgetUsd),
          idleMinutes: finite(r.idleMinutes, this.o.idleMs / 60_000),
          answerSeconds: finite(r.answerSeconds, this.o.turnMs / 1000),
          isolation: r.isolation === "namespace" ? "namespace" : "none",
          startedAt: String(r.startedAt ?? ""),
        };
        if (isString(r.lastInputAt)) {
          record.lastInputAt = r.lastInputAt;
        }
        if (r.isolationProfile === "third-party") {
          record.isolationProfile = "third-party" as const;
        }
        if (object(r.target)) {
          // SAFETY: The persisted forkSession record is written by record() with this exact view field.
          record.target = r.target as SessionView["target"];
        }
        return record;
      })();
      let restarted = false;
      if (r.phase === "stopped") {
        const reason = SESSION_STOP_REASONS.find(
          (value) => value === r.stopReason,
        );
        if (reason) view.stopReason = reason;
        const c = r.cleanup;
        if (object(c) && isNumber(c.processesLeft) && isBoolean(c.dirRemoved))
          view.cleanup = {
            processesLeft: c.processesLeft,
            dirRemoved: c.dirRemoved,
          };
      } else {
        restarted = true;
        view.stopReason = "q_restarted";
        view.missingUsage = Math.max(1, missing);
        view.costComplete = false;
        view.cleanup = await this.cleanOrphan(
          String(r.dir ?? ""),
          Number(r.pid),
        );
        this.emitRecord(
          chat,
          (() => {
            const record = {
              kind: "forkSession",
              phase: "stopped",
              ...view,
              dir: String(r.dir ?? ""),
            };
            if (isNumber(r.pid)) return { ...record, pid: r.pid };
            return record;
          })(),
        );
      }
      this.recorded.set(id, { view, chatId: chat });
      out.push(view);
      if (restarted) this.announce(id, chat);
    }
    await this.reconcileTests(records, chat);
    return out;
  }

  private async cleanOrphan(dir: string, pid: number): Promise<SessionCleanup> {
    let processesLeft = 0;
    if (Number.isInteger(pid) && pid > 1 && !isGone(pid)) {
      // A recycled pid belongs to someone else: only a process whose working directory is the session directory is ours to kill.
      const cwd = await (this.o.processCwd ?? processCwd)(pid);
      if (cwd && dir && sameDir(cwd, dir)) {
        const tracked = new Set<number>([pid]);
        await trackTree(tracked, this.o.listProcesses ?? listProcesses);
        // The child was started as its own process group leader: signal the group as `stopChild` does, so grandchildren that left the tree are reached too.
        const group = groupAlive(pid);
        const kill = () => {
          if (group)
            try {
              process.kill(-pid, "SIGKILL");
            } catch {}
          for (const t of tracked)
            try {
              process.kill(t, "SIGKILL");
            } catch {}
        };
        kill();
        const until = Date.now() + 3000;
        while (
          ([...tracked].some((t) => !isGone(t)) ||
            (group && groupAlive(pid))) &&
          Date.now() < until
        )
          await Bun.sleep(50);
        processesLeft =
          [...tracked].filter((t) => !isGone(t)).length +
          (group && groupAlive(pid) ? 1 : 0);
      }
    }
    return { processesLeft, dirRemoved: await this.removeDir(dir) };
  }
}
