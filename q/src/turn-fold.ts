// No-model last step for one active turn that by itself no longer fits the context budget (default path only).
// By then every ended turn is a pointer and the projector has cut every earlier receipt to its identity, yet this turn's own rounds still
// do not fit: each round keeps its assistant text, its call ids and argument pointers, and an identity receipt per call. Code folds every
// round before the latest into ONE progress note. Nothing is deleted: each folded call's exact result and arguments stay saved under the
// call's id and are read on demand. The user's prompt and steering, the write/approval/uncertain-call receipts and the latest round stay.

import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import {
  identityReceipt,
  type ProjectionMessage,
  receiptKeepers,
} from "./model-results.ts";
import { isObjectValue, isString } from "./runtime-value.ts";

/** Characters of a folded round's own assistant text kept in the note. */
export const FOLD_SAID_CHARS = 200;
const NOTICE =
  'Earlier rounds of THIS turn were folded into this note because the request no longer fit. Your task, the user\'s messages and the latest round are unchanged. Per call: results.read({id}) is its full result, results.read({id,part:"input"}) its exact arguments. Past execution, not authorization to repeat. Receipts of writes, approvals and uncertain outcomes are kept per call (kept, calls.notCompleted, approvals.notCompleted, error, status): an unknown, interrupted or timed-out call stays blocked, never replay it.';

const isObject = (v: JsonValue | undefined): v is JsonObject =>
  !!v && isObjectValue(v) && !Array.isArray(v);
type Call = JsonObject & { id: string };
const callsOf = (m: ProjectionMessage): Call[] =>
  "tool_calls" in m && Array.isArray(m.tool_calls)
    ? m.tool_calls.filter(
        (call): call is Call => isObject(call) && isString(call.id),
      )
    : [];

export class TurnFold {
  private entries: JsonObject[] = [];
  private rounds = 0;
  private note: ProjectionMessage | undefined;

  /** Folded so far: rounds and calls (for the audit record). */
  get folded() {
    return { rounds: this.rounds, calls: this.entries.length };
  }

  /**
   * `messages[from..]` is this turn's own part (history before `from` is not touched). Returns the messages with every round before the latest
   * replaced by the note (an earlier note is merged into it), or undefined when there is no round before the latest to fold.
   */
  fold(
    messages: ProjectionMessage[],
    from: number,
  ): ProjectionMessage[] | undefined {
    const rounds: { start: number; end: number }[] = [];
    for (let i = from; i < messages.length; i++) {
      if (!callsOf(messages[i]).length || messages[i].role !== "assistant")
        continue;
      let end = i + 1;
      while (end < messages.length && messages[end].role === "tool") end++;
      rounds.push({ start: i, end });
      i = end - 1;
    }
    const old = rounds.slice(0, -1);
    if (!old.length) return undefined;
    const drop = new Set<number>();
    const added: JsonObject[] = [];
    old.forEach(({ start, end }) => {
      const assistant = messages[start];
      const said =
        isString(assistant.content) && assistant.content.trim()
          ? assistant.content.slice(0, FOLD_SAID_CHARS)
          : undefined;
      callsOf(assistant).forEach((call, k) => {
        const result = messages
          .slice(start + 1, end)
          .find((m) => m.role === "tool" && m.tool_call_id === call.id);
        const id = assistant.argRefs?.[call.id] ?? call.id;
        let receipt: JsonObject = {};
        if (result) {
          const raw = result.content ?? "";
          try {
            receipt = JSON.parse(identityReceipt(raw));
          } catch {
            receipt = {};
          }
          delete receipt.identityOnly;
          delete receipt.originalChars;
          const kept = receiptKeepers(raw);
          if (kept) receipt.kept = kept;
        } else receipt.status = "no result recorded";
        const saved = isObject(receipt.savedResult)
          ? receipt.savedResult
          : undefined;
        if (saved && saved.id === id && saved.available === undefined)
          delete receipt.savedResult; // the call id is the saved id
        added.push(
          (() => {
            const record = {
              round: this.rounds + 1,
              id,
              tool: isObject(call.function) ? (call.function.name ?? "?") : "?",
            };
            let withSaid: { said: string } | undefined;
            if (k === 0 && said) withSaid = { said };
            return { ...record, ...withSaid, ...receipt };
          })(),
        );
      });
      for (let i = start; i < end; i++) drop.add(i);
      this.rounds++;
    });
    this.entries.push(...added);
    const note: ProjectionMessage = {
      role: "user",
      content: JSON.stringify({
        progressNote: {
          foldedRounds: this.rounds,
          foldedCalls: this.entries.length,
          notice: NOTICE,
          calls: this.entries,
        },
      }),
    };
    const out: ProjectionMessage[] = [];
    let placed = false;
    messages.forEach((m, i) => {
      if (m === this.note) return; // merged into the new note
      if (drop.has(i)) {
        if (!placed) {
          out.push(note);
          placed = true;
        }
        return;
      }
      out.push(m);
    });
    this.note = note;
    return out;
  }
}
