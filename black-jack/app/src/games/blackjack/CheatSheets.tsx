// Cheat sheets: reference cards the learner can open any time while they
// learn. Every value on them is computed from the engine (src/games/blackjack/engine) and
// this table's rules, never typed by hand or by the model, so a sheet always
// agrees with the game and the grading. The teacher unlocks them topic by
// topic and can bring one up (TeachView.sheets).

import { useState } from "react";
import {
  SHEETS,
  type SheetId,
} from "../../../../src/games/blackjack/contract/teach.ts";
import type {
  PlayerActionName,
  TableView,
} from "../../../../src/games/blackjack/contract/view.ts";
import {
  type CardCode,
  hiLoTag,
  RANKS,
  type Suit,
} from "../../../../src/games/blackjack/engine/cards.ts";
import { resolveRules } from "../../../../src/games/blackjack/engine/rules.ts";
import {
  basicStrategy,
  betUnitsFor,
  DEVIATION_LABELS,
  INSURANCE_INDEX,
  indexCount,
} from "../../../../src/games/blackjack/engine/strategy.ts";
import { signed } from "../../components/cardFace";
import type { Snapshot } from "./store";

type Rules = TableView["rules"];

function Basics(props: { rules: Rules }) {
  const r = props.rules;
  return (
    <>
      <p>
        <b>Goal:</b> beat the dealer's total without going over 21.
      </p>
      <ul>
        <li>
          2–9 are worth their number; 10, J, Q, K are worth 10; an ace is 1 or
          11.
        </li>
        <li>
          A hand with an ace counted as 11 is <b>soft</b> (soft 17 = A + 6). It
          can't bust on the next card.
        </li>
        <li>
          Over 21 is a <b>bust</b>: you lose, even if the dealer busts later.
        </li>
        <li>
          The dealer must hit to 17, and {r.hitsSoft17 ? "hits" : "stands on"}{" "}
          soft 17.
        </li>
        <li>
          <b>Blackjack</b> (ace + ten-card) pays{" "}
          {r.blackjackPays === 1.5
            ? "3:2"
            : r.blackjackPays === 1.2
              ? "6:5"
              : "2:1"}
          .
        </li>
      </ul>
      <dl className="sheet-terms">
        <dt>Hit</dt>
        <dd>Take another card.</dd>
        <dt>Stand</dt>
        <dd>Keep your total.</dd>
        <dt>Double</dt>
        <dd>Double the bet, take exactly one more card.</dd>
        <dt>Split</dt>
        <dd>
          Two cards of the same value become two hands, each with its own bet
          {r.doubleAfterSplit ? " (you may double after splitting)" : ""}.
        </dd>
        {r.lateSurrender && (
          <>
            <dt>Surrender</dt>
            <dd>
              Give up the hand on your first two cards and get half the bet
              back.
            </dd>
          </>
        )}
        <dt>Insurance</dt>
        <dd>
          When the dealer shows an ace: a side bet of half your bet that pays
          2:1 if the dealer has blackjack.
        </dd>
      </dl>
    </>
  );
}

const TAG_RANKS: { label: string; code: CardCode }[] = [
  { label: "2", code: "2S" },
  { label: "3", code: "3S" },
  { label: "4", code: "4S" },
  { label: "5", code: "5S" },
  { label: "6", code: "6S" },
  { label: "7", code: "7S" },
  { label: "8", code: "8S" },
  { label: "9", code: "9S" },
  { label: "10", code: "TS" },
  { label: "J", code: "JS" },
  { label: "Q", code: "QS" },
  { label: "K", code: "KS" },
  { label: "A", code: "AS" },
];

function Tags() {
  return (
    <>
      <div className="sheet-tags">
        {TAG_RANKS.map(({ label, code }) => {
          const tag = hiLoTag(code);
          return (
            <div
              key={label}
              className={`sheet-tag tag-${tag > 0 ? "plus" : tag < 0 ? "minus" : "zero"}`}
            >
              <span>{label}</span>
              <strong>{signed(tag)}</strong>
            </div>
          );
        })}
      </div>
      <ul>
        <li>
          <b>Low cards (2–6) are +1:</b> when they leave the shoe, what's left
          is richer in tens and aces, which is good for you.
        </li>
        <li>
          <b>7, 8, 9 are 0:</b> they don't change much either way.
        </li>
        <li>
          <b>Tens and aces are −1:</b> each one gone makes the shoe a little
          worse for you.
        </li>
        <li>
          A full deck adds up to 0. Pairs cancel: a 5 and a king together are 0.
        </li>
      </ul>
    </>
  );
}

