// Their place on the globe: picked by dragging the globe round,
// or one of its suggestions ("Anywhere" lets the globe pick). Reading a typed
// place, down to its name, is kept for when typing comes back.

import type { PartIO } from "../../part.ts";

/** The globe's suggestions. */
export const SUGGESTIONS = ["Rome", "Tokyo", "Iceland", "Anywhere"] as const;

/** Where the globe picks from when they say "Anywhere". */
export const ANYWHERE = [
  "Kyoto",
  "Reykjavík",
  "Cape Town",
  "Buenos Aires",
  "Marrakesh",
  "Lisbon",
  "Hanoi",
  "Vancouver",
] as const;

/** Where the suggestions and the Anywhere places are, so the globe finds
 * them even with no network: [latitude, longitude], degrees. */
export const KNOWN = new Map<string, [number, number]>([
  ["Rome", [41.893, 12.483]],
  ["Tokyo", [35.69, 139.692]],
  ["Iceland", [64.963, -19.021]],
  ["Kyoto", [35.012, 135.768]],
  ["Reykjavík", [64.147, -21.943]],
  ["Cape Town", [-33.925, 18.424]],
  ["Buenos Aires", [-34.604, -58.382]],
  ["Marrakesh", [31.63, -7.981]],
  ["Lisbon", [38.722, -9.139]],
  ["Hanoi", [21.028, 105.834]],
  ["Vancouver", [49.283, -123.121]],
]);

/** The suggestions as the globe's pick takes them: each with where
 * its place is, so the globe can turn to it; Anywhere's place is picked now. */
export function suggestions(
  pick = Math.random,
): { label: string; place: string; lat: number; lon: number }[] {
  return SUGGESTIONS.flatMap((label) => {
    const place =
      label === "Anywhere"
        ? (ANYWHERE[Math.floor(pick() * ANYWHERE.length) % ANYWHERE.length] ??
          "Kyoto")
        : label;
    const at = KNOWN.get(place);
    return at ? [{ label, place, lat: at[0], lon: at[1] }] : [];
  });
}

/** The task for where a place is, when Wikipedia didn't say. */
export const COORDS_TASK =
  "Reply with only the latitude and longitude of the centre of the place they named, in decimal degrees, as two numbers separated by a comma (for example: 41.9, 12.5). If you don't know it, reply NONE.";

/** Latitude and longitude from the model's reply, if it gave two in range. */
export function coordsFromReply(
  reply: string | undefined,
): [number, number] | undefined {
  const m = reply?.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return undefined;
  const lat = Number(m[1]),
    lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : undefined;
}

/** The task for the panel's "at a glance" lines, from Wikipedia's text. */
export const GLANCE_TASK = [
  "This is Wikipedia's introduction to a place someone chose on a globe.",
  'Write three very short facts about the place from it, for a panel\'s "at a glance" list: each under 40 characters, no full stops, like "Founded in 753 BC" or "Home to the Trevi Fountain".',
  'Reply with only the three, separated by " | ".',
].join(" ");

/** The three "at a glance" lines from the model's reply, or none. */
export function glanceFromReply(reply: string | undefined): string[] {
  const parts = (reply ?? "")
    .split("|")
    .map((x) =>
      x
        .trim()
        .replace(/^[-•*\d.)\s]+/, "")
        .replace(/\.$/, ""),
    )
    .filter(Boolean);
  return parts.length === 3 && parts.every((x) => x.length <= 60) ? parts : [];
}

/** The task the model gets for what they typed. */
export const PLACE_TASK = [
  `They were asked "What city are you from, or if you don't wish to say, where do you dream of going?", and this is what they typed back.`,
  "Reply with only the name of the place they mean (a city, a region or a country), as it's usually written in English, capitalised. Nothing else: no sentence, no punctuation.",
  "If they named no place, reply NONE.",
].join(" ");

/** A place's name from the model's reply, or undefined if it isn't one. */
export function placeFromReply(reply: string | undefined): string | undefined {
  if (!reply) return undefined;
  const s = reply
    .trim()
    .split("\n")[0]
    ?.replace(/^["'“‘(]+|["'”’).!?,;:]+$/g, "")
    .trim();
  if (!s || /^none$/i.test(s) || s.length > 40 || s.split(/\s+/).length > 5)
    return undefined;
  return s;
}

/** What they typed, kept as their place when the model can't read it:
 * trimmed, without the end punctuation, at most 40 characters. */
export function placeFromText(text: string): string {
  const s = text
    .trim()
    .replace(/[.!?,;:]+$/, "")
    .trim();
  return s.length > 40 ? `${s.slice(0, 39).trimEnd()}…` : s;
}

/** Their place, from the box: a suggestion, Anywhere, or what they typed. */
export async function readPlace(
  io: PartIO,
  said: string,
  chip: boolean,
  pick = Math.random,
): Promise<{ place: string; how: "chip" | "anywhere" | "model" | "typed" }> {
  if (chip && /^anywhere$/i.test(said.trim())) {
    return {
      place:
        ANYWHERE[Math.floor(pick() * ANYWHERE.length) % ANYWHERE.length] ??
        "Kyoto",
      how: "anywhere",
    };
  }
  if (chip) return { place: said.trim(), how: "chip" };
  const read = placeFromReply(await io.line(PLACE_TASK, said));
  return read
    ? { place: read, how: "model" }
    : { place: placeFromText(said), how: "typed" };
}
