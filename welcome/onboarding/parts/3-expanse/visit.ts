// Visiting their place on the globe: the orbit while it looks, then "Here is
// what I found!" and the panel.
// while the camera orbits the globe on a long oval; the brightest beam on its
// dot once it's found; and once the panel's ready (Wikipedia, and what's on
// there now), a zoom into the place with the panel appearing as it lands.

import type { Op, Outcome, PartIO } from "../../part.ts";
import type { Where } from "../../place/country.ts";
import type { Live } from "../../place/live.ts";
import { imageSrc, sendImage } from "../../place/send-images.ts";
import {
  findPage,
  historyOf,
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
  writeHistory,
} from "./extras.ts";
import { FACTS_TASK, type Facts, startFacts } from "./facts.ts";
import { fillPictures, panelPictures } from "./pictures.ts";
import {
  COORDS_TASK,
  coordsFromReply,
  GLANCE_TASK,
  glanceFromReply,
  KNOWN,
  readPlace,
} from "./place.ts";

/** How long the zoom from the loading orbit into the place takes. */
export const ZOOM_S = 4.5;

/** The flight in to a place, sent as soon as it's known where it is and
 * its photos are in, so it plays while the panel is still being written
 * (the look-up's slowest part). Returns how long is left, then, before it
 * lands: the wait before "Here is what I found!". */
export function flyIn(io: PartIO, lat: number, lon: number): () => number {
  io.send([{ ops: [{ op: "globe.fly", lat, lon, s: ZOOM_S }] }]);
  const at = performance.now();
  return () => Math.max(0, ZOOM_S - 0.6 - (performance.now() - at) / 1000);
}

/** How long the panel waits for what's on there now and what's worth
 * knowing (the web searches and the model's picks), from when the orbit
 * began, before it shows without them; they join the panel when they come.
 * About as long as the rest of the look-up takes, so the panel doesn't wait
 * on them longer than on the rest. */
export const LIVE_WAIT_S = 8;

/** How many of the globe's own facts make the panel's "Did you know". */
export const DID_YOU_KNOW = 3;

/** What the globe says while it looks the place up. */
/** What the globe says while it looks a place up (it replaces the pick's
 * instructions, which would otherwise stay up; the panel clears it). */
export const WAIT_LINE = "Give me a sec...";

/** What the globe says once it has looked a place up: big, as the panel
 * comes. With little to show (`foundLine`), `FOUND_LITTLE`: it doesn't
 * claim a find. */
export const FOUND_LINE = "Here is what I found!";
export const FOUND_LITTLE = "Here's what I could find.";

/** The line for a panel: FOUND_LITTLE only when the panel is thin (no
 * writing about the place, `written` false) and the web gave nothing, in
 * time or at all (`LATE` may still come, so it counts as something). */
export function foundLine(
  found: readonly object[] | symbol,
  live: Live | undefined | symbol,
  written: boolean,
): string {
  const finds = found === LATE || (Array.isArray(found) && found.length > 0);
  const now = live === LATE || !!live;
  return written || finds || now ? FOUND_LINE : FOUND_LITTLE;
}

/** The input a pick on the globe sends, in the welcome. */
export const PICK_INPUT = "part.place";

/** The credit under the panel's text, for Wikipedia's licence (CC BY-SA). */
export const CREDIT =
  "Text from Wikipedia, images from Wikimedia Commons (CC BY-SA and other free licences).";

/** A name safe for a folder: "Reykjavík" → "reykjavik". */
export const slugOf = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "place";

export type Visit =
  | { found: false; place: string }
  | { found: true; place: string };

/**
 * Takes them to the place they named or chose: says it's looking, orbits
 * while it finds the place and fills the panel, marks it, then zooms in and
 * opens the panel.
 */
