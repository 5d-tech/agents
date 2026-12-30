// A user-confirmed context reset. Q proposes it with q.context({action:"reset",plan}); only the user's yes in the very next message applies it, at the
// start of that turn and with no model call: every earlier turn becomes covered by a pointer brief built here (plan file, latest checkpoint, audit
// log), committed as an ordinary chained `workingBrief` record (see `commitReset` in turn-memory.ts), so a restart rebuilds it. Original turns, their
// receipts and the audit log stay retrievable; nothing is deleted.

import type { JsonObject, TurnContext } from "@portal-protocol/core/v1";
import { promptIsFromUser, turnOrder } from "./fork.ts";
import { localRecords, recordLocal } from "./local-records.ts";
import { isNumber, isString } from "./runtime-value.ts";
import type { MemorySources, WorkingBrief } from "./turn-memory.ts";
import { object } from "./wire.ts";

export interface ResetInfo {
  plan: string;
  checkpoint: { name: string; revision: number };
  proposalTurn: string;
}
/** What the chat has that a reset can point at: current session file paths and the latest checkpoint, or none. */
export interface ResetTargets {
  files: string[];
  checkpoint?: { name: string; revision: number };
}

/** The user's reply that confirms a proposed reset. Counts only together with a proposal recorded in the very next turn before. */
export function confirmsReset(prompt: string): boolean {
  return /^(?:yes[,!]?\s+)?(?:reset(?:\s+(?:the\s+)?context)?|clear(?:\s+(?:the\s+)?context)?|y|yes|ok(?:ay)?|go ahead|do it)[.!]?$/i.test(
    prompt.trim(),
  );
}
const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

/** The deterministic brief after a reset: the previous constraints (never dropped, with their evidence), where to resume, and one archive label
 * per covered turn. Everything else the earlier notes held is in the original turns and the plan or checkpoint. */
export function resetBrief(
  previous: WorkingBrief | null,
  covered: MemorySources["turns"],
  info: ResetInfo,
): WorkingBrief {
  const anchor = [`turn:${info.proposalTurn}`];
  const plan = clip(info.plan, 160),
    name = clip(info.checkpoint.name, 120);
  const constraints = previous?.constraints ?? [];
  const nextActions = [
    `Read the plan file ${plan} with files.read, then load checkpoint ${name} (revision ${info.checkpoint.revision}) with tasks.load, before acting.`,
    `Earlier turns are archived, not deleted: results.search or results.read({id:"turn:<id>"}) for details; the audit log of operations is results.read({id:"safety:operations"}).`,
  ];
  return {
    objective: `Continue from the plan file ${plan} and checkpoint ${name}: the user cleared earlier context.`,
    constraints,
    decisions: [],
    openIssues: [],
    nextActions,
    evidence: [
      { field: "objective", index: 0, refs: anchor, status: "current" },
      ...(previous?.evidence ?? []).filter((e) => e.field === "constraints"),
      ...nextActions.map((_, index) => ({
        field: "nextActions",
        index,
        refs: anchor,
        status: "current" as const,
      })),
    ],
    archives: covered.map((t, index) => ({
      id: t.id,
      label: `Before the context reset, turn ${index + 1} of ${covered.length}`,
      terms: [],
    })),
  };
}

/** The proposal the user's current message answers, or undefined: recorded in the turn right before, from a real user prompt that says yes. */
export function confirmedReset(
  ctx: Pick<TurnContext, "history" | "turnId" | "prompt">,
): ResetInfo | undefined {
  const order = turnOrder(ctx.history),
    at = order.lastIndexOf(ctx.turnId);
  const previous = at > 0 ? order[at - 1] : undefined;
  if (previous === undefined || !promptIsFromUser(ctx.history, ctx.turnId))
    return undefined;
  if (
    !confirmsReset(
      ctx.prompt
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n"),
    )
  )
    return undefined;
  const proposal = localRecords(ctx.history).findLast(
    (r) => r.kind === "contextResetProposal",
  );
  if (!proposal || proposal.turn !== previous || !isString(proposal.plan))
    return undefined;
  const cp = proposal.checkpoint;
  if (!object(cp) || !isString(cp.name) || !isNumber(cp.revision))
    return undefined;
  return {
    plan: proposal.plan,
    checkpoint: { name: cp.name, revision: cp.revision },
    proposalTurn: previous,
  };
}

/** q.context({action:"reset", plan}): validates the pointer targets and records the proposal. Applies nothing. */
export function proposeReset(
  ctx: Pick<TurnContext, "toolCall" | "turnId">,
  targets: ResetTargets,
  args: JsonObject,
): JsonObject {
  if (args.action !== "reset" && args.action !== undefined)
    throw Error(
      'q.context takes {action:"reset", plan: "<session file path>"}',
    );
  const plan = args.plan;
  if (!isString(plan) || !plan.trim())
    throw Error(
      `A reset needs {plan: "<session file path>"}: the file Q works from afterwards. Session files: ${targets.files.slice(0, 8).join(", ") || "none"}. Write the plan with files.write first.`,
    );
  if (!targets.files.includes(plan))
    throw Error(
      `No session file named ${JSON.stringify(clip(plan, 120))}. Session files: ${targets.files.slice(0, 8).join(", ") || "none"}. Write the plan with files.write first.`,
    );
  if (!targets.checkpoint)
    throw Error(
      "Save a checkpoint with tasks.save first (objective, completed, pending, decisions): it is what survives the reset next to the plan file. Nothing was proposed.",
    );
  recordLocal(ctx, "context reset proposal", {
    kind: "contextResetProposal",
    turn: ctx.turnId,
    plan,
    checkpoint: targets.checkpoint,
  });
  return {
    status: "proposed",
    plan,
    checkpoint: targets.checkpoint,
    message:
      "Nothing changed yet. Tell the user what a reset does: every earlier turn is replaced in Q's context by a short pointer to the plan file, the latest checkpoint and the audit log (their constraints stay); nothing is deleted and earlier turns stay retrievable. Ask them to reply “reset context” (or “yes”), and end the turn. Their reply applies it at the start of their next message, with no model call.",
  };
}
