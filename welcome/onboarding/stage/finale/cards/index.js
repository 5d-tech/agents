// The wall's cards: glimpses of what agents with scenes could be, each its
// own drawing (no shared template), by category. Welcome's own interactive
// agents (air hockey, the globe, the beatmaker) are the HEROES: with the
// reel's frames, they sit in the middle of the wall, nearest the camera.
//
//   WALL_CARDS   every card: { id, cat, draw(g, K) }
//   HEROES       the ids of the cards for Welcome's own agents
//   drawArt(card, canvas)   draws a card to fill a canvas (any size)
import { kit } from "../cardkit.js";
import arts from "./arts.js";
import civic from "./civic.js";
import craft from "./craft.js";
import hand from "./hand.js";
import ideas from "./ideas.js";
import life from "./life.js";
import print from "./print.js";
import science from "./science.js";
import screen from "./screen.js";
import world from "./world.js";

export const WALL_CARDS = [
  ...world,
  ...arts,
  ...science,
  ...ideas,
  ...civic,
  ...life,
  ...print,
  ...screen,
  ...craft,
  ...hand,
];

export const HEROES = ["world-hockey", "world-globe", "world-beatmaker"];

/** A stable number for an id. */
const seedOf = (s) =>
  [...String(s)].reduce(
    (a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0,
    7,
  );

export function drawArt(card, canvas) {
  const g = canvas.getContext("2d");
  const s = canvas.width / 640;
  g.setTransform(s, 0, 0, s, 0, 0);
  card.draw(g, kit(g, 640, canvas.height / s, seedOf(card.id)));
  g.setTransform(1, 0, 0, 1, 0, 0);
}
