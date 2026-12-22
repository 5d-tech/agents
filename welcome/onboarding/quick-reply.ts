// A quick reply from the model, held to the rules: an answer to what they
// said, and nothing that holds the conversation up. The scene part asks for
// one at its two questions (what to call them, name.ts, and whether they
// feel boxed in too), and then moves on with its own lines.
//
// The prompt asks for it; this makes sure of it:
//   - no question: any sentence that asks something is cut out;
//   - short: past `maxWords`, or left empty, it's dropped, and the part says
//     its own plain line instead.

/** The rules every quick reply follows, for the prompt. */
export const QUICK_RULES = [
  "Reply to what they said, and only that. Match how they said it: casual if they were casual, short if they were short.",
  "Never ask a question. No question marks at all.",
  "Don't comment on the conversation, the timing, or what happens next, and don't introduce yourself.",
  "No emoji, no exclamation pile-ups, no quotes around it.",
]
  .map((r) => `- ${r}`)
  .join("\n");

/** The model's line, kept to the rules, or undefined (the part's own line
 * then). */
export function quickReply(
  line: string | undefined,
  maxWords: number,
): string | undefined {
  if (!line) return undefined;
  // its sentences, without any that ask something
  const kept = (line.trim().match(/[^.!?…]+[.!?…]*/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => s && !s.includes("?"))
    .join(" ")
    .trim();
  if (!kept || kept.includes("?")) return undefined;
  const words = kept.split(/\s+/).length;
  return words <= maxWords ? kept : undefined;
}

/** A quick reply for a chat bubble: with no full stop at its end, as the
 * chat's own lines (! ? and ... stay). */
export const chatReply = (
  line: string | undefined,
  maxWords: number,
): string | undefined => quickReply(line, maxWords)?.replace(/(?<!\.)\.$/, "");
