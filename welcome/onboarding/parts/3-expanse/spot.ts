// A spot they picked on the globe:
// the second place isn't typed, it's a dot on land they tapped and
// confirmed. A town or city within 10 km of it (Wikipedia's geosearch) is
// shown like a named place. Anywhere else is "the land": the nature of the
// land, its deep past (dinosaurs included), its history, and notable places
// nearby:
// - the model names the region and lists notable places near it;
// - each of those is checked on Wikipedia: it must exist and have
//   coordinates, and the distance and direction shown are worked out from
//   them, not the model's;
// - the region's page gives the panel its images, and the model its facts;
// - the model writes "The land" and "History" from those facts and what it's
//   sure of.

import type { Op, PartIO } from "../../part.ts";
import { imageSrc, sendImage } from "../../place/send-images.ts";
import {
  compass,
  distanceKm,
  findPage,
  nearbyPages,
  type PlacePage,
  pageDetails,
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
import {
  DID_YOU_KNOW,
  flyIn,
  foundLine,
  LIVE_WAIT_S,
  showPlace,
  slugOf,
  WAIT_LINE,
} from "./visit.ts";
import { SPARSE_TASK, sparseFromReply, spotFacts } from "./where.ts";

/** A page near the spot that makes it a named place. */
const TOWN = /\b(city|town|capital|metropolis)\b/i;

/** Nearby places shown: at most this many, this far. */
const NEARBY = { most: 4, km: 800 } as const;

/** The credit under a land panel: its words are the model's, its images Wikipedia's. */
export const LAND_CREDIT =
  "Written by the globe from Wikipedia and what it knows. Images from Wikimedia Commons (CC BY-SA and other free licences).";

export const REGION_TASK = (lat: number, lon: number) =>
  [
    `Someone picked a spot on a globe at latitude ${lat.toFixed(3)}, longitude ${lon.toFixed(3)}.`,
    "Reply in exactly two lines, nothing else:",
    'REGION: the natural region it is in, as English Wikipedia titles it (a desert, mountain range, forest, plain, plateau, basin or island; like "Gobi Desert"), then " | ", then the country.',
    'NEAR: up to 6 notable places within about 500 km of it (towns, national parks, landmarks, natural wonders), as English Wikipedia titles them, separated by " ;; ".',
    "Only real places you are sure of.",
  ].join("\n");

export const WRITE_TASK = (
  lat: number,
  lon: number,
  region: string,
  country: string,
) =>
  [
    `Someone just picked a spot on a globe: latitude ${lat.toFixed(3)}, longitude ${lon.toFixed(3)}, in ${region || "a remote place"}${country ? `, ${country}` : ""}.`,
    "Write about it for them, using the facts given where they help, and only what you are confident is true. Reply in exactly two lines, nothing else:",
    "LAND: 3 or 4 sentences on the nature of the land: its landscape, rock and climate, what lives there now, and what lived there in the age of the dinosaurs (fossils found in the region if there are any; otherwise what the land was like then, such as a sea, a desert or a forest).",
    "HISTORY: 3 or 4 sentences on its history: who has lived there or passed through, and how it changed.",
    "Plain, warm and curious. No lists, no other labels.",
  ].join("\n");

/** A spot's region, its country, and places near it. */
export type Region = { region: string; country: string; near: string[] };

/** The model's region reply: the region, its country, and places near it. */
export function regionFromReply(reply: string | undefined): Region {
  const out: Region = { region: "", country: "", near: [] };
  for (const line of (reply ?? "").split("\n")) {
    const m = line.match(/^\s*(REGION|NEAR)\s*:\s*(.+)$/i);
    if (!m) continue;
    const v = m[2].trim();
    if (m[1].toUpperCase() === "REGION") {
      const [r, c] = v.split("|").map((x) => x.trim().replace(/^"|"$/g, ""));
      out.region = (r ?? "").slice(0, 80);
      out.country = (c ?? "").slice(0, 60);
    } else
      out.near = v
        .split(";;")
        .map((x) => x.trim().replace(/^"|"$/g, ""))
        .filter((x) => x && x.length <= 80)
        .slice(0, 6);
  }
  return out;
}

/** The writing about a spot: "The land" and "History", each a paragraph. */
export type Writing = { land?: string; history?: string };

/** The model's writing: "The land" and "History", each a paragraph. */
export function writingFromReply(reply: string | undefined): Writing {
  const out: Writing = {};
  for (const line of (reply ?? "").split("\n")) {
    const m = line.match(/^\s*(LAND|HISTORY)\s*:\s*(.+)$/i);
    if (!m) continue;
    const v = m[2].trim();
    if (v.length < 40) continue;
    if (m[1].toUpperCase() === "LAND") out.land = v.slice(0, 900);
    else out.history = v.slice(0, 900);
  }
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
    SPOT_FACTS_TASK(lat, lon),
    `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
  );

  // The land, asked of the model alongside the search nearby (it's needed
  // unless the spot is in a town).
  const regionReply = io.line(
    REGION_TASK(lat, lon),
    `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
  );
  const around = base ? await nearbyPages(lat, lon, { base, log }) : [];
  const town = around.find((p) => TOWN.test(p.description ?? "") && p.km <= 10);
  log(
    `spot: ${lat.toFixed(3)}, ${lon.toFixed(3)}: ${around.length} pages within 10 km${town ? `, in ${town.title}` : ""}`,
  );
  if (town && base) {
    const page = await findPage(town.title, { base, log, timeoutMs: 4000 });
    const name = page?.title ?? town.title;
    await showPlace(io, { name, page, lat, lon, t0, base, log, facts: tips });
    return { place: name };
  }

  // The land.
  const { region, country, near } = regionFromReply(await regionReply);
  log(
    `spot: the land: "${region}" in "${country}"; ${near.length} places named near it`,
  );
  // What's worth knowing about the region, from the web, alongside.
  const subject = [region, country].filter(Boolean).join(", ") || near[0] || "";
  // And what's been happening round there, wherever they pick: the
  // nearest real place's news if there's one close, else the region's.
  const closest = around[0]?.title;
  const newsOf =
    closest ??
    (region && country ? `${region}, ${country}` : country || region);
  // The web, asked for once here if the run doesn't hold it yet.
  const web = startWeb(
    io,
    region || country || "this spot",
    subject || newsOf || `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
    log,
  );
  const finds = subject
    ? startFinds(io, subject, log, web)
    : Promise.resolve([]);
  const lives = newsOf
    ? startLive(io, newsOf, newsOf, log, web)
    : Promise.resolve(undefined);
  const find = (name: string) =>
    base
      ? findPage(name, { base, log, timeoutMs: 4000 })
      : Promise.resolve(undefined);
  const [regionPage, nearPages] = await Promise.all([
    region ? find(region) : Promise.resolve(undefined),
    Promise.all(near.map((n) => find(n))),
  ]);
  // A region's page counts if it's near (regions are big; some pages have no point).
  const page: PlacePage | undefined =
    regionPage &&
    (regionPage.lat === undefined ||
      regionPage.lon === undefined ||
      distanceKm(lat, lon, regionPage.lat, regionPage.lon) < 1500)
      ? regionPage
      : undefined;
  // Pages are only found with a base, so there's one when there's a page.
  const details =
    page && base
      ? await pageDetails(page, {
          base,
          log,
          slug: `${slugOf(page.title)}-${Date.now().toString(36)}`,
          publish: async (path, bytes) => sendImage(io, path, bytes),
          timeoutMs: 6000,
        })
      : { paragraphs: [], images: [] };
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
    ...nearPages.flatMap((p) =>
      p && p.lat !== undefined && p.lon !== undefined
        ? [
            {
              title: p.title,
              description: p.description,
              lat: p.lat,
              lon: p.lon,
            },
          ]
        : [],
    ),
  ];
  for (const c of candidates) {
    if (seen.has(c.title)) continue;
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

  // The writing, from the region's intro and what's near.
  const facts = [
    ...details.paragraphs,
    nearby.length
      ? `Near the spot: ${nearby.map((n) => `${n.name}${n.description ? ` (${n.description})` : ""}, ${n.km} km ${n.dir}`).join("; ")}.`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const regionName = page?.title ?? region;
  // Little found (no page for the region, nothing real nearby): it says so,
  // then reports what it can tell from where the spot is.
  const little = !page && !nearby.length;
  const known = spotFacts(lat, lon, country);
  let sections: { title: string; text: string }[];
  if (little) {
    sections = [
      ...sparseFromReply(
        await io.line(
          SPARSE_TASK(lat, lon, region, country, known),
          `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
        ),
      ),
      ...known,
    ];
  } else {
    const writing = writingFromReply(
      await io.line(
        WRITE_TASK(lat, lon, regionName, country),
        facts || `${lat}, ${lon}`,
      ),
    );
    sections = [
      ...(writing.land ? [{ title: "The land", text: writing.land }] : []),
      ...(writing.history ? [{ title: "History", text: writing.history }] : []),
    ];
  }
  // Never an empty panel: with no writing and no intro, what's known from
  // where it is.
  if (!sections.length && !details.paragraphs.length) sections = known;
  const name =
    regionName || (country ? `Somewhere in ${country}` : "Somewhere wild");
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
    `spot: the land panel${little ? " (little found)" : ""}: ${sections.length} sections, ${nearby.length} nearby, ${details.images.length} images, ${found === LATE ? "finds still coming" : `${found.length} finds`}, in ${Math.round(performance.now() - t0)} ms`,
  );

  const panel: Op = {
    op: "panel",
    name,
    description:
      page?.description ??
      (country && regionName ? `In ${country}` : "A spot you picked"),
    lat,
    lon,
    // With no writing, the region's own intro.
    paragraphs: sections.length ? [] : details.paragraphs,
    sections,
    nearby,
  };
  if (found !== LATE && found.length) panel.finds = found;
  if (didYouKnow.length) panel.didYouKnow = didYouKnow;
  panel.images = details.images.map((i) => ({
    src: imageSrc(i.path),
    alt: i.alt,
  }));
  if (sections.length || details.paragraphs.length || details.images.length)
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
