// The casino floor: the first page, and where "Floor" leads from any table.
// Three tables, each a card to tap: blackjack first (Delphine's counting
// lessons are the house speciality), then Texas Hold'em and baccarat. A
// table already in play shows the chips waiting there. Tapping a table is a
// click inside the frame, so it also unlocks Delphine's voice.

import type {
  CasinoState,
  GameId,
  TableSummary,
} from "../../../src/casino/contract.ts";
import { money } from "../components/cardFace";
import { voice } from "../voice/speech";
import { type CasinoSnapshot, canSwitch, sitAt } from "./store";
import "./floor.css";

interface TableCard {
  id: GameId;
  name: string;
  line: string;
  tag?: string;
  suits: string;
  /** False until the game lands on the floor. */
  open: boolean;
}

const TABLES: readonly TableCard[] = [
  {
    id: "blackjack",
    name: "Blackjack",
    line: "Beat the dealer to 21. Six decks, 3 to 2.",
    tag: "Learn to count cards with Delphine",
    suits: "A♠ J♥",
    open: true,
  },
  {
    id: "holdem",
    name: "Texas Hold'em",
    line: "No-limit, six seats. Five players are waiting.",
    suits: "K♣ K♦",
    open: true,
  },
  {
    id: "baccarat",
    name: "Baccarat",
    line: "Player or Banker. Closest to nine wins.",
    suits: "9♦ 8♠",
    open: true,
  },
];

function status(summary: TableSummary | undefined): string {
  if (!summary?.started || summary.bankroll === null) return "Take a seat";
  return `${money(summary.bankroll)} chips waiting`;
}

export default function Floor(props: {
  casino: CasinoSnapshot;
  state: CasinoState;
}) {
  const live = canSwitch(props.casino);
  return (
    <main className="floor" data-testid="floor">
      <header className="floor-head">
        <p className="floor-kicker">Delphine's card room</p>
        <h1>Pick a table</h1>
        <p className="floor-sub">
          Play money only. Every table keeps your game while you wander.
        </p>
      </header>
      <ul className="floor-tables">
        {TABLES.filter((t) => t.open).map((t) => {
          const summary = props.state.tables.find((s) => s.id === t.id);
          return (
            <li key={t.id}>
              <button
                type="button"
                className={`floor-table ${t.id}`}
                disabled={!live}
                onClick={() => {
                  voice.unlock();
                  void sitAt(t.id);
                }}
                data-testid={`table-${t.id}`}
              >
                <span className="floor-cards" aria-hidden="true">
                  {t.suits.split(" ").map((card) => (
                    <span key={card} className={/[♥♦]/.test(card) ? "red" : ""}>
                      {card}
                    </span>
                  ))}
                </span>
                <span className="floor-name">{t.name}</span>
                <span className="floor-line">{t.line}</span>
                {t.tag && <span className="floor-tag">{t.tag}</span>}
                <span className="floor-status">{status(summary)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
