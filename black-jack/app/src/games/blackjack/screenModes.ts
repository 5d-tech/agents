// Screen-size modes. The CSS in game.css ("layout") uses the same queries.
//
//   stacked   portrait or very narrow: regions stack top to bottom
//   compact   smaller screens (including short landscape ones): regions stay
//             side by side, but the lesson folds its notes and sizes shrink

import { useSyncExternalStore } from "react";

export const STACK_QUERY = "(max-aspect-ratio: 1/1), (max-width: 600px)";
export const COMPACT_QUERY = "(max-width: 1000px), (max-height: 640px)";

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", listener);
      return () => mq.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
  );
}

export const useStacked = () => useMedia(STACK_QUERY);
export const useCompact = () => useMedia(COMPACT_QUERY);
