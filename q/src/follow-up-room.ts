// Rebuilding a follow-up request (revision or continuation) when the extension does not fit: re-project the history into the room left
// after `extra`, then append `extra`. The projector budgets bare messages, but the wire also carries the tools, the compaction notice
// and the cache-marker wrappers (about 25 chars per user message), so the first attempt can land slightly over what the wire allows.
// The size check is the guard. When it fails, the overshoot is measured and the history is re-projected once into that much less room.
import type { ChatMessage } from "../vendor/axe-kit/model.ts";

export interface RoomOptions {
  extra: ChatMessage[];
  /** Characters the history may take for the first attempt (budget minus the extra and the fixed slack). */
  budget: number;
  /** Project the history into this many characters; may throw when it cannot. */
  project: (chars: number) => ChatMessage[];
  /** How many characters the whole wire request is over its limit (<= 0 when it fits). */
  overshoot: (candidate: ChatMessage[]) => number;
}

/** The rebuilt request, or undefined when it cannot be made to fit (the caller keeps the draft). */
export function rebuildWithRoom({
  extra,
  budget,
  project,
  overshoot,
}: RoomOptions): ChatMessage[] | undefined {
  const attempt = (chars: number): ChatMessage[] | undefined => {
    try {
      return [...project(chars), ...extra];
    } catch {
      return undefined;
    }
  };
  const first = attempt(budget);
  if (!first) return undefined;
  const over = overshoot(first);
  if (over <= 0) return first;
  const second = attempt(budget - over - 64);
  return second && overshoot(second) <= 0 ? second : undefined;
}
