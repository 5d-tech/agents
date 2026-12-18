import type { CSSProperties } from "react";
import type { ActualValue, PlayingCard } from "./card-model";
import { createStandardDeck } from "./card-model";
import styles from "./cards.module.css";
import type { TextByCode } from "./lookup";

export type { ActualValue, CardSuit, PlayingCard } from "./card-model";

const DEFAULT_CARDS = createStandardDeck();

// Coordinates on a five-row, three-column traditional pip field.
/** Pip positions (column, row) for each rank value. */
interface PipLayouts {
  readonly [rank: number]: readonly (readonly [number, number])[] | undefined;
}

const PIPS: PipLayouts = {
  2: [
    [1, 0],
    [1, 4],
  ],
  3: [
    [1, 0],
    [1, 2],
    [1, 4],
  ],
  4: [
    [0, 0],
    [2, 0],
    [0, 4],
    [2, 4],
  ],
  5: [
    [0, 0],
    [2, 0],
    [1, 2],
    [0, 4],
    [2, 4],
  ],
  6: [
    [0, 0],
    [2, 0],
    [0, 2],
    [2, 2],
    [0, 4],
    [2, 4],
  ],
  7: [
    [0, 0],
    [2, 0],
    [1, 1],
    [0, 2],
    [2, 2],
    [0, 4],
    [2, 4],
  ],
  8: [
    [0, 0],
    [2, 0],
    [1, 1],
    [0, 2],
    [2, 2],
    [1, 3],
    [0, 4],
    [2, 4],
  ],
  9: [
    [0, 0],
    [2, 0],
    [0, 4 / 3],
    [2, 4 / 3],
    [1, 2],
    [0, 8 / 3],
    [2, 8 / 3],
    [0, 4],
    [2, 4],
  ],
  10: [
    [0, 0],
    [2, 0],
    [1, 2 / 3],
    [0, 4 / 3],
    [2, 4 / 3],
    [0, 8 / 3],
    [2, 8 / 3],
    [1, 10 / 3],
    [0, 4],
    [2, 4],
  ],
};

const SUIT_PATHS: TextByCode = {
  "♥": "M12 21S2 14.5 2 7.5C2 2 9 1 12 6c3-5 10-4 10 1.5C22 14.5 12 21 12 21Z",
  "♦": "M12 1 22 12 12 23 2 12Z",
  "♠": "M12 1C9 5 2 9 2 14a5 5 0 0 0 9 3c0 2-1 4-3 6h8c-2-2-3-4-3-6a5 5 0 0 0 9-3c0-5-7-9-10-13Z",
  "♣": "M12 1a5 5 0 0 0-4.2 7.7A5.5 5.5 0 1 0 11 18c0 2-1 3-3 5h8c-2-2-3-3-3-5a5.5 5.5 0 1 0 3.2-9.3A5 5 0 0 0 12 1Z",
};