export async function visit(
  io: PartIO,
  said: string,
  chip: boolean,
  env = process.env,
  pick = PICK_INPUT,
): Promise<Visit> {
  const { place, how } = await readPlace(io, said, chip);
  const base = wikipediaBase(env);
  const log = (line: string) => console.error(`welcome: ${line}`);
  const t0 = performance.now();

  // At once: the line, and the camera off on its orbit while it looks.
  io.send([
    { ops: [{ op: "globe.pick.close" }, { op: "globe.orbit" }] },
    { say: WAIT_LINE },
  ]);
  // And what it knows about it, while it looks.
  const facts = startFacts(io, FACTS_TASK(place), place);

  // Where it is: built in for the suggestions; else its Wikipedia page; else
  // the model.
  const known = KNOWN.get(place);
  let page: PlacePage | undefined;
  if (base) {
    page = await findPage(place, { base, log, timeoutMs: 4000 });
    log(
      `wikipedia: ${page ? `found "${page.title}"` : `no page for "${place}"`} in ${Math.round(performance.now() - t0)} ms`,
    );
    // A page with no coordinates isn't a place ("asdf" finds QWERTY), unless
    // it's one of the built-in ones.
    if (page && (page.lat === undefined || page.lon === undefined) && !known)
      page = undefined;
  }
  let at: [number, number] | undefined =
    known ??
    (page?.lat !== undefined && page?.lon !== undefined
      ? [page.lat, page.lon]
      : undefined);
  if (!at && how !== "chip" && how !== "anywhere")
    at = coordsFromReply(await io.line(COORDS_TASK, place));
  if (!at) {
    io.send([
      { ops: [...facts.end(), { op: "globe.fly", home: true, s: 3 }] },
      { say: "Hmm, I couldn't find that one on the globe. Pick another?" },
      { ops: [{ op: "globe.pick", input: pick }] },
    ]);
    return { found: false, place };
  }
  const [lat, lon] = at;
  const name = known ? place : (page?.title ?? place);
  // Lit while the camera goes round.
  io.send([{ ops: [{ op: "globe.mark", lat, lon }] }]);

  await showPlace(io, { name, page, lat, lon, t0, base, log, facts });
  return { found: true, place: name };
}

/** What's needed to fill the panel for a place that's been found. */
export type Found = {
  name: string;
  page: PlacePage | undefined;
  lat: number;
  lon: number;
  /** When the orbit began (performance.now()). */
  t0: number;
  base: string | undefined;
  log: (line: string) => void;
  /** Where a picked spot is: its country fills in for missing pictures. */
  here?: Where;
  /** Its facts while it searches, ended as the zoom begins. */
  facts?: Facts;
};

/**
 * Fills the panel for a place that's been found (its intro, images, "At a
 * glance", its history, what's on there now and what's worth knowing), then
 * zooms in from the orbit and opens the panel as it lands. Shared by a named
 * place and a picked spot that's a town (spot.ts).
 */
