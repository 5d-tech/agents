// Chips: the bet in each betting circle, the stake being built before a deal,
// and the short animations when the dealer pays or collects.

import type { CSSProperties } from "react";
import type { TableView } from "../../../../src/games/blackjack/contract/view.ts";
import { chipStack, money } from "../../components/cardFace";
import {
  positioned,
  type StyleWithVars,
  type TextByNumber,
} from "../../components/lookup";
import type { Anchors, Point } from "./anchors";
import type { Effect } from "./store";

const CHIP_CLASS: TextByNumber = {
  5: "chip-5",
  25: "chip-25",
  100: "chip-100",
  500: "chip-500",
};

export function Chip(props: {
  value: number;
  size: number;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`chip ${CHIP_CLASS[props.value] ?? "chip-odd"}`}
      style={{ width: props.size, height: props.size, ...props.style }}
    >
      <span>
        {props.value >= 1000 ? `${props.value / 1000}k` : props.value}
      </span>
    </span>
  );
}

function Stack(props: {
  at: Point;
  amount: number;
  size: number;
  label?: boolean;
}) {
  const chips = chipStack(props.amount);
  return (
    <div className="chip-stack" style={{ left: props.at.x, top: props.at.y }}>
      {positioned(chips).map(({ item: value, at: i }) => (
        <Chip
          key={i}
          value={value}
          size={props.size}
          style={{
            transform: `translate(-50%, calc(-50% - ${i * props.size * 0.12}px))`,
          }}
        />
      ))}
      {props.label && (
        <span className="stack-label">{money(props.amount)}</span>
      )}
    </div>
  );
}

export default function ChipsLayer(props: {
  view: TableView;
  anchors: Anchors;
  staged: number;
  effects: readonly Effect[];
}) {
  const { view, anchors, staged, effects } = props;
  const n = Math.max(1, Math.min(4, view.hands.length));
  const bets = anchors.bets[n - 1] ?? [];
  const size = Math.max(22, (anchors.bets[0]?.[0]?.unit ?? 60) * 0.34);
  const betting =
    view.phase === "betting" ||
    view.phase === "settled" ||
    view.phase === "gameOver";
  return (
    <div className="chips-layer">
      {positioned(anchors.bets[n - 1] ?? []).map(({ item: circle, at: i }) => (
        <div
          key={`circle-${i}`}
          className="bet-circle"
          style={{
            left: circle.x,
            top: circle.y,
            width: circle.unit * 0.95,
            height: circle.unit * 0.95 * 0.55,
          }}
        />
      ))}
      {/* A confirmed bet for the next round (it replaces last round's chips). */}
      {betting && staged > 0 && anchors.bets[0]?.[0] && (
        <Stack at={anchors.bets[0][0]} amount={staged} size={size} label />
      )}
      {!betting || (view.phase === "settled" && staged === 0)
        ? positioned(view.hands).map(({ item: hand, at: i }) => {
            const at = bets[i];
            if (!at) return null;
            const shown =
              view.phase === "settled" && hand.payout !== undefined
                ? hand.payout
                : hand.bet;
            return shown > 0 ? (
              <Stack
                key={`bet-${i}`}
                at={at}
                amount={shown}
                size={size}
                label
              />
            ) : null;
          })
        : null}
      {view.insurance?.taken && anchors.bets[0]?.[0] && (
        <Stack
          at={{
            ...anchors.bets[0][0],
            x: anchors.bets[0][0].x - size * 2.2,
            y: anchors.bets[0][0].y - size * 1.4,
          }}
          amount={view.insurance.amount}
          size={size * 0.8}
          label
        />
      )}
      {effects
        .filter((e) => e.kind === "chips")
        .map((e) => {
          const spot =
            bets[e.hand === undefined || e.hand === "insurance" ? 0 : e.hand] ??
            anchors.tray;
          const from = e.detail === "pay" ? anchors.tray : spot;
          const to = e.detail === "pay" ? spot : anchors.tray;
          if (e.detail === "push") return null;
          const style: StyleWithVars = {
            left: from.x,
            top: from.y,
            "--dx": `${to.x - from.x}px`,
            "--dy": `${to.y - from.y}px`,
          };
          return (
            <div key={e.id} className="chip-flight" style={style}>
              {positioned(chipStack(e.amount ?? 0).slice(0, 5)).map(
                ({ item: v, at: i }) => (
                  <Chip
                    key={i}
                    value={v}
                    size={size}
                    style={{
                      transform: `translate(-50%, calc(-50% - ${i * size * 0.12}px))`,
                    }}
                  />
                ),
              )}
            </div>
          );
        })}
    </div>
  );
}
