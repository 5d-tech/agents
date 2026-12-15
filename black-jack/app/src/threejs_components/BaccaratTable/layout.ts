// Where things are printed on the baccarat cloth, in cloth pixels (2048 by
// 1024, y from the dealer's edge toward the player). The printing
// (felt.ts) and the scene's anchors (games/baccarat) both read these, so a
// chip always lands on its printed box.

/** The double-line betting bands are arcs of one ellipse, like blackjack's. */
export const ARC_CENTER = { x: 1024, y: 45, rx: 1024, ry: 990 } as const;

/** Inner and outer radius (fraction of the ellipse) of each betting band. */
export const BANDS = {
  tie: [0.45, 0.53],
  banker: [0.56, 0.66],
  player: [0.69, 0.8],
} as const;

/** The point on a band's middle line `dx` cloth pixels right of centre. */
export function bandPoint(band: keyof typeof BANDS, dx: number) {
  const [inner, outer] = BANDS[band];
  const r = (inner + outer) / 2;
  const a = ARC_CENTER.rx * r;
  const b = ARC_CENTER.ry * r;
  const t = Math.min(1, Math.abs(dx) / a);
  return { x: ARC_CENTER.x + dx, y: ARC_CENTER.y + b * Math.sqrt(1 - t * t) };
}

/** The two card boxes near the dealer. */
export const CARD_BOXES = {
  player: { x: 744, y: 235, w: 360, h: 200 },
  banker: { x: 1304, y: 235, w: 360, h: 200 },
} as const;

/** The pair circles on the player's side. */
export const PAIR_CIRCLES = {
  playerPair: { x: 520, y: 700, r: 62 },
  bankerPair: { x: 1528, y: 700, r: 62 },
} as const;

/** Where the player's chips sit on each bet. */
export const CHIP_SPOTS = {
  tie: bandPoint("tie", 250),
  banker: bandPoint("banker", 300),
  player: bandPoint("player", 340),
  playerPair: { x: PAIR_CIRCLES.playerPair.x, y: PAIR_CIRCLES.playerPair.y },
  bankerPair: { x: PAIR_CIRCLES.bankerPair.x, y: PAIR_CIRCLES.bankerPair.y },
} as const;
