// "Floor": leave this table for the casino floor. The table keeps its game;
// coming back sits the player down where they left it.

import { canSwitch, sitAt, useCasino } from "./store";

export default function FloorButton(props: { className?: string }) {
  const casino = useCasino();
  return (
    <button
      type="button"
      className={props.className ?? "ct-btn-mini"}
      disabled={!canSwitch(casino)}
      onClick={() => void sitAt(null)}
      data-testid="to-floor"
      title="Back to the casino floor. This table keeps your game."
    >
      ← Floor
    </button>
  );
}
