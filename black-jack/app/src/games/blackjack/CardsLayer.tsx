// Cards on the felt, as crisp DOM over the 3D table. Each card mounts when
// the timeline deals it and flies in from the shoe; a hole card flips when
// its flip cue plays. With the coach on, each card can carry its Hi-Lo tag:
// held, fading, or a quick flash, as the coach view says.

import { useRef } from "react";
import type { MarkView } from "../../../../src/games/blackjack/contract/teach.ts";
import type {
  CardFace,
  CoachView,
  HandView,
  Outcome,
  TableView,
} from "../../../../src/games/blackjack/contract/view.ts";
import {
  hiLoTag,
  isCardCode,
} from "../../../../src/games/blackjack/engine/cards.ts";
import { playingCard, tagLabel } from "../../components/cardFace";
import { CardView } from "../../components/cards";
import { positioned, type StyleWithVars } from "../../components/lookup";
import type { Anchors, Point } from "./anchors";
import type { Snapshot } from "./store";

type TagMode = CoachView["show"]["tags"];

function Card(props: {
  card: CardFace;
  faceUp: boolean;
  x: number;
  y: number;
  width: number;
  rotate: number;
  from: Point;
  tagMode: TagMode;
  z: number;
  /** The teacher's marks on this card (directly, or on its hand). */
  marks: readonly MarkView[];
  /** Label to show on this card (the first card of a card mark). */
  label?: { text: string; tone: string };
}) {
  const { card, faceUp, x, y, width, rotate, from, tagMode, z, marks, label } =
    props;
  // Remember how this card was first shown, to pick its entrance.
  const firstFaceUp = useRef(faceUp);
  const flipping = faceUp && !firstFaceUp.current;
  const style: StyleWithVars = {
    left: x,
    top: y,
    zIndex: z,
    "--card-width": `${width}px`,
    "--from-x": `${from.x - x}px`,
    "--from-y": `${from.y - y}px`,
    "--rot": `${rotate}deg`,
  };
  // In teaching mode the tag comes from the card itself (the teacher can turn
  // tags on between turns); with the scripted coach, from the view.
  const known =
    card.tag ??
    (card.code && isCardCode(card.code) ? hiLoTag(card.code) : undefined);
  const tag =
    faceUp && known !== undefined && tagMode !== "off" ? known : undefined;
  const mark = marks[0];
  const markClass = mark ? ` marked mark-${mark.style} mark-${mark.tone}` : "";
  return (
    <div
      className={`table-card${markClass}`}
      style={style}
      data-card={card.id}
      data-code={faceUp ? (card.code ?? "") : "down"}
    >
      <div
        className={flipping ? "card-flip" : "card-deal"}
        key={faceUp ? "up" : "down"}
      >
        <CardView card={playingCard(card.id, card.code, faceUp)} />
      </div>
      {tag !== undefined && (
        <span
          className={`card-tag tag-${tag > 0 ? "plus" : tag < 0 ? "minus" : "zero"} tag-${tagMode}`}
        >
          <span className="visually-hidden">Hi-Lo tag </span>
          {tagLabel(tag)}
        </span>
      )}
      {label && (
        <span className={`mark-label mark-${label.tone}`}>{label.text}</span>
      )}
    </div>
  );
}

function Total(props: { at: Point; text: string; tone?: string }) {
  return (
    <div
      className={`hand-total ${props.tone ?? ""}`}
      style={{ left: props.at.x, top: props.at.y }}
    >
      {props.text}
    </div>
  );
}

const OUTCOME_TEXT = {
  blackjack: "Blackjack",
  win: "Win",
  push: "Push",
  lose: "Lose",
  bust: "Bust",
  surrender: "Surrender",
} satisfies Record<Outcome, string>;

function handLabel(hand: HandView): string {
  if (hand.blackjack) return "Blackjack";
  return `${hand.soft && hand.total < 21 ? "Soft " : ""}${hand.total}`;
}

