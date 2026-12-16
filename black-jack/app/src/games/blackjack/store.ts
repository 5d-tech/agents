// The blackjack table's scene state. The casino host (app/src/casino/host.ts)
// subscribes to `window.scene` when the app loads, before React renders (a
// handler registered later could miss the replay), and routes blackjack's
// events here through `blackjackScene`.
//
// Rendering rule: the table is ALWAYS rendered from the latest bj.state
// (TableView). The cue timeline only decides how fast the scene catches up
// to it: which of the new cards are still "in the dealer's hand", which hole
// card has not been flipped yet, which line is being said. Replay applies the
// state at once, with no motion and no voice.

import type {
  AgentEvent,
  JsonValue,
  SceneStatus,
} from "@portal-protocol/core/v1";
import { useSyncExternalStore } from "react";
import {
  readSayEvent,
  readTableView,
  readTeachEvent,
} from "../../../../src/games/blackjack/contract/read-view.ts";
import {
  EVENT_TEACH,
  type TeachEvent,
  type TeachView,
} from "../../../../src/games/blackjack/contract/teach.ts";
import {
  type Cue,
  EVENT_SAY,
  EVENT_STATE,
  type SayEvent,
  type TableView,
} from "../../../../src/games/blackjack/contract/view.ts";
import type { JsonRecord } from "../../../../src/shared/json.ts";
import { actor } from "../../delphine/actor";
import { scene } from "../../scene/bridge";
import { voice } from "../../voice/speech";

export interface Effect {
  id: number;
  kind: "chips" | "shuffle" | "coach";
  detail: string;
  hand?: number | "insurance";
  amount?: number;
}

export interface Snapshot {
  view: TableView | null;
  status: SceneStatus;
  /** Card ids in the view that the dealer has not dealt yet (timeline). */
  undealt: ReadonlySet<string>;
  /** Card ids shown face down until their flip cue plays. */
  unflipped: ReadonlySet<string>;
  /** True while the cue timeline is playing. */
  playing: boolean;
  /** Short-lived visual effects (chip moves, shuffle, coach sparkles). */
  effects: readonly Effect[];
  /** A command was sent and its state has not arrived yet. */
  pending: boolean;
  /** The last refusal the host or agent gave a command. */
  error: string | null;
  /** The LLM teacher's layer: the newest of bj.state's and bj.teach's. */
  teach: TeachView | null;
}

let snapshot: Snapshot = {
  view: null,
  status: { mode: "replay", busy: true, visible: true },
  undealt: new Set(),
  unflipped: new Set(),
  playing: false,
  effects: [],
  pending: false,
  error: null,
  teach: null,
};
const listeners = new Set<() => void>();

function update(patch: Partial<Snapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const l of listeners) l();
}

// ---------------------------------------------------------------------------
// Cue timeline
// ---------------------------------------------------------------------------

const DURATION = {
  deal: 300,
  flip: 420,
  shuffle: 1100,
  burn: 250,
  split: 320,
  chips: 260,
  beat: 0,
  gesture: 120,
  say: 140,
  coach: 0,
} satisfies Record<Cue["k"], number>;

let timeline: {
  cues: Cue[];
  index: number;
  timer: number | undefined;
  view: TableView;
} | null = null;
/** Banter that arrived while the timeline was still dealing; said after it. */
let deferredBanter: SayEvent | null = null;

function sayBanter(say: SayEvent): void {
  const view = snapshot.view;
  // Banter is only worth saying while its moment is still on the table.
  if (
    !view ||
    say.gameId !== view.gameId ||
    say.round !== view.round ||
    view.seq - say.seq > 1
  )
    return;
  voice.say({
    id: say.id,
    text: say.text,
    emotion: say.emotion,
    gesture: say.gesture,
    channel: say.channel,
  });
}

function flushBanter(): void {
  const say = deferredBanter;
  deferredBanter = null;
  if (say) sayBanter(say);
}
let effectId = 0;

