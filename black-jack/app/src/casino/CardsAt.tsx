// Cards on the felt as crisp DOM over the 3D table (the shared card faces),
// laid out from a point. A card the timeline has not dealt yet is held back;
// it flies in from the shoe when its deal cue plays.

import type { CardCode } from "../../../src/shared/cards.ts";
import { playingCard } from "../components/cardFace";
import { CardView } from "../components/cards";
import type { StyleWithVars } from "../components/lookup";
import type { Point } from "../stage/spots";

export interface PlacedCard {
  id: string;
  code: CardCode | null;
  faceUp: boolean;
  /** Turned 90 degrees (baccarat's third card). */
  sideways?: boolean;
}

export default function CardsAt(props: {
  at: Point;
  from: Point;
  cards: readonly PlacedCard[];
  undealt: ReadonlySet<string>;
  /** Card width in table units (default 0.5). */
  size?: number;
  /** Horizontal step between cards, as a fraction of the width. */
  fan?: number;
}) {
  const width = props.at.unit * (props.size ?? 0.5);
  const fan = props.fan ?? 0.62;
  const shown = props.cards.filter((c) => !props.undealt.has(c.id));
  const span = width + (shown.length - 1) * width * fan;
  return (
    <>
      {shown.map((card, i) => {
        const x = props.at.x - span / 2 + i * width * fan;
        const y = props.at.y - width * 0.7;
        const style: StyleWithVars = {
          left: x,
          top: y,
          zIndex: 10 + i,
          "--card-width": `${width}px`,
          "--from-x": `${props.from.x - x}px`,
          "--from-y": `${props.from.y - y}px`,
          "--rot": card.sideways
            ? "90deg"
            : `${(i - (shown.length - 1) / 2) * 3}deg`,
        };
        return (
          <div
            key={card.id}
            className="ct-card"
            style={style}
            data-card={card.id}
            data-code={card.faceUp ? (card.code ?? "") : "down"}
          >
            <div className="deal">
              <CardView card={playingCard(card.id, card.code, card.faceUp)} />
            </div>
          </div>
        );
      })}
    </>
  );
}
