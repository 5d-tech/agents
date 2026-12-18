// Standalone prototype entry point, run
// directly via `bun client.ts` and spawned as a subprocess by
// demo.test.ts; not a library module reachable from an index.
// Thin CLI client for the portal.v1 prototype agent.
//
//   bun prototype/client.ts <base-url> card
//   bun prototype/client.ts <base-url> chat "<prompt>" [flags]
//   bun prototype/client.ts <base-url> fork <src.json> <dest.json> [--at <sequence>]
//   bun prototype/client.ts <base-url> conformance
//
// Flags:
//   --token <bearer>     authenticate with a bearer token
//   --session <file>     persist the session id + durable log to <file> and
//                        resume from it on the next invocation — this is the
//                        kill-and-rehydrate demo: restart the agent process
//                        between two invocations and the conversation
//                        continues via PUT hydration.
//   --answer <decision>  auto-answer elicitation requests (default: decline)
//   --confirm            ask for a decision in the terminal
//
// The chat command renders EVERY event the stream carries: text deltas as
// they arrive, thinking deltas dimmed, tool-call transitions (with output on
// completion), notices, in-stream errors, elicitation requests, and a named
// [event: …] line for anything else — nothing is silently swallowed. The
// turn outcome (stop reason, artifacts) prints at the end.

import { createInterface } from "node:readline/promises";
import {
  AgentClient,
  type AgentClientOptions,
  type AgentEvent,
  type AgentSession,
  type ConformanceOptions,
  isDurable,
  parseAgentEvent,
  parseJsonObjectText,
  type RequestEvent,
  runConformance,
} from "@portal-protocol/core/v1";

interface PersistedSession {
  sessionId: string;
  events: AgentEvent[];
}

type RequestAgentEvent = AgentEvent & { payload: RequestEvent };

/** Returns the value following `flag` in `args`, or undefined when absent. */
function argValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

/** Parses a persisted session after JSON enters from the local file system. */
function parsePersistedSession(text: string): PersistedSession | undefined {
  const value = parseJsonObjectText(text);
  if (
    value === undefined ||
    String(value.sessionId) !== value.sessionId ||
    !Array.isArray(value.events)
  ) {
    return undefined;
  }
  const events: AgentEvent[] = [];
  for (const item of value.events) {
    const event = parseAgentEvent(item);
    if (event === undefined) return undefined;
    events.push(event);
  }
  return { sessionId: value.sessionId, events };
}

/** Reads and validates a previously persisted session from disk. */
async function loadPersisted(
  path: string,
): Promise<PersistedSession | undefined> {
  const file = Bun.file(path);
  if (!(await file.exists())) return undefined;
  const persisted = parsePersistedSession(await file.text());
  if (persisted === undefined) {
    throw new Error(`Invalid Portal session file: ${path}`);
  }
  return persisted;
}

/** Writes the session's id + durable event log to disk — the client-held
 * hydration payload the kill-and-rehydrate demo depends on. */
async function savePersisted(
  path: string,
  session: AgentSession,
): Promise<void> {
  const persisted: PersistedSession = {
    sessionId: session.id,
    events: session.log.filter(isDurable),
  };
  await Bun.write(path, JSON.stringify(persisted, null, 2));
}

/** Resumes the session persisted in `sessionFile` (rehydrating an amnesiac
 * agent from our copy of the log), or creates a fresh session. */
async function openSession(
  client: AgentClient,
  sessionFile: string | undefined,
): Promise<AgentSession> {
  if (sessionFile !== undefined) {
    const persisted = await loadPersisted(sessionFile);
    if (persisted) {
      // Load-or-reconstitute: a restarted (amnesiac) agent rebuilds the
      // session from our copy of the durable log.
      const session = await client.resumeSession(
        persisted.sessionId,
        persisted.events,
      );
      console.log(
        `resumed session ${session.id} at sequence ${session.lastSequence}`,
      );
      return session;
    }
  }
  const session = await client.createSession();
  console.log(`created session ${session.id}`);
  return session;
}

/** Prints a tool-call transition, with output inline on completion. */
function renderToolCall(
  payload: Extract<AgentEvent["payload"], { type: "toolCall" }>,
): void {
  const detail =
    payload.status === "completed" && payload.output !== undefined
      ? ` → ${JSON.stringify(payload.output)}`
      : "";
  console.log(`\n[tool ${payload.toolName}: ${payload.status}]${detail}`);
}

