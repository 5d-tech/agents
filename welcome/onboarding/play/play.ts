// After the welcome: air hockey, the globe and the beatmaker, to play again.
// The model opens one when the person asks for it (the `play` tool); only
// that moment plays, with none of the tour's lines around it, and the tour
// doesn't go on from there. While it's up, the talk steps aside, and "Back
// to chat" (or Esc) brings them back (stage/play/play.js). Air hockey keeps
// a score; the beatmaker starts from their beat; the globe takes one place
// after another.
//
// The moment's inputs are `play.*`, answered here in code, like the tour's
// `part.*`. What's open, the score and the beat are kept in the log, as a
// `custom` event to the scene (PLAY_EVENT, which the scene ignores), so a
// reopened chat carries on. Nothing opens before the welcome is over.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
  TurnOutputContext,
} from "@portal-protocol/core/v1";
import { beatInput, keepRows, replayBeat } from "../beat/part.ts";
import type { Handoff } from "../handoff.ts";
import type { Op, Outcome, PartInput, PartIO } from "../part.ts";
import { GLOBE } from "../parts/2-scene/lines.ts";
import { pickPlace, WORDS_Y } from "../parts/2-scene/pushes.ts";
import { suggestions } from "../parts/3-expanse/place.ts";
import { LEAVE } from "../parts/3-expanse/visit.ts";
import { RALLY } from "../score.ts";

/** What can be played again. */
export const MOMENTS = ["hockey", "globe", "beat"] as const;
export type Moment = (typeof MOMENTS)[number];

/** Each moment's name, as the model and the person know it. */
export const MOMENT_NAMES = {
  hockey: "air hockey",
  globe: "the globe explorer",
  beat: "the beatmaker",
} as const satisfies Record<Moment, string>;

/** The inputs the scene sends while a moment is up. */
export const PLAY = {
  /** Back to chat (the button, or Esc): the scene has closed it already. */
  back: "play.back",
  /** A goal, or Reset: {result?, hits?, reset?, you, blob}. */
  hockey: "play.hockey",
  /** A place picked on the globe. */
  place: "play.place",
  /** "Pick another place", under a place's panel. */
  again: "play.globe.again",
  amplify: "play.beat.amplify",
  /** The song has played out. */
  done: "play.beat.done",
} as const;

/** Scene inputs for playing again. */
export const isPlayInput = (name: string): boolean => name.startsWith("play.");

/** The name of the record in the log: a `custom` event to the scene. */
export const PLAY_EVENT = "onboarding.play";

/** What's open, the score, and the beat as it was last played. */
export type PlayState = {
  open?: Moment;
  score: { you: number; blob: number };
  /** The beatmaker's state (beat/part.ts), as JSON. */
  beat?: JsonObject;
};

const fresh = (): PlayState => ({ score: { you: 0, blob: 0 } });
const isMoment = (v: string | undefined): v is Moment =>
  MOMENTS.some((m) => m === v);
/** A score from the scene or the log: a whole number, 0 or more; else 0. */
const count = (v: JsonValue | undefined): number => {
  const n = readNumber(v);
  return n !== undefined && Number.isInteger(n) && n >= 0 ? n : 0;
};

/** The last play record in a log, or nothing open and no score. */
export function playFrom(history: readonly AgentEvent[]): PlayState {
  for (let i = history.length - 1; i >= 0; i--) {
    const p = history[i]?.payload;
    if (p?.type !== "custom" || p.name !== PLAY_EVENT || !isRecord(p.data))
      continue;
    const d = p.data;
    const s = fresh();
    const open = readString(d.open);
    if (isMoment(open)) s.open = open;
    if (isRecord(d.score))
      s.score = { you: count(d.score.you), blob: count(d.score.blob) };
    if (isRecord(d.beat)) s.beat = d.beat;
    return s;
  }
  return fresh();
}

/** What the model reads before a turn after the welcome (session.ts
 * `inputNotes`), from the log before it: what's open on their screen, or
 * that they've just closed it and are back in the chat (Back to chat is
 * handled in code, so the model wouldn't know), and the air hockey score.
 * Nothing before anything was played. */
