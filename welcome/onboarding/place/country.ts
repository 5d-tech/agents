// Which country a spot on the globe is in, and which part of it: worked out
// from the globe's own dots (countries.json, made by scripts/globe-land.ts
// from Natural Earth), with nothing to ask and nothing that can fail. What
// someone picks is always one of those dots.

import data from "./countries.json" with { type: "json" };
import known from "./country-views.json" with { type: "json" };

const GOLD = Math.PI * (3 - Math.sqrt(5));
const DEG = Math.PI / 180;

/** Places whose country is disputed: named, with no country given. */
const DISPUTED = new Set(["Crimea", "Kashmir", "Somaliland", "Western Sahara"]);

/** Places in a country that go by their own name. */
const WITHIN = new Map([
  ["Alaska", "United States"],
  ["French Guiana", "France"],
  ["Svalbard", "Norway"],
]);

/** Names that take "the" in a sentence. */
const THE =
  /^(Bahamas|Central African|Democratic|Dominican|Falkland|French Southern|Gambia|Netherlands|Philippines|Republic|United)\b/;

/** Where a spot is. */
export type Where = {
  /** What the place is called: the country, or a part of one known by its
   * own name. The key of what's known about it (country-views.json). */
  name: string;
  /** Its country; undefined where that's disputed. */
  country?: string;
  /** Which part of it, as an adjective ("northern"), if it's big enough. */
  part?: string;
  /** All of it, to follow "in": "northern Chad", "Alaska, United States". */
  full: string;
};

type Dot = { lat: number; lon: number; place: number };
let dots: Dot[] | undefined;

/** The dots on land, where the scene draws them (globe.js, `dot`). */
function landDots(): Dot[] {
  if (dots) return dots;
  const places = Buffer.from(data.places, "base64");
  dots = [];
  for (let i = 0; i < data.dots; i++) {
    const place = places[i] ?? 0;
    if (!place) continue;
    const lon = ((((i * GOLD) / DEG) % 360) + 360) % 360;
    dots.push({
      lat: Math.asin(1 - ((i + 0.5) / data.dots) * 2) / DEG,
      lon: lon > 180 ? lon - 360 : lon,
      place,
    });
  }
  return dots;
}

/** East of `from` by this many degrees (west is below zero). */
const east = (lon: number, from: number) =>
  ((((lon - from + 180) % 360) + 360) % 360) - 180;

/** A country with fewer dots than this is too small to speak of its parts. */
const PARTS_FROM = 20;

/** Which third of a place's land a spot is in, north to south and west to
 * east: "north-eastern", "southern", "central". */
function partOf(at: Dot, all: Dot[]): string | undefined {
  const own = all.filter((d) => d.place === at.place);
  // (east and west of nowhere, at the pole)
  if (own.length < PARTS_FROM || at.lat < -60) return undefined;
  const below = (n: (d: Dot) => number) =>
    own.filter((d) => n(d) < n(at)).length / own.length;
  const ns = below((d) => d.lat);
  const ew = below((d) => east(d.lon, at.lon)); // how much lies west of it
  const v = ns > 2 / 3 ? "north" : ns < 1 / 3 ? "south" : "";
  const h = ew > 2 / 3 ? "east" : ew < 1 / 3 ? "west" : "";
  return v || h ? `${v}${v && h ? "-" : ""}${h}ern` : "central";
}

/** Where a spot is: the nearest dot on land's place. */
export function whereIs(lat: number, lon: number): Where {
  const all = landDots();
  const k = Math.cos(lat * DEG);
  let at: Dot = { lat, lon, place: 0 };
  let best = Number.POSITIVE_INFINITY;
  for (const d of all) {
    // (the chord between them, squared)
    const a = Math.sin(((d.lat - lat) * DEG) / 2) ** 2;
    const b = Math.sin(((d.lon - lon) * DEG) / 2) ** 2;
    const c = a + k * Math.cos(d.lat * DEG) * b;
    if (c < best) {
      best = c;
      at = d;
    }
  }
  const name = data.names[at.place] ?? "";
  const country = DISPUTED.has(name) ? undefined : (WITHIN.get(name) ?? name);
  const part = partOf(at, all);
  const the = !part && THE.test(name) ? `the ${name}` : name;
  return {
    name,
    country,
    part,
    full: `${part ? `${part} ` : ""}${the}${country && country !== name ? `, ${country}` : ""}`,
  };
}

/** Its own page on Wikipedia, where that isn't just its name. */
const PAGES = new Map([
  ["Georgia", "Georgia (country)"],
  ["Ireland", "Republic of Ireland"],
  ["Bahamas", "The Bahamas"],
  ["Gambia", "The Gambia"],
]);
export const pageOf = (name: string): string => PAGES.get(name) ?? name;

/** A page whose picture shows the country: where it is, and the picture. */
export type CountryView = {
  title: string;
  lat?: number;
  lon?: number;
  image: string;
};

/** What's known about a place before anyone is asked: the start of its
 * Wikipedia page, and pictures of it (scripts/country-pages.ts). */
export type Known = { about: string; views: CountryView[] };

const KNOWN = new Map<string, Known>(Object.entries(known));

export const knownOf = (name: string): Known =>
  KNOWN.get(name) ?? { about: "", views: [] };
