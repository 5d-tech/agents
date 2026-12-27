// Scene commands that drive a live fork test session, and the rule that keeps their turns out of Q's own conversation: they call no model, so
// they are not model history, not turns that compaction may summarize, and not turns in the order that confirms a budget.

import type { AgentEvent, JsonValue } from "@portal-protocol/core/v1";
import { isString } from "./runtime-value.ts";

export const FORK_SESSION_SEND = "q.forkSession.send";
export const FORK_SESSION_SCENE_INPUT = "q.forkSession.sceneInput";
export const FORK_SESSION_STOP = "q.forkSession.stop";
/** One piece of a file the window adds to the session (its own folder only), and the removal of one it added. */
export const FORK_SESSION_FILE = "q.forkSession.file";
export const FORK_SESSION_REMOVE_FILE = "q.forkSession.removeFile";
/** Flushes the status that was produced while no turn was driving, and announces the current one. Makes no model call. */
export const FORK_SESSION_SYNC = "q.forkSession.sync";
/** The user added money to a session that used its budget (the window's "Add $1"). Makes no model call. */
export const FORK_SESSION_ADD_BUDGET = "q.forkSession.addBudget";
const PREFIX = "q.forkSession.";

/** True for the scene commands above (anything under the `q.forkSession.` prefix). */
export const isForkSessionCommand = (name: JsonValue | undefined): boolean =>
  isString(name) && name.startsWith(PREFIX);

/** Ids of turns started by a fork-session scene command, from the accepted commands in the log. */
export function forkSessionTurnIds(events: readonly AgentEvent[]): Set<string> {
  const ids = new Set<string>();
  for (const { payload: p } of events)
    if (
      p.type === "echoCommand" &&
      p.command.type === "custom" &&
      isForkSessionCommand(p.command.name)
    )
      ids.add(p.command.turnId);
  return ids;
}

/** The log without any event of a fork-session turn (its command echo, turn boundaries, relayed events and local records). The original log is untouched. */
export function withoutForkSessionTurns(
  events: readonly AgentEvent[],
): AgentEvent[] {
  const ids = forkSessionTurnIds(events);
  if (ids.size === 0) return [...events];
  return events.filter(({ payload: p }) => {
    if (p.type === "echoCommand")
      return !("turnId" in p.command && ids.has(p.command.turnId));
    return !("turnId" in p && isString(p.turnId) && ids.has(p.turnId));
  });
}