export function playNote(
  history: readonly AgentEvent[],
  turnId: string,
): string | undefined {
  const at = history.findIndex(
    (e) => e.payload.type === "turnStart" && e.payload.turnId === turnId,
  );
  const before = at < 0 ? history : history.slice(0, at);
  const records = before.flatMap((e, i) => {
    const p = e.payload;
    return p.type === "custom" && p.name === PLAY_EVENT ? [i] : [];
  });
  const last = records.at(-1);
  if (last === undefined) return undefined;
  const s = playFrom(before.slice(0, last + 1));
  const { you, blob } = s.score;
  const score =
    you + blob > 0
      ? ` The air hockey score so far: them ${you}, you ${blob}.`
      : "";
  if (s.open)
    return `Right now ${MOMENT_NAMES[s.open]} is open on their screen, and the chat has stepped aside (they come back with the "Back to chat" button).${score}`;
  const was = records
    .map((i) => playFrom(before.slice(0, i + 1)).open)
    .findLast((m) => m !== undefined);
  // Their own message, echoed just before this turn, is the only one since.
  const since = before
    .slice(last + 1)
    .filter(
      (e) =>
        e.payload.type === "echoCommand" && e.payload.command.type === "prompt",
    ).length;
  const back =
    was && since <= 1
      ? `They just closed ${MOMENT_NAMES[was]} and are back in the chat with you.`
      : "They're in the chat with you; nothing is open.";
  return `${back}${score}`;
}

/** The state as JSON for the log: unset fields left out. */
function playJson(s: PlayState): JsonObject {
  const j: JsonObject = { score: { ...s.score } };
  if (s.open) j.open = s.open;
  if (s.beat) j.beat = s.beat;
  return j;
}

// ── The moments: how each opens and closes from the talk ──

/** Air hockey, played again: the blob comes to the middle and makes the
 * table, and the score board shows the score so far. */
const hockeyOps = (s: PlayState): Op[] => [
  { op: "camera", x: 0.5, y: 0.5, zoom: 1, roll: 0, follow: 0, ease: 1.2 },
  { op: "presence", x: 0.5, y: 0.47, d: 1, size: 130, form: "blob" },
  {
    op: "hockey",
    speed: 0.55,
    faster: 1.22,
    top: 2.8,
    mood: { ...RALLY },
    free: { input: PLAY.hockey, ...s.score },
  },
  { op: "words", y: WORDS_Y },
];

/** The globe, played again: the world turns purple and the blob goes into
 * the globe as it forms; then pick a place. */
const GLOBE_HUE = 272;
const globeOps = (): Op[] => [
  { op: "mood", tone: "calm", energy: 0.3, hue: GLOBE_HUE, ease: 3 },
  { op: "presence.path", points: [[0.5, 0.42, 0.8]], s: 1.9, size: 90 },
  { op: "wait", s: 1.9 },
  { op: "presence.dissolve", into: "globe", s: 2.8 },
  { op: "globe", form: 3.2 },
  { op: "wait", s: 3.4 },
  { op: "globe.move", y: 0.38, size: 0.56, ease: 1.6 },
  {
    op: "captions",
    voice: "globe",
    label: "GLOBE EXPLORER AGENT",
    phone: { swap: GLOBE.onPhone },
  },
  { op: "wait", s: 1.4 },
  { op: "globe.pick", input: PLAY.place, chips: suggestions() },
];

/** The beatmaker, played again: the blob drifts off, then it opens. */
const BEAT_AWAY: Op[] = [
  {
    op: "presence.path",
    points: [
      [0.6, 0.42, 0.95],
      [1.4, 0.2, 0.85],
    ],
    s: 2.4,
    size: 90,
  },
  { op: "wait", s: 1.6 },
];

/** Ops, typed as ops as they're written. */
const ops = (...list: Op[]): Op[] => list;

/** What closes each moment: run by the scene on Back, or by play.close. The
 * talk comes back after (play.js). */
