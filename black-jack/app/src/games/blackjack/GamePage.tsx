// The main page, laid out as regions that never overlap (game.css, "layout"):
//
//   ┌──────────────────── hud ────────────────────┐
//   │ lesson │          stage            │  aids  │
//   │ (when  │  3D table + dealer, cards │ (tabs, │
//   │ learn- │  chips, marks, Delphine's │ counts,│
//   │ ing)   │  speech, announcements    │ panel) │
//   └──────────────────── rail ───────────────────┘
//                (ask bar, status, controls)
//
// On narrow or short screens the regions stack instead (hud, lesson strip,
// aids strip, stage, rail). The 3D stage sizes to its own region, so the
// table always fits the space it has, and things placed on the felt use
// that region's coordinates.

import { useState } from "react";
import type { TableView } from "../../../../src/games/blackjack/contract/view.ts";
import { money } from "../../components/cardFace";
import { voice } from "../../voice/speech";
import AidsDock from "./AidsDock";
import AskBar from "./AskBar";
import { useAnchors } from "./anchors";
import Captions from "./Captions";
import CardsLayer from "./CardsLayer";
import ChipsLayer from "./ChipsLayer";
import CoachLayer, { CoachBar } from "./CoachLayer";
import Controls, { type BetDraft, betTotal } from "./Controls";
import DelphineSpeech, { speechFits } from "./DelphineSpeech";
import Hud from "./Hud";
import LessonPanel from "./LessonPanel";
import Stage3D from "./Stage3D";
import { useStacked } from "./screenModes";
import { canAct, type Snapshot } from "./store";
import TeachLayer from "./TeachLayer";

function ResultBanner(props: { view: TableView; snapshot: Snapshot }) {
  const r = props.view.result;
  if (!r || props.snapshot.playing || props.view.phase === "betting")
    return null;
  const tone = r.net > 0 ? "win" : r.net < 0 ? "lose" : "push";
  return (
    <div className={`result-banner result-${tone}`} data-testid="result">
      {r.net > 0
        ? `+${money(r.net)}`
        : r.net < 0
          ? `−${money(-r.net)}`
          : "Push"}
    </div>
  );
}

export default function GamePage(props: {
  snapshot: Snapshot;
  view: TableView;
}) {
  const { snapshot, view } = props;
  const anchors = useAnchors();
  // The bet being built (chips picked so far). It's committed only by
  // "Place bet & deal"; until then chips can be taken off or cleared.
  const [bet, setBet] = useState<BetDraft>({ chips: [] });
  // Each deal (and each new game) starts the next bet from scratch.
  const deal = `${view.gameId}#${view.round}`;
  const [betDeal, setBetDeal] = useState(deal);
  if (betDeal !== deal) {
    setBetDeal(deal);
    setBet({ chips: [] });
  }
  const shuffling = snapshot.effects.some((e) => e.kind === "shuffle");
  const teaching = !!snapshot.teach;
  const lesson = teaching || !!view.coach;
  // Her speech goes beside her when there's room above the cards; otherwise
  // it docks under the lesson.
  const stacked = useStacked();
  const floating = !stacked && speechFits(anchors);
  return (
    <main
      className={`game ${lesson ? "has-lesson" : ""} ${teaching ? "is-teaching" : ""}`}
      onPointerDown={() => voice.unlock()}
      data-phase={view.phase}
      data-coach={view.coach ? "on" : teaching ? "teacher" : "off"}
    >
      <Hud snapshot={snapshot} view={view} />

      {lesson && (
        <aside className="region-lesson" aria-label="Lesson">
          {teaching ? (
            <LessonPanel snapshot={snapshot} view={view} />
          ) : (
            view.coach && (
              <CoachBar coach={view.coach} live={canAct(snapshot)} />
            )
          )}
          {teaching && !floating && (
            <DelphineSpeech snapshot={snapshot} anchors={anchors} docked />
          )}
        </aside>
      )}

      <section className="region-stage" aria-label="The table">
        <Stage3D />
        {anchors.ready && (
          <div className="table-layer">
            <div
              className="shoe-box"
              style={{ left: anchors.shoe.x, top: anchors.shoe.y }}
              aria-hidden="true"
            >
              <div className={`shoe ${shuffling ? "shuffling" : ""}`} />
            </div>
            <ChipsLayer
              view={view}
              anchors={anchors}
              staged={betTotal(bet)}
              effects={snapshot.effects}
            />
            <CardsLayer snapshot={snapshot} anchors={anchors} view={view} />
            <CoachLayer snapshot={snapshot} view={view} anchors={anchors} />
            <TeachLayer
              snapshot={snapshot}
              anchors={anchors}
              hands={view.hands.length}
            />
            {shuffling && (
              <div className="shuffle-note">Shuffling a fresh shoe…</div>
            )}
          </div>
        )}
        {floating && <DelphineSpeech snapshot={snapshot} anchors={anchors} />}
        <Captions view={view} anchors={anchors} />
        <ResultBanner view={view} snapshot={snapshot} />
      </section>

      <AidsDock snapshot={snapshot} view={view} />

      <footer className="rail">
        <AskBar snapshot={snapshot} />
        <div className="rail-status">
          <span className="rules">{view.rules.summary}</span>
          {snapshot.error && (
            <span className="refusal">
              {snapshot.error === "not-ready-or-busy"
                ? "One moment…"
                : snapshot.error === "teacher-hold"
                  ? "Delphine is holding the game: press Continue to play on"
                  : "Not right now"}
            </span>
          )}
          {snapshot.status.mode === "readOnly" && (
            <span className="refusal">Read-only history</span>
          )}
        </div>
        <Controls snapshot={snapshot} view={view} bet={bet} setBet={setBet} />
      </footer>
    </main>
  );
}
