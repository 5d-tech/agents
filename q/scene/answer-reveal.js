// Presentation-only paced reveal of answer text. Reducer state, durable records and messageEnd text are never touched:
// the scene keeps a shown length per answer row here and renders a prefix of row.body.
/** Steady characters per second and maximum catch-up time. */
export const PACE = { cps: 40, capMs: 2000 };
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Widen a cut inside a grapheme to show the whole visible character. */
function wholeGrapheme(target, cut) {
  if (cut <= 0 || cut >= target.length) return cut;
  const { index, segment } = graphemes.segment(target).containing(cut - 1);
  return index + segment.length;
}

/** Advance at the steady rate, speeding up when the backlog would otherwise miss the deadline. */
export function nextShown(
  shownLen,
  target,
  elapsedMs,
  { cps = PACE.cps, deadlineMs = PACE.capMs } = {},
) {
  const total = target.length,
    remaining = total - shownLen;
  if (remaining <= 0 || deadlineMs <= elapsedMs) return total;
  if (elapsedMs <= 0) return shownLen;
  const step = Math.floor(
    elapsedMs * Math.max(cps / 1000, remaining / deadlineMs),
  );
  return wholeGrapheme(target, Math.min(total, shownLen + step));
}

/** Decide how an answer body should be shown. `prev` is {target, shown, deadline} or undefined.
 * animate=false (history, restore, replay, older turn, reduced motion) shows everything at once. */
export function planReveal(
  prev,
  body,
  { animate = true, now = 0, capMs = PACE.capMs } = {},
) {
  const full = { target: body, shown: body.length, deadline: 0, last: now };
  if (!animate) return full;
  if (prev?.target === body) return prev;
  // Replaced rather than extended (draft revision, final text differing from what was shown): show the new text at once.
  if (prev && !body.startsWith(prev.target.slice(0, prev.shown))) return full;
  const shown = wholeGrapheme(body, prev?.shown ?? 0);
  if (!prev || prev.shown >= prev.target.length)
    return { target: body, shown, deadline: now + capMs, last: now };
  return { ...prev, target: body, shown };
}

/** Tracks shown lengths per answer row object (WeakMap: nothing is added to scene state). */
export function createReveal() {
  const entries = new WeakMap();
  const answers = (turn) => turn.rows.filter((r) => r.kind === "answer");
  return {
    /** Call after the reducer changed state. `animate` applies to the current turn only; every other turn is shown whole. */
    observe(state, { animate, now }) {
      for (const turn of state.turns) {
        const current = turn === state.turns.at(-1);
        for (const row of answers(turn)) {
          entries.set(
            row,
            planReveal(entries.get(row), row.body || "", {
              animate: animate && current,
              now,
            }),
          );
        }
      }
    },
    /** Mark rows that already exist (restored or replayed state) as fully shown without disturbing a reveal in progress. */
    seed(state) {
      for (const turn of state.turns)
        for (const row of answers(turn))
          if (!entries.has(row))
            entries.set(
              row,
              planReveal(undefined, row.body || "", { animate: false }),
            );
    },
    /** Advance every running reveal to `now`; true while any is still running. */
    advance(state, now) {
      let running = false;
      for (const turn of state.turns)
        for (const row of answers(turn)) {
          const e = entries.get(row);
          if (!e || e.shown >= e.target.length) continue;
          const shown = nextShown(e.shown, e.target, now - e.last, {
            deadlineMs: e.deadline - e.last,
          });
          if (shown > e.shown) {
            e.shown = shown;
            e.last = now;
          }
          if (e.shown < e.target.length) running = true;
        }
      return running;
    },
    text(row) {
      const e = entries.get(row);
      const body = row.body || "";
      // A body that no longer matches the tracked entry (not yet observed) is shown whole rather than stale.
      return e && e.target === body ? body.slice(0, e.shown) : body;
    },
    revealing(turn) {
      return answers(turn).some((r) => {
        const e = entries.get(r);
        return e && e.target === (r.body || "") && e.shown < e.target.length;
      });
    },
  };
}
