// The Texas Hold'em table: HUD, the oval table with Delphine dealing, six
// name plates, hole cards (opponents' face down until a showdown), the
// board, bets and the pot, the result, and the action bar. Rendered only
// from ph.state and the cue timeline that catches up to it.

import {
  HOLDEM_CMD,
  type HoldemCard,
  type HoldemView,
} from "../../../../src/games/holdem/contract.ts";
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
import { at, type Spots, useSpots } from "../../stage/spots";
import TableStage from "../../stage/TableStage";
import PokerTable from "../../threejs_components/PokerTable/PokerTable";
import { voice } from "../../voice/speech";
import ActionBar from "./ActionBar";
import SeatPlate from "./SeatPlate";
import { DEALER, framing, SPOTS, spotStore } from "./stage";
import { holdemStore } from "./store";
import "./holdem.css";

const REASONS = new Map([
  ["not-your-turn", "It isn't your turn."],
  ["check-instead", "Nothing to call: check instead."],
  ["raise-too-small", "That raise is under the minimum."],
  ["raise-unit", "Bets go in steps of 5."],
  ["hand-running", "Finish this hand first."],
  ["game-over", "You're out of chips. Start a new game."],
  ["no-answer", "The table didn't answer. Try again."],
]);

function Cards(props: {
  view: HoldemView;
  snapshot: TableSnapshot<HoldemView>;
  spots: Spots;
}) {
  const { view, snapshot, spots } = props;
  const from = at(spots, "deck");
  const faceUp = (card: HoldemCard) =>
    card.code !== null && !snapshot.unflipped.has(card.id);
  return (
    <>
      {view.seats.map((seat) => {
        if (!seat.inHand || seat.folded || seat.cards.length === 0) return null;
        const cards: PlacedCard[] = seat.cards.map((c) => ({
          id: c.id,
          code: c.code,
          faceUp: faceUp(c),
        }));
        return (
          <div
            key={seat.seat}
            className={seat.you ? "ph-hole you" : "ph-hole"}
            data-testid={`hole-${seat.seat}`}
          >
            <CardsAt
              at={at(spots, `seat${seat.seat}`)}
              from={from}
              cards={cards}
              undealt={snapshot.undealt}
              size={seat.you ? 0.62 : 0.4}
              fan={seat.you ? 0.66 : 0.5}
            />
          </div>
        );
      })}
      <div data-testid="board">
        <CardsAt
          at={at(spots, "board")}
          from={from}
          cards={view.board.map((c) => ({
            id: c.id,
            code: c.code,
            faceUp: true,
          }))}
          undealt={snapshot.undealt}
          size={0.5}
          fan={1.08}
        />
      </div>
    </>
  );
}

function Chips(props: { view: HoldemView; spots: Spots; playing: boolean }) {
  const { view, spots } = props;
  const bets = view.seats.reduce((sum, s) => sum + s.bet, 0);
  const middle = view.pot - bets;
  return (
    <>
      {view.seats.map((s) =>
        s.bet > 0 ? (
          <ChipStack
            key={s.seat}
            at={at(spots, `bet${s.seat}`)}
            amount={s.bet}
          />
        ) : null,
      )}
      {middle > 0 && !(view.result && !props.playing) && (
        <div data-testid="pot">
          <ChipStack at={at(spots, "pot")} amount={middle} />
        </div>
      )}
    </>
  );
}

function ResultBanner(props: { view: HoldemView; playing: boolean }) {
  const { view } = props;
  const r = view.result;
  if (!r || props.playing || view.phase === "playing") return null;
  const name = (seat: number) =>
    seat === 0 ? "You" : (view.seats[seat]?.name ?? "");
  const main = r.awards.find((a) => a.pot === 0) ?? r.awards[0];
  if (!main) return null;
  const head =
    main.seat === 0
      ? `You win ${money(main.amount)}${main.hand ? ` with ${main.hand.toLowerCase()}` : ""}`
      : `${name(main.seat)} wins ${money(main.amount)}${main.hand ? ` with ${main.hand.toLowerCase()}` : ""}`;
  const tone = r.yourNet > 0 ? "win" : r.yourNet < 0 ? "lose" : "";
  return (
    <div className={`ct-banner ${tone}`} data-testid="result">
      {head}
      <small>
        {r.awards.length > 1 ? "Side pots paid · " : ""}
        {r.yourNet > 0
          ? `You're up ${money(r.yourNet)} this hand`
          : r.yourNet < 0
            ? `You're down ${money(-r.yourNet)} this hand`
            : "Even this hand"}
      </small>
    </div>
  );
}

