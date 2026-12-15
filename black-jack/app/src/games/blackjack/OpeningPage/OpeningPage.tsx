import type { ReactNode } from "react";
import BlackJackLogo from "../../../components/BlackJackLogo";
import { CardView, type PlayingCard } from "../../../components/cards";
import styles from "./OpeningPage.module.css";

const openingHand: readonly PlayingCard[] = [
  {
    id: "opening-ace",
    visualValue: "A",
    actualValue: [1, 11],
    symbol: "♠",
    accessibleName: "Ace of spades. Enter the blackjack table",
  },
  {
    id: "opening-jack",
    visualValue: "J",
    actualValue: 10,
    symbol: "♥",
    accessibleName: "Jack of hearts. Enter the blackjack table",
  },
];

type OpeningPageProps = {
  /** Open the table when either card is selected. */
  onEnter?: () => void;
  /** Optional controls under the invitation (the game's coach switch). */
  extra?: ReactNode;
};

export default function OpeningPage({ onEnter, extra }: OpeningPageProps) {
  return (
    <section className={styles.scene} aria-labelledby="opening-title">
      <figure className={styles.hand} aria-label="Blackjack, twenty-one">
        {openingHand.map((card, index) => (
          <div
            key={card.id}
            className={`${styles.cardFlight} ${index === 0 ? styles.ace : styles.jack}`}
          >
            <div className={styles.cardLift}>
              <CardView card={card} onClick={() => onEnter?.()} />
            </div>
          </div>
        ))}
      </figure>

      <div className={styles.identity}>
        <h1 id="opening-title" className={styles.title}>
          <BlackJackLogo className={styles.wordmark} />
        </h1>
        <p className={styles.invitation}>Your seat is waiting</p>
        <p className={styles.hint}>
          Select a card to step inside <span aria-hidden="true">↗</span>
        </p>
        {extra && <div className={styles.extra}>{extra}</div>}
      </div>
    </section>
  );
}
