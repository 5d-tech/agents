// Covers the song's live path (song.ts, studio.ts sceneEdit): what a scene's
// hand edit does to the beat and what the scene is sent back, and how a
// snapshot's parts are put together from the log.
// Real: Song.change, sceneEdit, BeatReplay. Faked: the turn (a plain object
// with the four members Song reads; `custom` records each event it is asked to
// send) and the log events.
// Accepts: a valid op applies and goes out as a `beat` event; a whole
// snapshot in parts rebuilds the beat. Rejects: a malformed op in an edit is
// dropped, the valid one beside it still applies, and the scene gets a
// resync snapshot; a snapshot part outside 0 <= part < of <= MAX_PARTS is
// ignored and never grows the parts list.
import { describe, expect, test } from "bun:test";
import type { AgentEvent, JsonValue } from "@portal-protocol/core/v1";
import { type Beat, emptyBeat, type WireOp } from "../src/beat.ts";
import {
  BEAT_EVENT,
  BeatReplay,
  MAX_PARTS,
  SNAPSHOT_EVENT,
  Song,
  type SongTurn,
} from "../src/song.ts";
import { sceneEdit } from "../src/studio.ts";

type Sent = { sceneId: string; name: string; data: JsonValue };

/** A turn that records what it sends to the scene. */
function fakeTurn(sent: Sent[]): SongTurn {
  let seq = 0;
  return {
    sessionId: "s",
    turnId: "t1",
    history: [],
    custom(sceneId, name, data) {
      sent.push({ sceneId, name, data });
      return {
        sessionId: "s",
        sequence: ++seq,
        createdAt: "2026-11-16T15:00:00Z",
        payload: { type: "custom", sceneId, name, data },
      };
    },
  };
}

const addDrums: WireOp = {
  op: "addTrack",
  track: {
    id: "drums",
    name: "Drums",
    kind: "drums",
    sound: "samples/drums/kick.wav",
  },
};

describe("a scene edit with a malformed op", () => {
  // Regression: an op that failed the wire check was dropped without the
  // scene being told, so its copy of the beat drifted from the harness's.
  test("applies the valid op and sends the scene a resync snapshot", () => {
    const { ops, rejected } = sceneEdit({
      ops: [{ op: "addTrack", track: "not a track" }, addDrums],
    });
    expect(ops).toEqual([addDrums]);
    expect(rejected).toBe(1);

    const sent: Sent[] = [];
    const song = new Song();
    const ctx = fakeTurn(sent);
    const r = song.change(ctx, "studio", ops, { resync: true, rejected });
    expect(r.beat.tracks.map((t) => t.id)).toEqual(["drums"]);
    expect(sent.map((s) => s.name)).toEqual([BEAT_EVENT, SNAPSHOT_EVENT]);
    const snap = sent[1]?.data;
    expect(snap).toMatchObject({ part: 0, of: 1 });
  });

  test("with every op valid sends the ops and no snapshot", () => {
    const { ops, rejected } = sceneEdit({ ops: [addDrums] });
    const sent: Sent[] = [];
    new Song().change(fakeTurn(sent), "studio", ops, {
      resync: true,
      rejected,
    });
    expect(sent.map((s) => s.name)).toEqual([BEAT_EVENT]);
  });
});

/** A `beatSnapshot` event carrying `data`. */
function snapshotEvent(data: JsonValue): AgentEvent {
  return {
    sessionId: "s",
    sequence: 1,
    createdAt: "2026-11-16T15:00:00Z",
    payload: { type: "custom", sceneId: "studio", name: SNAPSHOT_EVENT, data },
  };
}

describe("snapshot parts in the log", () => {
  const beat: Beat = { ...emptyBeat(), tempo: 101 };
  const json = JSON.stringify(beat);
  const half = Math.ceil(json.length / 2);

  test("two parts in order rebuild the beat", () => {
    const replay = new BeatReplay();
    replay.take(snapshotEvent({ part: 0, of: 2, chunk: json.slice(0, half) }));
    replay.take(snapshotEvent({ part: 1, of: 2, chunk: json.slice(half) }));
    expect(replay.state.beat.tempo).toBe(101);
  });

  // Regression: parts[part] = chunk grew the list to any index the log named.
  test("a part past `of` is ignored, and the real parts still rebuild", () => {
    const replay = new BeatReplay();
    replay.take(snapshotEvent({ part: 0, of: 2, chunk: json.slice(0, half) }));
    replay.take(snapshotEvent({ part: 5, of: 2, chunk: "stray" }));
    replay.take(snapshotEvent({ part: 1, of: 2, chunk: json.slice(half) }));
    expect(replay.state.beat.tempo).toBe(101);
  });

  test("a negative, fractional or huge part index is ignored", () => {
    const replay = new BeatReplay();
    for (const part of [-1, 0.5, 1_000_000_000]) {
      replay.take(snapshotEvent({ part, of: part + 1, chunk: json }));
      replay.take(snapshotEvent({ part: 0, of: part, chunk: json }));
    }
    expect(replay.state.beat).toEqual(emptyBeat());
  });

  test("a snapshot of more than MAX_PARTS parts is ignored whole", () => {
    const replay = new BeatReplay();
    const of = MAX_PARTS + 1;
    const size = Math.ceil(json.length / of);
    for (let part = 0; part < of; part++)
      replay.take(
        snapshotEvent({
          part,
          of,
          chunk: json.slice(part * size, (part + 1) * size),
        }),
      );
    expect(replay.state.beat).toEqual(emptyBeat());
  });
});
