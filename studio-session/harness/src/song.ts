// The song's persistence: the beat lives in the Portal log and nowhere else.
//
// Every change goes out as a `beat` custom event carrying `{ ops }`; every
// SNAPSHOT_EVERY ops, a full `beatSnapshot` follows, split into parts when it
// is large, so a replay starts from the last one. Reload, return and riff all
// replay the same log (a riff copies it through the last turnEnd), so the
// scene and the harness rebuild the identical beat with no other store.

import {
  type AgentEvent,
  type JsonObject,
  type JsonValue,
  parseJsonText,
  type TurnOutputContext,
} from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
  applyAll,
  type Beat,
  emptyBeat,
  parseBeat,
  type WireOp,
} from "./beat.ts";
import { OpT } from "./ops.ts";

/** The custom event that carries beat ops. */
export const BEAT_EVENT = "beat";
/** The custom event that carries a whole beat, possibly in parts. */
export const SNAPSHOT_EVENT = "beatSnapshot";
/** Ops between snapshots. */
const SNAPSHOT_EVERY = 50;
/** Under the protocol's 64 KiB per custom event, with room for the envelope. */
const MAX_EVENT_BYTES = 48_000;

/** The most parts a snapshot may be sent in (a whole beat is far smaller). */
export const MAX_PARTS = 64;

/** What `Song` needs of a turn: who it is, its log, and where to send a custom
 * event. (A narrow type, so a test can supply it with a plain object.) */
export type SongTurn = Pick<
  TurnOutputContext,
  "sessionId" | "turnId" | "history" | "custom"
>;

/** The beat as of some point in the log, and ops since its last snapshot. */
type SongState = { beat: Beat; since: number };

/** The `beat` event's data: a list of ops, each checked on its own. */
const OpsEvent = Type.Object({ ops: Type.Array(Type.Unknown()) });
/** The `beatSnapshot` event's data: one part of the beat's JSON text. */
const SnapshotPart = Type.Object({
  part: Type.Integer({ minimum: 0 }),
  of: Type.Integer({ minimum: 1, maximum: MAX_PARTS }),
  chunk: Type.Optional(Type.String()),
});

/** Follows the beat through the log, one event at a time: `beat` events
 * apply their ops; a whole `beatSnapshot` replaces the beat. Parts of a
 * snapshot that never finished are ignored. */
export class BeatReplay {
  state: SongState = { beat: emptyBeat(), since: 0 };
  private parts: string[] = [];

  /** Takes one event; returns the ops it applied (none for a snapshot). */
  take(event: AgentEvent): WireOp[] {
    const p = event.payload;
    if (p.type !== "custom" || event.commandId) return [];
    const data = p.data ?? {};
    if (p.name === BEAT_EVENT && Value.Check(OpsEvent, data)) {
      // An op that isn't one is dropped, as one that can't apply is.
      const ops = data.ops.filter((op): op is WireOp => Value.Check(OpT, op));
      const r = applyAll(this.state.beat, ops);
      this.state = {
        beat: r.beat,
        since: this.state.since + data.ops.length,
      };
      return r.applied;
    }
    if (p.name === SNAPSHOT_EVENT && Value.Check(SnapshotPart, data)) {
      const { part, of } = data;
      // A part outside 0..of-1 is ignored, so no index grows the array.
      if (part >= of) return [];
      if (part === 0) this.parts = [];
      this.parts[part] = data.chunk ?? "";
      if (
        part === of - 1 &&
        this.parts.filter((x) => x !== undefined).length === of
      ) {
        // A broken snapshot is skipped; the ops before it still count.
        const beat = parseBeat(parseJsonText(this.parts.join("")));
        if (beat) this.state = { beat, since: 0 };
        this.parts = [];
      }
    }
    return [];
  }
}

/** Rebuilds the beat from the log: the last whole snapshot, then the ops
 * after it. */
export function songFromHistory(history: readonly AgentEvent[]): SongState {
  const replay = new BeatReplay();
  for (const event of history) replay.take(event);
  return replay.state;
}

/** Each session's beat, carried through the turn (the log holds this turn's
 * events only once the turn is over). */
export class Song {
  private current = new Map<string, { turnId: string } & SongState>();

  /** This session's state for this turn. */
  private held(ctx: SongTurn) {
    const held = this.current.get(ctx.sessionId);
    if (held && held.turnId === ctx.turnId) return held;
    const fresh = { turnId: ctx.turnId, ...songFromHistory(ctx.history) };
    this.current.set(ctx.sessionId, fresh);
    return fresh;
  }

  /** Drops every session not in `live` (closed chats). A dropped session
   * that comes back is rebuilt from its log. */
  keepOnly(live: ReadonlySet<string>): void {
    for (const id of this.current.keys())
      if (!live.has(id)) this.current.delete(id);
  }

  /** The beat as it stands in this turn. */
  beat(ctx: SongTurn): Beat {
    return this.held(ctx).beat;
  }

  /**
   * Applies ops and sends the ones that applied to the scene. With `resync`
   * (ops the scene already applied to its own copy), a rejected op sends a
   * snapshot so the scene's copy matches again; `rejected` counts the ops the
   * caller dropped before they got here, which the scene applied too.
   * Returns what didn't apply.
   */
  change(
    ctx: SongTurn,
    sceneId: string | undefined,
    ops: readonly WireOp[],
    { resync = false, rejected = 0 } = {},
  ) {
    const held = this.held(ctx);
    const r = applyAll(held.beat, ops);
    // Grouped before the beat changes: an op over the event cap throws and
    // leaves the beat as it was, so it never holds what the scene lacks.
    const groups = batches(r.applied);
    held.beat = r.beat;
    if (sceneId) {
      for (const batch of groups)
        ctx.custom(sceneId, BEAT_EVENT, { ops: batch });
      held.since += r.applied.length;
      if (
        (resync && (r.errors.length || rejected)) ||
        held.since >= SNAPSHOT_EVERY
      )
        this.snapshot(ctx, sceneId);
    }
    return { beat: r.beat, errors: r.errors };
  }

  /** Sends the whole beat, in parts when it is over the event cap. */
  snapshot(ctx: SongTurn, sceneId: string): void {
    const held = this.held(ctx);
    const json = JSON.stringify(held.beat);
    // Characters, not bytes: one can take up to 6 bytes once escaped in the
    // event's JSON (a \uXXXX), so a part of MAX/6 always fits.
    const size = Math.floor(MAX_EVENT_BYTES / 6);
    const of = Math.max(1, Math.ceil(json.length / size));
    for (let part = 0; part < of; part++) {
      const data: JsonObject = {
        part,
        of,
        chunk: json.slice(part * size, (part + 1) * size),
      };
      ctx.custom(sceneId, SNAPSHOT_EVENT, data);
    }
    held.since = 0;
  }
}

/** Ops grouped so that each group fits in one event, each as wire JSON. */
function batches(ops: readonly WireOp[]): JsonValue[][] {
  const out: JsonValue[][] = [];
  let cur: JsonValue[] = [];
  let size = 0;
  for (const op of ops) {
    const text = JSON.stringify(op);
    const n = Buffer.byteLength(text, "utf8");
    if (n > MAX_EVENT_BYTES)
      throw new Error(`a beat op of ${n} bytes is over the limit`);
    if (cur.length && size + n > MAX_EVENT_BYTES) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(op);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}
