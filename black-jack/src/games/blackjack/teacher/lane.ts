// The teacher lane: the LLM teacher runs BETWEEN turns, so the table never
// waits for it. A scene command is an instant turn (no model); when it is
// something the teacher should react to, the brain hands the lane a trigger.
// The lane runs a tool loop and each teach op goes out as idle `bj.teach`
// output the moment it is made, so the table changes while the teacher is
// still thinking.
//
//   one run per session at a time; triggers that arrive mid-run are kept
//   in the digest and start one more run afterwards
//   every op is checked (tools.ts), applied to the live session and logged;
//   the log fold applies the same op, so a reload rebuilds the same table
//   "Stop" aborts the run; a model fault ends it quietly

import type { AgentEvent } from "@portal-protocol/core/v1";
import type { CompleteTools, ToolChatMessage } from "../../../agent/model.ts";
import type { SessionState } from "../../../agent/state.ts";
import { factNumbers, statedNumbers } from "../../../dealer/guard.ts";
import { toJson } from "../../../shared/json.ts";
import {
  EVENT_TEACH,
  type TeachEvent,
  type TeachOp,
} from "../contract/teach.ts";
import { trueCount } from "../engine/game.ts";
import { indexCount } from "../engine/strategy.ts";
import type { TeachTrigger } from "../table.ts";
import { coreSheet } from "./sheet.ts";
import { applyTeachOp, teachView } from "./state.ts";
import {
  replyOp,
  runTool,
  TEACHER_TOOLS,
  type ToolContext,
  tableFacts,
} from "./tools.ts";

export interface TeacherPrompts {
  persona: string;
  teacher: string;
}

export interface TeacherLaneDeps {
  complete: CompleteTools;
  prompts: TeacherPrompts;
  /** The session as of the latest turn (and the ops since), or undefined. */
  live: (sessionId: string) => SessionState | undefined;
  /** Publishes one durable custom event to the session's scene. Throws if
   * the scene or session is gone. */
  publish: (
    sessionId: string,
    sceneId: string,
    name: string,
    data: TeachEvent,
  ) => AgentEvent;
  maxRounds?: number;
  timeoutMs?: number;
  /** Where run diagnostics go (tool names, refusals, faults; never the
   * learner's words). Silent by default. */
  log?: (line: string) => void;
}

export interface TeacherLane {
  /** Applies a teach op to the live session and logs it. Returns the logged
   * event, or undefined when there is no scene to show it on. */
  apply(sessionId: string, op: TeachOp): AgentEvent | undefined;
  /** The learner switched teaching on: take over the table. */
  activate(sessionId: string): AgentEvent | undefined;
  /** Something happened; the lane decides whether to wake the teacher. */
  trigger(sessionId: string, triggers: readonly TeachTrigger[]): void;
  /** Stop what the teacher is doing now. */
  stop(sessionId: string): void;
  /** Resolves when no run is active for the session (tests). */
  idle(sessionId: string): Promise<void>;
}

/** Turns a trigger into a line for the teacher's "what just happened". */
function describe(t: TeachTrigger): string {
  switch (t.kind) {
    case "said":
      return `The learner typed to you: "${t.text}"`;
    case "answered": {
      const o = t.outcome;
      const given =
        o.kind === "choice" && o.options
          ? `"${o.options[o.answer] ?? o.answer}"`
          : String(o.answer);
      const verdict =
        o.correct === null
          ? "(no right answer was set: judge it yourself)"
          : o.correct
            ? "which is RIGHT"
            : `which is WRONG (the engine expected ${o.kind === "choice" && o.options ? `"${o.options[o.expected ?? 0]}"` : o.expected})`;
      const shown = o.working
        ? ` The lesson panel already shows them the working: ${o.working}. Now explain WHY in your own words (a reply), and point at the cards that matter.`
        : o.correct === false
          ? " Explain why in a reply."
          : "";
      return `The learner answered your question "${o.prompt}" with ${given}, ${verdict}.${shown}`;
    }
    case "signal":
      return t.signal === "explain"
        ? `The learner pressed "Explain that" on your ${t.element}.`
        : `The learner pressed "Got it" on your ${t.element} (it's gone now).`;
    case "continued":
      return "The learner pressed Continue to play on while you were holding the game.";
    case "stopped":
      return "The learner asked you to stop.";
    case "aids":
    case "dealt":
    case "decision":
    case "round":
      return t.summary;
  }
}