function SuitIcon({
  symbol,
  className = "",
}: {
  symbol: string;
  className?: string;
}) {
  const path = SUIT_PATHS[symbol];
  return path ? (
    <svg
      className={`${styles.suit} ${className}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} fill="currentColor" />
    </svg>
  ) : (
    <span className={`${styles.suit} ${className}`} aria-hidden="true">
      {symbol}
    </span>
  );
}

/** Original, mirrored court illustration; inherits the suit's ink color. */
function CourtPortrait({ rank }: { rank: string }) {
  return (
    <svg
      className={styles.portrait}
      viewBox="0 0 100 160"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M4 4h92v152H4z"
        fill="#f8efd9"
        stroke="currentColor"
        strokeWidth="2"
      />
      {[false, true].map((flipped) => (
        <g
          key={String(flipped)}
          transform={flipped ? "rotate(180 50 80)" : undefined}
        >
          <path d="M10 78 24 57 50 51 76 57 90 78v2H10Z" fill="currentColor" />
          <path d="m25 58 25 22 25-22-9-4-16 15-16-15Z" fill="#d2a24c" />
          <path
            d="m21 69 9 10m40 0 9-10M37 61l13 12 13-12"
            fill="none"
            stroke="#f8efd9"
            strokeWidth="2"
          />
          <path d="M33 27q-4 27 8 33h18q12-6 8-33Z" fill="#26394f" />
          <path
            d="M38 28v17q0 12 12 16 12-4 12-16V28Z"
            fill="#f3d8af"
            stroke="#26394f"
            strokeWidth="1.5"
          />
          <path
            d="M39 39h6m10 0h6m-11 2-2 7h4m-7 5q5 3 10 0"
            fill="none"
            stroke="#26394f"
            strokeWidth="1.5"
          />
          {rank === "J" ? (
            <>
              <path d="M30 30q2-15 20-15 16 0 21 15Z" fill="currentColor" />
              <path d="M29 29h43v6H29Z" fill="#d2a24c" />
              <path
                d="M58 20Q65 3 78 11L63 23"
                fill="#d2a24c"
                stroke="#26394f"
              />
            </>
          ) : (
            <>
              <path
                d="m32 16 9 7 9-13 9 13 9-7-4 17H36Z"
                fill="#d2a24c"
                stroke="#26394f"
                strokeWidth="1.5"
              />
              <path d="M36 28h28" stroke="#f8efd9" strokeWidth="2" />
              <circle cx="50" cy="23" r="2.5" fill="currentColor" />
            </>
          )}
          {rank === "K" && (
            <path d="m39 48 11 6 11-6-4 15H43Z" fill="#26394f" />
          )}
          {rank === "Q" && (
            <>
              <path
                d="M34 34q-6 12 2 23m30-23q6 12-2 23"
                fill="none"
                stroke="#d2a24c"
                strokeWidth="4"
              />
              <circle cx="38" cy="45" r="2" fill="#d2a24c" />
              <circle cx="62" cy="45" r="2" fill="#d2a24c" />
            </>
          )}
          <path
            d="M15 66V34m-4 6 4-9 4 9"
            stroke="#d2a24c"
            strokeWidth="2"
            fill="none"
          />
        </g>
      ))}
      <path d="m10 80 40-5 40 5-40 5Z" fill="#d2a24c" stroke="currentColor" />
    </svg>
  );
}

function formatActualValue(value: ActualValue): string {
  return Array.isArray(value) ? value.join(" or ") : String(value);
}

export interface CardViewProps {
  card: PlayingCard;
  selected?: boolean;
  showActualValue?: boolean;
  onClick?: (card: PlayingCard) => void;
}

/** Renders one card as a button when an onClick handler is supplied. */
export function CardView({
  card,
  selected,
  showActualValue = false,
  onClick,
}: CardViewProps) {
  const faceUp = card.faceUp !== false;
  const symbol = card.symbol ?? card.suit?.symbol ?? "★";
  const rank = String(card.visualValue).toUpperCase();
  const isCourt = ["J", "Q", "K"].includes(rank);
  const pips = PIPS[Number(rank)];
  const displayName =
    card.accessibleName ??
    (card.suit
      ? `${card.rankName ?? card.visualValue} of ${card.suit.name}`
      : String(card.rankName ?? card.visualValue));
  const label = faceUp
    ? `${displayName}${showActualValue ? `, value ${formatActualValue(card.actualValue)}` : ""}`
    : "Face-down card";
  const classes = [
    styles.card,
    faceUp ? styles.front : styles.back,
    selected ? styles.selected : "",
    onClick ? styles.interactive : "",
  ]
    .filter(Boolean)
    .join(" ");
  const style: CSSProperties = faceUp
    ? {
        color:
          card.color ??
          card.suit?.color ??
          (["♥", "♦"].includes(symbol) ? "#bc2539" : "#20252b"),
      }
    : {};

  const content = faceUp ? (
    <>
      <span className={styles.corner} aria-hidden="true">
        <span className={styles.rank}>{card.visualValue}</span>
        <SuitIcon symbol={symbol} />
      </span>
      <span className={styles.face} aria-hidden="true">
        {isCourt ? (
          <CourtPortrait rank={rank} />
        ) : pips ? (
          <span className={styles.pipField}>
            {pips.map(([column, row]) => (
              <span
                key={`${column}:${row}`}
                className={`${styles.pip} ${row > 2 ? styles.inverted : ""}`}
                style={{ left: `${column * 50}%`, top: `${row * 25}%` }}
              >
                <SuitIcon symbol={symbol} />
              </span>
            ))}
          </span>
        ) : (
          <SuitIcon symbol={symbol} className={styles.ace} />
        )}
      </span>
      <span
        className={`${styles.corner} ${styles.bottomCorner}`}
        aria-hidden="true"
      >
        <span className={styles.rank}>{card.visualValue}</span>
        <SuitIcon symbol={symbol} />
      </span>
      {showActualValue && (
        <span className={styles.value} aria-hidden="true">
          Value {formatActualValue(card.actualValue)}
        </span>
      )}
    </>
  ) : (
    <span className={styles.backDesign} aria-hidden="true">
      <span className={styles.backMedallion}>✦</span>
    </span>
  );

  return onClick ? (
    <button
      type="button"
      className={classes}
      style={style}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onClick(card)}
    >
      {content}
    </button>
  ) : (
    <div className={classes} style={style} role="img" aria-label={label}>
      {content}
    </div>
  );
}

export interface CardDeckProps {
  /** Uses a standard 52-card deck when omitted. */
  cards?: readonly PlayingCard[];
  selectedIds?: readonly string[];
  showActualValue?: boolean;
  onCardClick?: (card: PlayingCard) => void;
  label?: string;
  className?: string;
}

export function CardDeck({
  cards = DEFAULT_CARDS,
  selectedIds,
  showActualValue = false,
  onCardClick,
  label = "Playing cards",
  className = "",
}: CardDeckProps) {
  const selected = new Set(selectedIds ?? []);
  return (
    <ul
      className={[styles.deck, className].filter(Boolean).join(" ")}
      aria-label={label}
    >
      {cards.map((card) => (
        <li className={styles.deckItem} key={card.id}>
          <CardView
            card={card}
            selected={selectedIds ? selected.has(card.id) : undefined}
            showActualValue={showActualValue}
            onClick={onCardClick}
          />
        </li>
      ))}
    </ul>
  );
}
