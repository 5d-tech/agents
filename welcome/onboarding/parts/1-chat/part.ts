// Part 1, the chat: in Agency's own chat, before the scene shows. "Welcome
// to Agency!" and the Agency poster as a card, while the scene loads,
// hidden. Then part 2 shows the scene, with both already in its chat
// (OPENING), so the conversation carries on there.
//
// Agency shows each line as it comes, so the lines are paced here
// (PartIO.sleep), as the scene's chat paces its own (stage/chat/chat.js).

import type {
  ContentBlock,
  JsonObject,
  TurnOutputContext,
} from "@portal-protocol/core/v1";
import posterHtml from "../../cards/poster.html" with { type: "text" };
import type { Part } from "../../part.ts";

const HELLO = "Welcome to Agency!";

/** The card's height, as scripts/poster.ts draws it: short enough that the
 * line above it stays on screen on a phone. */
export const POSTER_HEIGHT = 360;

/** The poster as an HTML card (Portal.md, "HTML snippets"). */
const POSTER = {
  type: "html",
  html: String(posterHtml),
  title: "Agency",
  height: POSTER_HEIGHT,
} satisfies ContentBlock;

/** The messages said here, in order. A scene gets no events from before it
 * was installed, so part 2 hands these to it (`chat.carry`). */
export const OPENING: JsonObject[] = [
  { content: [{ type: "text", text: HELLO }] },
  { content: [POSTER] },
];

/** When each opening turn sent the card (epoch ms), so the scene can carry
 * the card's waves on from where they are (`chat.carry`). */
const cardSent = new WeakMap<TurnOutputContext, number>();

export const cardSentAt = (ctx: TurnOutputContext): number | undefined =>
  cardSent.get(ctx);

export const chat: Part = {
  id: "chat",
  title: "Part 1: the chat",
  where: "chat",
  async enter(io, handoff) {
    await io.sleep(500);
    io.send([{ say: HELLO }]);
    await io.sleep(1600);
    io.ctx.message().end([POSTER]);
    cardSent.set(io.ctx, Date.now());
    io.letSceneIn();
    await io.sleep(2400);
    return { handoff, done: true };
  },
};