/** Which triggers wake the teacher (the rest wait in the digest). */
function wakes(t: TeachTrigger): boolean {
  switch (t.kind) {
    case "said":
    case "answered":
    case "round":
      return true;
    case "signal":
      return t.signal === "explain";
    case "decision":
      return !t.agreed;
    default:
      return false;
  }
}

const ALWAYS_ALLOWED = [0, 1, 2, 21];

export function createTeacherLane(deps: TeacherLaneDeps): TeacherLane {
  const maxRounds = deps.maxRounds ?? 6;
  const timeoutMs = deps.timeoutMs ?? 45_000;
  const digests = new Map<string, string[]>();
  const runs = new Map<
    string,
    { abort: AbortController; again: boolean; done: Promise<void> }
  >();
  const ids = new Map<string, number>();

  function apply(sessionId: string, op: TeachOp): AgentEvent | undefined {
    const session = deps.live(sessionId);
    if (!session?.sceneId) return undefined;
    // Apply to a copy first: if publishing fails, the live state is untouched.
    const teach = structuredClone(session.table.teach);
    applyTeachOp(teach, op, session.table.game);
    const view = teachView(teach, session.table.game);
    if (!view) return undefined;
    try {
      const event = deps.publish(
        sessionId,
        session.sceneId,
        EVENT_TEACH,
        JSON.parse(JSON.stringify({ seq: teach.seq, op, view })),
      );
      session.table.teach = teach;
      return event;
    } catch {
      return undefined;
    }
  }

  function note(sessionId: string, line: string): void {
    const d = digests.get(sessionId) ?? [];
    d.push(line);
    if (d.length > 20) d.splice(0, d.length - 20);
    digests.set(sessionId, d);
  }

  function context(
    session: SessionState,
    extra: Iterable<number> = [],
  ): ToolContext {
    const game = session.table.game;
    const allowed = new Set<number>([...ALWAYS_ALLOWED, ...extra]);
    // Facts the teacher may state: recent rounds, and the last answer
    // (what the learner said, and what it should have been).
    factNumbers(toJson(session.table.history.slice(-5)), allowed);
    const last = session.table.teach.lastAnswer;
    if (last) factNumbers([last.answer, last.expected ?? 0], allowed);
    if (game)
      for (const n of statedNumbers(coreSheet(game.rules))) allowed.add(n);
    factNumbers(tableFacts(game, session.table.teach), allowed);
    for (const line of session.table.teach.chat.slice(-10))
      if (line.from === "learner")
        for (const n of statedNumbers(line.text)) allowed.add(n);
    // Counts that may be stated in words: now, recent rounds, the last answer.
    const counts = new Set<number>();
    if (game)
      for (const v of [
        game.count.running,
        game.count.roundNet,
        indexCount(trueCount(game)) || 0,
      ])
        counts.add(v);
    for (const r of session.table.history.slice(-5))
      if (r.count)
        for (const v of [
          r.count.before,
          r.count.net,
          r.count.after,
          r.count.trueAfter,
        ])
          counts.add(v);
    if (last?.expected !== undefined) counts.add(last.expected);
    return {
      game,
      teach: session.table.teach,
      history: session.table.history.map(toJson),
      counts,
      allowedNumbers: allowed,
      newId: (prefix) => {
        const n = (ids.get(session.table.gameId ?? "") ?? 0) + 1;
        ids.set(session.table.gameId ?? "", n);
        return `${prefix}${session.table.teach.seq}-${n}`;
      },
    };
  }

  function userMessage(session: SessionState, digest: string[]): string {
    const chat = session.table.teach.chat
      .slice(-16)
      .map(
        (c) =>
          `- ${c.from === "learner" ? "Learner" : "You"} (${c.via === "said" ? "said aloud" : "chat"}): ${c.text}`,
      );
    return [
      "## What just happened",
      ...(digest.length ? digest.map((d) => `- ${d}`) : ["- (nothing new)"]),
      "",
      "## Conversation so far (oldest first)",
      ...(chat.length ? chat : ["- (none yet)"]),
      "",
      "## The table now (same as table_state)",
      JSON.stringify(tableFacts(session.table.game, session.table.teach)),
    ].join("\n");
  }

  function systemPrompt(session: SessionState): string {
    const rules = session.table.game?.rules;
    return `${deps.prompts.persona}\n\n${deps.prompts.teacher}\n\n${rules ? coreSheet(rules) : ""}`;
  }

  const log = (sessionId: string, line: string) =>
    deps.log?.(`[teacher ${sessionId.slice(-6)}] ${line}`);

  /** Messages that reach the learner. */
  const VISIBLE = new Set<TeachOp["type"]>(["reply", "say"]);

  async function run(sessionId: string, abort: AbortController): Promise<void> {
    const session = deps.live(sessionId);
    if (!session?.table.teach.active) return;
    const digest = digests.get(sessionId) ?? [];
    digests.delete(sessionId);
    // The learner is waiting for an answer: they typed, answered, or asked
    // for an explanation. Such a run must end with something they can read.
    const waiting = digest.some(
      (d) =>
        d.startsWith("The learner typed") ||
        d.startsWith("The learner answered") ||
        d.includes('"Explain that"'),
    );
    const runNumbers = statedNumbers(digest.join(" "));
    apply(sessionId, { type: "thinking", on: true });
    log(
      sessionId,
      `run start (${waiting ? "learner waiting" : "game moment"}; ${digest.length} notes)`,
    );
    const messages: ToolChatMessage[] = [
      { role: "system", content: systemPrompt(session) },
      { role: "user", content: userMessage(session, digest) },
    ];
    let shown = false;
    let nudged = false;
    const emit = (op: TeachOp): boolean => {
      const ok = !!apply(sessionId, op);
      if (ok && VISIBLE.has(op.type)) shown = true;
      return ok;
    };
    /** One extra round when the learner is still waiting on an answer. */
    const nudge = (round: number, why: string): boolean => {
      if (!waiting || shown || nudged || round + 1 >= maxRounds) return false;
      nudged = true;
      log(sessionId, `nudge: ${why}`);
      messages.push({
        role: "user",
        content: `The learner is waiting for your answer and nothing has been shown to them yet${why ? ` (${why})` : ""}. Answer them now with the reply tool.`,
      });
      return true;
    };
    try {
      for (let round = 0; round < maxRounds; round++) {
        const turn = await deps.complete(messages, TEACHER_TOOLS, {
          signal: abort.signal,
          timeoutMs,
          maxTokens: 900,
          temperature: 0.4,
        });
        if (abort.signal.aborted) return;
        const reply: Extract<ToolChatMessage, { role: "assistant" }> = {
          role: "assistant",
          content: turn.content || null,
        };
        if (turn.toolCalls.length)
          reply.tool_calls = turn.toolCalls.map((c) => ({
            id: c.id,
            type: "function",
            function: { name: c.name, arguments: c.arguments },
          }));
        messages.push(reply);
        const current = deps.live(sessionId);
        if (!current?.table.teach.active) return;

        if (!turn.toolCalls.length) {
          // A final answer written as plain text (no tool): show it, as long
          // as nothing else has been said this run. Text written ALONGSIDE
          // tool calls is the model narrating its plan and is never shown.
          const text = turn.content.trim();
          if (text && !shown) {
            const reply = replyOp(text, context(current, runNumbers));
            if (reply.kind === "op") emit(reply.op);
            else if (reply.kind === "error") {
              log(sessionId, `plain reply refused: ${reply.errors.join(" ")}`);
              if (round + 1 < maxRounds) {
                messages.push({
                  role: "user",
                  content: `That reply was NOT shown: ${reply.errors.join(" ")} Send it again with the reply tool, fixed.`,
                });
                continue;
              }
            }
          }
          if (nudge(round, "")) continue;
          break;
        }
        if (turn.content.trim())
          log(sessionId, "narration alongside tool calls ignored");

        let onlyPass = true;
        for (const call of turn.toolCalls) {
          const live = deps.live(sessionId);
          if (!live?.table.teach.active || abort.signal.aborted) return;
          const result = runTool(
            call.name,
            call.arguments,
            context(live, runNumbers),
          );
          let content: string;
          if (result.kind === "op" || result.kind === "ops") {
            onlyPass = false;
            const ops = result.kind === "op" ? [result.op] : result.ops;
            content = ops.every((op) => emit(op))
              ? "done"
              : "not shown: the scene is closed";
            log(sessionId, `${call.name}: ${content}`);
          } else if (result.kind === "read") {
            onlyPass = false;
            content = JSON.stringify(result.result);
            log(sessionId, `${call.name}: read`);
          } else if (result.kind === "pass") {
            content = "ok";
            log(sessionId, "pass");
          } else {
            onlyPass = false;
            content = `NOT APPLIED. ${result.errors.join(" ")}`;
            log(sessionId, `${call.name} refused: ${result.errors.join(" ")}`);
          }
          messages.push({ role: "tool", tool_call_id: call.id, content });
        }
        if (onlyPass) {
          if (nudge(round, "you passed")) continue;
          break;
        }
      }
    } catch (error) {
      if (!abort.signal.aborted)
        log(
          sessionId,
          `model fault: ${error instanceof Error ? error.message : String(error)}`,
        );
    } finally {
      // Never leave a waiting learner with silence.
      if (
        waiting &&
        !shown &&
        !abort.signal.aborted &&
        deps.live(sessionId)?.table.teach.active
      ) {
        log(sessionId, "nothing shown to a waiting learner: fallback reply");
        apply(sessionId, {
          type: "reply",
          id: `r${Date.now().toString(36)}`,
          text: "Sorry, I lost my train of thought there. Could you ask me that again?",
        });
      }
      apply(sessionId, { type: "thinking", on: false });
      log(sessionId, `run end (${shown ? "answered" : "nothing said"})`);
    }
  }

  function start(sessionId: string): void {
    const abort = new AbortController();
    const entry = { abort, again: false, done: Promise.resolve() };
    entry.done = (async () => {
      await Promise.resolve();
      try {
        await run(sessionId, abort);
      } finally {
        runs.delete(sessionId);
        if (
          entry.again &&
          !abort.signal.aborted &&
          digests.get(sessionId)?.length
        )
          start(sessionId);
      }
    })();
    runs.set(sessionId, entry);
  }

  return {
    apply,
    activate(sessionId) {
      const event = apply(sessionId, { type: "activate" });
      if (event) {
        const round = deps.live(sessionId)?.table.game?.round ?? 0;
        note(
          sessionId,
          `The learner just switched on "Teach me to count"${round ? ` (after ${round} rounds)` : " and sat down at the table"}. Greet them briefly and ask what they already know (blackjack? counting?) before teaching anything.`,
        );
        const running = runs.get(sessionId);
        if (running) running.again = true;
        else start(sessionId);
      }
      return event;
    },
    trigger(sessionId, triggers) {
      if (!triggers.length) return;
      const session = deps.live(sessionId);
      if (!session?.table.teach.active) return;
      for (const t of triggers) note(sessionId, describe(t));
      if (!triggers.some(wakes)) return;
      const running = runs.get(sessionId);
      if (running) running.again = true;
      else start(sessionId);
    },
    stop(sessionId) {
      const running = runs.get(sessionId);
      if (running) {
        running.again = false;
        running.abort.abort();
      }
      digests.delete(sessionId);
    },
    async idle(sessionId) {
      for (let i = 0; i < 50; i++) {
        const running = runs.get(sessionId);
        if (!running) return;
        await running.done;
      }
    },
  };
}
