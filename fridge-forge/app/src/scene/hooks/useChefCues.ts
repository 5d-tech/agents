import { useEffect } from "react";
import type { ChefDirector, ChefScript } from "../../components/kitchen";
import { markRecipeFiled, onAction, type Recipe, say } from "../bridge";
import { lines } from "../lines";

/** One bustling lap of the kitchen while a recipe is on the go: wide
 * dashes from one end of the room to the other, so it's obvious she's busy.
 * Points are picture px on the floor (see stations.ts). */
const RUSH_BEATS: (() => ChefScript)[] = [
  () => [{ go: "table" }, { do: "chop", ms: 1800 }],
  () => [{ go: "sink" }, { wait: 350 }],
  () => [{ go: "hearth" }, { do: "stir", ms: 1800 }],
  () => [{ go: { x: 1360, y: 728 } }, { wait: 350 }], // the island's far end
  () => [{ go: "table" }, { do: "chop", ms: 1400 }],
  () => [{ go: { x: 300, y: 700 } }, { wait: 350 }], // the left counter
  () => [{ go: "hearth" }, { do: "stir", ms: 1400 }],
];

/**
 * Big Mama's reactions to what the agent is doing, acted out by the
 * director with her own little lines, so the agent spends no tokens on them:
 *  - a recipe turn: she rushes around the kitchen (chop, stir, dash to the
 *    sink…) at RUSH_SPEED until the dish is ready, so it's obvious she's
 *    cooking, while gossip keeps coming in her bubble
 *  - the first order: wave hello
 *  - a message from the person: "Say no more, honey!" straight away (the
 *    agent's own reply comes once, at the end, and stays short)
 *  - a finished dish: the rush stops, she steps out front, presents it,
 *    and the recipe flies into the cookbook (`onRecipeFiled`); her reply
 *    says the rest
 *  - a gossip turn: no rush, she just leans in and dishes the dirt
 * Replayed history never reaches here, so reopening a chat stays calm.
 */
export function useChefCues(
  director: ChefDirector,
  onRecipeFiled: (r: Recipe) => void,
) {
  useEffect(() => {
    let token = 0; // bumps whenever something newer takes over
    let rushing = false;

    const stopRush = () => {
      if (!rushing) return;
      rushing = false;
      director.setRushing(false);
    };

    const rush = async (mine: number) => {
      rushing = true;
      director.setRushing(true);
      for (
        let i = 0;
        rushing && mine === token;
        i = (i + 1) % RUSH_BEATS.length
      ) {
        await director.run(RUSH_BEATS[i]());
      }
    };

    const off = onAction((a) => {
      if (a.kind === "turnStart") {
        if (a.gossip || a.opening) return;
        // Answer right away, before the agent has said a word.
        say(lines.comingUp());
        const mine = ++token;
        void rush(mine);
        return;
      }
      if (a.kind === "turnEnd") {
        // No dish this turn (a question back, say): calm down.
        if (rushing) {
          token++;
          stopRush();
          void director.run([{ go: "center" }]);
        }
        return;
      }
      if (a.kind === "order") {
        if (a.first && !rushing)
          void director.run([{ go: "center" }, { wave: true }]);
        return;
      }
      // A dish: the rush stops, she steps out front, and the big reveal.
      const mine = ++token;
      stopRush();
      void director.run([{ go: "center" }]).then(() => {
        if (mine !== token) return;
        onRecipeFiled(a.recipe);
        markRecipeFiled();
        void director.run([{ do: "present", ms: 6000 }]);
      });
    });
    return () => {
      token++;
      stopRush();
      off();
    };
  }, [director, onRecipeFiled]);
}
