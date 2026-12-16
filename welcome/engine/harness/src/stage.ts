// The scene: Bob's one scene, and the one way outcomes reach the person.
//
// The scene is installed in the opening turn, with no model call. After
// that, every change is a `stage` custom event carrying `{ ops }`, and Bob's
// lines are ordinary chat messages, which the scene mirrors. Nothing about
// the stage is stored: what's on it is rebuilt from the log at the start of
// each turn (creation.ts `creationsFromHistory`), plus the ops this turn has
// sent so far, which the log has only once the turn is over.

import type { JsonObject, TurnOutputContext } from "@portal-protocol/core/v1";
import type { Op } from "./creation.ts";

/** The custom event name every scene update uses. */
export const STAGE_EVENT = "stage";

/** One step of an outcome: a line in chat, or ops for the scene. In order. */
export type Step = { say: string } | { ops: Op[] };

/** What one input or tool call does: its steps, sent in order. */
export type Outcome = Step[];

/** Under the protocol's 64 KiB per custom event, with room for the envelope. */
const MAX_EVENT_BYTES = 60_000;

/** A line as said, to compare: lower case, the words only. */
const words = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Whether `line` would repeat `before`, the line just said: the same
 * words, or words `before` already said in full (a model's line that ran on
 * into the scripted one after it). */
export function repeats(before: string | undefined, line: string): boolean {
  if (!before) return false;
  const a = words(before),
    b = words(line);
  return !!b && (a === b || (b.length >= 12 && a.includes(b)));
}

/** The text of the last line the agent said in a log, if any. */
function lastSaid(ctx: TurnOutputContext): string | undefined {
  for (let i = ctx.history.length - 1; i >= 0; i--) {
    const p = ctx.history[i]?.payload;
    if (p?.type !== "messageEnd") continue;
    const text = p.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("");
    if (text.trim()) return text;
  }
  return undefined;
}

/** Sends outcomes, and keeps the ops each session's turn has sent. Never
 * says the same line twice in a row (`repeats`). */
export class Stage {
  /** The ops each session has sent in its current turn. */
  private current = new Map<string, { turnId: string; sent: JsonObject[] }>();
  /** The last line each session said. */
  private said = new Map<string, string>();

  /** This session's entry for this turn. */
  private held(ctx: TurnOutputContext) {
    const held = this.current.get(ctx.sessionId);
    if (held && held.turnId === ctx.turnId) return held;
    const fresh = { turnId: ctx.turnId, sent: [] };
    this.current.set(ctx.sessionId, fresh);
    return fresh;
  }

  /** Every op this turn has sent the scene so far, in order. */
  sentOps(ctx: TurnOutputContext): readonly JsonObject[] {
    return this.held(ctx).sent;
  }

  /** Sends an outcome's steps in order: ops to the scene, lines to chat.
   * Ops are dropped when there's no scene. */
  send(
    ctx: TurnOutputContext,
    sceneId: string | undefined,
    outcome: Outcome,
  ): void {
    for (const step of outcome) {
      if ("say" in step) {
        const before = this.said.get(ctx.sessionId) ?? lastSaid(ctx);
        if (repeats(before, step.say)) continue;
        this.said.set(ctx.sessionId, step.say);
        const message = ctx.message();
        message.text(step.say);
        message.end();
        continue;
      }
      if (!sceneId || !step.ops.length) continue;
      const data: JsonObject = { ops: step.ops };
      const bytes = Buffer.byteLength(JSON.stringify(data), "utf8");
      if (bytes > MAX_EVENT_BYTES)
        throw new Error(`a scene update of ${bytes} bytes is over the limit`);
      ctx.custom(sceneId, STAGE_EVENT, data);
      this.held(ctx).sent.push(...step.ops);
    }
  }
}