function addEffect(effect: Omit<Effect, "id">, ttl = 1400): void {
  const id = ++effectId;
  update({ effects: [...snapshot.effects, { ...effect, id }] });
  window.setTimeout(
    () => update({ effects: snapshot.effects.filter((e) => e.id !== id) }),
    ttl,
  );
}

/** Plays one cue's side effects (voice, dealer motion, fx). */
function perform(cue: Cue, view: TableView): void {
  switch (cue.k) {
    case "deal": {
      const undealt = new Set(snapshot.undealt);
      undealt.delete(cue.cardId);
      update({ undealt });
      actor.emit({ kind: "deal", to: cue.to, hands: view.hands.length });
      break;
    }
    case "flip": {
      const unflipped = new Set(snapshot.unflipped);
      unflipped.delete(cue.cardId);
      update({ unflipped });
      actor.emit({ kind: "flip" });
      break;
    }
    case "shuffle":
      actor.emit({ kind: "shuffle" });
      addEffect({ kind: "shuffle", detail: `shoe ${cue.shoe}` }, 1600);
      break;
    case "chips":
      actor.emit({ kind: "chips", dir: cue.dir });
      addEffect(
        { kind: "chips", detail: cue.dir, hand: cue.hand, amount: cue.amount },
        1500,
      );
      break;
    case "say":
      voice.say({
        id: cue.id,
        text: cue.text,
        emotion: cue.emotion,
        gesture: cue.gesture,
        channel: cue.channel,
        interrupt: cue.interrupt,
      });
      break;
    case "gesture":
      actor.emit({ kind: "gesture", gesture: cue.gesture });
      break;
    case "coach":
      addEffect({ kind: "coach", detail: cue.effect }, 1800);
      break;
    default:
      break;
  }
}

function step(): void {
  if (!timeline) return;
  const t = timeline;
  const cue = t.cues[t.index];
  if (!cue) {
    timeline = null;
    update({ playing: false, undealt: new Set(), unflipped: new Set() });
    flushBanter();
    return;
  }
  t.index += 1;
  perform(cue, t.view);
  const wait = cue.k === "beat" ? cue.ms : (DURATION[cue.k] ?? 100);
  t.timer = window.setTimeout(step, wait);
}

/** Finishes the running timeline at once (a newer state arrived). Speech
 * already queued keeps playing; motion and card reveals snap to the end. */
function fastForward(): void {
  if (!timeline) return;
  window.clearTimeout(timeline.timer);
  for (const cue of timeline.cues.slice(timeline.index)) {
    if (cue.k === "say")
      voice.say({
        id: cue.id,
        text: cue.text,
        emotion: cue.emotion,
        gesture: cue.gesture,
        channel: cue.channel,
        interrupt: cue.interrupt,
      });
  }
  timeline = null;
  update({ playing: false, undealt: new Set(), unflipped: new Set() });
}

/** The teaching layer comes from two places (every bj.state, and the
 * teacher's own bj.teach events between turns); the higher seq wins. Turning
 * the teacher off arrives as a bj.state with teach: null. */
function newerTeach(
  current: TeachView | null,
  next: TeachView | null,
): TeachView | null {
  if (!next) return null;
  if (!current || next.seq >= current.seq) return next;
  return current;
}

