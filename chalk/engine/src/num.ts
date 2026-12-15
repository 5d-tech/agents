// Reading numbers out of flat coordinate arrays ([x0, y0, x1, y1, ...]).
// TypeScript cannot know an index is in bounds, so every read goes through
// `num`, which gives NaN past the end: the same value arithmetic on a missing
// element gave before, so no caller changes behaviour.

/** The number at `i`, or NaN when there is none. */
export function num(values: ArrayLike<number>, i: number): number {
  return values[i] ?? Number.NaN;
}

/** The number `i` places from the end (-1 = last), or NaN. */
export function numFromEnd(values: ArrayLike<number>, i: number): number {
  return values[values.length + i] ?? Number.NaN;
}

/** The point at `i` (pairs [x, y]), or [NaN, NaN]. */
export function pointAt(
  points: readonly (readonly [number, number])[],
  i: number,
): readonly [number, number] {
  return points[i] ?? [Number.NaN, Number.NaN];
}
