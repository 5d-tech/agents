// The song's versions, read from the Portal log, so the artist can undo or go
// back to an earlier version when the person asks ("undo that", "go back to
// before the bass"). A version is the beat at the end of a turn that changed
// it: the artist's turn, or one of the person's hand-edit batches (undo and
// redo in the studio included). Going back is itself a change (diffBeats from
// the beat now to the old one), so it is saved in the log like any other and
// can be undone in turn: no version is ever lost.

import type { AgentEvent } from "@portal-protocol/core/v1";
import {
  type Beat,
  diffBeats,
  emptyBeat,
  type Op,
  type WireOp,
} from "./beat.ts";
import { BeatReplay } from "./song.ts";

/** Who made a version. */
export type Author = "you" | "artist";

/** One version of the song. `n` counts from 1, the oldest. */
export type Version = {
  n: number;
  at: string | undefined;
  by: Author;
  what: string;
  beat: Beat;
};

/** `by` on the ops that go back to version n, so the studio can name the step. */
export const restoreTag = (n: number) => `restore:${n}`;

/** Ops the person sent: the scene marks each with its id (`<cid>:<seq>`). */
const fromScene = (op: WireOp) =>
  op.by !== undefined && !op.by.startsWith("restore:");

/** The versions in the log, oldest first. A turn whose changes left the beat
 * as it was (a tweak and its undo in one batch) adds none. */
export function versionsFromHistory(history: readonly AgentEvent[]): Version[] {
  const replay = new BeatReplay();
  const out: Version[] = [];
  let last: Beat = emptyBeat();
  let by: Author | undefined;
  for (const event of history) {
    const ops = replay.take(event);
    if (ops.length)
      by = ops.every(fromScene)
        ? by === "artist"
          ? "artist"
          : "you"
        : "artist";
    if (event.payload.type !== "turnEnd") continue;
    const beat = replay.state.beat;
    // A turn whose only change is a snapshot (the studio opening, a resync)
    // is the agent's.
    if (JSON.stringify(beat) !== JSON.stringify(last)) {
      out.push({
        n: out.length + 1,
        at: event.createdAt,
        by: by ?? "artist",
        what: describeChange(last, beat),
        beat,
      });
      last = beat;
    }
    by = undefined;
  }
  return out;
}

/** A short plain description of what turned `a` into `b`. */
export function describeChange(a: Beat, b: Beat): string {
  const name = (id: string) =>
    (b.tracks.find((t) => t.id === id) ?? a.tracks.find((t) => t.id === id))
      ?.name ?? id;
  const parts = new Set<string>();
  for (const op of diffBeats(a, b)) {
    switch (op.op) {
      case "addTrack":
        parts.add(
          a.tracks.some((t) => t.id === op.track.id)
            ? `rebuilt ${op.track.name}`
            : `added ${op.track.name}`,
        );
        break;
      case "removeTrack":
        if (!b.tracks.some((t) => t.id === op.id))
          parts.add(`removed ${name(op.id)}`);
        break;
      case "updateTrack":
        if (op.sound !== undefined)
          parts.add(`changed the sound of ${name(op.id)}`);
        else if (op.name !== undefined) parts.add(`renamed ${name(op.id)}`);
        else if (op.mute !== undefined || op.solo !== undefined)
          parts.add(`mute/solo on ${name(op.id)}`);
        break;
      case "setHits":
      case "setNotes":
        parts.add(`changed the ${name(op.id)} part`);
        break;
      case "setLever":
      case "removeLever":
        parts.add(`effects on ${name(op.id)}`);
        break;
      case "moveTrack":
        parts.add("track order");
        break;
      case "setTransport":
        if (op.tempo !== undefined) parts.add(`tempo ${op.tempo}`);
        if (op.root !== undefined || op.scale !== undefined)
          parts.add(`key ${b.root} ${b.scale}`);
        if (op.bars !== undefined) parts.add(`${op.bars} bars`);
        if (op.swing !== undefined) parts.add("swing");
        break;
      case "setTheme":
      case "setLook":
        parts.add("the look");
        break;
      case "setPersona":
        parts.add("the artist");
        break;
    }
  }
  const list = [...parts];
  if (!list.length) return "small changes";
  return list.length > 4
    ? `${list.slice(0, 4).join(", ")} and ${list.length - 4} more`
    : list.join(", ");
}

/** How long ago `at` was, in words ("4 min ago"). */
export function ago(at: string | undefined, now: number): string {
  if (!at) return "earlier";
  const min = Math.round((now - Date.parse(at)) / 60_000);
  if (!(min >= 1)) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

/** The ops that take `now` back to `version`, tagged so the studio names the
 * step "went back to version n". */
export function restoreOps(now: Beat, version: Version): Op[] {
  return diffBeats(now, version.beat).map((op) => ({
    ...op,
    by: restoreTag(version.n),
  }));
}
