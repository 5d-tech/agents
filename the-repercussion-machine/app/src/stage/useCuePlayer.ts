import { useEffect, useRef, useState } from "react";
import type { Action, Look } from "../contract";
import type { Entry } from "../store";

/** Where a cue is being played: its line id, and whether it is replayed. */
export interface CueContext {
  id: string;
  /** Set for entries that arrived during replay: apply the result, perform nothing. */
  instant: boolean;
}

/**
 * One performer per action in the contract. The player waits for each
 * promise before the next cue, so a script reads like stage directions. An
 * action added to the contract fails to compile until it has a performer.
 */
export type Performers = {
  [K in Action["kind"]]: (
    action: Extract<Action, { kind: K }>,
    cue: CueContext,
  ) => Promise<void> | void;
};

/** What the stage can do. */
export interface Actors {
  user: (id: string, text: string, instant: boolean) => void;
  look: (look: Look) => void;
  perform: Performers;
}

/**
 * Plays the store's timeline from the start, one entry at a time. Returns
 * true while a live script is being performed.
 */
export function useCuePlayer(timeline: Entry[], actors: Actors): boolean {
  const cursor = useRef(0);
  const running = useRef(false);
  const latest = useRef({ timeline, actors });
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    latest.current = { timeline, actors };
  });

  useEffect(() => {
    if (running.current || cursor.current >= timeline.length) return;
    running.current = true;
    (async () => {
      for (;;) {
        const { timeline: all, actors: act } = latest.current;
        const entry = all[cursor.current];
        if (!entry) break;
        cursor.current += 1;
        if (entry.kind === "user") {
          act.user(entry.id, entry.text, entry.replay);
          continue;
        }
        if (!entry.replay) setPlaying(true);
        let line = 0;
        for (const cue of entry.script.cues) {
          const a = latest.current.actors;
          a.look(cue.look);
          if (cue.action)
            await perform(a.perform, cue.action, {
              id: `${entry.id}-${line++}`,
              instant: entry.replay,
            });
        }
        setPlaying(false);
      }
      running.current = false;
    })();
  }, [timeline]);

  return playing;
}

function perform(
  performers: Performers,
  action: Action,
  cue: CueContext,
): Promise<void> | void {
  // SAFETY: `performers` has one entry per action kind, and the entry for
  // `action.kind` takes exactly that action; TypeScript cannot correlate the
  // two through a union.
  const run = performers[action.kind] as (
    a: Action,
    c: CueContext,
  ) => Promise<void> | void;
  return run(action, cue);
}
