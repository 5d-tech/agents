// Side aids, kept visibly apart from the lesson: a slim column on the right
// edge of the table with Cheat sheets (while learning), Hand history
// (always) and the counting aids with their switches (while learning).
// Sheets and history open a panel on request; nothing here pops up on its
// own except a cheat sheet the teacher deliberately brings up.

import { useEffect, useState } from "react";
import type { TableView } from "../../../../src/games/blackjack/contract/view.ts";
import CheatSheets from "./CheatSheets";
import HandHistory from "./HandHistory";
import { canAct, type Snapshot } from "./store";
import { CountPanel } from "./TeachLayer";

type Aid = "sheets" | "history";

export default function AidsDock(props: {
  snapshot: Snapshot;
  view: TableView;
}) {
  const { snapshot, view } = props;
  const teach = snapshot.teach;
  const [open, setOpen] = useState<Aid | null>(null);
  // A dot when the teacher unlocks a new cheat sheet.
  const unlocked = teach?.sheets.unlocked.length ?? 0;
  const [seen, setSeen] = useState(unlocked);
  useEffect(() => {
    if (open === "sheets") setSeen(unlocked);
  }, [open, unlocked]);
  // The teacher brought a sheet up: open it, but only for a NEW request (a
  // reload replays the old one, which shouldn't pop the panel open again).
  const openSeq = teach?.sheets.openSeq ?? 0;
  const [seenOpenSeq, setSeenOpenSeq] = useState(openSeq);
  const live = snapshot.status.mode === "live";
  if (openSeq !== seenOpenSeq) {
    setSeenOpenSeq(openSeq);
    // During a replay (a reload) the counter climbs through old requests.
    if (live && openSeq > seenOpenSeq && teach?.sheets.open) setOpen("sheets");
  }
  useEffect(() => {
    if (!teach && open === "sheets") setOpen(null);
  }, [teach, open]);
  const toggle = (aid: Aid) => setOpen((o) => (o === aid ? null : aid));
  return (
    <aside
      className={`region-aids ${open ? "aid-open" : ""}`}
      aria-label="Aids"
    >
      <nav className="aids-dock">
        <span className="aids-label">Aids</span>
        {teach && (
          <button
            type="button"
            className={`aid-tab ${open === "sheets" ? "on" : ""}`}
            onClick={() => toggle("sheets")}
            aria-pressed={open === "sheets"}
            data-testid="sheets-toggle"
          >
            Cheat sheets
            {unlocked > seen && open !== "sheets" && (
              <span className="new-dot">New</span>
            )}
          </button>
        )}
        <button
          type="button"
          className={`aid-tab ${open === "history" ? "on" : ""}`}
          onClick={() => toggle("history")}
          aria-pressed={open === "history"}
          data-testid="history-toggle"
        >
          Hand history{view.history.length ? ` (${view.history.length})` : ""}
        </button>
      </nav>
      {teach && !open && <CountPanel teach={teach} live={canAct(snapshot)} />}
      {open && (
        <section
          className="aid-panel"
          data-testid={`aid-panel-${open}`}
          aria-label={open === "sheets" ? "Cheat sheets" : "Hand history"}
        >
          <header>
            <strong>
              {open === "sheets" ? "Cheat sheets" : "Hand history"}
            </strong>
            <button
              type="button"
              className="btn-mini"
              onClick={() => setOpen(null)}
            >
              Close
            </button>
          </header>
          {open === "sheets" ? (
            <CheatSheets snapshot={snapshot} view={view} />
          ) : (
            <div className="aid-body">
              <HandHistory view={view} />
            </div>
          )}
        </section>
      )}
    </aside>
  );
}
