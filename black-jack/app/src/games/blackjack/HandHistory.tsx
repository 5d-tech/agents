// Hand history: every settled round of this game, newest first, so the
// player can always go back and check what happened: the cards (with their
// Hi-Lo tags while learning), the result, and how the count moved. It comes
// from the game's own log (TableView.history), so it survives a reload.

import type {
  Outcome,
  RoundRecord,
  TableView,
} from "../../../../src/games/blackjack/contract/view.ts";
import {
  hiLoTag,
  isCardCode,
} from "../../../../src/games/blackjack/engine/cards.ts";
import { money, signed } from "../../components/cardFace";
import { positioned, type TextByCode } from "../../components/lookup";

const SUIT: TextByCode = { S: "♠", H: "♥", D: "♦", C: "♣" };

function Card(props: { code: string; tags: boolean }) {
  const rank = props.code[0] === "T" ? "10" : props.code[0];
  const suit = props.code[1] ?? "";
  const tag =
    props.tags && isCardCode(props.code) ? hiLoTag(props.code) : undefined;
  return (
    <span className={`hist-card ${suit === "H" || suit === "D" ? "red" : ""}`}>
      {rank}
      {SUIT[suit] ?? ""}
      {tag !== undefined && (
        <i
          className={`hist-tag tag-${tag > 0 ? "plus" : tag < 0 ? "minus" : "zero"}`}
        >
          {signed(tag)}
        </i>
      )}
    </span>
  );
}

const OUTCOME = {
  blackjack: "Blackjack",
  win: "Won",
  push: "Push",
  lose: "Lost",
  bust: "Bust",
  surrender: "Surrendered",
} satisfies Record<Outcome, string>;

function Round(props: { r: RoundRecord }) {
  const { r } = props;
  const tags = r.count !== undefined;
  return (
    <div className="hist-round" data-testid="hist-round">
      <div className="hist-head">
        <strong>Round {r.round}</strong>
        <span
          className={`hist-net ${r.net > 0 ? "up" : r.net < 0 ? "down" : ""}`}
        >
          {r.net > 0
            ? `+${money(r.net)}`
            : r.net < 0
              ? `−${money(-r.net)}`
              : "Push"}
        </span>
      </div>
      {positioned(r.hands).map(({ item: h, at: i }) => (
        <div key={i} className="hist-line">
          <span className="hist-who">
            {r.hands.length > 1 ? `You (${i + 1})` : "You"}
          </span>
          <span className="hist-cards">
            {positioned(h.cards).map(({ item: c, at: j }) => (
              <Card key={j} code={c} tags={tags} />
            ))}
          </span>
          <span className="hist-total">
            {h.soft && h.total < 21 ? "soft " : ""}
            {h.total} · {OUTCOME[h.outcome] ?? h.outcome}
            {h.doubled ? " (doubled)" : ""}
          </span>
        </div>
      ))}
      <div className="hist-line">
        <span className="hist-who">Dealer</span>
        <span className="hist-cards">
          {positioned(r.dealer.cards).map(({ item: c, at: j }) => (
            <Card key={j} code={c} tags={tags} />
          ))}
        </span>
        <span className="hist-total">
          {r.dealer.blackjack
            ? "Blackjack"
            : r.dealer.bust
              ? `Bust (${r.dealer.total})`
              : r.dealer.total}
        </span>
      </div>
      {r.count ? (
        <div className="hist-count" data-testid="hist-count">
          Count {signed(r.count.before)} <span className="hist-arrow">→</span>{" "}
          this round {signed(r.count.net)} <span className="hist-arrow">→</span>{" "}
          <b>{signed(r.count.after)}</b>
          <span className="hist-true">
            true {signed(r.count.trueAfter)} · {r.count.decksLeft} decks left
          </span>
        </div>
      ) : null}
    </div>
  );
}

export default function HandHistory(props: { view: TableView }) {
  const rounds = props.view.history;
  if (!rounds.length)
    return (
      <p className="hist-empty">
        No hands yet. Every round you play is kept here, with its cards
        {props.view.teach || props.view.coach ? " and how the count moved" : ""}
        .
      </p>
    );
  const newest = [...rounds].reverse();
  return (
    <ol className="hist-list" data-testid="hand-history">
      {newest.map((r, i) => {
        const older = newest[i + 1];
        return (
          <li key={r.round} className="hist-item">
            <Round r={r} />
            {r.newShoe && (!older || older.shoe !== r.shoe) && (
              <div className="hist-shoe">
                New shoe {r.shoe}: the count started again at 0
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
