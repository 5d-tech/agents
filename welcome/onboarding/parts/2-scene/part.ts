// Part 2, the scene: one installation for everything after the chat (from
// "Scene" to the title drop). Code runs it; the model only reads and
// answers what they type at the two questions (what to call them, and "Don't
// you think so?"), and what's typed off script.
//
// The scene plays each moment at frame time and tells the agent only what
// the person decided (`part.*` inputs). The agent owns every word: lines in
// the chat go as messages, and lines locked to the choreography (the
// arrival, the reel, the finale) go in the ops that play them.
//
//   beat      waits for              then
//   loading   part.opened            the chat takes Welcome's look; what it
//                                    is, and "What can I call you by the way?"
//   name      part.name, or typing   a reply, and boxed in: "Don't you think so?"
//   boxed     part.boxed, or typing  a reply, "tap on any of the chat boxes"
//   tap       part.fallen            the crack, and its lines ("Huh...",
//                                    "Go ahead and tap it": CRACK.ask)
//   crack     part.broken            the wormhole, the arrival, air hockey
//   hockey    part.hockey            the globe
//   place     part.place             their place's panel (pushes.ts)
//   continue  part.continue          the beatmaker
//   beat      part.beat.*            the blob's world again, the reel, the finale
//   finale    part.talk              the room to talk in is open; done (and,
//                                    if they typed during the welcome, the
//                                    model answers it: aside.ts)
//
// What they type at any other beat gets an aside (aside.ts; `asideAt`
// says how it shows). The scene's chat shows what they type only while a
// beat waits for it (the `listen` op). At the two questions Agency's own
// message box glows, to type in, with answers to pick just over it
// (`reply.ask`).

import { readString } from "@5d-tech/agent-core";
import type { JsonObject } from "@portal-protocol/core/v1";
import { type AsideKind, HELD_INPUT, withTyped } from "../../aside.ts";
import { BEAT_DONE, beatInput, keepRows } from "../../beat/part.ts";
import type { Handoff } from "../../handoff.ts";
import { type NameAnswer, nameAnswer } from "../../name.ts";
import type { Outcome, Part, PartIO, PartStep } from "../../part.ts";
import { chatReply } from "../../quick-reply.ts";
import { cardSentAt, OPENING } from "../1-chat/part.ts";
import {
  ARRIVAL,
  type Ask,
  BOXED_ASK,
  boxed,
  CRACK,
  finale,
  HELLO,
  NAME_ASK,
  NO_BOUNDS,
  REEL,
  ROOMY,
  TALK,
} from "./lines.ts";
import {
  afterHockey,
  beatOpen,
  globeOpen,
  hockeyOpen,
  leaveBeat,
  leaveGlobe,
  pickPlace,
} from "./pushes.ts";

/** The inputs the scene sends. */
export const OPENED = "part.opened";
export const NAME = "part.name";
export const BOXED = "part.boxed";
export const FALLEN = "part.fallen";
export const BROKEN = "part.broken";
export const HOCKEY_OVER = "part.hockey";
export const PLACE_ANSWER = "part.place";
export const CONTINUE = "part.continue";
export const TALK_OPEN = "part.talk";

/** Where a test agent can start: each is a beat, played from its start. */
export const STARTS = [
  "hello",
  "arrive",
  "hockey",
  "globe",
  "beat",
  "reel",
  "finale",
] as const;
export type Start = (typeof STARTS)[number];

const step = (handoff: Handoff, beat: string): PartStep => ({
  handoff,
  done: false,
  beat,
});

/** Lines in the scene's own chat, the last a question, then its
 * suggested answers, and Agency's message box glows. */
const question = (
  lines: readonly string[],
  input: string,
  { choices }: Ask,
): Outcome => [
  ...lines.map((say) => ({ say })),
  {
    ops: [
      { op: "listen", on: true },
      {
        op: "reply.ask",
        input,
        choices: choices.map(({ id, label }) => ({ id, label })),
      },
    ],
  },
];

