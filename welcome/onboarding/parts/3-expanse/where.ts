// What can be said about a spot on the globe when there's little written
// about it. Two parts:
// - what the code works out from the spot alone, with no lookup: its
//   hemisphere and latitude band, its climate in broad terms, its hours of
//   daylight through the year, the sun's height at noon, its time by the
//   sun. This is the floor: a panel is never empty.
// - a short report the model writes from those facts and what it's sure of
//   about that part of the world: the lie of the land, its nature, its
//   country, what the area is designated as, and anything striking.

/** A section of the panel: a heading and a paragraph. */
export type Section = { title: string; text: string };

const TILT = 23.44;
const rad = (d: number) => (d * Math.PI) / 180;

/** Hours of daylight at a latitude when the sun's declination is `dec`. */
export function daylight(lat: number, dec: number): number {
  const c = -Math.tan(rad(lat)) * Math.tan(rad(dec));
  if (c <= -1) return 24;
  if (c >= 1) return 0;
  return (2 * ((Math.acos(c) * 180) / Math.PI)) / 15;
}

/** A latitude's broad band: its name, and its climate in a sentence. */
export type Band = { name: string; climate: string };

/** A latitude's broad band, and its climate in a sentence. */
export function band(lat: number): Band {
  const a = Math.abs(lat);
  if (a < 23.44)
    return {
      name: "tropical",
      climate:
        "It's in the tropics: warm all year, with the sun high overhead, and seasons that are wet and dry more than hot and cold.",
    };
  if (a < 35)
    return {
      name: "subtropical",
      climate:
        "It's in the subtropics: long hot summers and mild winters, and in this band of the world much of the land is dry, where the deserts lie.",
    };
  if (a < 55)
    return {
      name: "temperate",
      climate:
        "It's in the temperate middle latitudes: four seasons, warm summers and cold winters, with the weather coming in on the westerly winds.",
    };
  if (a < 66.56)
    return {
      name: "subpolar",
      climate:
        "It's in the far north or south: short cool summers and long hard winters, the land of the boreal forest and the tundra.",
    };
  return {
    name: "polar",
    climate:
      "It's inside the polar circle: cold all year, ice and snow for much of it, and a sun that stays up all day in summer and down in winter.",
  };
}

const fmtLat = (lat: number) =>
  `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? "N" : "S"}`;
const fmtLon = (lon: number) =>
  `${Math.abs(lon).toFixed(1)}°${lon >= 0 ? "E" : "W"}`;

/** The floor: what's known about a spot from where it is alone. */
export function spotFacts(lat: number, lon: number, country = ""): Section[] {
  const b = band(lat);
  const north = lat >= 0;
  const summer = daylight(lat, north ? TILT : -TILT);
  const winter = daylight(lat, north ? -TILT : TILT);
  const tz = Math.round(lon / 15);
  const where = `${fmtLat(lat)}, ${fmtLon(lon)}: in the ${north ? "northern" : "southern"} hemisphere, in the ${b.name} latitudes${country ? `, in ${country}` : ""}. By the sun, it's about UTC${tz >= 0 ? "+" : "−"}${Math.abs(tz)} here.`;
  const hours = (h: number) =>
    h >= 24
      ? "it doesn't set at all"
      : h <= 0
        ? "it doesn't rise at all"
        : `it's up for about ${Math.round(h)} hours`;
  const noon = Math.round(90 - Math.abs(lat));
  const light = `At midsummer ${hours(summer)}; at midwinter, ${hours(winter)}. At noon on the equinox the sun stands ${noon}° above the horizon.`;
  return [
    { title: "Where it is", text: where },
    { title: "Its climate", text: b.climate },
    { title: "Daylight", text: light },
  ];
}

/** The model's report, asked for when little is found about a spot. */
export const SPARSE_TASK = (
  lat: number,
  lon: number,
  region: string,
  country: string,
  facts: Section[],
) =>
  [
    `Someone picked a spot on a globe at latitude ${lat.toFixed(3)}, longitude ${lon.toFixed(3)}${region ? `, in ${region}` : ""}${country ? `, ${country}` : ""}. Little is written about the spot itself.`,
    `What's known from where it is: ${facts.map((f) => f.text).join(" ")}`,
    "Tell them what you can about where it is, only what you are sure of. Reply in exactly five lines, nothing else, each one or two plain, warm sentences, or NONE if you're not sure:",
    "GEOGRAPHY: the lie of the land there: its terrain and landforms, and any rivers, lakes, mountains or sea nearby.",
    "NATURE: the biome, and what grows and lives there.",
    "COUNTRY: the country it's in, and a fact or two about that country.",
    "DESIGNATION: what the area is, if anything (a national park, a reserve, a World Heritage site, a named desert or wilderness, disputed or unclaimed land).",
    "STRIKING: anything striking about the place (the coldest, driest, highest, emptiest), or NONE.",
  ].join("\n");

/** The report's heading for the country. */
export const COUNTRY_HEADING = "The country";

const HEADINGS = new Map([
  ["GEOGRAPHY", "The lie of the land"],
  ["NATURE", "Nature"],
  ["COUNTRY", COUNTRY_HEADING],
  ["DESIGNATION", "What it is"],
  ["STRIKING", "Worth knowing"],
]);

/** The model's report as sections, in its order, leaving out what it
 * wasn't sure of. */
export function sparseFromReply(reply: string | undefined): Section[] {
  const out: Section[] = [];
  for (const line of (reply ?? "").split("\n")) {
    const m = line.match(
      /^\s*(GEOGRAPHY|NATURE|COUNTRY|DESIGNATION|STRIKING)\s*:\s*(.+)$/i,
    );
    if (!m?.[1] || !m[2]) continue;
    const text = m[2].trim();
    if (/^none\b/i.test(text) || text.length < 25) continue;
    const title = HEADINGS.get(m[1].toUpperCase());
    if (title) out.push({ title, text: text.slice(0, 600) });
  }
  return out;
}
