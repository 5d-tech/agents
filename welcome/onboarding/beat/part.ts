// The beatmaker, the agent's side. They tap a row of kicks, add instruments, and
// press Amplify twice, each a big step up, and the scene's robot (the agent)
// is seen to do it; the second splats and the
// song plays out. The scene (onboarding/stage/beat/) plays it all; the agent
// says its few lines (sent with beat.open, so each lands at its moment
// without a turn), picks Amplify's moves for each press, keeps the state in
// the handoff, and ends the part when the song has played out.
//
// Amplify is the arranger (arrange.js, shared with the scene): the agent
// sends the recipe (the level and its moves), and the scene builds the
// arrangement from their beat with it, and again with the same recipe if
// they change the beat. For now the moves are code (`movesFor`), not the
// model's choice.

import "./arrange.js";
import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import type { Handoff } from "../handoff.ts";
import type { Op, Part, PartInput, PartIO } from "../part.ts";
import type { Recipe, Rows } from "./arrange.d.ts";

const A = () => globalThis.BeatArrange;

/** The scene's inputs. Each carries their rows as they are. */
export const BEAT_AMPLIFY = "part.beat.amplify";
/** The song has played out (or, in the sequence, the agent pressed the last
 * Amplify for them): the beatmaker is done. */
export const BEAT_DONE = "part.beat.done";

/** Everything the agent says while it's up: little, so the music leads. */
export const LINES = {
  start: "Press some pads!",
  add: "Here, add an instrument.",
  // Amplify, pressed: the robot flies out and does it, first and last
  amp: "Let me add to your beat!",
  max: "Now let's max it out!",
  nudge: "Want me to max it out?",
  end: "That is the end",
} as const;

/** How long they play (s), kept by the scene. If they stop pressing Amplify:
 * after a minute with no tap, or two minutes in, "Want me to max it out?" once; at three
 * minutes the agent presses it for them until the finale, so they get to
 * play with it for a while first. */
export const PLAY = { idle: 60, nudge: 120, finale: 180 } as const;

export type BeatState = {
  v: 3;
  level: number;
  final: boolean;
  rows: { id: string; cells: string }[];
  recipe?: Recipe;
};

const fresh = (): BeatState => ({
  v: 3,
  level: 0,
  final: false,
  rows: [{ id: "kick", cells: ".".repeat(16) }],
});

/** One stored row: an instrument and its 16 steps, as strings. */
function readRow(r: JsonValue): BeatState["rows"][number] | undefined {
  if (!isRecord(r)) return undefined;
  return { id: readString(r.id) ?? "", cells: readString(r.cells) ?? "" };
}

/** The beatmaker's state as the handoff keeps it (`asJson`), or undefined
 * for anything else. */
function fromJson(v: JsonValue | undefined): BeatState | undefined {
  if (!isRecord(v) || v.v !== 3) return undefined;
  const s: BeatState = {
    v: 3,
    level: readNumber(v.level) ?? 0,
    final: v.final === true,
    rows: Array.isArray(v.rows) ? v.rows.flatMap((r) => readRow(r) ?? []) : [],
  };
  if (isRecord(v.recipe))
    s.recipe = {
      level: readNumber(v.recipe.level) ?? 0,
      moves: Array.isArray(v.recipe.moves)
        ? v.recipe.moves.flatMap((m) => readString(m) ?? [])
        : [],
    };
  return s;
}
const asJson = (s: BeatState) => JSON.parse(JSON.stringify(s));

/** Their rows from the scene ([{ id, cells: "y...y..." }]), checked: known
 * instruments, at most MAX_ROWS, 16 steps each. Undefined if there are none. */
export function readRows(
  v: JsonValue | undefined,
): BeatState["rows"] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: BeatState["rows"] = [];
  for (const r of v) {
    if (!isRecord(r)) continue;
    const id = cellText(r.id);
    const cells = cellText(r.cells);
    if (
      !A().INSTR[id] ||
      out.some((x) => x.id === id) ||
      !/^[y.]{16}$/.test(cells)
    )
      continue;
    out.push({ id, cells });
    if (out.length >= A().MAX_ROWS) break;
  }
  return out.length ? out : undefined;
}
/** A row's field as the scene sent it, as text: a number reads as its
 * digits, a missing one as "". */
const cellText = (v: JsonValue | undefined): string =>
  v === undefined || v === null ? "" : String(v);

const toRows = (rows: BeatState["rows"]): Rows =>
  rows.map((r) => ({ id: r.id, steps: [...r.cells].map((c) => c === "y") }));

