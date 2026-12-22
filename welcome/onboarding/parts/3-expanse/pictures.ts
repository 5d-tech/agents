// Pictures for a card that has few of its own: ones of real places near the
// spot, then ones of the country (place/country.ts), each captioned with
// where it was taken, so none passes for the spot itself.

import type { JsonObject } from "@portal-protocol/core/v1";
import type { PartIO } from "../../part.ts";
import { type CountryView, knownOf, type Where } from "../../place/country.ts";
import { sendImage } from "../../place/send-images.ts";
import {
  distanceKm,
  type PlaceView,
  publishViews,
} from "../../place/wikipedia.ts";

/** A picture on the card; `caption` when it's of somewhere else. */
export type Picture = { path: string; alt: string; caption?: string };

/** How many pictures a card has. */
export const PICTURES = 4;

/** The country's pictures, nearest the spot first. */
function nearestFirst(views: CountryView[], lat: number, lon: number) {
  const km = (v: CountryView) =>
    v.lat === undefined || v.lon === undefined
      ? Number.POSITIVE_INFINITY
      : distanceKm(lat, lon, v.lat, v.lon);
  return [...views].sort((a, b) => km(a) - km(b) || 0);
}

/** A card's pictures, made up to `PICTURES` from what's near the spot and
 * what's in its country. Sends the added ones to the scene. */
export async function fillPictures(
  io: PartIO,
  have: Picture[],
  spot: { lat: number; lon: number; here: Where; near?: PlaceView[] },
  o: { base: string; log: (line: string) => void; slug: string },
): Promise<Picture[]> {
  const room = PICTURES - have.length;
  if (room <= 0) return have;
  const used = new Set(have.map((p) => p.alt));
  const more: { url: string; alt: string }[] = [];
  for (const v of [
    ...(spot.near ?? []),
    ...nearestFirst(knownOf(spot.here.name).views, spot.lat, spot.lon),
  ]) {
    if (!v.image || used.has(v.title)) continue;
    used.add(v.title);
    more.push({ url: v.image, alt: v.title });
  }
  const added = await publishViews(more, {
    ...o,
    maxImages: room,
    timeoutMs: 4000,
    publish: async (path, bytes) => sendImage(io, path, bytes),
  });
  return [...have, ...added.map((p) => ({ ...p, caption: p.alt }))];
}

/** Pictures as the panel takes them. */
export const panelPictures = (
  pictures: Picture[],
  src: (path: string) => string,
): JsonObject[] =>
  pictures.map(({ path, alt, caption }) => {
    const picture: JsonObject = { src: src(path), alt };
    if (caption) picture.caption = caption;
    return picture;
  });