export default function HoldemApp() {
  const snapshot = useTableSnapshot(holdemStore);
  const spots = useSpots(spotStore);
  const view = snapshot.view;
  if (!view)
    return (
      <div className="table-loading" role="status">
        Setting up the table…
      </div>
    );
  const live = canAct(snapshot) && !snapshot.playing;
  const actingSeat = snapshot.playing
    ? (snapshot.acting?.seat ?? null)
    : view.toAct;
  const thinking =
    actingSeat !== null && actingSeat !== 0
      ? (view.seats[actingSeat]?.name ?? null)
      : snapshot.playing
        ? "The table"
        : null;
  const error = snapshot.error
    ? (REASONS.get(snapshot.error) ?? snapshot.error)
    : null;
  const you = view.seats[0];
  return (
    <main className="ct ph" data-game="holdem" data-phase={view.phase}>
      <TableHud
        title="Hold'em"
        bankroll={you?.stack ?? 0}
        canAct={live}
        onNewGame={() => void holdemStore.send(HOLDEM_CMD.newGame, {})}
        stats={
          <>
            <div className="ct-stat">
              <span>Blinds</span>
              <strong>
                {view.blinds.small}/{view.blinds.big}
              </strong>
            </div>
            <div className="ct-stat">
              <span>Hand</span>
              <strong>{view.handNumber || "–"}</strong>
            </div>
          </>
        }
      />
      <section className="ct-stage">
        <TableStage
          framing={framing}
          spots={SPOTS}
          store={spotStore}
          dealer={DEALER}
        >
          <PokerTable />
        </TableStage>
        {spots.ready && (
          <div className="ct-layer">
            <Chips view={view} spots={spots} playing={snapshot.playing} />
            <Cards view={view} snapshot={snapshot} spots={spots} />
            {view.seats.map((seat) => (
              <SeatPlate
                key={seat.seat}
                seat={seat}
                at={at(spots, `plate${seat.seat}`)}
                acting={actingSeat === seat.seat}
                flash={
                  snapshot.acting?.seat === seat.seat ? snapshot.acting : null
                }
              />
            ))}
            {view.you.best && you && !you.folded && !view.result && (
              <span
                className="ph-best"
                style={{
                  left: at(spots, "seat0").x,
                  top: at(spots, "seat0").y + at(spots, "seat0").unit * 0.42,
                }}
              >
                {view.you.best}
              </span>
            )}
            <ResultBanner view={view} playing={snapshot.playing} />
            <Announce at={at(spots, "caption")} ready={spots.ready} />
          </div>
        )}
      </section>
      <footer className="ct-rail">
        {view.phase === "gameOver" ? (
          <button
            type="button"
            className="ct-btn"
            onClick={() => void holdemStore.send(HOLDEM_CMD.newGame, {})}
          >
            New game
          </button>
        ) : (
          <ActionBar
            key={`${view.handNumber}:${view.seq}`}
            view={view}
            live={live}
            thinking={thinking}
            onDeal={() => {
              voice.unlock();
              void holdemStore.send(HOLDEM_CMD.deal, {});
            }}
            onAct={(action, to) => {
              voice.unlock();
              void holdemStore.send(
                HOLDEM_CMD.act,
                to === undefined ? { action } : { action, to },
              );
            }}
          />
        )}
        <p className={`ct-status${error ? " error" : ""}`} role="status">
          {error ?? view.rules.summary}
        </p>
      </footer>
    </main>
  );
}
