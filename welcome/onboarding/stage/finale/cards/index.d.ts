/** The drawing kit a card is drawn with (cardkit.js `kit`): the frame's
 * size, a seeded random source, and drawing helpers. */
export type CardKit = {
  /** A seeded random number, 0..1. */
  R(): number;
  /** The frame: 640 wide, about 360 to 420 tall. */
  w: number;
  h: number;
};
/** A card on the final wall: a glimpse of an agent's scene. */
export type WallCard = {
  id: string;
  cat: string;
  draw(g: CanvasRenderingContext2D, K: CardKit): void;
};
export const WALL_CARDS: WallCard[];
export const HEROES: string[];
export function drawArt(card: WallCard, canvas: HTMLCanvasElement): void;
