import { useEffect, useRef } from "react";
import { getState, host } from "../bridge";

// When the kitchen has been quiet for a while, ask Big Mama for a bit of
// gossip. Each one is a real agent turn (with a web search), so this is
// deliberately stingy:
const FIRST_AFTER_MS = 75_000; // quiet time before the first one
const BETWEEN_MS = 150_000; // quiet time between later ones
const MAX_PER_VISIT = 4; // per time the scene is opened
const GIVE_UP_AFTER_MS = 15 * 60_000; // nobody has said anything for this long: stop
const CHECK_EVERY_MS = 5_000;

/**
 * Sends `gossip` scene input when the person hasn't done anything for a
 * while. The scene can't see the chat box, so "not typing" means no turn,
 * no message and no update for a while. Only fires when the scene is live,
 * visible and idle, and never while `paused` (e.g. the cookbook is open).
 */
export function useIdleGossip({
  paused,
  lastHumanAt,
}: {
  paused: boolean;
  lastHumanAt: number;
}) {
  const sent = useRef(0);
  const pausedRef = useRef(paused);
  const humanRef = useRef(lastHumanAt);
  useEffect(() => {
    pausedRef.current = paused;
    humanRef.current = lastHumanAt;
  });

  useEffect(() => {
    if (!host) return;
    const t = setInterval(() => {
      const s = getState();
      const now = performance.now();
      const quiet = now - s.lastActivity;
      const ready =
        s.mode === "live" &&
        s.visible &&
        !s.busy &&
        !s.speaking &&
        !pausedRef.current &&
        document.visibilityState === "visible" &&
        sent.current < MAX_PER_VISIT &&
        now - humanRef.current < GIVE_UP_AFTER_MS &&
        quiet > (sent.current === 0 ? FIRST_AFTER_MS : BETWEEN_MS);
      if (!ready) return;
      sent.current++;
      requestGossip("idle");
    }, CHECK_EVERY_MS);
    return () => clearInterval(t);
  }, []);
}

/** Asks her for gossip now (idle timer or the gossip button). */
export function requestGossip(reason: "idle" | "asked") {
  const s = getState();
  const last = s.cookbook[s.cookbook.length - 1];
  host
    ?.send("gossip", {
      reason,
      quietSeconds: Math.round((performance.now() - s.lastActivity) / 1000),
      lastDish: last?.name ?? null,
    })
    .catch(() => {}); // not-visible / busy: just skip this one
}
