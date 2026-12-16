// The scene state of one table beside blackjack (baccarat, hold'em). Same
// rule as blackjack's store: the table is always rendered from the latest
// state; the cue timeline only decides how fast the scene catches up to it
// (which cards are still in the dealer's hand, which line is being said).
// Replay applies the state at once, with no motion and no voice.

import type {
  AgentEvent,
  JsonValue,
  SceneStatus,
} from "@portal-protocol/core/v1";
import { useSyncExternalStore } from "react";
import type { JsonRecord } from "../../../src/shared/json.ts";
import type { Refusal, TableCue } from "../../../src/shared/table-cues.ts";
import { actor } from "../delphine/actor";
import { scene } from "../scene/bridge";
import { voice } from "../voice/speech";

/** What every table view has. */
export interface TableViewBase {
  seq: number;
  gameId: string;
  cues: TableCue[];
  refused?: Refusal;
}

export interface ChipEffect {
  id: number;
  dir: string;
  spot: string;
  amount: number;
}

export interface TableSnapshot<V> {
  view: V | null;
  status: SceneStatus;
  /** Card ids in the view that the dealer has not dealt yet. */
  undealt: ReadonlySet<string>;
  /** Card ids still face down until their flip cue. */
  unflipped: ReadonlySet<string>;
  /** The newest "act" cue per seat while the timeline plays it. */
  acting: { seat: number; action: string; amount?: number } | null;
  playing: boolean;
  chips: readonly ChipEffect[];
  pending: boolean;
  error: string | null;
}

export interface TableStore<V> {
  /** Called by the casino host. */
  init(view: JsonValue | undefined): void;
  event(event: AgentEvent, replay: boolean): boolean;
  status(status: SceneStatus): void;
  leave(): void;
  subscribe(listener: () => void): () => void;
  get(): TableSnapshot<V>;
  send(name: string, data?: JsonRecord): Promise<void>;
}

/** How long each cue holds the timeline, in ms. */
const DURATION = {
  shuffle: 1100,
  burn: 350,
  deal: 320,
  flip: 420,
  chips: 280,
  act: 650,
  say: 140,
  gesture: 120,
  beat: 0,
} satisfies Record<TableCue["k"], number>;

/** Maps a deal target ("player", "seat3") to the dealer's reach. */
export type ReachFor = (to: string) => { to: "dealer" | number; hands: number };

export function createTableStore<V extends TableViewBase>(
  stateEvent: string,
  read: (value: JsonValue | undefined) => V | null,
  reachFor: ReachFor,
): TableStore<V> {
  let snapshot: TableSnapshot<V> = {
    view: null,
    status: { mode: "replay", busy: true, visible: true },
    undealt: new Set(),
    unflipped: new Set(),
    acting: null,
    playing: false,
    chips: [],
    pending: false,
    error: null,
  };
  const listeners = new Set<() => void>();
  let timeline: {
    cues: TableCue[];
    index: number;
    timer: number | undefined;
  } | null = null;
  let chipId = 0;

  function update(patch: Partial<TableSnapshot<V>>): void {
    snapshot = { ...snapshot, ...patch };
    for (const l of listeners) l();
  }

  function speak(cue: Extract<TableCue, { k: "say" }>): void {
    voice.say({
      id: cue.id,
      text: cue.text,
      emotion: cue.emotion,
      gesture: cue.gesture,
      channel: cue.channel,
      interrupt: cue.interrupt,
    });
  }

  function perform(cue: TableCue): void {
    switch (cue.k) {
      case "deal": {
        const undealt = new Set(snapshot.undealt);
        undealt.delete(cue.cardId);
        update({ undealt });
        actor.emit({ kind: "deal", ...reachFor(cue.to) });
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
        break;
      case "chips": {
        const id = ++chipId;
        update({
          chips: [
            ...snapshot.chips,
            { id, dir: cue.dir, spot: cue.spot, amount: cue.amount },
          ],
        });
        if (cue.dir !== "bet") actor.emit({ kind: "chips", dir: cue.dir });
        window.setTimeout(
          () => update({ chips: snapshot.chips.filter((c) => c.id !== id) }),
          1400,
        );
        break;
      }
      case "act":
        update({
          acting: { seat: cue.seat, action: cue.action, amount: cue.amount },
        });
        break;
      case "say":
        speak(cue);
        break;
      case "gesture":
        actor.emit({ kind: "gesture", gesture: cue.gesture });
        break;
      default:
        break;
    }
  }

  function finish(): void {
    timeline = null;
    update({
      playing: false,
      undealt: new Set(),
      unflipped: new Set(),
      acting: null,
    });
  }

  function step(): void {
    const t = timeline;
    if (!t) return;
    const cue = t.cues[t.index];
    if (!cue) {
      finish();
      return;
    }
    t.index += 1;
    perform(cue);
    const wait = cue.k === "beat" ? cue.ms : DURATION[cue.k];
    t.timer = window.setTimeout(step, wait);
  }

  /** Snaps the running timeline to its end; queued speech keeps playing. */
  function fastForward(): void {
    if (!timeline) return;
    window.clearTimeout(timeline.timer);
    for (const cue of timeline.cues.slice(timeline.index))
      if (cue.k === "say") speak(cue);
    finish();
  }

  function apply(view: V, live: boolean): void {
    const current = snapshot.view;
    if (current && current.gameId === view.gameId && view.seq < current.seq)
      return;
    fastForward();
    const error = view.refused ? view.refused.reason : null;
    if (!live || view.cues.length === 0) {
      update({ view, pending: false, error });
      return;
    }
    const undealt = new Set(
      view.cues.flatMap((c) => (c.k === "deal" ? [c.cardId] : [])),
    );
    const unflipped = new Set(
      view.cues.flatMap((c) => (c.k === "flip" ? [c.cardId] : [])),
    );
    update({ view, undealt, unflipped, playing: true, pending: false, error });
    timeline = { cues: view.cues, index: 0, timer: undefined };
    step();
  }

  return {
    init(value) {
      const view = read(value);
      if (view) apply(view, false);
    },
    event(event, replay) {
      const payload = event.payload;
      if (
        payload.type !== "custom" ||
        event.commandId ||
        payload.name !== stateEvent
      )
        return false;
      const view = read(payload.data);
      if (view) apply(view, !replay);
      return true;
    },
    status(status) {
      update({ status });
      if (!status.busy && snapshot.pending) {
        window.setTimeout(() => {
          if (snapshot.pending && !snapshot.status.busy)
            update({ pending: false, error: "no-answer" });
        }, 2000);
      }
    },
    leave: fastForward,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => snapshot,
    async send(name, data = {}) {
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
    },
  };
}

/** The table's snapshot, re-rendering on every change. */
export function useTableSnapshot<V>(store: TableStore<V>): TableSnapshot<V> {
  return useSyncExternalStore(store.subscribe, store.get);
}

/** The player can act: live, not busy, visible, nothing pending. */
export function canAct<V>(s: TableSnapshot<V>): boolean {
  return (
    s.status.mode === "live" && !s.status.busy && s.status.visible && !s.pending
  );
}
