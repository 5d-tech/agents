// The bead road: every coup of this shoe as a dot, six to a column, Player
// blue, Banker red, Tie green, like the scoreboard beside a real table.
// It is a record, not a forecast: each coup is independent.

import type { Winner } from "../../../../src/games/baccarat/contract.ts";
import { positioned } from "../../components/lookup";

const LETTER = { player: "P", banker: "B", tie: "T" } as const;

export default function BeadRoad(props: { beads: readonly Winner[] }) {
  const beads = props.beads.slice(-48);
  const counts = { player: 0, banker: 0, tie: 0 };
  for (const b of props.beads) counts[b] += 1;
  return (
    <aside
      className="bc-road"
      aria-label="This shoe's results"
      data-testid="bead-road"
    >
      <div className="bc-road-grid">
        {positioned(beads).map(({ item, at }) => (
          <span key={at} className={`bc-bead ${item}`} title={item}>
            {LETTER[item]}
          </span>
        ))}
      </div>
      <div className="bc-road-counts">
        <span className="player">P {counts.player}</span>
        <span className="banker">B {counts.banker}</span>
        <span className="tie">T {counts.tie}</span>
      </div>
    </aside>
  );
}