const CLOSE = {
  hockey: ops(
    { op: "hockey.close" },
    { op: "words" },
    { op: "mood", tone: "calm", energy: 0.25, ease: 2 },
    { op: "camera", x: 0.5, y: 0.5, zoom: 1, roll: 0, follow: 0, ease: 1 },
  ),
  globe: ops(
    ...LEAVE,
    { op: "wait", s: 1 },
    { op: "globe.close", dissolve: 2.6 },
    {
      op: "presence.gather",
      from: "globe",
      x: 0.5,
      y: 0.46,
      d: 1,
      size: 110,
      s: 2.2,
    },
    { op: "mood", tone: "calm", energy: 0.25, hue: null, ease: 3 },
    { op: "wait", s: 1.2 },
  ),
  beat: ops({ op: "beat.close" }, { op: "wait", s: 1.5 }),
} satisfies Record<Moment, Op[]>;

const openOp = (moment: Moment): Op => ({
  op: "play.open",
  moment,
  back: PLAY.back,
  close: CLOSE[moment],
});

/** Under a place's panel: pick another. */
const AGAIN: Outcome = [
  {
    ops: [
      { op: "wait", s: 1.5 },
      {
        op: "ask",
        continue: "Pick another place",
        next: PLAY.again,
        field: false,
      },
    ],
  },
];

/** Back to the globe, to pick another place. */
const pickAgain = (): Outcome => [
  {
    ops: [
      ...LEAVE.filter((o) => o.op !== "captions"),
      { op: "wait", s: 2 },
      { op: "globe.pick", input: PLAY.place, chips: suggestions() },
    ],
  },
];

/** What Play uses of a turn: its log, and its custom events. */
export type PlayTurn = Pick<TurnOutputContext, "history" | "custom">;

export type PlayOptions<C extends PlayTurn = TurnOutputContext> = {
  /** Whether the welcome is over in this log. */
  over(history: readonly AgentEvent[]): boolean;
  /** The handoff the welcome left (their beat). */
  handoff(history: readonly AgentEvent[]): Handoff;
  /** The scene installed in this log. */
  sceneOf(history: readonly AgentEvent[]): string | undefined;
  /** A part's io for a turn, to send outcomes and use the model. */
  io(ctx: C, sceneId: string | undefined): PartIO;
};

export class Play<C extends PlayTurn = TurnOutputContext> {
  constructor(private readonly options: PlayOptions<C>) {}

  /** The state each turn has recorded so far: the log has a turn's own
   * records only once it's over, and a turn may change it twice. */
  private latest = new WeakMap<C, PlayState>();

  private state(ctx: C): PlayState {
    return structuredClone(this.latest.get(ctx) ?? playFrom(ctx.history));
  }

  private record(ctx: C, sceneId: string, s: PlayState) {
    this.latest.set(ctx, s);
    ctx.custom(sceneId, PLAY_EVENT, playJson(s));
  }

  /** The `play` tool: opens a moment, or (`chat`) closes the one that's up.
   * Returns what the model reads. */
  async play(ctx: C, moment: Moment | "chat"): Promise<string> {
    const { over, sceneOf, io: ioFor, handoff } = this.options;
    if (!over(ctx.history))
      return "Not now: the welcome tour is still playing. Nothing was opened.";
    const sceneId = sceneOf(ctx.history);
    if (!sceneId) return "There's no scene to play it in. Nothing was opened.";
    const s = this.state(ctx);
    const io = ioFor(ctx, sceneId);
    if (moment === "chat") {
      if (!s.open) return "Nothing is open: they're in the chat with you.";
      const was = MOMENT_NAMES[s.open];
      io.send([{ ops: [{ op: "play.close" }] }]);
      s.open = undefined;
      this.record(ctx, sceneId, s);
      return `Closed ${was}: they're back in the chat with you.`;
    }
    const name = MOMENT_NAMES[moment];
    if (s.open === moment)
      return `${name[0]?.toUpperCase()}${name.slice(1)} is already open.`;
    if (s.open) io.send([{ ops: [{ op: "play.close" }] }]);
    if (moment === "hockey")
      io.send([{ ops: [openOp("hockey"), ...hockeyOps(s)] }]);
    if (moment === "globe")
      io.send([{ ops: [openOp("globe"), ...globeOps()] }, { say: GLOBE.pick }]);
    if (moment === "beat") {
      io.send([{ ops: [openOp("beat"), ...BEAT_AWAY] }]);
      s.beat = replayBeat(io, s.beat ?? handoff(ctx.history).beat, {
        done: PLAY.done,
        amplify: PLAY.amplify,
      });
    }
    s.open = moment;
    this.record(ctx, sceneId, s);
    const score =
      moment === "hockey" && s.score.you + s.score.blob > 0
        ? ` The score so far: them ${s.score.you}, you ${s.score.blob}.`
        : "";
    return `Opened ${name}: it's on their screen now, and the chat has stepped aside.${score} They come back with the "Back to chat" button (or Esc), or ask you (then call play with "chat"). Say one short line now, and nothing else.`;
  }

