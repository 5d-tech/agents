// The recap: what the model reads, once, when the welcome is over. The tour
// runs in code and the scene, so the model never saw most of it: without
// this, asked about the beatmaker, it says it has no record of one. It gets
// the moments in order and what this person did in them, as a note before
// the first input it answers after the welcome (`inputNotes`, server.ts).
//
// A note is read back the same way when the session is rebuilt from the
// log, so it depends only on the events before the turn.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import type { AgentEvent } from "@portal-protocol/core/v1";
import { beatInstruments } from "./beat/part.ts";
import { progressFrom, recordFrom } from "./director.ts";
import type { Handoff } from "./handoff.ts";
import type { Part } from "./part.ts";
import { HOCKEY_OVER } from "./parts/2-scene/part.ts";

/** The recap for a turn: only for the first turn after the welcome ended. */
export function recapFor(
  history: readonly AgentEvent[],
  turnId: string,
  parts: readonly Part[],
  start: Handoff,
): string | undefined {
  const at = history.findIndex(
    (e) => e.payload.type === "turnStart" && e.payload.turnId === turnId,
  );
  const before = at < 0 ? history : history.slice(0, at);
  const ended = before.findLastIndex((e) => !!recordFrom(e));
  if (ended < 0) return undefined;
  const { part, handoff } = progressFrom(before, parts, start);
  if (part < parts.length) return undefined;
  // An earlier turn after the welcome had it already.
  if (before.slice(ended + 1).some((e) => e.payload.type === "turnStart"))
    return undefined;
  return recapText(handoff, hockeyFrom(before));
}

/** How air hockey went, from the scene's input. */
export type Hockey = { won: boolean; hits?: number };

function hockeyFrom(history: readonly AgentEvent[]): Hockey | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    const p = history[i]?.payload;
    if (p?.type !== "echoCommand") continue;
    const c = p.command;
    if (c.type !== "custom" || c.name !== HOCKEY_OVER || !isRecord(c.data))
      continue;
    const hits = readNumber(c.data.hits);
    return {
      won: readString(c.data.result) === "won",
      ...(hits !== undefined && { hits }),
    };
  }
  return undefined;
}

/** The recap's text. */
export function recapText(handoff: Handoff, hockey?: Hockey): string {
  const name = handoff.name
    ? `they asked you to call them ${JSON.stringify(handoff.name)}. Use it now and then, not in every reply.`
    : "they didn't give a name. Don't ask again.";
  const hits = hockey?.hits ? ` (they hit you ${hockey.hits} times)` : "";
  const game = hockey ? ` They ${hockey.won ? "won" : "lost"}${hits}.` : "";
  const place = handoff.place
    ? `they picked ${handoff.place}, and you showed what you found about it.`
    : "they could pick any place on it.";
  const instruments = beatInstruments(handoff);
  const beat = instruments.length
    ? ` Their beat used ${instruments.join(", ")}.`
    : "";
  return `The welcome tour has just ended. You took them through it, in this order:

1. You welcomed them to Agency, said you're an agent, and asked what you can call them: ${name}
2. The chat was a scene by then: its bubbles and its box to type in were yours. You felt boxed in; they tapped the chat boxes, which fell, then tapped a crack in the glass until it broke.
3. Through a wormhole to the other side, where you could move around: you welcomed them to a scene, where agents can express more freely.
4. Air hockey, with you as the puck.${game}
5. A globe: ${place}
6. A beatmaker: they pressed pads to make a beat, and Amplify built it up into a song, which played out.${beat}
7. A reel of agents: one that plans your trip, trains with you, plays with you, tells you stories, builds with you, designs with you, or cooks, teaches, paints, composes, argues, dreams.
8. The title drop: a wall of the kinds of agents on Agency, and Agency's name. Then this conversation opened.

Air hockey, the globe and the beatmaker can be played again: if they ask for one, open it with the \`play\` tool. The other moments were once only: you can't open them again. If they ask, say so plainly; you can still talk about what happened in them.`;
}