export default function CardsLayer(props: {
  snapshot: Snapshot;
  anchors: Anchors;
  view: TableView;
}) {
  const { snapshot, anchors, view } = props;
  const teachMarks = snapshot.teach?.marks ?? [];
  /** Marks that apply to a card: on the card itself, its hand, or the dealer. */
  const marksFor = (cardId: string, group: string) =>
    teachMarks.filter(
      (m) => m.targets.includes(`card:${cardId}`) || m.targets.includes(group),
    );
  /** A card mark's label goes on its first card that is on the table. */
  const labelFor = (cardId: string) => {
    const m = teachMarks.find(
      (mk) =>
        mk.label &&
        mk.targets.find((t) => t.startsWith("card:")) === `card:${cardId}`,
    );
    return m?.label ? { text: m.label, tone: m.tone } : undefined;
  };
  const teach = snapshot.teach;
  const tagMode: TagMode = teach
    ? teach.aids.tags
      ? "hold"
      : "off"
    : view.coach
      ? view.coach.lastCheck && !view.coach.lastCheck.correct
        ? "hold"
        : view.coach.show.tags
      : "off";
  // Tags sit on each card's top-left corner; fan the cards wider while they
  // show, so the next card never covers the one beneath's tag.
  const fan = tagMode !== "off" ? 0.58 : 0.3;
  const n = Math.max(1, Math.min(4, view.hands.length));
  const spots = anchors.spots[n - 1] ?? [];
  const shown = (c: CardFace) => !snapshot.undealt.has(c.id);
  const faceUp = (c: CardFace) =>
    c.code !== null && !snapshot.unflipped.has(c.id);

  const dealerCards = view.dealer.cards.filter(shown);
  const dealerWidth = anchors.dealer.unit * 0.44;
  const dealerSettled = !view.dealer.cards.some(
    (c) => snapshot.undealt.has(c.id) || snapshot.unflipped.has(c.id),
  );
  return (
    <div className="cards-layer">
      {dealerCards.map((card, i) => {
        const offset = (i - (dealerCards.length - 1) / 2) * dealerWidth * 0.62;
        return (
          <Card
            key={card.id}
            card={card}
            faceUp={faceUp(card)}
            x={anchors.dealer.x + offset - dealerWidth / 2}
            y={anchors.dealer.y - dealerWidth * 0.75}
            width={dealerWidth}
            rotate={0}
            from={anchors.shoe}
            tagMode={tagMode}
            z={10 + i}
            marks={marksFor(card.id, "dealer")}
            label={labelFor(card.id)}
          />
        );
      })}
      {dealerCards.length > 0 &&
        view.dealer.total !== null &&
        dealerSettled && (
          <Total
            at={{
              x:
                anchors.dealer.x +
                (dealerCards.length / 2) * dealerWidth * 0.62 +
                dealerWidth * 0.95,
              y: anchors.dealer.y - dealerWidth * 0.2,
              unit: 1,
            }}
            text={
              view.dealer.blackjack
                ? "Blackjack"
                : view.dealer.bust
                  ? `Bust · ${view.dealer.total}`
                  : `${view.dealer.holeHidden ? "Showing " : ""}${view.dealer.total}`
            }
            tone={view.dealer.bust ? "tone-bust" : ""}
          />
        )}
      {positioned(view.hands).map(({ item: hand, at: h }) => {
        const spot = spots[h] ?? anchors.spots[0]?.[0];
        if (!spot) return null;
        const width = spot.unit * (n > 2 ? 0.4 : 0.48);
        const cards = hand.cards.filter(shown);
        const settled = hand.cards.every((c) => !snapshot.undealt.has(c.id));
        const showOutcome = hand.outcome && !snapshot.playing;
        return (
          <div
            key={`hand-${h}`}
            className={`hand ${hand.active ? "hand-active" : ""}`}
            data-hand={h}
          >
            {cards.map((card, i) => (
              <Card
                key={card.id}
                card={card}
                faceUp={faceUp(card)}
                x={spot.x - width / 2 + i * width * fan}
                y={spot.y - width * 0.75 - i * width * 0.12}
                width={width}
                rotate={(i - 0.5) * 2.5}
                from={anchors.shoe}
                tagMode={tagMode}
                z={20 + i}
                marks={marksFor(card.id, `hand:${h}`)}
                label={labelFor(card.id)}
              />
            ))}
            {cards.length > 0 && settled && (
              <Total
                at={{
                  x: spot.x + (cards.length - 1) * width * fan + width * 1.05,
                  y: spot.y - width * 0.35 - (cards.length - 1) * width * 0.12,
                  unit: 1,
                }}
                text={
                  showOutcome
                    ? `${hand.outcome ? OUTCOME_TEXT[hand.outcome] : ""}${hand.outcome !== "blackjack" ? ` · ${hand.total}` : ""}`
                    : handLabel(hand)
                }
                tone={
                  showOutcome
                    ? `tone-${hand.outcome}`
                    : hand.bust
                      ? "tone-bust"
                      : hand.active
                        ? "tone-active"
                        : ""
                }
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
