// Part 2, the scene: one installation for everything after the chat (from
// "Scene" to the title drop). Code runs it; the model only writes
// the reaction to "don't you think?" and answers what's typed off script.
//
// The scene plays each moment at frame time and tells the agent only what
// the person decided (`part.*` inputs). The agent owns every word: lines in
// the chat go as messages, and lines locked to the choreography (the
// arrival, the reel, the finale) go in the ops that play them.
//
//   beat      waits for              then
//   loading   part.opened            BEGIN_LINE in Agency's chat, then the
//                                    scene shown, its own chat boxed in
//   boxed     what they type         a reaction, "tap on any of the chat boxes"
//   tap       part.fallen            the crack, and its lines ("Huh...",
//                                    "Go ahead and tap it.": CRACK.ask)
//   crack     part.broken            the wormhole, the arrival, the reel, air hockey
//   hockey    part.hockey            the globe
//   place     part.place             their place's panel (pushes.ts)
//   continue  part.continue          the beatmaker
//   beat      part.beat.*            the finale
//   finale    part.talk              the room to talk in is open; done (and,
//                                    if they typed during the welcome, the
//                                    model answers it: aside.ts)
//
// What they type at any other beat gets an aside (aside.ts; `asideAt`
// says how it shows). The scene's chat shows what they type only while a
// beat waits for it (the `listen` op).

import { type AsideKind, HELD_INPUT } from "../../aside.ts";
import { BEAT_DONE, beatInput, keepRows } from "../../beat/part.ts";
import type { Handoff } from "../../handoff.ts";
import type { Outcome, Part, PartIO, PartStep } from "../../part.ts";
import { quickReply } from "../../quick-reply.ts";
import {
  ARRIVAL,
  BEGIN_LINE,
  BOXED,
  CRACK,
  FINALE,
  REEL,
  ROOMY,
  TALK,
} from "./lines.ts";
import {
  afterHockey,
  beatOpen,
  globeOpen,
  hockeyOpen,
  leaveGlobe,
  pickPlace,
} from "./pushes.ts";

/** The inputs the scene sends. */
export const OPENED = "part.opened";
export const FALLEN = "part.fallen";
export const BROKEN = "part.broken";
export const HOCKEY_OVER = "part.hockey";
export const PLACE_ANSWER = "part.place";
export const CONTINUE = "part.continue";
export const TALK_OPEN = "part.talk";

/** Where a test agent can start: each is a beat, played from its start. */
export const STARTS = [
  "boxed",
  "arrive",
  "reel",
  "hockey",
  "globe",
  "beat",
  "finale",
] as const;
export type Start = (typeof STARTS)[number];

const step = (handoff: Handoff, beat: string): PartStep => ({
  handoff,
  done: false,
  beat,
});

/** The scene's own chat, boxed in, listening for their answer. */
const BEGIN: Outcome = [
  ...BOXED.map((say) => ({ say })),
  { ops: [{ op: "listen", on: true }] },
];

/** How an aside shows at each beat (aside.ts): in the scene's chat until
 * it breaks; only the note while the glass cracks and in the title drop,
 * which are too tightly timed to pause; otherwise the blob steps out. */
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

/** A line in Agency's chat (BEGIN_LINE: "Let's make things look nicer...",
 * or "Let's begin!" after Agency asked to start the scene), while the
 * scene, still hidden, makes its own chat ready (dressed, and empty); then,
 * after a moment, the scene is shown. */
async function reveal(io: PartIO): Promise<void> {
  await io.sleep(600);
  io.send([
    { say: io.preloaded ? BEGIN_LINE.preloaded : BEGIN_LINE.asked },
    { ops: [{ op: "chat.fresh", instant: true }] },
  ]);
  await io.sleep(1300);
  io.showScene();
}

/** Arrival on the other side, then the reel. */
const THROUGH: Outcome = [
  { ops: [{ op: "arrive", lines: ARRIVAL }] },
  { ops: [{ op: "reel", ...REEL }] },
];

/** The finale: the wall, the categories, the logo, the blob's welcome;
 * then the room to talk in. */
const TITLE_DROP: Outcome = [
  { ops: [{ op: "finale", ...FINALE }] },
  { ops: [{ op: "talk", ...TALK }] },
];