  /** A `play.*` input from the scene. */
  async input(
    ctx: C,
    sceneId: string | undefined,
    input: PartInput,
  ): Promise<void> {
    const { over, sceneOf, io: ioFor } = this.options;
    const scene = sceneId ?? sceneOf(ctx.history);
    if (!scene || !over(ctx.history)) return;
    const s = this.state(ctx);
    const io = ioFor(ctx, scene);
    const { name, data } = input;
    if (name === PLAY.back) {
      if (!s.open) return;
      // Closed in the scene already; this puts it in the log.
      io.send([{ ops: [{ op: "play.close" }] }]);
      s.open = undefined;
      this.record(ctx, scene, s);
      return;
    }
    if (name === PLAY.hockey && s.open === "hockey") {
      s.score =
        data.reset === true
          ? { you: 0, blob: 0 }
          : { you: count(data.you), blob: count(data.blob) };
      io.send([{ ops: [{ op: "hockey.score", ...s.score }] }]);
      this.record(ctx, scene, s);
      return;
    }
    if (name === PLAY.place && s.open === "globe") {
      await pickPlace(io, data, { pick: PLAY.place, after: AGAIN });
      return;
    }
    if (name === PLAY.again && s.open === "globe") {
      io.send(pickAgain());
      return;
    }
    if (name === PLAY.amplify && s.open === "beat") {
      const next = beatInput(io, input, beatOf(s), PLAY.amplify);
      if (next?.beat) s.beat = next.beat;
      this.record(ctx, scene, s);
      return;
    }
    if (name === PLAY.done && s.open === "beat") {
      // The song played out: it opens again with their beat, to keep going.
      const kept = keepRows(beatOf(s), data.rows).beat;
      s.beat = replayBeat(io, kept, {
        done: PLAY.done,
        amplify: PLAY.amplify,
        intro: false,
      });
      this.record(ctx, scene, s);
    }
  }
}

const beatOf = (s: PlayState): Handoff => (s.beat ? { beat: s.beat } : {});

/** The `play` tool, for the model after the welcome. `run` opens or closes
 * a moment for the session's current turn. */
export function playTool(
  run: (moment: Moment | "chat") => Promise<string>,
): ToolDefinition {
  return defineTool({
    name: "play",
    label: "Play again",
    description:
      'Open one of the welcome tour\'s moments again, on their screen, for them to play: air hockey ("hockey"), the globe explorer ("globe", where they pick places and learn about them) or the beatmaker ("beat", with the beat they made). Or "chat": close the one that\'s open and bring them back to this chat. Only when they ask to play or see one of these again, or to go back; never on your own, and not when they only talk about one. Call it before you write anything, then say one short line.',
    parameters: Type.Object({
      moment: Type.Union(
        [
          Type.Literal("hockey"),
          Type.Literal("globe"),
          Type.Literal("beat"),
          Type.Literal("chat"),
        ],
        { description: "What to open, or `chat` to close it." },
      ),
    }),
    async execute(_id, params) {
      const text = await run(params.moment);
      return { content: [{ type: "text" as const, text }], details: undefined };
    },
  });
}