/** The scene's own chat carries on: it takes Welcome's look, says what it
 * is, and asks what to call them. */
const BEGIN: Outcome = [
  { ops: [{ op: "chat.dress" }] },
  ...question(HELLO, NAME, NAME_ASK),
];

/** The answer is in: the suggestions and the glow go, and the scene's chat stops listening. */
const ANSWERED: Outcome = [
  { ops: [{ op: "listen", on: false }, { op: "reply.close" }] },
];

/** The reply to the answer an input picked. */
function pickedReply(data: JsonObject, ask: Ask): string | undefined {
  const id = readString(data.choice);
  return ask.choices.find((c) => c.id === id)?.reply;
}

/** After what to call them: the reply, then boxed in. */
function named(
  io: PartIO,
  { name, reply, question: asked }: NameAnswer,
  handoff: Handoff,
  typed = "",
): PartStep {
  io.send([{ say: reply }, ...question(boxed(name), BOXED, BOXED_ASK)]);
  // A question is answered after the welcome.
  const next = asked ? withTyped(handoff, typed) : handoff;
  return step(name ? { ...next, name } : next, "boxed");
}

/** After "Don't you think so?": the reply, then the ask to tap. */
function roomAsked(io: PartIO, reply: string, handoff: Handoff): PartStep {
  io.send([
    { say: reply },
    ...ROOM_ASK.map((say) => ({ say })),
    { ops: [{ op: "break.arm" }] },
  ]);
  return step(handoff, "tap");
}

/** What they typed at one of the two questions: the model reads it. */
async function typedAt(
  io: PartIO,
  beat: string,
  text: string,
  handoff: Handoff,
): Promise<PartStep> {
  io.send(ANSWERED);
  if (beat === "name")
    return named(io, await nameAnswer(io, text), handoff, text);
  const reply = chatReply(
    await io.line(ROOMY.task, text, { timeoutMs: 6000 }),
    ROOMY.words,
  );
  return roomAsked(io, reply ?? ROOMY.fallback, handoff);
}

/** How an aside shows at each beat (aside.ts): in the scene's chat until
 * it breaks; only the note while the glass cracks and from the reel to the
 * title drop, which are too tightly timed to pause; otherwise the blob steps out. */
function asideAt(beat: string | undefined): AsideKind {
  switch (beat) {
    case "loading":
    case "tap":
      return "chat";
    case "crack":
    case "finale":
      return "note";
    default:
      return "stage";
  }
}

/** Arrival on the other side, then air hockey. */
const through = (): Outcome => [
  { ops: [{ op: "arrive", lines: ARRIVAL }] },
  ...hockeyOpen(),
];

/** The reel, and the title drop after it. */
const reel = (name?: string): Outcome => [
  { ops: [{ op: "reel", ...REEL }] },
  ...titleDrop(name),
];

/** The finale: the wall, the categories, the logo, the blob's welcome;
 * then the room to talk in. */
const titleDrop = (name?: string): Outcome => [
  { ops: [{ op: "finale", ...finale(name) }] },
  { ops: [{ op: "talk", ...TALK }] },
];

/** Sets the stage straight to a later beat (a test agent's start): the
 * world open, and the blob where that beat expects it. */
function jumpTo(start: Start, name?: string): Outcome {
  if (start === "hello") return BEGIN;
  if (start === "arrive") return through();
  const world: Outcome = [
    { ops: [{ op: "arrive", lines: ARRIVAL, skip: true }] },
  ];
  switch (start) {
    case "hockey":
      return [...world, ...hockeyOpen()];
    case "globe":
      return [...world, ...globeOpen()];
    case "beat":
      return [...world, ...afterGlobe()];
    case "reel":
      return [...world, { say: NO_BOUNDS }, ...reel(name)];
    case "finale":
      return [...world, ...titleDrop(name)];
  }
}

/** The beat a jump waits at once it's played. */
const BEAT_AFTER = {
  hello: "name",
  arrive: "hockey",
  hockey: "hockey",
  globe: "place",
  beat: "beat",
  reel: "finale",
  finale: "finale",
} satisfies Record<Start, string>;