/** Displays a request and sends either the configured answer or a typed decision. */
async function answerRequest(
  session: AgentSession,
  event: AgentEvent,
  answer: string | undefined,
): Promise<void> {
  if (!isRequestAgentEvent(event)) {
    throw new Error("Cannot answer a non-request event");
  }
  const payload = event.payload;
  console.log(
    `\n[agent asks (${payload.kind}): ${JSON.stringify(payload.payload)}]`,
  );
  const decision = answer ?? (await readDecision());
  console.log(`[answering: ${decision}]`);
  await session.respond(event, { decision });
}

/** Reads a terminal decision. An empty answer declines the request. */
async function readDecision(): Promise<string> {
  const reader = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const eof = Promise.withResolvers<string>();
  reader.once("close", () => eof.resolve("decline"));
  try {
    const answer = await Promise.race([
      reader.question("Decision (accept/decline) [decline]: "),
      eof.promise,
    ]);
    return answer.trim() || "decline";
  } finally {
    reader.close();
  }
}

/** Identifies an event that owns an elicitation request payload. */
function isRequestAgentEvent(event: AgentEvent): event is RequestAgentEvent {
  return event.payload.type === "request";
}

/**
 * Renders ONE stream event to the terminal. The prototype's contract: every
 * event type the wire carries is visible — text deltas as they arrive,
 * thinking dimmed, tool transitions with output, notices, in-stream errors,
 * reconnect catch-ups, and a named [event: …] line for anything unhandled.
 * Elicitation requests use the configured answer or read one from the terminal.
 */
async function renderEvent(
  session: AgentSession,
  event: AgentEvent,
  answer: string | undefined,
): Promise<void> {
  const payload = event.payload;
  switch (payload.type) {
    case "textDelta":
      process.stdout.write(payload.text);
      break;
    case "thinkingDelta":
      process.stdout.write(
        process.stdout.isTTY ? `\x1b[2m${payload.text}\x1b[0m` : payload.text,
      );
      break;
    case "messageStart":
      break; // content follows as deltas
    case "messageEnd":
      process.stdout.write("\n");
      break;
    case "toolCall":
      renderToolCall(payload);
      break;
    case "request":
      await answerRequest(session, event, answer);
      break;
    case "notice":
      console.log(
        `\n[notice ${payload.level} ${payload.kind}: ${payload.message}]`,
      );
      break;
    case "errorEvent":
      console.log(`\n[error ${payload.code}: ${payload.message}]`);
      break;
    case "catchUp":
      // Only ever emitted when a subscription attaches mid-turn — i.e.
      // the connection dropped and the client resumed transparently.
      console.log(
        `\n[reconnected mid-turn; recovered ${payload.messages.length} in-progress message buffer(s)]`,
      );
      break;
    case "echoCommand":
    case "turnStart":
    case "turnEnd":
      break; // own input echo / turn boundaries; outcome prints after the loop
    default:
      // Never swallow silently: unknown or unhandled event types are
      // named so nothing the agent sent is invisible.
      console.log(`\n[event: ${payload.type}]`);
      break;
  }
}

/** Runs one prompt turn: streams deltas to stdout, surfaces tool-call
 * transitions, auto-answers elicitation with `answer`, reports the outcome,
 * and persists the session file when one was given. Always disposes the
 * session, even when the turn or persistence throws. */
async function chat(
  client: AgentClient,
  prompt: string,
  sessionFile: string | undefined,
  answer: string | undefined,
): Promise<void> {
  const session = await openSession(client, sessionFile);
  try {
    const generator = session.prompt(prompt);
    let outcome: Awaited<ReturnType<AgentSession["promptAndWait"]>> | undefined;
    for (;;) {
      const next = await generator.next();
      if (next.done) {
        outcome = next.value;
        break;
      }
      await renderEvent(session, next.value, answer);
    }

    if (!outcome) throw new Error("turn ended without an outcome");
    console.log(`\n— turn ended: ${outcome.turnEnd.stopReason}`);
    if (outcome.turnEnd.artifacts) {
      console.log(
        `artifacts: ${JSON.stringify(outcome.turnEnd.artifacts, null, 2)}`,
      );
    }
    if (sessionFile !== undefined) {
      await savePersisted(sessionFile, session);
      console.log(
        `session persisted to ${sessionFile} (log: ${session.log.length} events)`,
      );
    }
  } finally {
    session.dispose();
  }
}

/** Syncs the fork's local log with everything adoption produced
 * server-side — recovery events (which arrive even when no turn resumed,
 * so the isStreaming flag alone is not the signal) and a resumed turn's
 * cascade. The listener registers BEFORE connect so a fast replayed
 * turnEnd can't be missed; the deadline keeps a crashed server from
 * hanging the CLI. Returns true on timeout. */
