// Chips at the tables beside blackjack: one chip, a stack placed on the
// felt, and the tray the player picks a chip value from.

import type { CSSProperties } from "react";
import { chipStack, money } from "../components/cardFace";
import { positioned } from "../components/lookup";
import type { Point } from "../stage/spots";

function chipClass(value: number): string {
  return value === 5 || value === 25 || value === 100 || value === 500
    ? `c${value}`
    : "codd";
}

export function Chip(props: {
  value: number;
  size: number;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`ct-chip ${chipClass(props.value)}`}
      style={{ width: props.size, height: props.size, ...props.style }}
    >
      <span>
        {props.value >= 1000 ? `${props.value / 1000}k` : props.value}
      </span>
    </span>
  );
}

/** A stack of chips for `amount` at a point on the felt. */
export function ChipStack(props: {
  at: Point;
  amount: number;
  label?: boolean;
  tone?: "pay" | "collect";
}) {
  const size = Math.max(22, Math.min(42, props.at.unit * 0.26));
  const chips = chipStack(props.amount).slice(0, 12);
  return (
    <div
      className={`ct-stack${props.tone ? ` flash-${props.tone}` : ""}`}
      style={{ left: props.at.x, top: props.at.y }}
    >
      {positioned(chips).map(({ item: value, at: i }) => (
        <Chip
          key={i}
          value={value}
          size={size}
          style={{
            transform: `translate(-50%, calc(-50% - ${i * size * 0.12}px))`,
          }}
        />
      ))}
      {props.label !== false && (
        <span className="ct-stack-label">{money(props.amount)}</span>
      )}
    </div>
  );
}

/** The chip values to bet with; the selected one is outlined. */
export function ChipTray(props: {
  chips: readonly number[];
  selected: number;
  onSelect: (value: number) => void;
  disabled?: boolean;
  max?: number;
}) {
  return (
    <fieldset className="ct-tray">
      <legend className="visually-hidden">Chip value</legend>
      {props.chips.map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={props.selected === value}
          aria-label={`Chip ${value}`}
          className={props.selected === value ? "selected" : ""}
          disabled={
            props.disabled || (props.max !== undefined && value > props.max)
          }
          onClick={() => props.onSelect(value)}
        >
          <Chip value={value} size={44} />
        </button>
      ))}
    </fieldset>
  );
}