function Running() {
  return (
    <ul>
      <li>
        The running count is the total of the tags of{" "}
        <b>every card you've seen since the shuffle</b>, across every hand.
      </li>
      <li>Don't reset between hands: keep adding.</li>
      <li>The dealer's face-down card counts only once it's turned over.</li>
      <li>Burned cards are never shown, so they never count.</li>
      <li>A new shoe starts back at 0.</li>
      <li>
        Tip: cancel pairs as you go (+1 and −1 make 0) instead of adding card by
        card.
      </li>
    </ul>
  );
}

function TrueCount() {
  const examples: [number, number][] = [
    [6, 3],
    [6, 1.5],
    [5, 2],
    [-4, 1.5],
  ];
  return (
    <>
      <p className="sheet-formula">true count = running count ÷ decks left</p>
      <ul>
        <li>
          <b>Decks left:</b> the decks in the shoe minus the decks already in
          the discard tray, to the nearest half deck.
        </li>
        <li>
          Round <b>toward zero</b>: +2.8 is +2, −1.6 is −1.
        </li>
        <li>Why divide? +6 means a lot more with 1 deck left than with 6.</li>
      </ul>
      <table className="sheet-table">
        <thead>
          <tr>
            <th>Running</th>
            <th>Decks left</th>
            <th>True</th>
          </tr>
        </thead>
        <tbody>
          {examples.map(([rc, decks]) => (
            <tr key={`${rc}/${decks}`}>
              <td>{signed(rc)}</td>
              <td>{decks}</td>
              <td>{signed(indexCount(rc / decks) || 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Betting(props: { rules: Rules }) {
  const counts = [0, 1, 2, 3, 4, 5, 6, 7, 9];
  return (
    <>
      <p className="sheet-formula">
        units = true count − 1 (at least 1, at most 8)
      </p>
      <p>One unit is the table minimum ({props.rules.minBet}).</p>
      <table className="sheet-table">
        <thead>
          <tr>
            <th>True count</th>
            <th>Units</th>
            <th>Bet</th>
          </tr>
        </thead>
        <tbody>
          {counts.map((tc) => (
            <tr key={tc}>
              <td>{tc <= 0 ? "0 or less" : signed(tc)}</td>
              <td>{betUnitsFor(tc)}</td>
              <td>{betUnitsFor(tc) * props.rules.minBet}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Insurance is worth taking only at true count +{INSURANCE_INDEX} or more.
      </p>
    </>
  );
}

const UPS: CardCode[] = [
  "2S",
  "3S",
  "4S",
  "5S",
  "6S",
  "7S",
  "8S",
  "9S",
  "TS",
  "AS",
];
const UP_LABELS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"];
const ALL = {
  hit: true,
  stand: true,
  double: true,
  split: true,
  surrender: true,
};
const NO_SPLIT = { ...ALL, split: false };
const CODE = {
  hit: "H",
  stand: "S",
  double: "D",
  split: "P",
  surrender: "R",
} satisfies Record<PlayerActionName, string>;

/** A card of blackjack value `value` (2–10) in `suit`. */
function cardOf(value: number, suit: Suit): CardCode {
  const rank = value === 10 ? "T" : RANKS.find((r) => r === String(value));
  if (!rank) throw new Error(`no card is worth ${value}`);
  return `${rank}${suit}`;
}

/** Two cards (not a pair) that make a hard total. */
function hardHand(total: number): CardCode[] {
  const high = Math.min(10, total - 2);
  const low = total - high;
  const code = (v: number) => cardOf(v, v === 10 ? "S" : "H");
  return high === low
    ? [code(high - 1), code(low + 1)]
    : [code(high), code(low)];
}

function Strategy(props: { rules: Rules }) {
  const rules = resolveRules({
    decks: props.rules.decks,
    dealerHitsSoft17: props.rules.hitsSoft17,
    doubleAfterSplit: props.rules.doubleAfterSplit,
    lateSurrender: props.rules.lateSurrender,
  });
  const row = (label: string, cards: CardCode[], can: typeof ALL) => (
    <tr key={label}>
      <th>{label}</th>
      {UPS.map((up) => {
        const play = CODE[basicStrategy(cards, up, can, rules)] ?? "?";
        return (
          <td key={up} className={`play-${play}`}>
            {play}
          </td>
        );
      })}
    </tr>
  );
  return (
    <>
      <p>Your hand down the side, the dealer's up card across the top.</p>
      <div className="sheet-chart-wrap">
        <table className="sheet-chart">
          <thead>
            <tr>
              <th />
              {UP_LABELS.map((u) => (
                <th key={u}>{u}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="chart-group">
              <th colSpan={11}>Hard totals</th>
            </tr>
            {[8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map((t) =>
              row(
                t === 8 ? "8 or less" : t === 17 ? "17+" : String(t),
                hardHand(t),
                NO_SPLIT,
              ),
            )}
            <tr className="chart-group">
              <th colSpan={11}>Soft totals</th>
            </tr>
            {[13, 14, 15, 16, 17, 18, 19].map((t) =>
              row(`A,${t - 11}`, ["AS", cardOf(t - 11, "H")], NO_SPLIT),
            )}
            <tr className="chart-group">
              <th colSpan={11}>Pairs</th>
            </tr>
            {(["A", "9", "8", "7", "6", "4", "3", "2"] as const).map((r) =>
              row(`${r},${r}`, [`${r}S`, `${r}H`], ALL),
            )}
            {row("10,10", ["TS", "TH"], ALL)}
          </tbody>
        </table>
      </div>
      <p className="sheet-legend">
        <b>H</b> hit · <b>S</b> stand · <b>D</b> double (if you can't, hit) ·{" "}
        <b>P</b> split
        {props.rules.lateSurrender ? (
          <>
            {" "}
            · <b>R</b> surrender (if you can't, hit)
          </>
        ) : null}
      </p>
    </>
  );
}

function Deviations() {
  return (
    <>
      <p>
        Index plays: at these true counts, change the basic-strategy play. Use
        the true count rounded toward zero.
      </p>
      <ul className="sheet-columns">
        {DEVIATION_LABELS.map((label) => (
          <li key={label}>{label}</li>
        ))}
        <li>Insurance: take it at +{INSURANCE_INDEX} or more</li>
      </ul>
    </>
  );
}

function SheetBody(props: { id: SheetId; rules: Rules }) {
  switch (props.id) {
    case "basics":
      return <Basics rules={props.rules} />;
    case "tags":
      return <Tags />;
    case "running":
      return <Running />;
    case "true":
      return <TrueCount />;
    case "betting":
      return <Betting rules={props.rules} />;
    case "strategy":
      return <Strategy rules={props.rules} />;
    case "deviations":
      return <Deviations />;
  }
}

/** The sheets, as tabs, inside the aids panel. */
export default function CheatSheets(props: {
  snapshot: Snapshot;
  view: TableView;
}) {
  const { snapshot, view } = props;
  const sheets = snapshot.teach?.sheets;
  const [current, setCurrent] = useState<SheetId>(sheets?.open ?? "tags");
  // The teacher brought a sheet up: show that one.
  const openSeq = sheets?.openSeq ?? 0;
  const [seenOpenSeq, setSeenOpenSeq] = useState(openSeq);
  if (openSeq !== seenOpenSeq) {
    setSeenOpenSeq(openSeq);
    if (sheets?.open && openSeq > 0) setCurrent(sheets.open);
  }
  if (!sheets) return null;
  const shown = sheets.unlocked.includes(current)
    ? current
    : (sheets.unlocked[0] ?? "basics");
  return (
    <div className="cheat-sheets" data-testid="cheat-sheets">
      <div className="sheet-tabs" role="tablist">
        {sheets.unlocked.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === shown}
            className={id === shown ? "on" : ""}
            onClick={() => setCurrent(id)}
          >
            {SHEETS[id]}
          </button>
        ))}
      </div>
      <div className="sheet-body" data-testid={`sheet-${shown}`}>
        <SheetBody id={shown} rules={view.rules} />
      </div>
      {sheets.unlocked.length < Object.keys(SHEETS).length && (
        <p className="sheet-more">More sheets unlock as you learn.</p>
      )}
    </div>
  );
}