async function drainAdopted(session: AgentSession): Promise<boolean> {
  const serverHigh = session.state.lastSequence;
  const hadOpenTurn = session.state.isStreaming;
  let sawTurnEnd = false;
  const unsubscribe = session.onEvent((e) => {
    if (e.payload.type === "turnEnd") sawTurnEnd = true;
  });
  if (hadOpenTurn) {
    console.log("[adopted an open turn — draining the resumed cascade]");
  }
  await session.connect();
  const deadline = Date.now() + 30_000;
  let timedOut = false;
  for (;;) {
    const caughtUp = session.lastSequence >= serverHigh;
    if (caughtUp && (!hadOpenTurn || sawTurnEnd)) break;
    if (Date.now() > deadline) {
      timedOut = true;
      break;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25));
  }
  unsubscribe();
  if (timedOut) {
    console.error(
      "[timeout draining the adopted session; saving what arrived]",
    );
  }
  return timedOut;
}

/** `fork <src> <dest> [--at seq]`: seeded create from a persisted log
 * prefix (mid-turn prefixes are legal — the server rolls the adopted state
 * forward), draining adoption's produced events into the new session file. */
async function runFork(client: AgentClient, rest: string[]): Promise<void> {
  const src = rest[0];
  const dest = rest[1];
  if (!src || !dest || src.startsWith("--") || dest.startsWith("--")) {
    console.error("fork requires <src-session-file> <dest-session-file>");
    process.exit(2);
  }
  const persisted = await loadPersisted(src);
  if (!persisted) {
    console.error(`no session file at ${src}`);
    process.exit(1);
  }
  // Optionally truncate to a prefix — time-travel forking. Mid-turn
  // prefixes are legal: the server rolls the adopted state forward.
  const at = argValue(rest, "--at");
  let events = persisted.events;
  if (at !== undefined) {
    const cut = Number.parseInt(at, 10);
    if (!Number.isFinite(cut) || cut < 1) {
      console.error(`--at must be a positive sequence number (got ${at})`);
      process.exit(2);
    }
    events = events.filter((e) => (e.sequence ?? 0) <= cut);
  }
  if (events.length === 0) {
    console.error(
      "fork point leaves no events (cut before the first sequence?)",
    );
    process.exit(1);
  }
  const session = await client.createSession(undefined, events);
  console.log(
    `forked ${persisted.sessionId} -> ${session.id} at sequence ${events.at(-1)?.sequence ?? 0}`,
  );
  const timedOut = await drainAdopted(session);
  await savePersisted(dest, session);
  console.log(`fork persisted to ${dest} (log: ${session.log.length} events)`);
  session.dispose();
  if (timedOut) process.exit(1);
}

/** `conformance`: runs the black-box suite and prints a check-per-line
 * report, exiting nonzero on failures. */
async function runConformanceCommand(
  baseUrl: string,
  token: string | undefined,
): Promise<void> {
  const options: ConformanceOptions = { baseUrl };
  if (token !== undefined) options.bearerToken = token;
  const report = await runConformance(options);
  for (const result of report.results) {
    const mark =
      result.status === "pass" ? "✓" : result.status === "skip" ? "→" : "✗";
    console.log(
      `${mark} ${result.name}${result.detail ? ` — ${result.detail}` : ""}`,
    );
  }
  console.log(
    `\n${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`,
  );
  process.exit(report.failed > 0 ? 1 : 0);
}

/** CLI entry: parses shared flags and dispatches to a command runner. */
async function main(): Promise<void> {
  const [baseUrl, command, ...rest] = process.argv.slice(2);
  if (baseUrl === undefined || command === undefined) {
    console.error(
      "usage: bun client.ts <base-url> card | chat <prompt> | fork <src> <dest> [--at seq] | conformance [--token t] [--session file] [--answer d | --confirm]",
    );
    process.exit(2);
  }
  const token = argValue(rest, "--token");
  const clientOptions: AgentClientOptions = { baseUrl };
  if (token !== undefined) clientOptions.bearerToken = token;
  const client = new AgentClient(clientOptions);

  switch (command) {
    case "card": {
      console.log(JSON.stringify(await client.card(), null, 2));
      return;
    }
    case "chat": {
      const prompt = rest[0];
      if (prompt === undefined || prompt.startsWith("--")) {
        console.error("chat requires a prompt argument");
        process.exit(2);
      }
      await chat(
        client,
        prompt,
        argValue(rest, "--session"),
        rest.includes("--confirm")
          ? undefined
          : (argValue(rest, "--answer") ?? "decline"),
      );
      return;
    }
    case "fork": {
      await runFork(client, rest);
      return;
    }
    case "conformance": {
      await runConformanceCommand(baseUrl, token);
      return;
    }
    default:
      console.error(`unknown command ${command}`);
      process.exit(2);
  }
}

await main();
