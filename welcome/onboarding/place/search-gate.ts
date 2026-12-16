// Whether the globe may search the web, asked at most once per run.
//
// Web search is grant-gated (axe/specs/RuntimeMCP.md, "Requestable grants").
// When the run holds the grant, the globe just searches. When it is only
// requestable, every call would ask the owner for itself, and the globe
// makes several searches at once, so the person would get one approval per
// search. So the first search after a pick goes through here: the globe
// says it would like to search the web, and makes ONE call. That call asks
// the owner. It is shown as a Portal block of kind "approval" and retried
// until the owner decides, at once on a `recheck`, else at a slow pace
// ("Approvals (MRTR)"). Every other search waits on that decision and never
// asks for itself. A refusal (or no answer in time) is kept for the run, so
// a second pick doesn't ask again.

import {
  approvalBlockBody,
  createRuntimeTools,
  type RuntimeAccess,
  type RuntimeFetcher,
  type RuntimeToolOutcome,
  type RuntimeTools,
} from "@5d-tech/agent-core";
import type {
  BlockResult,
  JsonObject,
  ToolCallHandle,
  TurnOutputContext,
} from "@portal-protocol/core/v1";

/** What the searches may do now: search ("granted"); use only the one call
 * the owner approved ("once": a host may approve one call and not grant
 * the tool); or nothing ("refused", or "none": no web search here). */
export type WebState = "granted" | "once" | "refused" | "none";

/** The decision, and the result of the call that asked, when it ran. */
export type WebAccess = {
  state: WebState;
  /** Whether the person was asked in this pick (the panel waits on it). */
  asked: boolean;
  /** The call that asked, and its result's text, when the owner approved. */
  first?: { args: JsonObject; text: string };
  /** When the person answered (performance.now()), when they were asked. */
  answeredAt?: number;
};

/** The part of a turn the gate uses. */
export type GateTurn = Pick<TurnOutputContext, "signal" | "waitForRecheck"> & {
  /** Starts the call's card (the SDK's `ctx.toolCall`). */
  toolCall(tool: string, input: JsonObject, title?: string): GateCard;
  /** Closes the call's block (the SDK's `ctx.unblock`). */
  unblock(blockId: string, outcome: string, result?: BlockResult): void;
  /** Says the ask, in the globe's voice. */
  say(line: string): void;
};

/** The part of a tool call's handle the gate uses. */
export type GateCard = Pick<
  ToolCallHandle,
  "inProgress" | "complete" | "fail" | "block"
>;

/** How the gate reads the listing and calls the tool; tests pass fakes. */
export type GateRuntime = {
  /** How web search is listed now (live.ts, `searchListing`). */
  listing(signal: AbortSignal): Promise<"granted" | "requestable" | undefined>;
  tools: Pick<RuntimeTools, "callTool">;
};

/** How long the gate waits for the owner: a retry each `pollMs` (or at a
 * `recheck`), for at most `waitMs`. */
export type GateWait = { pollMs: number; waitMs: number };
export const GATE_WAIT: GateWait = { pollMs: 5_000, waitMs: 90_000 };

/** Runs already asked in this process (by token): the owner is asked once
 * per run. A refusal, no answer, or one call approved (and the tool still
 * not granted) all leave later picks without the web. */
const asked = new Set<string>();
/** How long one read of the tool list may take. */
const LISTING_MS = 12_000;
/** The decision being made now, by token: every search of a pick shares it. */
const deciding = new Map<string, Promise<WebAccess>>();

/** Forgets every run's decision (for tests). */
export function forgetDecisions(): void {
  asked.clear();
  deciding.clear();
}

/** The runtime for the gate, from the session's access. */
export function gateRuntime(
  access: RuntimeAccess,
  listing: GateRuntime["listing"],
  fetcher: RuntimeFetcher = fetch,
): GateRuntime {
  return { listing, tools: createRuntimeTools(access, fetcher) };
}

/**
 * Whether this run may search the web, asking the owner once if it must:
 * `line` is what the globe says before it asks, and `args` the search that
 * asks (shown to the owner, and used once it runs). Concurrent callers with
 * the same `run` share one decision.
 */