export async function showPlace(io: PartIO, f: Found): Promise<void> {
  const { name, page, lat, lon, t0, base, log, facts, here } = f;
  // Meanwhile: what's on there now (Agency's web search: asked for once,
  // here, when the run doesn't hold it yet), and its intro and images.
  const country =
    here?.country ??
    page?.description?.match(/\b(?:of|in)\s+([A-Z][\w\s-]+)$/)?.[1];
  const subject =
    country && !name.includes(country) ? `${name}, ${country}` : name;
  // And what's worth knowing about it, from the web.
  const web = startWeb(io, name, subject, log);
  const finds = startFinds(io, subject, log, web);
  const lives = startLive(io, name, subject, log, web);
  const t1 = performance.now();
  // Its history section, alongside its intro and images.
  const historyText =
    page && base
      ? historyOf(page, { base, log, timeoutMs: 6000 })
      : Promise.resolve("");
  // A page was only looked for with a base, so there's one when there's a page.
  const details =
    page && base
      ? await pageDetails(page, {
          base,
          log,
          slug: `${slugOf(name)}-${Date.now().toString(36)}`,
          publish: async (path, bytes) => sendImage(io, path, bytes),
          timeoutMs: 6000,
        })
      : { paragraphs: [], images: [] };
  if (page)
    log(
      `wikipedia: ${details.paragraphs.length} paragraphs, ${details.images.length} images published in ${Math.round(performance.now() - t1)} ms`,
    );
  const pictures =
    here && base && details.images.length < 2
      ? await fillPictures(
          io,
          details.images,
          { lat, lon, here },
          {
            base,
            log,
            slug: `${slugOf(name)}-${Date.now().toString(36)}-more`,
          },
        )
      : details.images;
  // In to it now, while the rest is written.
  const landing = flyIn(io, lat, lon);
  let paragraphs = details.paragraphs;
  if (!paragraphs.length) {
    // No page: what the model knows, if it says something real.
    const known = (
      await io.line(
        `In two or three sentences, say what ${name} is like, for someone curious about it. Plain and warm.`,
        name,
      )
    )?.trim();
    if (known && known.length > 60) paragraphs = [known];
  }
  const [glance, history] = await Promise.all([
    paragraphs.length
      ? io.line(GLANCE_TASK, paragraphs.join("\n\n")).then(glanceFromReply)
      : Promise.resolve([]),
    historyText.then((h) => writeHistory(io, name, h, details.paragraphs)),
  ]);

  // What's on and what's worth knowing join it if they come in time; else
  // each is added when it does. With no finds by then, the globe's own facts.
  // If the person was asked to allow the web, the panel waits for their
  // answer, and the searches get their time from then.
  const allowed = await web;
  const from = allowed.asked
    ? Math.max(t0, (allowed.answeredAt ?? performance.now()) - 1000)
    : t0;
  const [live, found] = await Promise.all([
    byDeadline(lives, from, LIVE_WAIT_S),
    byDeadline(finds, from, LIVE_WAIT_S),
  ]);
  const didYouKnow =
    found === LATE || !found.length ? (facts?.rest(DID_YOU_KNOW) ?? []) : [];
  log(
    `place: ready to show in ${Math.round(performance.now() - t0)} ms${history ? ", with its history" : ""}${live === LATE ? " (what's on still coming)" : ""}${found === LATE ? " (finds still coming)" : ""}`,
  );

  const panel: Op = { op: "panel", name };
  if (page?.description) panel.description = page.description;
  panel.lat = lat;
  panel.lon = lon;
  panel.paragraphs = paragraphs;
  panel.glance = glance;
  if (history) panel.sections = [{ title: "History", text: history }];
  if (found !== LATE && found.length) panel.finds = found;
  if (didYouKnow.length) panel.didYouKnow = didYouKnow;
  panel.images = panelPictures(pictures, imageSrc);
  if (details.paragraphs.length || pictures.length) panel.credit = CREDIT;

  // The zoom in, and the panel as it lands.
  io.send([
    {
      ops: [
        ...(facts?.end() ?? []),
        ...mark("globe.found"),
        { op: "wait", s: landing() },
      ],
    },
    // "Here is what I found!", big, the globe blazing, as it lands
    { ops: [{ op: "globe.excite" }, { op: "caption.big" }] },
    { say: foundLine(found, live, details.paragraphs.length > 0) },
    {
      ops: [panel, { op: "wait", s: 1.2 }],
    },
    // What's on there now, and the globe saying it just looked.
    ...(live && live !== LATE ? liveOutcome(live) : []),
  ]);
  await Promise.all([
    live === LATE
      ? lives.then((later) => later && io.send(liveOutcome(later)))
      : undefined,
    found === LATE
      ? finds.then(
          (later) =>
            later.length &&
            io.send([{ ops: [{ op: "panel.finds", items: later }] }]),
        )
      : undefined,
  ]);
}

/** After their place: only Continue, when they've read it. */
export const ONLY_CONTINUE: Outcome = [
  {
    ops: [
      { op: "wait", s: 1.5 },
      { op: "ask", continue: "Continue", next: "part.continue", field: false },
    ],
  },
];

/** Continue: the panel and the box go, the camera eases back out, and the
 * lines are the blob's again. (Then the globe dissolves: part.ts.) */
export const LEAVE: Op[] = [
  { op: "caption.clear" },
  { op: "ask.close" },
  { op: "panel.close" },
  { op: "globe.mark" },
  { op: "globe.fly", home: true, s: 2 },
  { op: "captions", voice: null },
];
