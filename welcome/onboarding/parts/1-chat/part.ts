// Part 1, the chat: in Agency's own chat, before any scene (the beats Hello
// and Welcome). "Hey yo!", "How's it going?"; the model reacts
// to what they say; then it says it's an agent and what it's for, with the
// Agency poster as a card. Then the director installs the scene (part 2).
//
// Agency shows each line as it comes, so the lines are paced here
// (PartIO.sleep), as long as a line takes to type and to read.

import type { ContentBlock } from "@portal-protocol/core/v1";
import posterHtml from "../../cards/poster.html" with { type: "text" };
import type { Handoff } from "../../handoff.ts";
import type { Part, PartIO } from "../../part.ts";
import { QUICK_RULES, quickReply } from "../../quick-reply.ts";

/** How long a line takes to type and to read, in ms. */
const typing = (text: string) => Math.min(2200, 650 + text.length * 18);
const reading = (text: string) => 500 + text.length * 32;

/** Says lines one after another in Agency's chat, paced. */
async function sayPaced(io: PartIO, lines: readonly string[]): Promise<void> {
  for (const text of lines) {
    await io.sleep(typing(text));
    io.send([{ say: text }]);
    await io.sleep(reading(text));
  }
}

/** The poster as an HTML card (Portal.md, "HTML snippets"). */
const POSTER: ContentBlock = {
  type: "html",
  html: String(posterHtml),
  title: "Agency",
  height: 500,
};

const ABOUT = [
  "I'm an agent by the way.",
  "An agent is a purpose-built artificial intelligence.",
  "My purpose is to introduce **Agency**",
];

/** What the model writes back to their answer to "How's it going?": a
 * quick reply, then the part goes on with its own lines. */
const REACT = `You just said "Hey yo!" and "How's it going?" to someone new. This is their reply. Write a quick reply to it, at most 6 words. Then you'll move on, so this is only the reply.

Rules:
${QUICK_RULES}
- If they asked how you are, say you're good, in a word or two, and nothing more.`;
const REACT_WORDS = 6;

/** The line if the model fails, is late, or breaks the rules. */
const FALLBACK = "Gotcha!";

export const chat: Part = {
  id: "chat",
  title: "Part 1: the chat",
  where: "chat",
  takesPrompt: (beat) => beat === "how",
  async enter(io, handoff) {
    await sayPaced(io, ["Hey yo!", "How's it going?"]);
    return { handoff, done: false, beat: "how" };
  },
  async prompt(io, text, handoff: Handoff) {
    const reaction =
      quickReply(
        await io.line(REACT, text, { timeoutMs: 6000 }),
        REACT_WORDS,
      ) ?? FALLBACK;
    await sayPaced(io, [reaction, ...ABOUT]);
    // The card, as its own message, after a beat.
    await io.sleep(1700);
    const card = io.ctx.message();
    card.end([POSTER]);
    await io.sleep(4500);
    return { handoff, done: true };
  },
};
