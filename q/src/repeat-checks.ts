// Learn only from fixed, code-owned checks. No raw errors, instructions, arguments or evidence bodies are retained.

import type { AgentEvent, TurnContext } from "@portal-protocol/core/v1";
import { LOCAL_TITLE, recordLocal } from "./local-records.ts";
import { isString } from "./runtime-value.ts";
import { object } from "./wire.ts";

const CHECKS = {
  ["fork_test_prompt_shape"]:
    "For q.fork test prompts (including review.test.prompts), send objects with nonempty text and expect fields (1–50 objects, text ≤2,000 chars, expect ≤1,000), not plain strings. Existing cost, deadline and approval checks still apply.",
  result_read_budget:
    "For large saved results, project fields or rows first with results.select rather than paging the full result with results.read/data/json. Do not reread results already summarized.",
} as const;
export type RepeatCheck = keyof typeof CHECKS;

/** Only host validators create these errors. Text from code, sources, and tool results cannot become observations. */
export class VerifiedCheckFailure extends Error {
  constructor(
    readonly check: RepeatCheck,
    message: string,
  ) {
    super(message);
  }
}

const RECORD = "verified check";
const WINDOW_EVENTS = 2048;
const WINDOW_USER_TURNS = 12;

function userTurn(event: AgentEvent): string | undefined {
  const p = event.payload;
  if (
    p.type === "echoCommand" &&
    p.command.type === "prompt" &&
    (!event.sender || event.sender.kind === "user")
  )
    return p.command.turnId;
}

function observed(ctx: Pick<TurnContext, "history" | "sessionId" | "turnId">) {
  const recent = ctx.history
    .slice(-WINDOW_EVENTS)
    .filter((e) => e.sessionId === ctx.sessionId && e.sequence !== undefined);
  const turns = new Set<string>();
  for (
    let i = recent.length - 1;
    i >= 0 && turns.size < WINDOW_USER_TURNS;
    i--
  ) {
    const turn = userTurn(recent[i]);
    if (turn && turn !== ctx.turnId) turns.add(turn);
  }
  const open = new Map<string, string>();
  const checks = new Map<RepeatCheck, Set<string>>();
  const recordedHere = new Set<RepeatCheck>();
  let authenticatedCurrentTurn = false;
  for (const event of recent) {
    if (userTurn(event) === ctx.turnId) authenticatedCurrentTurn = true;
    if (event.sender?.kind !== "agent") continue;
    const p = event.payload;
    if (p.type !== "toolCall" || !p.turnId || p.toolName !== RECORD) continue;
    if (p.status === "pending" && p.title === LOCAL_TITLE + RECORD)
      open.set(p.toolCallId, p.turnId);
    if (p.status !== "completed" || open.get(p.toolCallId) !== p.turnId)
      continue;
    open.delete(p.toolCallId);
    const data = p.output?.qLocal;
    if (
      !object(data) ||
      data.kind !== "repeatCheck" ||
      data.version !== 1 ||
      !isString(data.check) ||
      !Object.hasOwn(CHECKS, data.check)
    )
      continue;
    // SAFETY: The own-key check above restricts check to a key in CHECKS.
    const check = data.check as RepeatCheck;
    if (p.turnId === ctx.turnId) recordedHere.add(check);
    if (!turns.has(p.turnId)) continue;
    const seen = checks.get(check) ?? new Set<string>();
    seen.add(p.turnId);
    checks.set(check, seen);
  }
  return { checks, authenticatedCurrentTurn, recordedHere };
}

export function repeatChecks(
  ctx: Pick<
    TurnContext,
    "history" | "sessionId" | "turnId" | "signal" | "toolCall"
  >,
) {
  const { checks, authenticatedCurrentTurn, recordedHere } = observed(ctx);
  // SAFETY: Object.keys enumerates only own keys of the static CHECKS object.
  const available = Object.keys(CHECKS) as RepeatCheck[];
  const hints = authenticatedCurrentTurn
    ? available
        .filter((c) => (checks.get(c)?.size ?? 0) >= 2)
        .map((c) => CHECKS[c])
    : [];
  return {
    // Never restyle the user's task or authorize any action. This is a short runtime advisory, not stored prompt prose.
    advisory: hints.length
      ? "Q runtime checks saw repeated setup errors in this chat. Use these checks only if the matching action is needed:\n" +
        hints.join("\n")
      : undefined,
    observe(failure: VerifiedCheckFailure) {
      if (
        !authenticatedCurrentTurn ||
        ctx.signal.aborted ||
        recordedHere.has(failure.check)
      )
        return;
      recordedHere.add(failure.check);
      // An interrupted audit write must neither alter the real failure nor cause a retry.
      try {
        recordLocal(ctx, RECORD, {
          kind: "repeatCheck",
          version: 1,
          check: failure.check,
        });
      } catch {}
    },
  };
}
