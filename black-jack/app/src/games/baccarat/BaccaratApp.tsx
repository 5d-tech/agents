// The baccarat table: HUD, the 3D table with Delphine, the two hands in
// their boxes with totals, the player's chips on the printed bets, the bead
// road, and the rail. Rendered only from bc.state (and the cue timeline that
// catches up to it); the bets being built before a deal are local until Deal.

import { useState } from "react";
import {
  type BaccaratView,
  BET_SPOTS,
  type BetSpot,
  type Bets,
} from "../../../../src/games/baccarat/contract.ts";
import Announce from "../../casino/Announce";
import CardsAt, { type PlacedCard } from "../../casino/CardsAt";
import { ChipStack } from "../../casino/Chips";
import TableHud from "../../casino/TableHud";
import {
  canAct,
  type TableSnapshot,
  useTableSnapshot,
} from "../../casino/tableStore";
import { money } from "../../components/cardFace";
import { at, useSpots } from "../../stage/spots";
import TableStage from "../../stage/TableStage";
import BaccaratTable from "../../threejs_components/BaccaratTable/BaccaratTable";
import { voice } from "../../voice/speech";
import BeadRoad from "./BeadRoad";
import BetControls, { betTotal, emptyBets } from "./BetControls";
import { DEALER, framing, SPOTS, spotStore } from "./stage";
import { baccaratStore } from "./store";
import "./baccarat.css";

/** What a refusal means, in words. */
const REASONS = new Map([
  ["no-bet", "Put chips on a bet first."],
  ["bet-range", "Player, Banker and Tie take 10 to 1,000; pairs from 5."],
  ["bet-unit", "Bets go in steps of 5."],
  ["over-bankroll", "That's more than your chips."],
  ["game-over", "You're out of chips. Start a new game."],
  ["no-answer", "The table didn't answer. Try again."],
]);

const SIDE = { player: "Player", banker: "Banker", tie: "Tie" } as const;