/** The ops that open the beatmaker. `intro`: from the onboarding's room and
 * waves into the sunset (in the sequence). `done`: the input it sends when
 * the song has played out; `amplify`, on each press. `rows`: a beat to start
 * from. `free`: played again after the welcome, with no nudge and no press
 * made for them. */
export function openOps(opts: {
  intro: boolean;
  done: string;
  amplify?: string;
  rows?: BeatState["rows"];
  free?: boolean;
}): Op[] {
  const op: Op = {
    op: "beat.open",
    intro: opts.intro,
    done: opts.done,
    amplify: opts.amplify ?? BEAT_AMPLIFY,
    lines: { ...LINES },
    play: { ...PLAY },
  };
  if (opts.rows) op.rows = opts.rows.map((r) => ({ ...r }));
  if (opts.free) op.free = true;
  return [op];
}

/** Opens the beatmaker to play again, after the welcome: their beat from
 * `beat` (a kept state), at the first level, with these inputs (`intro`:
 * from the room into the sunset, as at first). Returns the state to keep. */
export function replayBeat(
  io: PartIO,
  beat: JsonValue | undefined,
  names: { done: string; amplify: string; intro?: boolean },
): JsonObject {
  const s = fresh();
  const kept = fromJson(beat)?.rows.filter((r) => readRows([r]));
  if (kept?.length) s.rows = kept;
  io.send([
    {
      ops: openOps({
        intro: names.intro ?? true,
        done: names.done,
        amplify: names.amplify,
        rows: s.rows,
        free: true,
      }),
    },
  ]);
  return asJson(s);
}

/** Opens the beatmaker, fresh. */
export function startBeat(
  io: PartIO,
  handoff: Handoff,
  opts: { intro: boolean; done?: string },
): Handoff {
  io.send([
    { ops: openOps({ intro: opts.intro, done: opts.done ?? BEAT_DONE }) },
  ]);
  return { ...handoff, beat: asJson(fresh()) };
}

/** Their rows, as the scene last had them, kept in the handoff. */
export function keepRows(
  handoff: Handoff,
  rows: JsonValue | undefined,
): Handoff {
  const s = fromJson(handoff.beat) ?? fresh();
  const r = readRows(rows);
  if (r) s.rows = r;
  return { ...handoff, beat: asJson(s) };
}

/** The instruments their beat plays, by name ("Kick", "Conga"), in the
 * order of its rows: those with at least one step on. */
export function beatInstruments(handoff: Handoff): string[] {
  const s = fromJson(handoff.beat);
  if (!s) return [];
  return s.rows.flatMap((r) =>
    r.cells.includes("y") ? (A().INSTR[r.id]?.name ?? []) : [],
  );
}

/** Amplify pressed: the next level's recipe, for the scene to build from
 * their beat. Undefined when it isn't the beatmaker's input (`name`). */
export function beatInput(
  io: PartIO,
  input: PartInput,
  handoff: Handoff,
  name: string = BEAT_AMPLIFY,
): Handoff | undefined {
  if (input.name !== name) return undefined;
  const s = fromJson(handoff.beat) ?? fresh();
  const rows = readRows(input.data.rows);
  if (rows) s.rows = rows;
  if (s.final) return { ...handoff, beat: asJson(s) };
  const level = A().nextLevel(s.level);
  const recipe: Recipe = { level, moves: A().movesFor(level) };
  // Built here too, so a beat Amplify can't handle is caught on our side.
  const amp = A().build(toRows(s.rows), recipe);
  s.level = level;
  s.final = level === A().LEVELS;
  s.recipe = recipe;
  io.send([
    {
      ops: [
        {
          op: "beat.amp",
          recipe: { level, moves: [...recipe.moves] },
          key: A().key(toRows(s.rows)),
          rows: amp.rows.length,
        },
      ],
    },
  ]);
  return { ...handoff, beat: asJson(s) };
}

/** The test agent's whole part (agents/welcome-beat): the beatmaker on its
 * own, straight in. When the song has played out it starts again. */
export const beatmaker: Part = {
  id: "beat",
  title: "The beatmaker (test)",
  where: "scene",
  enter(io, handoff) {
    io.send([{ ops: [{ op: "world", open: true }] }]);
    return {
      handoff: startBeat(io, handoff, { intro: true }),
      done: false,
      beat: "beat",
    };
  },
  input(io, input, handoff, beat) {
    if (input.name === BEAT_DONE) {
      io.send([{ ops: [{ op: "beat.close" }, { op: "wait", s: 2 }] }]);
      return {
        handoff: startBeat(io, keepRows(handoff, input.data.rows), {
          intro: true,
        }),
        done: false,
        beat: "beat",
      };
    }
    const next = beatInput(io, input, handoff);
    return { handoff: next ?? handoff, done: false, beat };
  },
};
