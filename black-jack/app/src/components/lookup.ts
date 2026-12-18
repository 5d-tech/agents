// Small types the scene's components share: lookup tables keyed by codes
// that come from the view, and inline styles that carry CSS variables.

import type { CSSProperties } from "react";

/** Text looked up by a code from the view (a suit letter, a rank). A code
 * the table does not know reads as undefined. */
export interface TextByCode {
  readonly [code: string]: string | undefined;
}

/** Text looked up by a number (a rank value, a chip denomination). */
export interface TextByNumber {
  readonly [value: number]: string | undefined;
}

/** An inline style that also sets CSS custom properties (`--name`), which
 * React passes through to the element. */
export interface StyleWithVars extends CSSProperties {
  [name: `--${string}`]: string | number | undefined;
}

/** One item of a list whose items have no identity of their own (a stack's
 * chips, a hand's cards, the seats at the table): its position is its
 * identity, and keys the rendered element. */
export interface Positioned<T> {
  item: T;
  at: number;
}

export function positioned<T>(items: readonly T[]): Positioned<T>[] {
  return items.map((item, at) => ({ item, at }));
}
