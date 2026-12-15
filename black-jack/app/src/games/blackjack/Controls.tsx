// The player's controls along the bottom rail: chips and Deal between
// rounds, insurance when the dealer shows an ace, and the five plays during
// a hand. Every button reflects the engine's `can` flags. With the coach at
// stage 4+, the recommended play (and the count's bet) is highlighted right
// on these buttons, which is where the decision is made.

import { useEffect } from "react";
import {
  CMD,
  type PlayerActionName,
  type TableView,
} from "../../../../src/games/blackjack/contract/view.ts";
import { chipStack, money } from "../../components/cardFace";
import { voice } from "../../voice/speech";
import { Chip } from "./ChipsLayer";
import { canAct, getSnapshot, type Snapshot, send } from "./store";

/** A bet being built: the chips in the order picked. Nothing is committed
 * until "Place bet & deal" (the one confirmation). */
export interface BetDraft {
  chips: number[];
}
export const betTotal = (bet: BetDraft): number =>
  bet.chips.reduce((a, b) => a + b, 0);

const ACTIONS: { action: PlayerActionName; label: string; key: string }[] = [
  { action: "hit", label: "Hit", key: "h" },
  { action: "stand", label: "Stand", key: "s" },
  { action: "double", label: "Double", key: "d" },
  { action: "split", label: "Split", key: "p" },
  { action: "surrender", label: "Surrender", key: "r" },
];

