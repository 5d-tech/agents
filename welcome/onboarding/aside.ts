// Asides: what Welcome does when the person types while the welcome plays
// and no beat is waiting for words. The welcome never stops for it. The
// first time, the blob steps out of what it was doing and answers
// (`firstAside`, one quick model call): to a question, that it'll answer
// once it has shown them around; to anything else (a "Wow!", a comment,
// something that makes no sense), a reply of its own, and that they're
// moving on. Then it goes back. After that, only a small note shows above
// the composer, and no model is asked. What wasn't answered is kept in the
// handoff (`typed`), and the model answers it once the welcome is over
// (`heldQuestionsText`).

import type { Handoff } from "./handoff.ts";
import type { PartIO } from "./part.ts";
import { quickReply } from "./quick-reply.ts";

/** How an aside shows at a beat:
 *   chat   a message: Agency's own chat, or the scene's chat before the
 *          break. Said once; after that, in Agency's own chat nothing
 *          shows, and in the scene the note does
 *   stage  the blob steps out and says it (the `aside` op), the moment
 *          paused; after that, the note (the `aside.note` op)
 *   note   only the note, even the first time: a moment too tightly timed
 *          to pause */
export type AsideKind = "chat" | "stage" | "note";

/** The lines. */
export const ASIDE = {
  first: "Questions will be answered after I've shown you around for a sec.",
  note: "Questions or comments will be answered shortly.",
};

/** How many typed lines are kept, and how long each one may be. */
export const TYPED_KEPT = 12;
export const TYPED_CHARS = 500;

/** The handoff with what they typed kept, to answer after the welcome. */
export function withTyped(handoff: Handoff, text: string): Handoff {
  const typed = text.trim().slice(0, TYPED_CHARS);
  if (!typed) return handoff;
  return {
    ...handoff,
    typed: [...(handoff.typed ?? []), typed].slice(-TYPED_KEPT),
  };
}

/** The handoff with one more aside and, unless it was answered already
 * (`keep` false), what they typed kept. */
export function withAside(
  handoff: Handoff,
  text: string,
  keep = true,
): Handoff {
  const kept = keep ? withTyped(handoff, text) : handoff;
  return { ...kept, asides: (handoff.asides ?? 0) + 1 };
}

/** The scene input that says the first aside's reply wasn't shown: it
 * came while the reel played, which never pauses, so the note showed
 * instead (aside/aside.js). Its data is `{ typed: string }`, what they
 * typed. The reply isn't used up, and what they typed is kept. */
export const ASIDE_UNUSED = "part.aside.unused";

/** The handoff after a first aside that wasn't shown: one aside fewer,
 * and what they typed kept to answer after the welcome. */
export function unusedAside(handoff: Handoff, text: string): Handoff {
  // A question was kept already; a reaction wasn't.
  const kept = handoff.typed?.at(-1) === text.trim().slice(0, TYPED_CHARS);
  // withAside counts one more; this one, and the one not shown, come off.
  const { asides, ...rest } = withAside(handoff, text, !kept);
  const left = (asides ?? 0) - 2;
  return left > 0 ? { ...rest, asides: left } : rest;
}

/** The scene input that asks the model to answer what was typed during
 * the welcome, once the conversation after it is open. Its data is
 * `{ typed: string[] }`. */
export const HELD_INPUT = "welcome.held";

/** What the model reads for `HELD_INPUT`: the welcome is over, what they
 * typed while it played, and how to answer it. */
export function heldQuestionsText(typed: readonly string[]): string {
  const list = typed.map((t) => `- ${JSON.stringify(t)}`).join("\n");
  return `The welcome tour is over, and the conversation is open. While the tour played, the person typed these, and you told them you'd answer after the tour:

${list}

Reply to them now, as one short message, in your own voice. Answer what is a real question. Where something they typed makes no sense, or you can't tell what they meant, say lightly that you're not really sure how to answer that. Leave out anything that was only a reaction or noise; you don't need to mention every line. Don't quote gibberish back to them. Don't apologise for the wait, and don't describe the tour again.`;
}

/** The first aside's model call: what it asks, the longest reply kept, and
 * how long it may take before the plain line is said instead. */
export const FIRST = {
  task: `You're showing them around Agency: a welcome tour is playing right now, and you're in the middle of it. They just typed this.

If it asks something, or asks you for something (a question or a request, with or without a question mark), reply with exactly the word QUESTION and nothing else. It'll be answered after the tour.

Otherwise (a reaction, a comment, or something that makes no sense), write what you say back, out loud, in two short sentences, at most 14 words in all. First, your reply to what they said: to a reaction, react to it; to a comment, answer it; to something that makes no sense, say lightly that you're not sure what they mean. Then, that you're moving on with the tour.

Rules:
- Start with your reply to what they said, not with moving on. Match how they said it: casual if they were casual, short if they were short.
- Never ask a question, not even one like "Right?". No question marks at all. Don't start with "Right".
- Don't introduce yourself, and don't describe what's coming.
- No emoji, no exclamation pile-ups, no quotes around it.`,
  words: 18,
  timeoutMs: 3000,
};

/** A reply with its little asking sentences ("Right?", "I know, right?"),
 * which models put first however they're told, made exclamations: they
 * react, they don't ask. A longer question is left, and dropped after. */
export function exclaimed(reply: string | undefined): string | undefined {
  return reply?.replace(/(^|[.!?…]\s+)([^.!?…]+)\?[?!]*/g, (all, lead, s) =>
    s.trim().split(/\s+/).length <= 4 ? `${lead}${s}!` : all,
  );
}

/** The first aside: the line the blob says, and whether what they typed is
 * kept to answer after the welcome. A question (or a model that fails, is
 * late or breaks the rules) gets the plain line, and is kept; anything else
 * gets the model's reply, and is answered. */
export async function firstAside(
  io: Pick<PartIO, "line">,
  text: string,
): Promise<{ line: string; keep: boolean }> {
  const reply = await io.line(FIRST.task, text, {
    timeoutMs: FIRST.timeoutMs,
  });
  // The word in capitals anywhere means a question, even with more said.
  const line = /\bQUESTION\b/.test(reply ?? "")
    ? undefined
    : quickReply(exclaimed(reply), FIRST.words);
  return line ? { line, keep: false } : { line: ASIDE.first, keep: true };
}
