// The intro page, shown whenever a game starts (phase "intro"). It is the
// draft's OpeningPage on its felt, plus the one choice that belongs before
// the first deal: whether the dealer should teach counting. Picking a card
// sits the player down (bj.enter) and, being a click inside the frame, also
// unlocks the dealer's voice.

import { useState } from "react";
import {
  CMD,
  type TableView,
} from "../../../../src/games/blackjack/contract/view.ts";
import type { JsonRecord } from "../../../../src/shared/json.ts";
import FloorButton from "../../casino/FloorButton";
import { voice } from "../../voice/speech";
import OpeningPage from "./OpeningPage/OpeningPage";
import { canAct, type Snapshot, send } from "./store";

const SUITS = ["♠", "♦", "♣", "♥"];

/** The felt's repeating suits: 16 rows of 12, each row shifted by one. */
const FELT_PATTERN = Array.from({ length: 192 }, (_, id) => ({
  id,
  suit: SUITS[(id + Math.floor(id / 12)) % SUITS.length],
}));

export default function Lobby(props: { snapshot: Snapshot; view: TableView }) {
  const { snapshot, view } = props;
  const [coach, setCoach] = useState(view.coach !== null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const live = canAct(snapshot);
  const enter = () => {
    voice.unlock();
    if (live) void send(CMD.enter, { coach });
  };
  const setRules = (rules: JsonRecord) =>
    void send(CMD.newGame, { rules: { decks: view.rules.decks, ...rules } });
  return (
    <main className="casino-felt" data-phase="intro">
      <FloorButton className="btn-mini lobby-floor" />
      <div className="felt-pattern" aria-hidden="true">
        {FELT_PATTERN.map((cell) => (
          <span key={cell.id}>{cell.suit}</span>
        ))}
      </div>
      <OpeningPage
        onEnter={enter}
        extra={
          <div className="lobby-options">
            <label
              className={`switch switch-large ${coach ? "switch-on" : ""}`}
              data-testid="lobby-coach"
            >
              <input
                type="checkbox"
                checked={coach}
                onChange={(e) => setCoach(e.target.checked)}
              />
              <span className="switch-track" />
              <span>
                Teach me to count
                <small>
                  {coach
                    ? "Delphine coaches Hi-Lo as you play"
                    : "Just play — switch it on any time"}
                </small>
              </span>
            </label>
            <button
              type="button"
              className="rules-toggle"
              onClick={() => setRulesOpen((o) => !o)}
              aria-expanded={rulesOpen}
            >
              House rules: {view.rules.summary}
            </button>
            {rulesOpen && (
              <fieldset className="rules-picker" aria-label="House rules">
                <span>Decks</span>
                {[1, 2, 6, 8].map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={view.rules.decks === d ? "on" : ""}
                    disabled={!live}
                    onClick={() => setRules({ decks: d })}
                  >
                    {d}
                  </button>
                ))}
              </fieldset>
            )}
          </div>
        }
      />
    </main>
  );
}
