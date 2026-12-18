// The poker table's size and where things sit on it, in the table's local
// units (+Z toward the player's side of the screen, -Z toward Delphine).
// Six seats around the oval, the common 6-max layout: two at the bottom
// (the player bottom right), one each side, two at the top either side of
// Delphine. Seat 0 is the player; seats run clockwise.

export const POKER_TABLE = {
  /** Half-width and half-depth of the felt. */
  rx: 4.1,
  rz: 2.35,
  railWidth: 0.42,
  surfaceY: 2.24,
} as const;

/** Each seat's angle round the oval (0 = right, 90 = nearest the camera). */
export const SEAT_ANGLES = [60, 120, 180, 240, 300, 0] as const;

/** A point on the oval at `angle` degrees and `scale` of its radii. */
export function ovalPoint(
  angle: number,
  scale: number,
  y: number = POKER_TABLE.surfaceY + 0.02,
): [number, number, number] {
  const a = (angle * Math.PI) / 180;
  return [
    Math.cos(a) * POKER_TABLE.rx * scale,
    y,
    Math.sin(a) * POKER_TABLE.rz * scale,
  ];
}
