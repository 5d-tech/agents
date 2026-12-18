// The horse's world beyond the map: what it can be seen doing, the treats,
// the seasons, the weather and the clock. Plain data and pure functions,
// with no loop in them. The map itself is in map.ts.

/** What the horse can be seen doing. Each one is a pose in the scene. */
export const ACTIONS = [
  "stand",
  "walk",
  "graze",
  "drink",
  "trot",
  "gallop",
  "roll",
  "nap",
  "neigh",
  "stamp",
  "gaze",
  "scratch",
  "eat",
] as const;

export type Action = (typeof ACTIONS)[number];

/** The treats the human can leave on the fence post. */
export const TREATS = ["apple", "carrot", "sugar cube"] as const;

export type Treat = (typeof TREATS)[number];

/** At most this many treats wait on the fence at once. */
export const MAX_TREATS = 5;

/** A season lasts a week of the horse's days. Day 1 is in summer. */
export const SEASONS = ["spring", "summer", "autumn", "winter"] as const;
export type Season = (typeof SEASONS)[number];
export const DAYS_IN_A_SEASON = 7;

/** The season on day `day`. */
export function seasonFor(day: number): Season {
  const index = (Math.floor(Math.max(0, day - 1) / DAYS_IN_A_SEASON) + 1) % 4;
  return SEASONS[index] ?? "summer";
}

/** The weather each season can bring, the commoner kinds more than once. */
const WEATHERS = {
  spring: [
    "sunny",
    "light rain",
    "showers",
    "clear and breezy",
    "misty",
    "sunny",
  ],
  summer: [
    "sunny",
    "sunny",
    "warm and still",
    "clear and breezy",
    "cloudy",
    "thundery",
  ],
  autumn: [
    "misty",
    "windy",
    "light rain",
    "cloudy",
    "clear and breezy",
    "sunny",
  ],
  winter: ["frosty", "snowing", "cloudy", "misty", "snowing", "clear and cold"],
} as const satisfies Record<Season, readonly string[]>;

/** The weather on day `day`: the same day always has the same weather. */
export function weatherFor(day: number): string {
  // A small integer hash, so neighbouring days differ.
  let h = Math.imul(day ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  const kinds = WEATHERS[seasonFor(day)];
  return kinds[Math.abs(h) % kinds.length] ?? "sunny";
}

/** Whether the weather is wet: rain or snow. */
export function wet(weather: string): boolean {
  return /rain|showers|snow|thunder/u.test(weather);
}

/** The horse wakes at 06:00 and has this many hours before bedtime. */
export const WAKE_HOUR = 6;
export const HOURS_IN_A_DAY = 15;

/** The world's clock at `hour` hours after waking, as "HH:00". */
export function clockTime(hour: number): string {
  return `${String((WAKE_HOUR + hour) % 24).padStart(2, "0")}:00`;
}

/** A date as YYYY-MM-DD in local time. */
export function localDate(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
