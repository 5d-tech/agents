// What they said to "What can I call you by the way?": the model reads it
// (a name, a question, or anything else) and writes a short reply, in one
// call: nothing for an ordinary name (the plain line), its own for a joke,
// so they see it understood. The name is what they gave, or none: it's never taken from anywhere
// else. Code keeps it safe to say (`cleanName`), and has a plain line for
// each case when the reply breaks the rules or the model is late.

import { isRecord, readString } from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";
import type { PartIO } from "./part.ts";
import { chatReply, QUICK_RULES } from "./quick-reply.ts";

/** The longest name used; a longer one is left out. */
const NAME_CHARS = 24;
const REPLY_WORDS = 12;

/** The lines said to a name, and when the model's own can't be. */
export const NAME_LINES = {
  /** To an ordinary name (and when the model's own line can't be), without
   * it: the next line says it. */
  named: "Nice to meet you!",
  /** Also the answer to the button that says they'd rather not. */
  unnamed: "All good!",
  question: "I'll get to that once I've shown you around",
  late: "Good to have you here!",
};

export const NAME_TASK = `You are Welcome, a warm, playful agent showing someone new around Agency. You just asked them "What can I call you by the way?". Their message is their answer. Read it, and write what you say back.

Answer with one JSON object and nothing else:
{"kind": "name" | "question" | "other", "name": "", "reply": ""}

- kind "name": they told you what to call them, in any way ("it's sam", "people call me J"), and it's fine to say back to them. Put only the name in "name", spelled as they spelled it, with a capital first letter if it has none. A nickname, a handle, or a playful made-up or fictional name (SpongeBob, Batman, Captain Awesome) is a name.
- kind "question": they asked you something instead.
- kind "other": anything else: they'd rather not say, it makes no sense, it's a sentence, or it isn't fit to say back: a real person known for violence or hate, a slur, or a crude or sexual word.

"reply" is what you say, one short sentence, at most 10 words:
- to an ordinary name, leave it empty: you'll say "Nice to meet you!".
- to a name that's clearly a joke, or famous, or from a story, play along in a few words, so they see you got it. Don't say the name: your next line does. Like "Bikini Bottom's finest, here at last!" for SpongeBob.
- to a question, say lightly that you'll get to it once you've shown them around.
- to a joke that isn't fit to say back, show with a dry, light touch that you got it, without repeating it, and say you'll skip the name for now. No lecture, no telling them off.
- to anything else, be easy about it, like "All good!". Never push for a name.
- Never call what you say a script, and don't say what you'll do next beyond skipping the name.

Rules for the reply:
${QUICK_RULES}`;

/** A name fit to say: letters, marks, digits and the punctuation names use,
 * on one line; undefined when nothing is left of it or it's too long. */
export function cleanName(raw: string | undefined): string | undefined {
  const name = (raw ?? "")
    .replace(/[^\p{L}\p{M}\p{N} .'’_-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /\p{L}/u.test(name) && name.length <= NAME_CHARS ? name : undefined;
}

/** Their answer, read: the name if they gave one, what to say, and whether
 * it was a question (to answer after the welcome). */
export type NameAnswer = { name?: string; reply: string; question: boolean };

/** Reads the model's answer (NAME_TASK), kept to the rules. */
export function readNameAnswer(text: string | undefined): NameAnswer {
  const json = text?.match(/\{[\s\S]*\}/)?.[0];
  let v: ReturnType<typeof parseJsonText> | undefined;
  try {
    v = json ? parseJsonText(json) : undefined;
  } catch {
    v = undefined;
  }
  if (!isRecord(v)) return { reply: NAME_LINES.late, question: false };
  const name = v.kind === "name" ? cleanName(readString(v.name)) : undefined;
  const own = chatReply(readString(v.reply), REPLY_WORDS);
  // To a name, its own line only when it plays along with one; an ordinary
  // name gets the plain line.
  // (Never with the name in it: the next line says it.)
  if (name) {
    const plays =
      own && !own.toLowerCase().includes(name.toLowerCase()) ? own : undefined;
    return { name, reply: plays ?? NAME_LINES.named, question: false };
  }
  if (v.kind === "question")
    return { reply: own ?? NAME_LINES.question, question: true };
  return { reply: own ?? NAME_LINES.unnamed, question: false };
}

/** Asks the model to read what they typed. */
export async function nameAnswer(
  io: Pick<PartIO, "ask">,
  text: string,
): Promise<NameAnswer> {
  return readNameAnswer(await io.ask(NAME_TASK, text, { timeoutMs: 6000 }));
}
