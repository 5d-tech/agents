// A spot they picked on the globe:
// the second place isn't typed, it's a dot on land they tapped and
// confirmed. A town or city within 10 km of it (Wikipedia's geosearch) is
// shown like a named place. Anywhere else is "the land": the nature of the
// land, its deep past (dinosaurs included), its history, and notable places
// nearby:
// - the country is known from the globe itself (place/country.ts), with
//   nothing to ask, and so are some words and pictures of it: whatever else
//   fails, the panel has a name, words and pictures;
// - the model, told the country, names the region and lists notable places
//   near it;
// - those are checked on Wikipedia: they must exist and have coordinates,
//   and the distance and direction shown are worked out from them, not the
//   model's. They're asked for together: Wikipedia turns away a burst;
// - the region's page gives the panel its images (then places nearby, then
//   the country: pictures.ts), and the model its facts;
// - the model writes "The land" and "History" from those facts and what it's
//   sure of.

import type { Op, PartIO } from "../../part.ts";
import { knownOf, type Where, whereIs } from "../../place/country.ts";
import { imageSrc, sendImage } from "../../place/send-images.ts";
import {
  compass,
  distanceKm,
  findPage,
  nearbyPages,
  type PlacePage,
  type PlaceView,
  pageDetails,
  placeViews,
  wikipediaBase,
} from "../../place/wikipedia.ts";
import { mark } from "../../score.ts";
import {
  byDeadline,
  LATE,
  liveOutcome,
  startFinds,
  startLive,
  startWeb,
} from "./extras.ts";
import { SPOT_FACTS_TASK, startFacts } from "./facts.ts";
import { fillPictures, panelPictures } from "./pictures.ts";
import {
  DID_YOU_KNOW,
  flyIn,
  foundLine,
  LIVE_WAIT_S,
  showPlace,
  slugOf,
  WAIT_LINE,
} from "./visit.ts";
import {
  COUNTRY_HEADING,
  SPARSE_TASK,
  sparseFromReply,
  spotFacts,
} from "./where.ts";

/** A page near the spot that makes it a named place. */
const TOWN = /\b(city|town|capital|metropolis)\b/i;

/** Nearby places shown: at most this many, this far. */
const NEARBY = { most: 4, km: 800 } as const;

/** Pages with a point on the map that aren't places to point someone to. */
const GRIM =
  /\b(flight \d+|massacre|crash|air disaster|accident|battle|bombing|shooting|murder|attack|shootdown|genocide)\b/i;

/** The credit under a land panel: its words are the model's, its images Wikipedia's. */
export const LAND_CREDIT =
  "Written by the globe from Wikipedia and what it knows. Images from Wikimedia Commons (CC BY-SA and other free licences).";

export const REGION_TASK = (lat: number, lon: number, where: string) =>
  [
    `Someone picked a spot on a globe at latitude ${lat.toFixed(3)}, longitude ${lon.toFixed(3)}. It's on land, in ${where}.`,
    "Reply in exactly two lines, nothing else:",
    'REGION: the natural region of land it is in, as English Wikipedia titles it (a desert, mountain range, forest, plain, plateau, basin or island; like "Gobi Desert"). Never a sea, a lake or a river.',
    'NEAR: up to 6 notable places within about 500 km of it (towns, national parks, landmarks, natural wonders), as English Wikipedia titles them, separated by " ;; ".',
    "Only real places you are sure of.",
  ].join("\n");

/** Water's names and descriptions: not where a spot on land is. (A river's
 * basin, valley or delta is.) */
const WATER_NAME =
  /^(lake|river|gulf|bay|strait|sea)\b(?!.* (district|basin|valley|delta|plains?|plateau|region|hills)$)|\b(sea|ocean|gulf|strait|river|lake)$/i;
