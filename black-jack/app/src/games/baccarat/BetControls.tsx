// The rail: pick a chip, put it on a bet (each button shows what it pays),
// then Deal. Clear takes the chips back; Rebet repeats the last coup's bets.

import {
  type BaccaratView,
  BET_SPOTS,
  type BetSpot,
  type Bets,
} from "../../../../src/games/baccarat/contract.ts";
import { ChipTray } from "../../casino/Chips";
import { money } from "../../components/cardFace";

export function emptyBets(): Bets {
  return { player: 0, banker: 0, tie: 0, playerPair: 0, bankerPair: 0 };
}

export function betTotal(bets: Bets): number {
  return BET_SPOTS.reduce((sum, spot) => sum + bets[spot], 0);
}

const NAMES = {
  player: "Player",
  banker: "Banker",
  tie: "Tie",
  playerPair: "P Pair",
  bankerPair: "B Pair",
} as const;

function pays(view: BaccaratView, spot: BetSpot): string {
  const r = view.rules;
  if (spot === "player") return "1:1";
  if (spot === "banker")
    return r.bankerCommission
      ? `${(1 - r.bankerCommission).toFixed(2)}:1`
      : "1:1";
  if (spot === "tie") return `${r.tiePays}:1`;
  return `${r.pairPays}:1`;
}

export default function BetControls(props: {
  view: BaccaratView;
  bets: Bets;
  chip: number;
  live: boolean;
  onChip: (value: number) => void;
  onBet: (spot: BetSpot) => void;
  onClear: () => void;
  onRebet: () => void;
  onDeal: () => void;
}) {
  const { view, bets, live } = props;
  const total = betTotal(bets);
  const left = view.bankroll - total;
  const lastTotal = betTotal(view.lastBets);
  return (
    <>
      <ChipTray
        chips={view.chips}
        selected={props.chip}
        onSelect={props.onChip}
        disabled={!live}
        max={Math.max(0, left)}
      />
      <fieldset className="bc-bets">
        <legend className="visually-hidden">Bets</legend>
        {BET_SPOTS.map((spot) => (
          <button
            key={spot}
            type="button"
            className={`ct-bet bc-bet ${spot}${bets[spot] ? " placed" : ""}`}
            disabled={!live || props.chip > left}
            onClick={() => props.onBet(spot)}
            data-testid={`bet-${spot}`}
          >
            <span className="bc-bet-name">{NAMES[spot]}</span>
            <span className="bc-bet-pays">{pays(view, spot)}</span>
            {bets[spot] > 0 && (
              <span className="bc-bet-amount">{money(bets[spot])}</span>
            )}
          </button>
        ))}
      </fieldset>
      <div className="bc-actions">
        <button
          type="button"
          className="ct-btn quiet"
          disabled={!live || total === 0}
          onClick={props.onClear}
        >
          Clear
        </button>
        <button
          type="button"
          className="ct-btn quiet"
          disabled={
            !live || total > 0 || lastTotal === 0 || lastTotal > view.bankroll
          }
          onClick={props.onRebet}
        >
          Rebet
        </button>
        <button
          type="button"
          className="ct-btn"
          disabled={!live || total === 0}
          onClick={props.onDeal}
          data-testid="deal"
        >
          Deal {total > 0 ? money(total) : ""}
        </button>
      </div>
    </>
  );
}