export function openWeb(
  run: string,
  turn: GateTurn,
  rt: GateRuntime,
  args: JsonObject,
  line: string,
  log: (line: string) => void = () => {},
  wait: GateWait = GATE_WAIT,
): Promise<WebAccess> {
  const now = deciding.get(run);
  if (now) return now;
  const decision = decide(run, turn, rt, args, line, log, wait).finally(() =>
    deciding.delete(run),
  );
  deciding.set(run, decision);
  return decision;
}

async function decide(
  run: string,
  turn: GateTurn,
  rt: GateRuntime,
  args: JsonObject,
  line: string,
  log: (line: string) => void,
  wait: GateWait,
): Promise<WebAccess> {
  const listing = () =>
    rt.listing(AbortSignal.any([turn.signal, AbortSignal.timeout(LISTING_MS)]));
  const listed = await listing();
  if (!listed) return { state: "none", asked: false };
  if (listed === "granted") return { state: "granted", asked: false };
  if (asked.has(run)) return { state: "refused", asked: false };
  asked.add(run);

  turn.say(line);
  log("web: search isn't granted; asking the owner once");
  let outcome = await rt.tools.callTool("web_search", args, turn.signal);
  if (outcome.awaitingApproval)
    outcome = await awaitOwner(turn, rt, args, outcome, wait);
  if (outcome.awaitingApproval || outcome.isError) {
    log(
      `web: ${outcome.awaitingApproval ? "no answer in time" : "not approved"}; the panel goes on without the web`,
    );
    return { state: "refused", asked: true, answeredAt: performance.now() };
  }
  // Approved: the stored call ran. Whether the tool is now granted for the
  // run, or only that call was approved, the listing says.
  const answeredAt = performance.now();
  const after = await listing().catch(() => undefined);
  log(
    `web: approved${after === "granted" ? "; searching" : " for that one search"}`,
  );
  return {
    state: after === "granted" ? "granted" : "once",
    asked: true,
    first: { args, text: outcome.text },
    answeredAt,
  };
}

/** Waits for the owner's decision on a call that asked: a block on its
 * card while it waits, closed with what the call came to. */
async function awaitOwner(
  turn: GateTurn,
  rt: GateRuntime,
  args: JsonObject,
  first: RuntimeToolOutcome,
  wait: GateWait,
): Promise<RuntimeToolOutcome> {
  const card = turn.toolCall("web_search", args, "Searching the web");
  const blockId = first.requestState;
  let blocked = false;
  if (blockId !== undefined)
    try {
      card.block(blockId, "approval", approvalBlockBody(blockId, first.card));
      blocked = true;
    } catch {
      // This approval had a block before: wait without one.
    }
  if (!blocked) card.inProgress();
  let outcome = first;
  let left = wait.waitMs;
  try {
    while (outcome.awaitingApproval && left >= wait.pollMs) {
      const started = Date.now();
      if (blocked && blockId !== undefined)
        await turn.waitForRecheck(blockId, wait.pollMs);
      else await sleep(wait.pollMs, turn.signal);
      turn.signal.throwIfAborted();
      left -= Math.max(1, Date.now() - started);
      outcome = await rt.tools.callTool("web_search", args, turn.signal);
    }
  } catch (e) {
    if (blocked && blockId !== undefined) turn.unblock(blockId, "cancelled");
    throw e;
  }
  const content = [
    { type: "text" as const, text: outcome.text.slice(0, 2000) },
  ];
  if (blocked && blockId !== undefined) {
    if (outcome.awaitingApproval) turn.unblock(blockId, "expired");
    else if (outcome.isError)
      turn.unblock(blockId, "failed", {
        output: { error: outcome.text.slice(0, 500) },
        isError: true,
      });
    else turn.unblock(blockId, "completed", { content, isError: false });
  } else if (outcome.awaitingApproval || outcome.isError)
    card.fail({ error: outcome.text.slice(0, 500) || "not approved" });
  else card.complete(undefined, content);
  return outcome;
}

/** Waits `ms`, or until the turn is cancelled. */
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const t = setTimeout(done, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        done();
      },
      { once: true },
    );
  });