export default function Controls(props: {
  snapshot: Snapshot;
  view: TableView;
  bet: BetDraft;
  setBet: (bet: BetDraft) => void;
}) {
  const { snapshot, view, bet, setBet } = props;
  const staged = betTotal(bet);
  // While the teacher holds the game, plays wait (Continue is on the banner).
  const live = canAct(snapshot) && snapshot.teach?.pace !== "hold";
  const coach = view.coach;
  const hint = coach?.hint;
  const strategy = coach?.show.strategy ?? "off";
  const range = view.betRange;
  const betting = view.phase === "betting" || view.phase === "settled";

  const play = (action: PlayerActionName) => {
    voice.unlock();
    void send(CMD.action, { action });
  };
  const valid = !!range && staged >= range.min && staged <= range.max;
  const deal = () => {
    voice.unlock();
    if (valid) void send(CMD.deal, { bet: staged });
  };

  // Keyboard: H S D P R for plays, Enter/Space to deal.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.metaKey ||
        event.ctrlKey
      )
        return;
      if (!canAct() || getSnapshot().teach?.pace === "hold") return;
      const key = event.key.toLowerCase();
      if (view.phase === "playerTurn") {
        const found = ACTIONS.find((a) => a.key === key);
        if (found && view.can[found.action]) play(found.action);
      } else if (betting && (key === "enter" || key === " ")) {
        event.preventDefault();
        deal();
      } else if (betting && key === "backspace") {
        setBet({ chips: bet.chips.slice(0, -1) });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (view.phase === "gameOver") {
    return (
      <div className="controls">
        <p className="controls-note">
          Out of chips. Play money, so the house will happily stake you again.
        </p>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!live}
          onClick={() => void send(CMD.newGame)}
        >
          Rebuy — new game
        </button>
      </div>
    );
  }

  if (view.phase === "insurance") {
    const tip =
      coach?.insuranceHint && strategy !== "off"
        ? coach.insuranceHint
        : undefined;
    return (
      <div className="controls">
        <span className="controls-note">Dealer shows an ace.</span>
        <button
          type="button"
          className={`btn ${tip?.take ? "btn-hint" : ""}`}
          disabled={!live || !view.can.insurance}
          onClick={() => void send(CMD.insurance, { take: true })}
        >
          Insurance ({money((view.hands[0]?.bet ?? 0) / 2)})
        </button>
        <button
          type="button"
          className={`btn ${tip && !tip.take ? "btn-hint" : ""}`}
          disabled={!live}
          onClick={() => void send(CMD.insurance, { take: false })}
        >
          No insurance
        </button>
        {tip && strategy === "full" && (
          <span className="hint-note">
            Count says {tip.take ? "take it" : "skip it"} (true{" "}
            {tip.trueIndex >= 0 ? `+${tip.trueIndex}` : tip.trueIndex})
          </span>
        )}
      </div>
    );
  }

  if (view.phase === "playerTurn") {
    return (
      <div className="controls">
        {ACTIONS.filter(
          (a) => a.action !== "surrender" || view.rules.lateSurrender,
        ).map(({ action, label, key }) => {
          const recommended =
            hint && strategy !== "off" && hint.action === action;
          return (
            <button
              key={action}
              type="button"
              className={`btn btn-action ${recommended ? (strategy === "full" ? "btn-hint" : "btn-hint-subtle") : ""} ${recommended && hint?.deviation ? "btn-deviation" : ""}`}
              disabled={!live || !view.can[action]}
              onClick={() => play(action)}
              data-action={action}
              aria-keyshortcuts={key}
            >
              {label}
              {recommended && strategy === "full" && (
                <small>{hint?.deviation ? "Deviation" : "Book"}</small>
              )}
            </button>
          );
        })}
        {hint && strategy === "full" && (
          <span className="hint-note">
            {hint.situation}
            {hint.deviation ? ` — ${hint.deviation.label}` : ""}
          </span>
        )}
      </div>
    );
  }

  if (!betting || !range) return <div className="controls" />;

  const suggestion = coach?.bet;
  const setAmount = (amount: number) =>
    setBet({ chips: chipStack(Math.min(range.max, amount)) });

  // Build the bet (add chips, remove the last one, clear), then one
  // confirmation places it and deals.
  return (
    <div className="controls controls-betting">
      <fieldset className="chip-rack" aria-label="Chips">
        {view.chips.map((chip) => (
          <button
            key={chip}
            type="button"
            className="chip-button"
            disabled={!live || staged + chip > range.max}
            onClick={() => setBet({ chips: [...bet.chips, chip] })}
            aria-label={`Add ${chip}`}
          >
            <Chip value={chip} size={46} />
          </button>
        ))}
      </fieldset>
      <div className="bet-readout">
        <span className="bet-amount">{money(staged)}</span>
        <span className="bet-limits">
          Your bet · {range.min}–{money(range.max)}
        </span>
      </div>
      <div className="bet-edit">
        <button
          type="button"
          className="btn-mini"
          disabled={!live || bet.chips.length === 0}
          onClick={() => setBet({ chips: bet.chips.slice(0, -1) })}
          aria-label="Remove the last chip"
          data-testid="bet-undo"
        >
          − Last chip
        </button>
        <button
          type="button"
          className="btn-mini"
          disabled={!live || bet.chips.length === 0}
          onClick={() => setBet({ chips: [] })}
          data-testid="bet-clear"
        >
          Clear
        </button>
        {staged === 0 && view.lastBet > 0 && view.lastBet <= range.max && (
          <button
            type="button"
            className="btn-mini"
            disabled={!live}
            onClick={() => setAmount(view.lastBet)}
            data-testid="bet-rebet"
          >
            Same as last ({money(view.lastBet)})
          </button>
        )}
      </div>
      {suggestion && suggestion.amount > 0 && (
        <button
          type="button"
          className={`btn ${staged === suggestion.amount ? "btn-hint-subtle" : "btn-hint"}`}
          disabled={!live}
          onClick={() => setAmount(suggestion.amount)}
          title={`True ${suggestion.trueIndex}: ${suggestion.units} unit(s)`}
        >
          Count bet {money(suggestion.amount)}
          <small>
            {suggestion.units} unit{suggestion.units === 1 ? "" : "s"}
          </small>
        </button>
      )}
      <button
        type="button"
        className="btn btn-primary btn-deal"
        disabled={!live || !valid}
        onClick={deal}
        data-testid="deal"
        title={
          range && staged < range.min
            ? `The minimum bet is ${range.min}`
            : undefined
        }
      >
        Place bet &amp; deal
      </button>
    </div>
  );
}
