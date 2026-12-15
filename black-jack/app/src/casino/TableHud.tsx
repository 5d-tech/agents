// The HUD of a table beside blackjack: the table's name, the player's chips
// and the table's own stats, then Floor, voice, and a new game (confirmed).

import { type ReactNode, useState } from "react";
import { money } from "../components/cardFace";
import { voice } from "../voice/speech";
import { useVoice } from "../voice/useVoice";
import FloorButton from "./FloorButton";

export default function TableHud(props: {
  title: string;
  bankroll: number;
  stats?: ReactNode;
  canAct: boolean;
  onNewGame: () => void;
}) {
  const speech = useVoice();
  const [confirm, setConfirm] = useState(false);
  return (
    <header className="ct-hud">
      <div className="ct-hud-left">
        <FloorButton />
        <span className="ct-title">{props.title}</span>
        <div className="ct-stat" data-testid="bankroll">
          <span>Chips</span>
          <strong>{money(props.bankroll)}</strong>
        </div>
        {props.stats}
      </div>
      <div className="ct-hud-right">
        <button
          type="button"
          className={`ct-btn-mini ${speech.voiceOn ? "on" : ""}`}
          onClick={() => {
            voice.unlock();
            voice.setVoiceOn(!speech.voiceOn);
          }}
          aria-pressed={speech.voiceOn}
        >
          Voice {speech.voiceOn ? "on" : "off"}
        </button>
        {confirm ? (
          <span className="ct-confirm">
            <button
              type="button"
              className="ct-btn-mini danger"
              onClick={() => {
                setConfirm(false);
                props.onNewGame();
              }}
            >
              New game: reset chips
            </button>
            <button
              type="button"
              className="ct-btn-mini"
              onClick={() => setConfirm(false)}
            >
              Keep playing
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="ct-btn-mini"
            disabled={!props.canAct}
            onClick={() => setConfirm(true)}
          >
            New game
          </button>
        )}
      </div>
    </header>
  );
}
