// Covers the song's versions (versions.ts), which list_versions and
// restore_version read when the person asks the artist to undo or go back.
// Real: versionsFromHistory over Portal events, BeatReplay (song.ts),
// restoreOps, describeChange, ago. Faked: the log, built here as plain
// AgentEvents (turnStart, `beat` / `beatSnapshot` custom events, turnEnd).
// Accepts: one version per turn that changed the beat, credited to whoever
// made it; going back rebuilds that version exactly and is tagged for the
// studio. Rejects: turns that left the beat as it was add no version.
import { describe, expect, test } from "bun:test";
import {
  type AgentEvent,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";
import {
  applyAll,
  type Beat,
  emptyBeat,
  type Op,
  type Track,
} from "../src/beat.ts";
import {
  ago,
  describeChange,
  restoreOps,
  restoreTag,
  versionsFromHistory,
} from "../src/versions.ts";

/** `list[i]`: every index used here is one the test just built. */
function at<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`the test has no item ${i}`);
  return item;
}

/** Ops as the wire carries them, which is JSON. */
function wire(ops: Op[]): JsonValue[] {
  const json = parseJsonText(JSON.stringify(ops));
  if (!Array.isArray(json)) throw new Error("ops did not encode as a list");
  return json;
}

/** Builds a log one turn at a time, with a clock. */
class Log {
  events: AgentEvent[] = [];
  private seq = 0;
  private turn = 0;
  private now = Date.parse("2026-11-16T15:00:00Z");
  private push(payload: AgentEvent["payload"]) {
    this.events.push({
      sessionId: "s",
      sequence: ++this.seq,
      createdAt: new Date(this.now).toISOString(),
      payload,
    });
  }
  /** One turn whose `beat` events carry `batches` of ops. */
  turn_(...batches: Op[][]) {
    const turnId = `t${++this.turn}`;
    this.now += 60_000;
    this.push({ type: "turnStart", turnId });
    for (const ops of batches)
      this.push({
        type: "custom",
        sceneId: "studio",
        name: "beat",
        data: { ops: wire(ops) },
      });
    this.push({ type: "turnEnd", turnId, stopReason: "endTurn" });
    return this;
  }
  /** One turn that sends the whole beat as a snapshot. */
  snapshot(beat: Beat) {
    const turnId = `t${++this.turn}`;
    this.push({ type: "turnStart", turnId });
    this.push({
      type: "custom",
      sceneId: "studio",
      name: "beatSnapshot",
      data: { part: 0, of: 1, chunk: JSON.stringify(beat) },
    });
    this.push({ type: "turnEnd", turnId, stopReason: "endTurn" });
    return this;
  }
}

const track = (id: string, name: string): Track => ({
  id,
  name,
  kind: "drums",
  sound: "samples/drums/kick.wav",
  hits: [{ at: 0, vel: 0.9 }],
  notes: [],
  levers: [],
  mute: false,
  solo: false,
  folded: false,
});
const addDrums: Op[] = [{ op: "addTrack", track: track("drums", "Drums") }];
const addBass: Op[] = [
  {
    op: "addTrack",
    track: {
      ...track("bass", "Bass"),
      kind: "melodic",
      hits: [],
      sound: "synth:bass",
    },
  },
];
/** A hand edit, marked by the scene like every edit it sends. */
const handHit: Op[] = [
  { op: "setHit", id: "drums", at: 4, vel: 0.8, by: "abc123:1" },
];

