// The player's controls. Between hands: Deal. On their turn: Fold, Check or
// Call, and a bet or raise with a slider and quick sizes (half pot, pot,
// all in). Every limit comes from the engine's legal moves in the view.

import { useState } from "react";
import type { HoldemView } from "../../../../src/games/holdem/contract.ts";
import { money } from "../../components/cardFace";

function clampTo(
  value: number,
  min: number,
  max: number,
  unit: number,
): number {
  if (value >= max) return max;
  return Math.max(min, Math.round(value / unit) * unit);
}

export default function ActionBar(props: {
  view: HoldemView;
  live: boolean;
  thinking: string | null;
  onDeal: () => void;
  onAct: (
    action: "fold" | "check" | "call" | "raise" | "allin",
    to?: number,
  ) => void;
}) {
  const { view, live } = props;
  const can = view.you.legal;
  const mine = view.seats[0];
  const unit = view.rules.chipUnit;
  const [raiseTo, setRaiseTo] = useState<number | null>(null);
  if (view.phase === "waiting")
    return (
      <button
        type="button"
        className="ct-btn"
        disabled={!live}
        onClick={props.onDeal}
        data-testid="deal"
      >
        {view.handNumber === 0 ? "Deal the first hand" : "Deal next hand"}
      </button>
    );
  if (!can || view.toAct !== 0)
    return (
      <p className="ph-waiting">
        {props.thinking ? `${props.thinking} is thinking…` : "…"}
      </p>
    );
  const currentBet = (mine?.bet ?? 0) + can.callAmount;
  const potAfterCall = view.pot + can.callAmount;
  const amount = clampTo(
    raiseTo ?? can.minRaiseTo,
    can.minRaiseTo,
    can.maxRaiseTo,
    unit,
  );
  const allIn = amount >= can.maxRaiseTo;
  const sizes = [
    ["½ pot", currentBet + potAfterCall / 2],
    ["Pot", currentBet + potAfterCall],
  ] as const;
  const betWord = currentBet === 0 ? "Bet" : "Raise to";
  return (
    <div className="ph-actions">
      {can.fold && (
        <button
          type="button"
          className="ct-btn danger"
          disabled={!live}
          onClick={() => props.onAct("fold")}
          data-testid="act-fold"
        >
          Fold
        </button>
      )}
      {can.check && (
        <button
          type="button"
          className="ct-btn quiet"
          disabled={!live}
          onClick={() => props.onAct("check")}
          data-testid="act-check"
        >
          Check
        </button>
      )}
      {can.call && (
        <button
          type="button"
          className="ct-btn quiet"
          disabled={!live}
          onClick={() => props.onAct("call")}
          data-testid="act-call"
        >
          Call {money(can.callAmount)}
        </button>
      )}
      {can.raise && can.maxRaiseTo > can.minRaiseTo && (
        <div className="ph-raise">
          <input
            type="range"
            min={can.minRaiseTo}
            max={can.maxRaiseTo}
            step={unit}
            value={amount}
            disabled={!live}
            onChange={(e) => setRaiseTo(Number(e.target.value))}
            aria-label="Bet size"
          />
          <div className="ph-sizes">
            {sizes.map(([label, to]) => (
              <button
                key={label}
                type="button"
                className="ct-btn-mini"
                disabled={!live || to < can.minRaiseTo}
                onClick={() =>
                  setRaiseTo(clampTo(to, can.minRaiseTo, can.maxRaiseTo, unit))
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {can.raise && (
        <button
          type="button"
          className="ct-btn"
          disabled={!live}
          onClick={() =>
            props.onAct(allIn ? "allin" : "raise", allIn ? undefined : amount)
          }
          data-testid="act-raise"
        >
          {allIn
            ? `All in ${money(can.maxRaiseTo)}`
            : `${betWord} ${money(amount)}`}
        </button>
      )}
    </div>
  );
}
