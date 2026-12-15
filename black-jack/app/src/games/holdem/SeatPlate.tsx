// A player's name plate on the rail: name, chips, position (the dealer
// button is a "D" disc), and what they just did. The seat to act glows; a
// folded seat dims; a winner shows what they won. Hovering an opponent
// shows how they play (their style).

import type { HoldemSeatView } from "../../../../src/games/holdem/contract.ts";
import { money } from "../../components/cardFace";
import type { Point } from "../../stage/spots";

const ACTION_WORDS = new Map([
  ["fold", "Fold"],
  ["check", "Check"],
  ["call", "Call"],
  ["bet", "Bet"],
  ["raise", "Raise"],
  ["allin", "All in"],
  ["blind", "Blind"],
]);

function initials(name: string): string {
  return name.slice(0, 2).toUpperCase();
}

export default function SeatPlate(props: {
  seat: HoldemSeatView;
  at: Point;
  acting: boolean;
  /** The action the timeline is showing for this seat right now. */
  flash: { action: string; amount?: number } | null;
}) {
  const { seat, at } = props;
  const last =
    props.flash ??
    (seat.last ? { action: seat.last.action, amount: seat.last.to } : null);
  const word = last ? (ACTION_WORDS.get(last.action) ?? last.action) : null;
  const classes = [
    "ph-plate",
    seat.you ? "you" : "",
    seat.folded ? "folded" : "",
    props.acting ? "acting" : "",
    seat.won > 0 ? "winner" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={classes}
      style={{ left: at.x, top: at.y }}
      title={seat.you ? undefined : `${seat.name}: ${seat.label}`}
      data-testid={`seat-${seat.seat}`}
    >
      <span className="ph-avatar" aria-hidden="true">
        {seat.you ? "★" : initials(seat.name)}
      </span>
      <span className="ph-plate-text">
        <span className="ph-name">
          {seat.name}
          {seat.position && <em className="ph-pos">{seat.position}</em>}
        </span>
        <span className="ph-stack">
          {seat.allIn && !seat.folded ? "All in" : money(seat.stack)}
        </span>
      </span>
      {seat.button && (
        <span className="ph-button" title="Dealer button">
          D
        </span>
      )}
      {word && !seat.won && (
        <span className={`ph-last ${last?.action ?? ""}`}>{word}</span>
      )}
      {seat.won > 0 && <span className="ph-won">+{money(seat.won)}</span>}
      {seat.shown && <span className="ph-shown">{seat.shown}</span>}
    </div>
  );
}