/** Sets the stage straight to a later beat (a test agent's start): the
 * world open, and the blob where that beat expects it. */
function jumpTo(start: Start): Outcome {
  if (start === "boxed") return BEGIN;
  const world: Outcome = [
    { ops: [{ op: "arrive", lines: ARRIVAL, skip: start !== "arrive" }] },
  ];
  switch (start) {
    case "arrive":
      return [...world, { ops: [{ op: "reel", ...REEL }] }, ...hockeyOpen()];
    case "reel":
      return [...world, { ops: [{ op: "reel", ...REEL }] }, ...hockeyOpen()];
    case "hockey":
      return [...world, ...hockeyOpen()];
    case "globe":
      return [...world, ...globeOpen()];
    case "beat":
      return [...world, ...afterGlobe()];
    case "finale":
      return [...world, ...TITLE_DROP];
  }
}

/** The beat a jump waits at once it's played. */
const BEAT_AFTER = {
  boxed: "boxed",
  arrive: "hockey",
  reel: "hockey",
  hockey: "hockey",
  globe: "place",
  beat: "beat",
  finale: "finale",
} satisfies Record<Start, string>;

/** Out of the globe and into the beatmaker. */
const afterGlobe = (): Outcome => [...leaveGlobe(), ...beatOpen(BEAT_DONE)];

/** "Agency will ask you to okay it first": said in Agency's chat when the
 * scene wasn't loaded ahead (Agency asks about it first). */
const ASKING = [
  "To get things rolling, I need to start a scene.",
  "Agency will ask you to okay it first.",
];

/** The folders the scene reads: none. The globe's photos come through ops
 * (send-images.ts), so Agency starts the scene without asking and it loads
 * while the chat plays. */
const FILE_ACCESS: string[] = [];

/** Builds the scene part. `start` is a test agent's first beat. */
export function scenePart(start: Start = "boxed"): Part {
  /** The scene is open: on from where this agent starts. */
  const opened = async (io: PartIO, handoff: Handoff): Promise<PartStep> => {
    if (start === "boxed") await reveal(io);
    else io.showScene();
    io.send(jumpTo(start));
    return step(handoff, BEAT_AFTER[start]);
  };
  return {
    id: "scene",
    title: "Part 2: the scene",
    where: "scene",
    fileAccess: FILE_ACCESS,
    takesPrompt: (beat) => beat === "boxed",
    asideAt,
    async enter(io, handoff) {
      // Loaded while the chat played (Agency didn't ask): it's open already.
      // Otherwise it's installed hidden now (Agency asks first, if it asks),
      // and goes on once it says it's open.
      if (io.preloaded) return opened(io, handoff);
      // Agency asks first only about a scene that reads folders.
      if (start === "boxed" && FILE_ACCESS.length)
        for (const say of ASKING) io.send([{ say }]);
      return step(handoff, "loading");
    },
    async input(io, input, handoff, beat) {
      const { name, data } = input;
      if (beat === "loading" && name === OPENED) return opened(io, handoff);
      if (beat === "tap" && name === FALLEN) {
        io.send([{ ops: [{ op: "crack.arm", ...CRACK }] }]);
        return step(handoff, "crack");
      }
      if (beat === "crack" && name === BROKEN) {
        io.send([...THROUGH, ...hockeyOpen()]);
        return step(handoff, "hockey");
      }
      if (beat === "hockey" && name === HOCKEY_OVER) {
        io.send([
          ...afterHockey(data.result === "won", data.goals === true),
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
        io.send([
          { ops: [{ op: "beat.close" }, { op: "wait", s: 2.2 }] },
          ...TITLE_DROP,
        ]);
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
    async prompt(io: PartIO, text, handoff) {
      const reaction =
        quickReply(
          await io.line(ROOMY.task, text, { timeoutMs: 6000 }),
          ROOMY.words,
        ) ?? ROOMY.fallback;
      io.send([
        { ops: [{ op: "listen", on: false }] },
        { say: reaction },
        ...ROOM_ASK.map((say) => ({ say })),
        { ops: [{ op: "break.arm" }] },
      ]);
      return step(handoff, "tap");
    },
  };
}

/** After the reaction: the ask to tap. */
const ROOM_ASK = [
  "Let's give ourselves some room.",
  "Could you tap on any of the chat boxes?",
];