describe("the versions in a log", () => {
  test("each turn that changed the beat is one version, credited to its author", () => {
    const log = new Log()
      .turn_(addDrums)
      .turn_(handHit)
      .turn_(addBass, [{ op: "setTransport", tempo: 95 }]);
    const v = versionsFromHistory(log.events);
    expect(v.map((x) => [x.n, x.by, x.what])).toEqual([
      [1, "artist", "added Drums"],
      [2, "you", "changed the Drums part"],
      [3, "artist", "added Bass, tempo 95"],
    ]);
    expect(at(v, 2).at).toBe("2026-11-16T15:03:00.000Z");
  });

  test("a turn that changed nothing adds no version", () => {
    const log = new Log()
      .turn_(addDrums)
      .turn_()
      .turn_(
        [{ op: "updateTrack", id: "drums", mute: true, by: "abc123:2" }],
        [{ op: "updateTrack", id: "drums", mute: false, by: "abc123:3" }],
      );
    expect(versionsFromHistory(log.events).map((x) => x.n)).toEqual([1]);
  });

  test("a snapshot carries the beat on", () => {
    const beat = applyAll(emptyBeat(), [...addDrums, ...addBass]).beat;
    const log = new Log()
      .turn_(addDrums)
      .snapshot(beat)
      .turn_([{ op: "setTransport", tempo: 100 }]);
    const v = versionsFromHistory(log.events);
    expect(v.map((x) => x.what)).toEqual([
      "added Drums",
      "added Bass",
      "tempo 100",
    ]);
    expect(at(v, 2).beat.tracks.map((t) => t.id)).toEqual(["drums", "bass"]);
  });

  // Going back is a change like any other: it is a version of its own, and
  // the version it went back from is still there.
  test("going back keeps every version", () => {
    const log = new Log().turn_(addDrums).turn_(addBass);
    const v1 = at(versionsFromHistory(log.events), 0);
    const now = at(versionsFromHistory(log.events), 1).beat;
    log.turn_(restoreOps(now, v1));
    const v = versionsFromHistory(log.events);
    expect(v.map((x) => [x.by, x.what])).toEqual([
      ["artist", "added Drums"],
      ["artist", "added Bass"],
      ["artist", "removed Bass"],
    ]);
    expect(at(v, 2).beat).toEqual(v1.beat);
  });
});

describe("going back to a version", () => {
  test("rebuilds that version exactly, from any beat", () => {
    const log = new Log()
      .turn_(addDrums)
      .turn_(handHit)
      .turn_(addBass, [{ op: "setTransport", tempo: 140, bars: 8 }]);
    const v = versionsFromHistory(log.events);
    for (const from of v)
      for (const to of v)
        expect(applyAll(from.beat, restoreOps(from.beat, to)).beat).toEqual(
          to.beat,
        );
  });

  test("tags its ops so the studio names the step", () => {
    const log = new Log().turn_(addDrums).turn_(addBass);
    const v = versionsFromHistory(log.events);
    const ops = restoreOps(at(v, 1).beat, at(v, 0));
    expect(ops.length).toBeGreaterThan(0);
    expect(ops.every((o) => o.by === restoreTag(1))).toBe(true);
  });

  test("from the version itself, there is nothing to do", () => {
    const v = versionsFromHistory(new Log().turn_(addDrums).events);
    expect(restoreOps(at(v, 0).beat, at(v, 0))).toEqual([]);
  });
});

describe("naming a change", () => {
  test("a beat that didn't change is small changes", () => {
    expect(describeChange(emptyBeat(), emptyBeat())).toBe("small changes");
  });

  test("more than four kinds of change are counted", () => {
    const b = applyAll(emptyBeat(), [
      ...addDrums,
      ...addBass,
      { op: "addTrack", track: track("hats", "Hats") },
      { op: "addTrack", track: track("clap", "Clap") },
      { op: "setTransport", tempo: 100 },
      { op: "setTheme", theme: "funk-70s" },
    ]).beat;
    expect(describeChange(emptyBeat(), b)).toBe(
      "the look, added Drums, added Bass, added Hats and 2 more",
    );
  });

  test("how long ago is in words", () => {
    const now = Date.parse("2026-11-16T15:30:00Z");
    expect(ago("2026-11-16T15:29:50Z", now)).toBe("just now");
    expect(ago("2026-11-16T15:26:00Z", now)).toBe("4 min ago");
    expect(ago("2026-11-16T13:30:00Z", now)).toBe("2 h ago");
    expect(ago(undefined, now)).toBe("earlier");
  });
});
