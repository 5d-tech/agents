// Covers diffBeats (beat.ts), which every undo, redo and "go back to an earlier
// version" runs on: the ops it returns must turn beat `a` into exactly beat `b`.
// Real: diffBeats and applyAll. Generated: pairs of random beats from a seeded
// generator (mulberry32), so a failure names its seed and repeats.
// Accepts: every pair rebuilds exactly, with no op refused. Rejects: none to
// test (diffBeats has no error arm); the cases named below are the shapes that
// once came back wrong.
import { describe, expect, test } from "bun:test";
import {
  applyAll,
  type Beat,
  diffBeats,
  emptyBeat,
  LEVERS,
  type Lever,
  MAX_BARS,
  type Op,
  ROOTS,
  STEPS_PER_BAR,
  type Track,
} from "../src/beat.ts";

/** A seeded random number generator in [0, 1). */
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random beat: ids come from a small pool, so the same id can be a drum
 * track in one beat and a melodic one in the other. */
function randomBeat(rand: () => number): Beat {
  const pick = <T>(xs: readonly T[]) => {
    const x = xs[Math.floor(rand() * xs.length)];
    if (x === undefined) throw new Error("pick was given an empty list");
    return x;
  };
  const int = (n: number) => Math.floor(rand() * n);
  const bars = 1 + int(Math.min(MAX_BARS, 8));
  const steps = bars * STEPS_PER_BAR;
  const ops: Op[] = [
    {
      op: "setTransport",
      tempo: 60 + int(120),
      root: pick(ROOTS),
      swing: Math.round(rand() * 100) / 100,
      metronome: rand() < 0.5,
      bars,
    },
  ];
  if (rand() < 0.5)
    ops.push({
      op: "setPersona",
      persona: { name: pick(["Dr. Dre", "Bill Monroe"]) },
    });
  const ids = ["a", "b", "c", "d", "e", "f"]
    .filter(() => rand() < 0.6)
    .sort(() => rand() - 0.5);
  for (const id of ids) {
    const kind = rand() < 0.5 ? "drums" : "melodic";
    const levers = [...LEVERS]
      .filter(() => rand() < 0.3)
      .sort(() => rand() - 0.5)
      .map((k) => {
        const lever: Lever = { kind: k, value: Math.round(rand() * 100) / 100 };
        if (rand() < 0.5) lever.note = `why ${k}`;
        return lever;
      });
    const track: Track = {
      id,
      name: pick(["Drums", "Bass", "Keys"]),
      kind,
      sound: pick(["samples/drums/kick.wav", "synth:bass", "synth:keys"]),
      hits:
        kind === "drums"
          ? [...new Set(Array.from({ length: int(8) }, () => int(steps)))].map(
              (at) => ({ at, vel: 0.5 }),
            )
          : [],
      notes:
        kind === "melodic"
          ? Array.from({ length: int(6) }, () => ({
              p: 40 + int(30),
              at: int(steps),
              len: 1,
              vel: 0.7,
            }))
          : [],
      levers,
      mute: rand() < 0.2,
      solo: rand() < 0.1,
      folded: rand() < 0.2,
    };
    ops.push({ op: "addTrack", track });
  }
  return applyAll(emptyBeat(), ops).beat;
}

/** Applies diffBeats(a, b) to a; returns the result and any refused ops. */
function rebuild(a: Beat, b: Beat) {
  const r = applyAll(a, diffBeats(a, b));
  return { beat: r.beat, errors: r.errors };
}

describe("going from one beat to another", () => {
  test("2,000 random pairs each rebuild exactly", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const rand = mulberry32(seed);
      const a = randomBeat(rand);
      const b = randomBeat(rand);
      const r = rebuild(a, b);
      if (r.errors.length || JSON.stringify(r.beat) !== JSON.stringify(b))
        throw new Error(
          `seed ${seed}: ${r.errors.join("; ") || "the beat differs"}`,
        );
    }
  });

  test("going back and forth returns the first beat", () => {
    const rand = mulberry32(7);
    const a = randomBeat(rand);
    const b = randomBeat(rand);
    expect(rebuild(rebuild(a, b).beat, a).beat).toEqual(a);
  });

  const base = applyAll(emptyBeat(), [
    {
      op: "addTrack",
      track: {
        id: "t",
        name: "Keys",
        kind: "melodic",
        sound: "synth:keys",
        hits: [],
        notes: [],
        levers: [
          { kind: "reverb", value: 0.5, note: "space" },
          { kind: "pan", value: 0.2 },
        ],
        mute: false,
        solo: false,
        folded: false,
      },
    },
  ]).beat;
  const first = base.tracks[0];
  if (!first) throw new Error("the base beat has no track");
  const withTrack = (t: Partial<Track>): Beat => ({
    ...base,
    tracks: [{ ...first, ...t }],
  });

  // Regression: setLever can't clear a note, so undoing "added a note to the
  // reverb" kept the note.
  test("a lever's dropped note is dropped", () => {
    const b = withTrack({
      levers: [
        { kind: "reverb", value: 0.5 },
        { kind: "pan", value: 0.2 },
      ],
    });
    expect(rebuild(base, b).beat).toEqual(b);
  });

  // Regression: set/removeLever can't reorder levers.
  test("levers come back in their order", () => {
    const b = withTrack({
      levers: [
        { kind: "pan", value: 0.2 },
        { kind: "reverb", value: 0.5, note: "space" },
      ],
    });
    expect(rebuild(base, b).beat).toEqual(b);
  });

  // Regression: no op changes a track's kind, so a track removed and added
  // back as drums under the same id stayed melodic.
  test("a track whose kind changed comes back as the other kind", () => {
    const b = withTrack({ kind: "drums", hits: [{ at: 0, vel: 0.9 }] });
    expect(rebuild(base, b).beat).toEqual(b);
  });
});
