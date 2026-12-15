// The rail at the top: bankroll, the shoe, and the switches the player can
// flip any time: the counting coach, the dealer's voice, captions, and a new
// game. The coach switch works mid-hand; it only changes what is shown.

import { useState } from "react";
import {
  CMD,
  type TableView,
} from "../../../../src/games/blackjack/contract/view.ts";
import FloorButton from "../../casino/FloorButton";
import BlackJackLogo from "../../components/BlackJackLogo";
import { money } from "../../components/cardFace";
import { voice } from "../../voice/speech";
import { useVoice } from "../../voice/useVoice";
import { canAct, type Snapshot, send } from "./store";

export default function Hud(props: { snapshot: Snapshot; view: TableView }) {
  const { snapshot, view } = props;
  const live = canAct(snapshot);
  const speech = useVoice();
  const [confirmNew, setConfirmNew] = useState(false);
  const shoeLeft = 1 - view.shoe.dealtFraction;
  return (
    <header className="hud">
      <div className="hud-left">
        <FloorButton className="btn-mini" />
        <BlackJackLogo className="hud-logo" />
        <div className="bankroll" data-testid="bankroll">
          <span>Chips</span>
          <strong>{money(view.bankroll)}</strong>
        </div>
        <div
          className="shoe-meter"
          title={`${view.shoe.cardsLeft} cards left in shoe ${view.shoe.index}`}
        >
          <span>Shoe</span>
          <div className="meter">
            <div
              className="meter-fill"
              style={{ width: `${shoeLeft * 100}%` }}
            />
            <div
              className="meter-cut"
              style={{ left: `${(1 - view.shoe.cutFraction) * 100}%` }}
            />
          </div>
        </div>
      </div>
      <div className="hud-right">
        <label
          className={`switch ${view.coach || snapshot.teach ? "switch-on" : ""}`}
          data-testid="coach-toggle"
        >
          <input
            type="checkbox"
            checked={!!view.coach || !!snapshot.teach}
            disabled={!live}
            onChange={(e) =>
              void send(CMD.coach, { enabled: e.target.checked })
            }
          />
          <span className="switch-track" />
          <span>Count coach</span>
        </label>
        {speech.supported && (
          <button
            type="button"
            className={`btn-mini ${speech.voiceOn ? "on" : ""}`}
            onClick={() => {
              voice.unlock();
              const on = !speech.voiceOn;
              voice.setVoiceOn(on);
              void send(CMD.prefs, { voice: on });
            }}
            aria-pressed={speech.voiceOn}
          >
            {speech.voiceOn ? "Voice on" : "Voice off"}
          </button>
        )}
        <button
          type="button"
          className={`btn-mini hud-captions ${view.prefs.captions ? "on" : ""}`}
          disabled={!live}
          onClick={() =>
            void send(CMD.prefs, { captions: !view.prefs.captions })
          }
          aria-pressed={view.prefs.captions}
        >
          Captions
        </button>
        {confirmNew ? (
          <span className="confirm">
            <button
              type="button"
              className="btn-mini danger"
              disabled={!live}
              onClick={() => {
                setConfirmNew(false);
                void send(CMD.newGame);
              }}
            >
              Start over
            </button>
            <button
              type="button"
              className="btn-mini"
              onClick={() => setConfirmNew(false)}
            >
              Keep playing
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="btn-mini"
            disabled={!live}
            onClick={() => setConfirmNew(true)}
          >
            New game
          </button>
        )}
      </div>
    </header>
  );
}