const WATER =
  /^(?:[\w'-]+ ){0,3}(river|lake|sea|gulf|bay|strait|ocean|reservoir|tributary|body of water)\b(?! (?:basin|valley|delta|plain|island|region|system))/i;
export const isWater = (title: string, description?: string): boolean =>
  description ? WATER.test(description) : WATER_NAME.test(title);

export const WRITE_TASK = (
  lat: number,
  lon: number,
  region: string,
  where: string,
) =>
  [
    `Someone just picked a spot on a globe: latitude ${lat.toFixed(3)}, longitude ${lon.toFixed(3)}, in ${[region, where].filter(Boolean).join(", in ")}.`,
    "You are the globe, and you know the world.",
    "Write about it for them, using the facts given where they help, and only what you are confident is true. Reply in exactly two lines, nothing else:",
    "LAND: 3 or 4 sentences on the nature of the land: its landscape, rock and climate, what lives there now, and what lived there in the age of the dinosaurs (fossils found in the region if there are any; otherwise what the land was like then, such as a sea, a desert or a forest).",
    "HISTORY: 3 or 4 sentences on its history: who has lived there or passed through, and how it changed.",
    "Plain, warm and curious. No lists, no other labels.",
  ].join("\n");

/** A spot's region, and places near it. */
export type Region = { region: string; near: string[] };

/** The model's region reply: the region, and places near it. */
export function regionFromReply(reply: string | undefined): Region {
  const out: Region = { region: "", near: [] };
  for (const line of (reply ?? "").split("\n")) {
    const m = line.match(/^[\s*]*(REGION|NEAR)[\s*]*:[\s*]*(.+)$/i);
    if (!m) continue;
    const v = m[2].trim();
    const name = (x: string) => x.trim().replace(/^"|"$/g, "");
    if (m[1].toUpperCase() === "REGION") {
      // (with the country after it, sometimes, though it's not asked for)
      const r = name(v.split("|")[0] ?? "").slice(0, 80);
      if (!/^(none|unknown|n\/a)\b/i.test(r) && !isWater(r)) out.region = r;
    } else
      out.near = v
        .split(";;")
        .map(name)
        .filter((x) => x && x.length <= 80)
        .slice(0, 6);
  }
  return out;
}

/** How long the model has to name the region, and to write about it. It's
 * asked several things at once then, and has taken over 7 s for either. */
const REGION_MS = 10_000;
const WRITE_MS = 14_000;

/** Asks the model for a spot's region and places near it: once more if the
 * answer can't be read. */
async function askRegion(
  io: PartIO,
  lat: number,
  lon: number,
  here: Where,
  log: (line: string) => void,
): Promise<Region> {
  for (let left = 2; left; left--) {
    const reply = await io.ask(
      REGION_TASK(lat, lon, here.full),
      `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
      { timeoutMs: REGION_MS },
    );
    const r = regionFromReply(reply);
    if (r.region || r.near.length) return r;
    log(
      `spot: no region from the model: ${reply === undefined ? "no answer" : `can't read ${JSON.stringify(reply.slice(0, 120))}`}`,
    );
    if (reply === undefined) break;
  }
  return { region: "", near: [] };
}

/** A page in short, as one found by its name. */
const asPage = (v: PlaceView): PlacePage => ({
  title: v.title,
  description: v.description,
  lat: v.lat,
  lon: v.lon,
  summary: {
    title: v.title,
    thumbnail: v.image ? { source: v.image } : null,
  },
});

/** The line under a spot's name: what the place is, and always the country. */
export function describe(
  name: string,
  description: string | undefined,
  here: Where,
): string {
  const country = here.country ?? "";
  const says = (text: string) =>
    new RegExp(`(^|\\W)${country}(\\W|$)`).test(text);
  if (description)
    return !country || says(description) || says(name)
      ? description
      : `${description} · ${country}`;
  if (name !== here.name || (country && country !== here.name))
    return `In ${here.full}`;
  return here.part
    ? `${here.part.charAt(0).toUpperCase()}${here.part.slice(1)} ${here.name}`
    : "A spot you picked";
}

/** The writing about a spot: "The land" and "History", each a paragraph. */
export type Writing = { land?: string; history?: string };

/** The most of one section shown, in characters. */
const SECTION = 900;

/** Text cut to at most `most` characters, at the end of a sentence. */
function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  const part = text.slice(0, most);
  const end = part.lastIndexOf(". ");
  return end > most / 2 ? part.slice(0, end + 1) : `${part.trimEnd()}…`;
}

/** The model's writing: "The land" and "History", each from its label to
 * the next, however it's laid out. */
export function writingFromReply(reply: string | undefined): Writing {
  const out: Writing = {};
  // (the labels in capitals, a line of their own or not)
  const label = /[*#\s]*\b(LAND|HISTORY)\b[*\s]*(?::|\n)[*\s]*/g;
  const text = reply ?? "";
  const marks = [...text.matchAll(label)];
  marks.forEach((m, i) => {
    const v = text
      .slice(m.index + m[0].length, marks[i + 1]?.index)
      .replace(/\s+/g, " ")
      .trim();
    if (v.length < 40) return;
    if (m[1].toUpperCase() === "LAND") out.land = cut(v, SECTION);
    else out.history = cut(v, SECTION);
  });
  return out;
}

export type NearbyItem = {
  name: string;
  description?: string;
  km: number;
  dir: string;
};

/**
 * Takes them to the spot they picked: the line and the orbit, the beam, and
 * the panel: a town's, or the land's. Returns what to call it.
 */
export async function visitSpot(
  io: PartIO,
  lat: number,
  lon: number,
  env = process.env,
): Promise<{ place: string }> {
  const base = wikipediaBase(env);
  const log = (line: string) => console.error(`welcome: ${line}`);
  const t0 = performance.now();
  // Known at once, whatever comes of the rest.
  const here = whereIs(lat, lon);
  const known = knownOf(here.name);
  io.send([
    {
      ops: [
        { op: "globe.pick.close" },
        { op: "panel.close" },
        { op: "globe.mark", lat, lon },
        { op: "globe.orbit" },
      ],
    },
    { say: WAIT_LINE },
  ]);
  // What it knows about this part of the world, while it looks.
  const tips = startFacts(
    io,
    SPOT_FACTS_TASK(lat, lon, here.full),
    `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
  );

  // The land, asked of the model alongside the search nearby (it's needed
  // unless the spot is in a town).
  const regionReply = askRegion(io, lat, lon, here, log);
  const around = base ? await nearbyPages(lat, lon, { base, log }) : [];
  const town = around.find((p) => TOWN.test(p.description ?? "") && p.km <= 10);
  log(
    `spot: ${lat.toFixed(3)}, ${lon.toFixed(3)}, in ${here.full}: ${around.length} pages within 10 km${town ? `, in ${town.title}` : ""}`,
  );
  const townPage =
    town && base
      ? await findPage(town.title, { base, log, timeoutMs: 4000 })
      : undefined;
  if (townPage && base) {
    const name = townPage.title;
    await showPlace(io, {
      name,
      page: townPage,
      lat,
      lon,
      t0,
      base,
      log,
      facts: tips,
      here,
    });
    return { place: name };
  }

  // The land.
  const { region, near } = await regionReply;
  log(
    `spot: the land: "${region}" in ${here.full}; ${near.length} places named near it`,
  );
  const country = here.country ?? here.name;
  const within = (place: string) =>
    place && place !== country ? `${place}, ${country}` : country;
  // What's worth knowing about the region, from the web, alongside.
  const subject = within(region || here.name);
  // And what's been happening round there, wherever they pick: the
  // nearest real place's news if there's one close, else the region's.
  const newsOf = within(around[0]?.title ?? (region || here.name));
  // The web, asked for once here if the run doesn't hold it yet.
  const web = startWeb(io, region || here.name, subject, log);
  const finds = startFinds(io, subject, log, web);
  const lives = startLive(io, newsOf, newsOf, log, web);
  // The region and the places near it, in one request; a region with no page
  // by that name is searched for.
  const views = base
    ? await placeViews([region, ...near].filter(Boolean), { base, log })
    : new Map<string, PlaceView>();
  const regionView = views.get(region);
  // (a search can find anything: only a page that's a place counts)
  const searched =
    region && !regionView && base
      ? await findPage(region, { base, log, timeoutMs: 3000 })
      : undefined;
  const regionPage = regionView
    ? asPage(regionView)
    : searched?.lat !== undefined
      ? searched
      : undefined;
  const nearPages = near.flatMap((n) => views.get(n) ?? []);
  // A region's page counts if it's land, and near (regions are big; some
  // pages have no point).
  const page: PlacePage | undefined =
    regionPage &&
    !isWater(regionPage.title, regionPage.description) &&
    (regionPage.lat === undefined ||
      regionPage.lon === undefined ||
      distanceKm(lat, lon, regionPage.lat, regionPage.lon) < 1500)
      ? regionPage
      : undefined;
  const slug = `${slugOf(page?.title ?? here.name)}-${Date.now().toString(36)}`;
  // Pages are only found with a base, so there's one when there's a page.
  const details =
    page && base
      ? await pageDetails(page, {
          base,
          log,
          slug,
          publish: async (path, bytes) => sendImage(io, path, bytes),
          timeoutMs: 6000,
        })
      : { paragraphs: [], images: [] };
  // (while the writing's done)
  const filling = base
    ? fillPictures(
        io,
        details.images,
        {
          lat,
          lon,
          here,
          near: nearPages.filter(
            (p) =>
              p.lat !== undefined &&
              p.lon !== undefined &&
              distanceKm(lat, lon, p.lat, p.lon) < NEARBY.km,
          ),
        },
        { base, log, slug: `${slug}-more` },
      )
    : Promise.resolve([]);
  // In to it now, while the panel is written.
  const landing = flyIn(io, lat, lon);

  // Nearby: what's really there, nearest first.
  const seen = new Set<string>([page?.title ?? ""]);
  const nearby: NearbyItem[] = [];
  const candidates = [
    ...around.map((p) => ({
      title: p.title,
      description: p.description,
      lat: p.lat,
      lon: p.lon,
    })),
    // (with the model's none: the country's own known places)
    ...(nearPages.length ? nearPages : known.views).flatMap((p) =>
      p.lat !== undefined && p.lon !== undefined
        ? [
            {
              title: p.title,
              description: "description" in p ? p.description : undefined,
              lat: p.lat,
              lon: p.lon,
            },
          ]
        : [],
    ),
  ];
  for (const c of candidates) {
    if (seen.has(c.title) || GRIM.test(`${c.title} ${c.description ?? ""}`))
      continue;
    seen.add(c.title);
    const km = distanceKm(lat, lon, c.lat, c.lon);
    if (km > NEARBY.km) continue;
    const item: NearbyItem = {
      name: c.title,
      km: Math.max(1, Math.round(km)),
      dir: compass(lat, lon, c.lat, c.lon),
    };
    if (c.description) item.description = c.description;
    nearby.push(item);
  }
  nearby.sort((a, b) => a.km - b.km);
  nearby.splice(NEARBY.most);

  // The writing, from the region's intro, what's near, and the country's.
  const facts = [
    ...details.paragraphs,
    nearby.length
      ? `Near the spot: ${nearby.map((n) => `${n.name}${n.description ? ` (${n.description})` : ""}, ${n.km} km ${n.dir}`).join("; ")}.`
      : "",
    known.about ? `About ${here.name}: ${known.about}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const regionName = page?.title ?? region;
  const name = regionName || here.name;
  // Little found (no page for the region, nothing real nearby): it reports
  // what it can tell from where the spot is.
  const little = !page && !nearby.length;
  const floor = spotFacts(lat, lon, here.full);
  let sections: { title: string; text: string }[];
  if (little) {
    const report = sparseFromReply(
      await io.ask(
        SPARSE_TASK(lat, lon, region, here.full, floor),
        facts || `${lat}, ${lon}`,
        { timeoutMs: WRITE_MS },
      ),
    );
    sections = report;
  } else {
    const writing = writingFromReply(
      await io.ask(WRITE_TASK(lat, lon, regionName, here.full), facts, {
        timeoutMs: WRITE_MS,
      }),
    );
    sections = [
      ...(writing.land ? [{ title: "The land", text: writing.land }] : []),
      ...(writing.history ? [{ title: "History", text: writing.history }] : []),
    ];
  }
  const written = sections.length > 0;
  if (!written) log("spot: no writing from the model");
  // Never an empty panel: with little written about the spot, its country,
  // and what's known from where it is.
  if (little || !sections.length) {
    if (known.about)
      sections = [
        ...sections.filter((s) => s.title !== COUNTRY_HEADING),
        { title: here.name, text: known.about },
      ];
    if (!details.paragraphs.length) sections = [...sections, ...floor];
  }
  const pictures = await filling;
  // Finds if they're in by the deadline; else the globe's own facts, and the finds when they come.
  // (If the person was asked to allow the web, from their answer.)
  const allowed = await web;
  const from = allowed.asked
    ? Math.max(t0, (allowed.answeredAt ?? performance.now()) - 1000)
    : t0;
  const [found, live] = await Promise.all([
    byDeadline(finds, from, LIVE_WAIT_S),
    byDeadline(lives, from, LIVE_WAIT_S),
  ]);
  const didYouKnow =
    found === LATE || !found.length ? tips.rest(DID_YOU_KNOW) : [];
  log(
    `spot: the land panel${little ? " (little found)" : ""}: ${sections.length} sections, ${nearby.length} nearby, ${pictures.length} images (${details.images.length} its own), ${found === LATE ? "finds still coming" : `${found.length} finds`}, in ${Math.round(performance.now() - t0)} ms`,
  );

  const panel: Op = {
    op: "panel",
    name,
    description: describe(name, page?.description, here),
    lat,
    lon,
    // With no writing, the region's own intro.
    paragraphs: written ? [] : details.paragraphs,
    sections,
    nearby,
  };
  if (found !== LATE && found.length) panel.finds = found;
  if (didYouKnow.length) panel.didYouKnow = didYouKnow;
  panel.images = panelPictures(pictures, imageSrc);
  if (sections.length || details.paragraphs.length || pictures.length)
    panel.credit = LAND_CREDIT;
  io.send([
    {
      ops: [
        ...tips.end(),
        ...mark("globe.found"),
        { op: "wait", s: landing() },
      ],
    },
    // "Here is what I found!", big, the globe blazing, as it lands
    { ops: [{ op: "globe.excite" }, { op: "caption.big" }] },
    {
      say: foundLine(
        found,
        live,
        sections.length > 0 || details.paragraphs.length > 0,
      ),
    },
    { ops: [panel, { op: "wait", s: 1.2 }] },
    ...(live && live !== LATE ? liveOutcome(live) : []),
  ]);
  await Promise.all([
    found === LATE
      ? finds.then(
          (later) =>
            later.length &&
            io.send([{ ops: [{ op: "panel.finds", items: later }] }]),
        )
      : undefined,
    live === LATE
      ? lives.then((later) => later && io.send(liveOutcome(later)))
      : undefined,
  ]);
  return { place: name };
}