/** Out of the globe and into the beatmaker. */
const afterGlobe = (): Outcome => [...leaveGlobe(), ...beatOpen(BEAT_DONE)];

/** The folders the scene reads: none. The globe's photos come through ops
 * (send-images.ts), so Agency starts the scene without asking and it loads
 * while the chat plays. */
const FILE_ACCESS: string[] = [];

/** Builds the scene part. `start` is a test agent's first beat. */
export function scenePart(start: Start = "hello"): Part {
  /** The scene is open: on from where this agent starts. */
  const opened = (io: PartIO, handoff: Handoff): PartStep => {
    io.send(jumpTo(start, handoff.name));
    return step(handoff, BEAT_AFTER[start]);
  };
  return {
    id: "scene",
    title: "Part 2: the scene",
    where: "scene",
    fileAccess: FILE_ACCESS,
    takesPrompt: (beat) => beat === "name" || beat === "boxed",
    asideAt,
    async enter(io, handoff) {
      // Shown with Agency's chat so far already in it. It goes on once the
      // scene says it's open (a hidden one can't): what's sent before that
      // is replayed to it, drawn at once instead of said.
      if (start === "hello") {
        io.send([
          {
            ops: [
              {
                op: "chat.carry",
                messages: OPENING,
                at: cardSentAt(io.ctx) ?? null,
              },
            ],
          },
        ]);
        // Drawn by the time it's shown.
        await io.sleep(200);
      }
      io.showScene();
      return step(handoff, "loading");
    },
    async input(io, input, handoff, beat) {
      const { name, data } = input;
      if (beat === "loading" && name === OPENED) return opened(io, handoff);
      if (beat === "name" && name === NAME) {
        const reply = pickedReply(data, NAME_ASK);
        if (!reply) return step(handoff, beat);
        io.send(ANSWERED);
        return named(io, { reply, question: false }, handoff);
      }
      if (beat === "boxed" && name === BOXED) {
        const reply = pickedReply(data, BOXED_ASK);
        if (!reply) return step(handoff, beat);
        io.send(ANSWERED);
        return roomAsked(io, reply, handoff);
      }
      if (beat === "tap" && name === FALLEN) {
        io.send([{ ops: [{ op: "crack.arm", ...CRACK }] }]);
        return step(handoff, "crack");
      }
      if (beat === "crack" && name === BROKEN) {
        io.send(through());
        return step(handoff, "hockey");
      }
      if (beat === "hockey" && name === HOCKEY_OVER) {
        io.send([
          ...afterHockey(data.result === "won", handoff.name),
          ...globeOpen(),
        ]);
        return step(handoff, "place");
      }
      if (beat === "place" && name === PLACE_ANSWER) {
        const place = await pickPlace(io, data);
        return place
          ? step({ ...handoff, place }, "continue")
          : step(handoff, beat);
      }
      if (beat === "continue" && name === CONTINUE) {
        io.send(afterGlobe());
        return step(handoff, "beat");
      }
      if (beat === "beat" && name === BEAT_DONE) {
        io.send([...leaveBeat(), ...reel(handoff.name)]);
        return step(keepRows(handoff, data.rows), "finale");
      }
      if (beat === "finale" && name === TALK_OPEN) {
        // What they typed during the welcome: the scene hands it to the
        // model (HELD_INPUT), now that the conversation is open.
        if (handoff.typed?.length)
          io.send([
            {
              ops: [
                { op: "talk.held", input: HELD_INPUT, typed: handoff.typed },
              ],
            },
          ]);
        return { handoff, done: true };
      }
      if (beat === "beat")
        return step(beatInput(io, input, handoff) ?? handoff, beat);
      return step(handoff, beat ?? "loading");
    },
    prompt: (io, text, handoff, beat) =>
      typedAt(io, beat ?? "name", text, handoff),
  };
}

/** After the reply: the ask to tap. */
const ROOM_ASK = [
  "Let's give ourselves some room",
  "Could you tap on any of the chat boxes?",
];