function Hands(props: {
  view: BaccaratView;
  snapshot: TableSnapshot<BaccaratView>;
}) {
  const spots = useSpots(spotStore);
  const coup = props.view.coup;
  if (!coup || !spots.ready) return null;
  const from = at(spots, "shoe");
  const done = !props.snapshot.playing;
  return (
    <>
      {(["player", "banker"] as const).map((side) => {
        const hand = coup[side];
        const cards: PlacedCard[] = hand.cards.map((c, i) => ({
          id: c.id,
          code: c.code,
          faceUp: true,
          sideways: i === 2,
        }));
        const spot = at(spots, side);
        const tone =
          done && coup.winner === side
            ? "win"
            : done && coup.winner !== "tie"
              ? "lose"
              : "";
        return (
          <div key={side} data-testid={`hand-${side}`}>
            <CardsAt
              at={spot}
              from={from}
              cards={cards}
              undealt={props.snapshot.undealt}
              size={0.42}
              fan={0.7}
            />
            {done && (
              <span
                className={`ct-total ${tone}`}
                style={{
                  left:
                    spot.x + (side === "player" ? -1 : 1) * spot.unit * 0.78,
                  top: spot.y - spot.unit * 0.12,
                }}
              >
                {hand.total}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

/** The player's chips on the felt: the bets being built, or the last
 * coup's winnings paid beside the bet. */
function FeltChips(props: {
  view: BaccaratView;
  bets: Bets;
  playing: boolean;
}) {
  const spots = useSpots(spotStore);
  if (!spots.ready) return null;
  const draft = betTotal(props.bets) > 0;
  const stacks: { spot: BetSpot; amount: number; tone?: "pay" | "collect" }[] =
    [];
  if (draft) {
    for (const spot of BET_SPOTS)
      if (props.bets[spot] > 0) stacks.push({ spot, amount: props.bets[spot] });
  } else if (props.view.coup && !props.playing) {
    for (const r of props.view.coup.results)
      if (r.outcome !== "lose")
        stacks.push({
          spot: r.spot,
          amount: r.bet + r.won,
          tone: r.outcome === "win" ? "pay" : undefined,
        });
  }
  return (
    <>
      {stacks.map((s) => (
        <ChipStack
          key={s.spot}
          at={at(spots, `bet:${s.spot}`)}
          amount={s.amount}
          tone={s.tone}
        />
      ))}
    </>
  );
}

function ResultBanner(props: {
  view: BaccaratView;
  playing: boolean;
  drafting: boolean;
}) {
  const coup = props.view.coup;
  if (!coup || props.playing || props.drafting) return null;
  const head =
    coup.winner === "tie"
      ? `Tie at ${coup.player.total}`
      : `${SIDE[coup.winner]} wins ${Math.max(coup.player.total, coup.banker.total)} to ${Math.min(coup.player.total, coup.banker.total)}`;
  const tone = coup.net > 0 ? "win" : coup.net < 0 ? "lose" : "";
  return (
    <div className={`ct-banner ${tone}`} data-testid="result">
      {coup.natural ? `Natural · ${head}` : head}
      {coup.results.length > 0 && (
        <small>
          {coup.net > 0
            ? `You win ${money(coup.net)}`
            : coup.net < 0
              ? `You lose ${money(-coup.net)}`
              : "Your bets push"}
        </small>
      )}
    </div>
  );
}

export default function BaccaratApp() {
  const snapshot = useTableSnapshot(baccaratStore);
  const view = snapshot.view;
  const [bets, setBets] = useState<Bets>(emptyBets);
  const [chip, setChip] = useState(25);
  const spots = useSpots(spotStore);
  if (!view)
    return (
      <div className="table-loading" role="status">
        Shuffling eight decks…
      </div>
    );
  const live =
    canAct(snapshot) && !snapshot.playing && view.phase === "betting";
  const deal = (toDeal: Bets) => {
    voice.unlock();
    void baccaratStore.send("bc.deal", { bets: { ...toDeal } });
    setBets(emptyBets());
  };
  const error = snapshot.error
    ? (REASONS.get(snapshot.error) ?? snapshot.error)
    : null;
  return (
    <main className="ct bc" data-game="baccarat" data-phase={view.phase}>
      <TableHud
        title="Baccarat"
        bankroll={view.bankroll}
        canAct={canAct(snapshot) && !snapshot.playing}
        onNewGame={() => void baccaratStore.send("bc.newGame", {})}
        stats={
          <div className="ct-stat">
            <span>Shoe {view.shoe.index}</span>
            <strong>{view.shoe.cardsLeft} cards</strong>
          </div>
        }
      />
      <section className="ct-stage">
        <TableStage
          framing={framing}
          spots={SPOTS}
          store={spotStore}
          dealer={DEALER}
        >
          <BaccaratTable
            commission={view.rules.bankerCommission}
            tiePays={view.rules.tiePays}
            pairPays={view.rules.pairPays}
          />
        </TableStage>
        <div className="ct-layer">
          <Hands view={view} snapshot={snapshot} />
          <FeltChips view={view} bets={bets} playing={snapshot.playing} />
          <ResultBanner
            view={view}
            playing={snapshot.playing}
            drafting={betTotal(bets) > 0}
          />
          <Announce at={at(spots, "caption")} ready={spots.ready} />
        </div>
        <BeadRoad beads={view.beads} />
      </section>
      <footer className="ct-rail">
        {view.phase === "gameOver" ? (
          <button
            type="button"
            className="ct-btn"
            onClick={() => void baccaratStore.send("bc.newGame", {})}
          >
            New game
          </button>
        ) : (
          <BetControls
            view={view}
            bets={bets}
            chip={chip}
            live={live}
            onChip={setChip}
            onBet={(spot) => {
              voice.unlock();
              setBets((b) => ({ ...b, [spot]: b[spot] + chip }));
            }}
            onClear={() => setBets(emptyBets())}
            onRebet={() => deal(view.lastBets)}
            onDeal={() => deal(bets)}
          />
        )}
        <p className={`ct-status${error ? " error" : ""}`} role="status">
          {error ??
            (view.phase === "gameOver"
              ? "That's the last of your chips."
              : view.rules.summary)}
        </p>
      </footer>
    </main>
  );
}
