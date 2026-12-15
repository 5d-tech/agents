import { ART } from "./layout.generated";

/** The scene, in scene pixels. Scale it up with `scale`. */
export const SCENE_W = ART.study.size[0];
export const SCENE_H = ART.study.size[1];

export type ShelfName = "repercussion" | "lore";

/** Where things stand. x is the centre, floorY the row their feet sit on. */
export const SHELF_SPOT = { x: 732, floorY: 490 };
export const SCHOLAR_SPOT = { x: 404, floorY: 508 };

export const SHELF_TITLES = {
  repercussion: "The Repercussion Machine",
  lore: "The Lore Library",
} satisfies Record<ShelfName, string>;

/** Books are numbered row by row, top-left first, 8 to a shelf. */
export const BOOKS_PER_ROW = 8;

/** Rects [x, y, w, h] of each shelf's books, relative to the shelf's top-left. */
export const BOOKS = {
  repercussion: ART.repercussion.books,
  lore: ART.lore.books,
} satisfies Record<ShelfName, readonly (readonly number[])[]>;

/** Phases of the trapdoor swap, reported through `onSwap`. */
export type SwapPhase =
  | "rumble"
  | "open"
  | "drop"
  | "thud"
  | "rise"
  | "close"
  | "settled";
