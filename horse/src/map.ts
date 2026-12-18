// The horse's map: a grid of areas, each one screen of tiles with named
// places in it. The home valley is drawn by hand; every other area is
// designed (by a model, or by code when there is none) and laid out here,
// in code, so the map always joins up: every place and every exit can be
// walked to. Pure functions with no loop in them.

/** Tiles across and down in one area. */
export const W = 20;
export const H = 12;

/** One tile, as a character:
 *   ,  grass        *  flowers      "  tall grass, reeds
 *   .  trail        :  sand         d  dirt
 *   s  snow         h  heather      m  marsh
 *   ~  water        =  ford, stepping stones
 *   T  leafy trees  P  pines        ^  rocks
 * Water, trees and rocks block the way. */
const BLOCKED = new Set(["~", "T", "P", "^"]);

/** Whether a horse can stand on a tile. */
export function passable(tile: string | undefined): boolean {
  return tile !== undefined && !BLOCKED.has(tile);
}

export const DIRECTIONS = ["north", "east", "south", "west"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** Whether a string is a direction. */
export function isDirection(value: string): value is Direction {
  return DIRECTIONS.some((direction) => direction === value);
}

const STEP = {
  north: [0, -1],
  east: [1, 0],
  south: [0, 1],
  west: [-1, 0],
} as const satisfies Record<Direction, readonly [number, number]>;

const OPPOSITE = {
  north: "south",
  east: "west",
  south: "north",
  west: "east",
} as const satisfies Record<Direction, Direction>;

/** The tile in the middle of each edge, where a way out is. */
export const EXITS = {
  north: { x: 10, y: 0 },
  east: { x: W - 1, y: 6 },
  south: { x: 10, y: H - 1 },
  west: { x: 0, y: 6 },
} as const satisfies Record<Direction, { x: number; y: number }>;

/** Where the horse stands when it arrives heading `direction`: one tile in
 * from the way out it came through, on the trail. */
export function entryFor(direction: Direction) {
  const edge = EXITS[OPPOSITE[direction]];
  const [dx, dy] = STEP[direction];
  return { x: edge.x + dx, y: edge.y + dy };
}

/** The key of the area at x, y on the world grid. */
export function areaKey(x: number, y: number): string {
  return `${x},${y}`;
}

/** The key of the area next to `x, y` in `direction`. */
export function neighbourKey(x: number, y: number, direction: Direction) {
  const [dx, dy] = STEP[direction];
  return { key: areaKey(x + dx, y + dy), x: x + dx, y: y + dy };
}

/** Steps from home, on the grid. */
export function distanceFromHome(x: number, y: number): number {
  return Math.abs(x) + Math.abs(y);
}

/** The kinds of land an area can be. */
export const BIOMES = [
  "meadow",
  "forest",
  "deep forest",
  "hills",
  "rocky",
  "lake",
  "river",
  "marsh",
  "heath",
  "orchard",
  "snowfield",
  "village",
  "glade",
  "beach",
] as const;
export type Biome = (typeof BIOMES)[number] | "home";

/** Whether a string is a biome. */
export function isBiome(value: string): value is (typeof BIOMES)[number] {
  return BIOMES.some((biome) => biome === value);
}

/** What the scene can draw at a place. */
export const SPRITES = [
  "barn",
  "cottage",
  "hut",
  "paddock",
  "fence",
  "oak",
  "pine",
  "apple tree",
  "orchard",
  "bush",
  "flowers",
  "reeds",
  "pond",
  "well",
  "bridge",
  "boulder",
  "standing stone",
  "ruins",
  "statue",
  "shrine",
  "cave",
  "hollow log",
  "mushroom ring",
  "campfire",
  "signpost",
  "haystack",
  "scarecrow",
  "windmill",
  "beehive",
  "tent",
  "crystal",
  "nest",
  "bones",
  "chest",
] as const;
export type Sprite = (typeof SPRITES)[number];

/** Whether a string is a sprite the scene can draw. */
export function isSprite(value: string): value is Sprite {
  return SPRITES.some((sprite) => sprite === value);
}

/** Where in an area a designed place goes: a cell of a 3 × 3 grid. */
export const SPOTS = [
  "northwest",
  "north",
  "northeast",
  "west",
  "center",
  "east",
  "southwest",
  "south",
  "southeast",
] as const;
export type Spot = (typeof SPOTS)[number];

/** One place in an area: something the horse can walk to. */
export type Place = {
  id: string;
  name: string;
  description: string;
  sprite: string;
  x: number;
  y: number;
  /** What the horse notices when it looks closely. */
  closer?: string;
  /** What it notices when it comes back to look again, in turn. */
  deeper?: string[];
  /** Something here it can pick up and carry (it is back the next day). */
  item?: string;
  /** A thought of the horse's that this place echoes, and how. */
  echo?: { of: string; how: string };
};

/** The kinds of creature the scene can draw. */
export const CREATURE_KINDS = [
  "heron",
  "crow",
  "fox",
  "hare",
  "owl",
  "deer",
  "frog",
  "goat",
  "otter",
  "moth",
  "badger",
  "swan",
  "pale horse",
  "cat",
  "dog",
  "bear",
  "sheep",
  "pig",
  "bird",
  "snail",
  "beetle",
  "snake",
  "dragon",
  "spirit",
  "gnome",
] as const;

/** A creature that lives in an area. */
export type AreaCreature = {
  name: string;
  kind: string;
  /** Its nature, for whoever speaks for it. */
  nature: string;
  spot: string;
};

/** One area of the world. */
export type Area = {
  x: number;
  y: number;
  name: string;
  biome: string;
  description: string;
  /** H rows of W tiles. */
  tiles: string[];
  places: Place[];
  /** What the horse has seen: H rows of W "1"s (seen) and "0"s. None: all
   * of it, as at home. */
  seen?: string[];
  /** A creature that lives here, if any. */
  creature?: AreaCreature;
};

/** An area as it is designed, before it is laid out. */
export type Design = {
  name: string;
  biome: string;
  description: string;
  places: {
    name: string;
    description: string;
    sprite: string;
    spot: string;
    closer?: string;
    deeper?: string;
    item?: string;
  }[];
  creature?: AreaCreature;
};

/** An area holds at most this many places, found ones included. */
export const MAX_PLACES = 10;

// ── Randomness, seeded by where an area is ─────────────────────────────

/** A 32-bit hash of some integers. */
function hash(...values: number[]): number {
  let h = 0x811c9dc5;
  for (const value of values) {
    h = Math.imul(h ^ (value | 0), 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
  }
  return h >>> 0;
}

/** A random number generator, the same for the same seed. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth noise in [0, 1): the same at the same tile of the same area. */
function noise(ax: number, ay: number, salt: number, x: number, y: number) {
  const scale = 3.2;
  const gx = x / scale;
  const gy = y / scale;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const at = (i: number, j: number) =>
    hash(ax, ay, salt, x0 + i, y0 + j) / 4294967296;
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const top = at(0, 0) + (at(1, 0) - at(0, 0)) * sx;
  const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * sx;
  return top + (bottom - top) * sy;
}

// ── Terrain ─────────────────────────────────────────────────────────────

/** The ground of an area of `biome`, before its places and trails. */
function terrain(biome: string, ax: number, ay: number): string[][] {
  const rows: string[][] = [];
  const phase = (hash(ax, ay, 7) % 628) / 100;
  for (let y = 0; y < H; y += 1) {
    const row: string[] = [];
    for (let x = 0; x < W; x += 1) {
      const n = noise(ax, ay, 1, x, y);
      const m = noise(ax, ay, 2, x, y);
      row.push(ground(biome, n, m, x, y, phase));
    }
    rows.push(row);
  }
  return rows;
}

/** One tile of ground: `n` and `m` are two noises, `phase` bends rivers. */
function ground(
  biome: string,
  n: number,
  m: number,
  x: number,
  y: number,
  phase: number,
): string {
  switch (biome) {
    case "forest":
      return n > 0.55 ? "T" : m > 0.72 ? "P" : n < 0.18 ? "*" : ",";
    case "deep forest":
      return n > 0.4 ? "P" : m > 0.7 ? "T" : m < 0.2 ? '"' : ",";
    case "hills":
      return n > 0.72 ? "^" : m > 0.82 ? "T" : m < 0.2 ? "*" : ",";
    case "rocky":
      return n > 0.58 ? "^" : m > 0.65 ? "," : "d";
    case "lake": {
      const dx = (x - 9.5) / 6.5;
      const dy = (y - 5.5) / 3.8;
      const r = dx * dx + dy * dy + (n - 0.5) * 0.5;
      return r < 1 ? "~" : r < 1.35 ? ":" : m > 0.8 ? "T" : ",";
    }
    case "river": {
      const centre = 9.5 + Math.sin(y * 0.55 + phase) * 3;
      const d = Math.abs(x - centre);
      return d < 1.1 ? "~" : d < 1.8 && n > 0.5 ? ":" : m > 0.82 ? "T" : ",";
    }
    case "marsh":
      return n > 0.62 ? "~" : m > 0.58 ? '"' : "m";
    case "heath":
      return n > 0.8 ? "^" : m > 0.62 ? "," : "h";
    case "orchard":
      return x % 3 === 1 && y % 3 === 1 && n > 0.2 ? "T" : n > 0.75 ? "*" : ",";
    case "snowfield":
      return n > 0.74 ? "P" : m > 0.86 ? "^" : "s";
    case "village":
      return x % 6 === 3 || y % 5 === 2 ? "." : n > 0.8 ? "T" : ",";
    case "glade":
      return x < 2 || x > W - 3 || y < 2 || y > H - 3
        ? n > 0.3
          ? "T"
          : "*"
        : n > 0.5
          ? "*"
          : ",";
    case "beach":
      return y > 7 + Math.sin(x * 0.7 + phase) * 1.2
        ? "~"
        : y > 5 + n * 1.5
          ? ":"
          : m > 0.6
            ? '"'
            : ",";
    default:
      return n > 0.85 ? "T" : m > 0.7 ? "*" : ",";
  }
}

/** The ground a place or a trail stands on, in this biome. */
function footing(biome: string): string {
  if (biome === "snowfield") return "s";
  if (biome === "rocky") return "d";
  if (biome === "heath") return "h";
  if (biome === "marsh") return "m";
  return ",";
}

/** Joins `from` to `to` by the cheapest way, and opens the tiles on it:
 * trees and rocks become trail, water becomes a ford. */
function carve(
  tiles: string[][],
  from: { x: number; y: number },
  to: { x: number; y: number },
): void {
  const cost = (tile: string | undefined) =>
    tile === "." || tile === "="
      ? 0.6
      : tile === "~"
        ? 9
        : passable(tile)
          ? 1
          : 5;
  const size = W * H;
  const best = new Array<number>(size).fill(Number.POSITIVE_INFINITY);
  const prev = new Array<number>(size).fill(-1);
  const start = from.y * W + from.x;
  best[start] = 0;
  const open = [start];
  while (open.length > 0) {
    // Few tiles: a linear scan is enough.
    let at = 0;
    for (let i = 1; i < open.length; i += 1)
      if ((best[open[i] ?? 0] ?? 0) < (best[open[at] ?? 0] ?? 0)) at = i;
    const here = open.splice(at, 1)[0] ?? 0;
    if (here === to.y * W + to.x) break;
    const hx = here % W;
    const hy = Math.floor(here / W);
    for (const [dx, dy] of Object.values(STEP)) {
      const nx = hx + dx;
      const ny = hy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const next = ny * W + nx;
      const total = (best[here] ?? 0) + cost(tiles[ny]?.[nx]);
      if (total < (best[next] ?? 0)) {
        if (best[next] === Number.POSITIVE_INFINITY) open.push(next);
        best[next] = total;
        prev[next] = here;
      }
    }
  }
  for (let at = to.y * W + to.x; at !== -1; at = prev[at] ?? -1) {
    const row = tiles[Math.floor(at / W)];
    if (!row) break;
    const tile = row[at % W];
    row[at % W] = tile === "~" || tile === "=" ? "=" : ".";
    if (at === start) break;
  }
}

/** A short id for a place's name, unique among `taken`. */
export function slug(name: string, taken: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/^(the|a|an) /u, "")
      .replace(/[^a-z0-9]+/gu, "_")
      .replace(/^_+|_+$/gu, "")
      .slice(0, 24) || "place";
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base}_${n}`;
  return id;
}

/** Where a place in `spot` goes, near the middle of its cell. */
function spotTile(spot: string, rand: () => number) {
  const index = Math.max(
    0,
    SPOTS.findIndex((s) => s === spot),
  );
  const column = index % 3;
  const row = Math.floor(index / 3);
  const x = 3 + column * 7 + Math.floor(rand() * 3) - 1;
  const y = 2 + row * 4 + Math.floor(rand() * 2);
  return {
    x: Math.min(W - 3, Math.max(2, x)),
    y: Math.min(H - 3, Math.max(2, y)),
  };
}

/** Lays out a designed area at `ax, ay`: its ground, its places, and
 * trails that join every place to every way out. */
export function layOut(design: Design, ax: number, ay: number): Area {
  const tiles = terrain(design.biome, ax, ay);
  const rand = seeded(hash(ax, ay, 3));
  const places: Place[] = [];
  for (const place of design.places.slice(0, MAX_PLACES)) {
    let at = spotTile(place.spot, rand);
    // Two places never share a tile.
    for (
      let tries = 0;
      tries < 12 && places.some((p) => p.x === at.x && p.y === at.y);
      tries += 1
    )
      at = spotTile(SPOTS[Math.floor(rand() * SPOTS.length)] ?? "center", rand);
    if (places.some((p) => p.x === at.x && p.y === at.y)) continue;
    const laid: Place = {
      id: slug(
        place.name,
        places.map((p) => p.id),
      ),
      name: place.name,
      description: place.description,
      sprite: isSprite(place.sprite) ? place.sprite : "boulder",
      ...at,
    };
    if (place.closer) laid.closer = place.closer;
    if (place.deeper) laid.deeper = [place.deeper];
    if (place.item) laid.item = place.item;
    places.push(laid);
  }
  const area: Area = {
    ...joinUp(
      {
        x: ax,
        y: ay,
        name: design.name,
        biome: design.biome,
        description: design.description,
        tiles: [],
        places,
      },
      tiles,
    ),
    seen: Array.from({ length: H }, () => "0".repeat(W)),
  };
  if (design.creature) area.creature = design.creature;
  return area;
}

/** Opens the ground under each place and below it, then trails from the
 * middle to every exit and every place. */
function joinUp(area: Area, tiles: string[][]): Area {
  const base = footing(area.biome);
  for (const place of area.places)
    for (const y of [place.y, place.y + 1]) {
      const row = tiles[y];
      if (row && !passable(row[place.x])) row[place.x] = base;
    }
  // The trails meet at the open tile nearest the middle, so a lake or a
  // marsh is walked around, not waded across.
  const middle = nearestOpen(tiles, 10, 6);
  for (const exit of Object.values(EXITS)) carve(tiles, middle, exit);
  for (const place of area.places)
    carve(
      tiles,
      middle,
      standTile({ ...area, tiles: tiles.map((r) => r.join("")) }, place),
    );
  return { ...area, tiles: tiles.map((row) => row.join("")) };
}

/** The open tile nearest `x, y`, or `x, y` when there is none. */
function nearestOpen(tiles: string[][], x: number, y: number) {
  let best = { x, y };
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let ty = 1; ty < H - 1; ty += 1)
    for (let tx = 1; tx < W - 1; tx += 1) {
      const distance = Math.abs(tx - x) + Math.abs(ty - y) * 1.5;
      if (passable(tiles[ty]?.[tx]) && distance < bestDistance) {
        best = { x: tx, y: ty };
        bestDistance = distance;
      }
    }
  return best;
}

/** Where the horse stands at a place: just in front of it, or on it. */
export function standTile(area: Area, place: Place): { x: number; y: number } {
  const below = area.tiles[place.y + 1]?.[place.x];
  return place.y + 1 < H && passable(below)
    ? { x: place.x, y: place.y + 1 }
    : { x: place.x, y: place.y };
}

/** The nearest open tile to `x, y` that no place takes, for something the
 * horse found there. */
export function freeTileNear(
  area: Area,
  x: number,
  y: number,
): { x: number; y: number } | undefined {
  for (let r = 1; r <= 4; r += 1)
    for (let dy = -r; dy <= r; dy += 1)
      for (let dx = -r; dx <= r; dx += 1) {
        const tx = x + dx;
        const ty = y + dy;
        if (tx < 1 || ty < 1 || tx > W - 2 || ty > H - 2) continue;
        if (!passable(area.tiles[ty]?.[tx])) continue;
        if (area.places.some((p) => p.x === tx && p.y === ty)) continue;
        if (Object.values(EXITS).some((e) => e.x === tx && e.y === ty))
          continue;
        return { x: tx, y: ty };
      }
  return undefined;
}

// ── The fog ─────────────────────────────────────────────────────────────

/** How far the horse sees, in tiles. */
export const SIGHT = 3;

/** Whether the horse has seen a tile. */
export function isSeen(area: Area, x: number, y: number): boolean {
  return area.seen === undefined || area.seen[y]?.[x] === "1";
}

/** Whether the horse has seen a place: it, or where one stands at it. */
export function placeSeen(area: Area, place: Place): boolean {
  const at = standTile(area, place);
  return isSeen(area, place.x, place.y) || isSeen(area, at.x, at.y);
}

/** Reveals what the horse sees from x, y. Returns the places it sees for
 * the first time. */
export function reveal(area: Area, x: number, y: number): Place[] {
  const seen = area.seen;
  if (!seen) return [];
  const before = area.places.filter((place) => !placeSeen(area, place));
  for (let ty = y - SIGHT; ty <= y + SIGHT; ty += 1) {
    const row = seen[ty];
    if (row === undefined) continue;
    const cells = [...row];
    for (let tx = x - SIGHT; tx <= x + SIGHT; tx += 1)
      if (
        tx >= 0 &&
        tx < W &&
        (tx - x) ** 2 + (ty - y) ** 2 <= SIGHT * SIGHT + 1
      )
        cells[tx] = "1";
    seen[ty] = cells.join("");
  }
  return before.filter((place) => placeSeen(area, place));
}

/** The open tiles from one tile to another by the shortest way, without
 * the first; just the last when there is no way. */
export function route(
  area: Area,
  from: { x: number; y: number },
  to: { x: number; y: number },
): { x: number; y: number }[] {
  const key = (x: number, y: number) => y * W + x;
  const prev = new Map<number, number>([[key(from.x, from.y), -1]]);
  const queue = [key(from.x, from.y)];
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    if (at === key(to.x, to.y)) break;
    const ax = at % W;
    const ay = Math.floor(at / W);
    for (const [dx, dy] of Object.values(STEP)) {
      const nx = ax + dx;
      const ny = ay + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const next = key(nx, ny);
      if (prev.has(next)) continue;
      if (!passable(area.tiles[ny]?.[nx]) && next !== key(to.x, to.y)) continue;
      prev.set(next, at);
      queue.push(next);
    }
  }
  if (!prev.has(key(to.x, to.y))) return [to];
  const path: { x: number; y: number }[] = [];
  for (
    let at = key(to.x, to.y);
    at !== key(from.x, from.y) && at !== -1;
    at = prev.get(at) ?? -1
  )
    path.unshift({ x: at % W, y: Math.floor(at / W) });
  return path;
}

/** Walks from one tile to another, revealing what it passes. Returns the
 * places seen for the first time on the way. */
export function walk(
  area: Area,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Place[] {
  const found: Place[] = [];
  for (const step of [from, ...route(area, from, to)])
    found.push(...reveal(area, step.x, step.y));
  return found;
}

/** The middle of a spot's cell. */
function spotCentre(spot: Spot) {
  const index = Math.max(
    0,
    SPOTS.findIndex((s) => s === spot),
  );
  return { x: 3 + (index % 3) * 7, y: 2 + Math.floor(index / 3) * 4 };
}

/** The open tile nearest a spot that can be walked to from `from`. */
export function towards(
  area: Area,
  from: { x: number; y: number },
  spot: Spot,
): { x: number; y: number } {
  const goal = spotCentre(spot);
  let best = from;
  let bestDistance = Number.POSITIVE_INFINITY;
  const key = (x: number, y: number) => y * W + x;
  const seen = new Set([key(from.x, from.y)]);
  const queue = [from];
  for (let at = queue.shift(); at; at = queue.shift()) {
    const distance = Math.abs(at.x - goal.x) + Math.abs(at.y - goal.y);
    if (distance < bestDistance) {
      best = at;
      bestDistance = distance;
    }
    for (const [dx, dy] of Object.values(STEP)) {
      const nx = at.x + dx;
      const ny = at.y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen.has(key(nx, ny)))
        continue;
      if (!passable(area.tiles[ny]?.[nx])) continue;
      seen.add(key(nx, ny));
      queue.push({ x: nx, y: ny });
    }
  }
  return best;
}

/** The spots of an area the horse has seen less than half of. */
export function unexplored(area: Area): Spot[] {
  if (!area.seen) return [];
  return SPOTS.filter((spot) => {
    const index = SPOTS.findIndex((s) => s === spot);
    const x0 = Math.floor(((index % 3) * W) / 3);
    const y0 = Math.floor((Math.floor(index / 3) * H) / 3);
    let seen = 0;
    let all = 0;
    for (let y = y0; y < y0 + H / 3; y += 1)
      for (let x = x0; x < x0 + W / 3; x += 1) {
        all += 1;
        if (isSeen(area, Math.floor(x), Math.floor(y))) seen += 1;
      }
    return seen * 2 < all;
  });
}

/** An area as the scene may show it: unseen tiles as "?", and only the
 * places the horse has seen. */
export function fogged(area: Area): Area {
  if (!area.seen) return area;
  return {
    ...area,
    tiles: area.tiles.map((row, y) =>
      [...row].map((tile, x) => (isSeen(area, x, y) ? tile : "?")).join(""),
    ),
    places: area.places.filter((place) => placeSeen(area, place)),
  };
}

// ── Home ────────────────────────────────────────────────────────────────

/** The home valley, drawn by hand: the stable and paddock on the west, the
 * meadow in the middle, the river and its ford, the orchard and the
 * human's cottage across it, and the pines in the north-west with a trail
 * north into them. */
const HOME_TILES = [
  "PPPPPPPPPP.,,~~,,,,,",
  "PPPPPPPPP,.,,~~,T,T,",
  "PPPPPPP,,,.,,,~~,,,,",
  "PPPP,,,,,,.,,,~~T,T,",
  ",PP,,,,,,,.,,,,~~,,,",
  ",,,,,,,,,,.,,,,~~,,,",
  "...............==...",
  ",,,,,,,,,,,,,,~~,,,,",
  ",,,,dddd,,**,,~~,,,,",
  ",,,,dddd,***,~~,,,.,",
  ",,,,,,,,,**,,~~,,,.,",
  ",,,,,,,,,,.,~~,,,,.,",
];

const HOME_PLACES: Place[] = [
  {
    id: "stable",
    deeper: [
      "Under the straw, in the corner, the floorboards are worn smooth in the shape of a horse lying down. Your shape. Older than you.",
      "There is a nail in the wall at exactly your height with nothing hanging from it. When you breathe on it, it is warm.",
    ],
    closer:
      "The straw is fresh every morning, though you have never once seen anyone change it. The hay net is always exactly as full as yesterday.",
    name: "the stable",
    sprite: "barn",
    description:
      "Your stable: a red barn with a stall of fresh straw, a water trough and a hay net. You sleep here.",
    x: 3,
    y: 5,
  },
  {
    id: "paddock",
    deeper: [
      "Today you count thirteen posts. You count again: twelve. The thirteenth was there; you are sure of it.",
      "In the dust, before you have rolled in it, there is already the print of a horse rolling. It is smoothed away by morning.",
    ],
    closer:
      "The fence posts are evenly spaced. Exactly evenly. You count them from one end, then the other: twelve, both times. The dust you rolled in yesterday is smooth again.",
    name: "the paddock",
    sprite: "paddock",
    description:
      "A fenced ring of packed earth beside the stable, good for trotting in circles and rolling in the dust.",
    x: 5,
    y: 8,
  },
  {
    id: "meadow",
    deeper: [
      "Every four-leaf clover points toward the human's cottage.",
      "When you graze a patch bare and look back an hour later, it is whole again, every blade where it was.",
    ],
    item: "a buttercup",
    closer:
      "Four-leaf clovers are far too common here. You find one, then another, then another, all the same size, all leaning the same way.",
    name: "the meadow",
    sprite: "flowers",
    description:
      "Open grass full of clover and buttercups, the best grazing there is. Room to gallop.",
    x: 10,
    y: 9,
  },
  {
    id: "river",
    deeper: [
      "The leaf stops at the ford this time and turns slowly, as if it is waiting for you to do something.",
      "Your reflection in the water blinks a moment after you do.",
    ],
    item: "a smooth stone",
    closer:
      "The same small leaf floats past the ford. Then again. Then again, turning the same way each time.",
    name: "the river",
    sprite: "reeds",
    description:
      "A shallow, clear river with a pebbly ford. Cold water to drink and wade in. Dragonflies.",
    x: 12,
    y: 7,
  },
  {
    id: "orchard",
    deeper: [
      "You eat one of the seven apples. When you look away and back, the branch still has seven, and one of them has a bite out of it.",
      "Carved low on the oldest tree, in letters too neat for any animal: a mark that looks like your hoofprint.",
    ],
    item: "a windfall apple",
    closer:
      "Every tree has exactly seven apples on its lowest branch. When you eat one, you never see it come back, but tomorrow there are seven.",
    name: "the orchard",
    sprite: "orchard",
    description:
      "Old apple trees across the river. Windfall apples in the grass when you are lucky, and bark that is good for scratching.",
    x: 17,
    y: 2,
  },
  {
    id: "oak",
    deeper: [
      "At the very edge of the view, past the lane, the land does not fade the way distance should. It just ends, very politely.",
      "Under the oak, the acorns lie in a perfect spiral, and the spiral is a little bigger than yesterday.",
    ],
    item: "an acorn",
    closer:
      "From the rise the valley looks finished at its edges, like the border of a page. The lane runs off toward the horizon and then simply stops being looked at.",
    name: "the old oak",
    sprite: "oak",
    description:
      "One huge oak on a rise. From here you can see the whole valley, the lane and the human's cottage.",
    x: 12,
    y: 3,
  },
  {
    id: "woods",
    deeper: [
      "Further in, between the darker pines, something is drawn in the soft ground: the same path, again and again, going nowhere.",
      "When you stand very still at the edge, you hear the woods being made: a soft scratching, like a pen.",
    ],
    item: "a pine cone",
    closer:
      "The pines further in are darker than shade should make them, as if they are not quite filled in yet. When you stare at one, it holds very still.",
    name: "the edge of the woods",
    sprite: "signpost",
    description:
      "Where the grass meets dark pines. A narrow trail leads north, deeper into the woods. Strange rustles, mushrooms and cool shade.",
    x: 8,
    y: 2,
  },
  {
    id: "cottage",
    deeper: [
      "Through the window: a table, a chair, a lamp. Nothing else. No cup, no coat, no crumbs.",
      "On the windowsill, on the inside, there is a small wooden horse. It is facing the window. It is facing you.",
    ],
    closer:
      "You have never seen the human go in or out. The smoke from the chimney rises in the same curl, over and over, like a breath held and let go.",
    name: "the human's cottage",
    sprite: "cottage",
    description:
      "The human's cottage, across the lane. Smoke from the chimney, a window you can look in.",
    x: 17,
    y: 8,
  },
  {
    id: "fence",
    deeper: [
      "Each treat is placed exactly in the middle of the post, as if someone measured.",
      "Scratched into the top rail, faint and new: your own name, or what you think your name might be.",
    ],
    closer:
      "The treats on the post appear whole and perfect. There are no footprints in the mud by the lane. There never are.",
    name: "the fence by the lane",
    sprite: "fence",
    description:
      "The wooden fence where your field meets the lane. The human leaves treats on the fence post.",
    x: 16,
    y: 10,
  },
];

/** The home valley, at 0, 0. */
export function homeArea(): Area {
  return joinUp(
    {
      x: 0,
      y: 0,
      name: "the home valley",
      biome: "home",
      description:
        "Your valley: your stable, the paddock, the meadow, the river and the orchard, the human's cottage across the lane, and the pines to the north.",
      tiles: [],
      places: HOME_PLACES.map((place) => ({ ...place })),
    },
    HOME_TILES.map((row) => [...row]),
  );
}

// ── Designing an area without a model ─────────────────────────────────

const ADJECTIVES = [
  "Whispering",
  "Mossy",
  "Silver",
  "Crooked",
  "Sleepy",
  "Windy",
  "Hidden",
  "Golden",
  "Misty",
  "Old",
];
const NOUNS = {
  meadow: "Meadow",
  forest: "Wood",
  "deep forest": "Pines",
  hills: "Hills",
  rocky: "Crags",
  lake: "Lake",
  river: "Ford",
  marsh: "Fen",
  heath: "Heath",
  orchard: "Orchard",
  snowfield: "Drifts",
  village: "Hamlet",
  glade: "Glade",
  beach: "Shore",
} satisfies Record<(typeof BIOMES)[number], string>;
const FOUND: { name: string; sprite: Sprite; description: string }[] = [
  {
    name: "a mossy boulder",
    sprite: "boulder",
    description: "A boulder furred with moss, warm on its sunny side.",
  },
  {
    name: "a hollow log",
    sprite: "hollow log",
    description: "A fallen trunk, hollow inside. Something small lives in it.",
  },
  {
    name: "a ring of mushrooms",
    sprite: "mushroom ring",
    description:
      "Pale mushrooms in a perfect circle. The grass inside is very still.",
  },
  {
    name: "a standing stone",
    sprite: "standing stone",
    description: "A tall grey stone, set upright long ago by someone.",
  },
  {
    name: "a small pond",
    sprite: "pond",
    description: "A still pond with frogs. The water tastes of rain.",
  },
  {
    name: "a thorny bush",
    sprite: "bush",
    description: "A bush heavy with berries, guarded by thorns.",
  },
  {
    name: "an old well",
    sprite: "well",
    description: "A stone well with a mossy rim. Your voice echoes in it.",
  },
  {
    name: "a signpost",
    sprite: "signpost",
    description: "A weathered signpost. The words have worn away.",
  },
];

/** An area designed by code alone: for when no model is there to do it,
 * or its answer did not fit. */
export function fallbackDesign(ax: number, ay: number): Design {
  const rand = seeded(hash(ax, ay, 11));
  const pick = <T>(list: readonly T[], fallback: T): T =>
    list[Math.floor(rand() * list.length)] ?? fallback;
  const biome = pick(BIOMES, "meadow");
  const name = `the ${pick(ADJECTIVES, "Old")} ${NOUNS[biome]}`;
  const count = 2 + Math.floor(rand() * 3);
  const places = Array.from({ length: count }, () => {
    const found = pick(
      FOUND,
      FOUND[0] ?? {
        name: "a stone",
        sprite: "boulder",
        description: "A stone.",
      },
    );
    return { ...found, spot: pick(SPOTS, "center") };
  });
  return {
    name,
    biome,
    description: `A ${biome} you have not seen before.`,
    places,
  };
}
