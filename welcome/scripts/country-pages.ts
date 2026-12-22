// Makes onboarding/place/country-views.json: what the globe's card has about
// every country before it asks anyone, so a spot with little of its own (or
// a busy Wikipedia) still gets words and photos. For each country: the start
// of its Wikipedia page, and the pages in country-titles.ts with where they
// are and their lead picture.
//   bun scripts/country-pages.ts
// It lists what needs a look: a page that isn't there, one in another
// country, one with no picture. Wikipedia turns away a burst of requests, so
// it asks for many pages at a time, slowly.

import { join } from "node:path";
import data from "../onboarding/place/countries.json" with { type: "json" };
import { pageOf, whereIs } from "../onboarding/place/country.ts";
import {
  introsOf,
  type PlaceView,
  paragraphsOf,
  placeViews,
} from "../onboarding/place/wikipedia.ts";
import { COUNTRY_TITLES } from "./country-titles.ts";

const base = "https://en.wikipedia.org";
const faults: string[] = [];
const log = (line: string) => console.log(line.slice(0, 60), line.slice(-20));
const o = { base, log, timeoutMs: 30_000 };
const countries = data.names.slice(1);

/** Asks about `titles`, `n` at a time, a few seconds apart. */
async function inBatches<T>(
  titles: string[],
  n: number,
  ask: (batch: string[]) => Promise<Map<string, T>>,
): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  for (let i = 0; i < titles.length; i += n) {
    const batch = titles.slice(i, i + n);
    let got = await ask(batch);
    // Turned away: again once it has had a rest.
    for (let tries = 0; !got.size && tries < 4; tries++) {
      await Bun.sleep(30_000);
      got = await ask(batch);
    }
    for (const [k, v] of got) out.set(k, v);
    await Bun.sleep(6000);
  }
  return out;
}

const titles = countries.flatMap((c) => COUNTRY_TITLES[c] ?? []);
const views = await inBatches<PlaceView>(titles, 50, (b) => placeViews(b, o));
const intros = await inBatches<string>(
  countries.map((c) => pageOf(c)),
  20,
  (b) => introsOf(b, o),
);

const out: Record<
  string,
  {
    about: string;
    views: { title: string; lat?: number; lon?: number; image: string }[];
  }
> = {};
for (const country of countries) {
  const about = paragraphsOf(intros.get(pageOf(country)) ?? "")[0] ?? "";
  if (about.length < 120) faults.push(`${country}: no words`);
  const own: (typeof out)[string]["views"] = [];
  for (const title of COUNTRY_TITLES[country] ?? []) {
    const v = views.get(title);
    if (!v) {
      faults.push(`${country}: ${title}: no page`);
      continue;
    }
    const what = `${country}: ${title}${v.title === title ? "" : ` -> ${v.title}`} (${v.description ?? "no description"})`;
    if (!v.image) {
      faults.push(`${what}: no picture`);
      continue;
    }
    const said = v.description?.includes(country);
    if (v.lat === undefined || v.lon === undefined) {
      if (!said) faults.push(`${what}: no coordinates`);
    } else if (whereIs(v.lat, v.lon).name !== country && !said)
      faults.push(`${what}: nearest dot is in ${whereIs(v.lat, v.lon).name}`);
    own.push({
      title: v.title,
      lat: v.lat,
      lon: v.lon,
      image: v.image.split("?")[0] ?? v.image,
    });
  }
  if (own.length < 2) faults.push(`${country}: ${own.length} pictures`);
  out[country] = { about, views: own };
}
await Bun.write(
  join(import.meta.dir, "..", "onboarding", "place", "country-views.json"),
  `${JSON.stringify(out, null, 2)}\n`,
);
console.log(faults.join("\n") || "all good");