/** "+2" and "−1" read aloud as "plus 2" and "minus 1". */
function speakable(text: string): string {
  return text
    .replace(/(^|[\s(])\+(\d)/g, "$1plus $2")
    .replace(/(^|[\s(])[−-](\d)/g, "$1minus $2");
}

function applyTeach(event: TeachEvent, live: boolean): void {
  update({ teach: newerTeach(snapshot.teach, event.view) });
  if (!live) return;
  const op = event.op;
  if (op.type === "say") {
    // The text was filled in from the engine; speak the stored line.
    const line = event.view.chat.find((c) => c.id === op.id);
    if (line)
      voice.say({
        id: `teach:${op.id}`,
        text: speakable(line.text),
        emotion: op.emotion,
        gesture: op.gesture,
        channel: "coach",
      });
  }
  if (op.type === "mark") addEffect({ kind: "coach", detail: "mark" }, 900);
}

function applyState(view: TableView, live: boolean): void {
  const current = snapshot.view;
  if (current && current.gameId === view.gameId && view.seq < current.seq)
    return;
  update({
    teach: view.teach === null ? null : newerTeach(snapshot.teach, view.teach),
  });
  fastForward();
  if (current && current.gameId !== view.gameId) voice.clear();
  if (!live || view.cues.length === 0) {
    update({
      view,
      pending: false,
      error: view.refused ? view.refused.reason : null,
    });
    return;
  }
  const undealt = new Set(
    view.cues.flatMap((c) => (c.k === "deal" ? [c.cardId] : [])),
  );
  const unflipped = new Set(
    view.cues.flatMap((c) => (c.k === "flip" ? [c.cardId] : [])),
  );
  update({
    view,
    undealt,
    unflipped,
    playing: true,
    pending: false,
    error: view.refused ? view.refused.reason : null,
  });
  if (view.prefs) voice.setVoiceOn(view.prefs.voice);
  timeline = { cues: view.cues, index: 0, timer: undefined, view };
  step();
}

// ---------------------------------------------------------------------------
// Host wiring (registered before the first await anywhere in the app)
// ---------------------------------------------------------------------------

/** The blackjack table's part of the casino host (app/src/casino/host.ts),
 * which is the one subscriber to `window.scene` and routes events here. */
export const blackjackScene = {
  /** Blackjack's view from the casino's initial state. */
  init(view: JsonValue | undefined): void {
    const read = readTableView(view);
    if (read) applyState(read, false);
  },

  /** One event of the log; false when it is not blackjack's. */
  event(event: AgentEvent, replay: boolean): boolean {
    const payload = event.payload;
    // Only the agent's output: an echo of this scene's own input has a commandId.
    if (payload.type !== "custom" || event.commandId) return false;
    if (payload.name === EVENT_STATE) {
      const view = readTableView(payload.data);
      if (view) applyState(view, !replay);
      return true;
    }
    if (payload.name === EVENT_TEACH) {
      const teach = readTeachEvent(payload.data);
      if (teach) applyTeach(teach, !replay);
      return true;
    }
    if (payload.name === EVENT_SAY) {
      if (replay) return true;
      const say = readSayEvent(payload.data);
      if (!say) return true;
      // Let the dealer finish dealing and calling first.
      if (timeline) deferredBanter = say;
      else sayBanter(say);
      return true;
    }
    return false;
  },

  status(status: SceneStatus): void {
    update({ status });
    // If a turn ended without a new state (an agent error), unlock the UI.
    if (!status.busy && snapshot.pending) {
      window.setTimeout(() => {
        if (snapshot.pending && !snapshot.status.busy)
          update({ pending: false, error: "no-answer" });
      }, 2000);
    }
    if (status.mode === "live" && snapshot.view)
      voice.setVoiceOn(snapshot.view.prefs.voice);
  },

  /** The player left the table: stop the timeline where it is. */
  leave(): void {
    fastForward();
  },
};

/** Sends a command. The UI waits for the next bj.state; a refusal by the
 * host (busy, hidden) is shown and forgotten. */
export async function send(name: string, data: JsonRecord = {}): Promise<void> {
  if (snapshot.pending) return;
  update({ pending: true, error: null });
  try {
    await scene.send(name, data);
  } catch (error) {
    update({
      pending: false,
      error: error instanceof Error ? error.message : "refused",
    });
  }
}

export function canAct(s: Snapshot = snapshot): boolean {
  return (
    s.status.mode === "live" && !s.status.busy && s.status.visible && !s.pending
  );
}

export function useTable(): Snapshot {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

export function getSnapshot(): Snapshot {
  return snapshot;
}
