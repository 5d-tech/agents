// What the globe's panel shows about a place: Wikipedia's text and
// Wikimedia's images, fetched by the agent (never the scene), with each image
// handed to the caller's `publish` (Welcome sends it to the scene through
// ops: send-images.ts).
//
// Everything here can fail: no network (the sandbox's grant, see the
// manifest's `network`), no page, a slow answer. Each failure just leaves
// something out: no images is a panel with only text; no page is a panel
// with what the part has otherwise. Nothing is shown empty.
//
// Wikimedia asks API clients to say who they are (a User-Agent) and to keep
// to modest request rates: a few requests per place, one person at a time.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";

/** The session folder the panel's images go in. */
export const PLACE_FOLDER = "place/";

/** Where Wikipedia is: `WELCOME_WIKIPEDIA` (a base URL, for the tests' fake;
 * "off" for none), else English Wikipedia. */
export function wikipediaBase(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const v = env.WELCOME_WIKIPEDIA?.trim();
  if (v === "off") return undefined;
  return (v || "https://en.wikipedia.org").replace(/\/+$/, "");
}

const UA = "WelcomeOnboarding/0.1 (Agency's onboarding agent)";

/** What the panel gets about a place. */
export type PlaceInfo = {
  /** The page's title: the place's name as Wikipedia has it. */
  title: string;
  /** Its short description ("Capital city of Italy"). */
  description?: string;
  lat?: number;
  lon?: number;
  /** Its intro, in up to three paragraphs. */
  paragraphs: string[];
  /** Published images: session paths, with what they show. */
  images: { path: string; alt: string }[];
  /** The page, for the credit. */
  url?: string;
};

export type LookUpOptions = {
  base: string;
  /** Publishes one file to the session (TurnOutputContext.publishFile). */
  publish?: (path: string, bytes: Uint8Array) => Promise<void>;
  /** A name for this place's folder under place/ (unique per lookup). */
  slug: string;
  /** Text must arrive within this (ms); images get a little longer. */
  timeoutMs?: number;
  /** Most images to publish. */
  maxImages?: number;
  fetch?: typeof fetch;
  log?: (line: string) => void;
};

/** What a JSON request needs: everything but the folder name. */
type GetOptions = Omit<LookUpOptions, "slug">;

/** A string with something in it, trimmed; otherwise undefined. */
const str = (v: JsonValue | undefined) => readString(v)?.trim() || undefined;

/** A place's page, found: enough to put it on the globe. */
export type PlacePage = {
  title: string;
  description?: string;
  lat?: number;
  lon?: number;
  url?: string;
  /** The page summary, as Wikipedia gave it (for its image and intro). */
  summary: JsonObject;
};

/** Answers worth asking for again: it's busy, or we asked too fast. */
const BUSY = new Set([429, 500, 502, 503, 504]);

/** Fetches JSON from Wikipedia, or undefined (logged) if that fails. Asked
 * once more, shortly after, when Wikipedia is busy. */
function getter(o: GetOptions, signal: AbortSignal) {
  const get = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  return async (url: string): Promise<JsonObject | undefined> => {
    try {
      const ask = () =>
        get(url, {
          headers: { "user-agent": UA, accept: "application/json" },
          signal,
        });
      let r = await ask();
      if (BUSY.has(r.status)) {
        log(`wikipedia: ${url.replace(o.base, "")}: ${r.status}, once more`);
        await new Promise((ok) => setTimeout(ok, 700));
        r = await ask();
      }
      if (!r.ok) {
        // (404 is only a name with no page)
        if (r.status !== 404)
          log(`wikipedia: ${url.replace(o.base, "")}: ${r.status}`);
        return undefined;
      }
      const j: JsonValue = await r.json();
      return isRecord(j) ? j : undefined;
    } catch (e) {
      const fault =
        e instanceof Error
          ? e.name === "TimeoutError"
            ? "timed out"
            : e.message
          : String(e);
      log(`wikipedia: ${url.replace(o.base, "")}: ${fault}`);
      return undefined;
    }
  };
}
const pagePath = (title: string) =>
  encodeURIComponent(title.replace(/ /g, "_"));

/** Finds a place's page: by its name, or the best search result when that's
 * no page or a disambiguation. Undefined if there's none (or no network). */
export async function findPage(
  name: string,
  o: Omit<LookUpOptions, "slug">,
): Promise<PlacePage | undefined> {
  const json = getter(o, AbortSignal.timeout(o.timeoutMs ?? 4000));
  const summary = async (title: string) => {
    const s = await json(
      `${o.base}/api/rest_v1/page/summary/${pagePath(title)}?redirect=true`,
    );
    const found = s ? str(s.title) : undefined;
    return s && found && s.type !== "disambiguation"
      ? { json: s, title: found }
      : undefined;
  };
  let page = await summary(name);
  if (!page) {
    const q = await json(
      `${o.base}/w/api.php?action=query&list=search&srlimit=3&format=json&srsearch=${encodeURIComponent(name)}`,
    );
    const hits =
      isRecord(q?.query) && Array.isArray(q.query.search)
        ? q.query.search.map((h) => (isRecord(h) ? str(h.title) : undefined))
        : [];
    for (const hit of hits) {
      if (!hit || hit === name) continue;
      page = await summary(hit);
      if (page) break;
    }
  }
  if (!page) return undefined;
  const s = page.json;
  const coords = isRecord(s.coordinates) ? s.coordinates : undefined;
  const urls =
    isRecord(s.content_urls) && isRecord(s.content_urls.desktop)
      ? s.content_urls.desktop
      : undefined;
  return {
    title: page.title,
    description: str(s.description),
    lat: readNumber(coords?.lat),
    lon: readNumber(coords?.lon),
    url: str(urls?.page),
    summary: s,
  };
}

/** A page's intro and images: the images downloaded and published. */
export async function pageDetails(
  page: PlacePage,
  o: LookUpOptions,
): Promise<{ paragraphs: string[]; images: { path: string; alt: string }[] }> {
  const json = getter(o, AbortSignal.timeout(o.timeoutMs ?? 6000));
  const [intro, media] = await Promise.all([
    json(
      `${o.base}/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(page.title)}`,
    ),
    json(`${o.base}/api/rest_v1/page/media-list/${pagePath(page.title)}`),
  ]);
  const extract = (() => {
    const pages =
      isRecord(intro?.query) && isRecord(intro.query.pages)
        ? Object.values(intro.query.pages)
        : [];
    return (
      pages
        .map((p) => (isRecord(p) ? str(p.extract) : undefined))
        .find(Boolean) ??
      str(page.summary.extract) ??
      ""
    );
  })();
  const candidates = imageCandidates(page.summary, media);
  const images = o.publish
    ? await publishImages(candidates, o, o.fetch ?? fetch, o.log ?? (() => {}))
    : [];
  return { paragraphs: paragraphsOf(extract), images };
}

/** A page's history section, as plain text: the article's
 * "History" (its subsections too, without their headings), up to about
 * `most` characters, cut at a sentence. Empty if it has none (or no network). */
export async function historyOf(
  page: PlacePage,
  o: Omit<LookUpOptions, "slug"> & { most?: number },
): Promise<string> {
  const json = getter(o, AbortSignal.timeout(o.timeoutMs ?? 6000));
  const full = await json(
    `${o.base}/w/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=wiki&redirects=1&format=json&titles=${encodeURIComponent(page.title)}`,
  );
  const pages =
    isRecord(full?.query) && isRecord(full.query.pages)
      ? Object.values(full.query.pages)
      : [];
  const text =
    pages
      .map((p) => (isRecord(p) ? str(p.extract) : undefined))
      .find(Boolean) ?? "";
  return historySection(text, o.most ?? 3000);
}

/** The "History" section of an article's plain text (its `== Heading ==`
 * lines kept), up to about `most` characters, cut at a sentence. */
export function historySection(text: string, most = 3000): string {
  const lines = text.split("\n");
  const start = lines.findIndex((l) =>
    /^==\s*(history|early history|historical background|history and etymology)\s*==\s*$/i.test(
      l.trim(),
    ),
  );
  if (start < 0) return "";
  const body: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^==[^=].*[^=]==$/.test(l.trim())) break;
    if (/^=+.*=+$/.test(l.trim())) continue;
    if (l.trim()) body.push(l.trim());
  }
  const all = body.join("\n\n");
  if (all.length <= most) return all;
  const cut = all.slice(0, most);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"));
  return (end > most / 2 ? cut.slice(0, end + 1) : cut).trim();
}

/** Looks a place up on Wikipedia and publishes its images: findPage, then
 * pageDetails. Undefined if there's no page for it (or no network). */
export async function lookUp(
  name: string,
  o: LookUpOptions,
): Promise<PlaceInfo | undefined> {
  const page = await findPage(name, o);
  if (!page) return undefined;
  const { paragraphs, images } = await pageDetails(page, o);
  return {
    title: page.title,
    description: page.description,
    lat: page.lat,
    lon: page.lon,
    url: page.url,
    paragraphs,
    images,
  };
}

/** A page near a point (Wikipedia's geosearch). */
export type NearbyPage = {
  title: string;
  description?: string;
  lat: number;
  lon: number;
  km: number;
};

/** The pages within `radiusKm` (10 at most, Wikipedia's limit) of a point,
 * nearest first, with their descriptions. Empty if none (or no network). */
export async function nearbyPages(
  lat: number,
  lon: number,
  o: Omit<LookUpOptions, "slug"> & { radiusKm?: number; limit?: number },
): Promise<NearbyPage[]> {
  const json = getter(o, AbortSignal.timeout(o.timeoutMs ?? 4000));
  const radius = Math.round(Math.min(10, o.radiusKm ?? 10) * 1000);
  const q = await json(
    `${o.base}/w/api.php?action=query&generator=geosearch&ggscoord=${lat.toFixed(5)}%7C${lon.toFixed(5)}&ggsradius=${radius}&ggslimit=${o.limit ?? 20}&prop=description%7Ccoordinates&format=json`,
  );
  const pages =
    isRecord(q?.query) && isRecord(q.query.pages)
      ? Object.values(q.query.pages)
      : [];
  const out: NearbyPage[] = [];
  for (const p of pages) {
    if (!isRecord(p)) continue;
    const title = str(p.title);
    const c =
      Array.isArray(p.coordinates) && isRecord(p.coordinates[0])
        ? p.coordinates[0]
        : undefined;
    const plat = readNumber(c?.lat),
      plon = readNumber(c?.lon);
    if (!title || plat === undefined || plon === undefined) continue;
    out.push({
      title,
      description: str(p.description),
      lat: plat,
      lon: plon,
      km: distanceKm(lat, lon, plat, plon),
    });
  }
  return out.sort((a, b) => a.km - b.km);
}

/** A page in short: where it is, and its lead picture if that's a view. */
export type PlaceView = {
  title: string;
  description?: string;
  lat?: number;
  lon?: number;
  /** The picture, at a size for the panel. */
  image?: string;
};

/** Asks for something about several pages in one request, and gives each
 * page by the name it was asked by. Names with no page are left out. */
async function pagesByName(
  names: readonly string[],
  props: string,
  o: Omit<LookUpOptions, "slug">,
): Promise<Map<string, JsonObject>> {
  const out = new Map<string, JsonObject>();
  if (!names.length) return out;
  const json = getter(o, AbortSignal.timeout(o.timeoutMs ?? 5000));
  const reply = await json(
    `${o.base}/w/api.php?action=query&format=json&redirects=1&${props}&titles=${names.map(encodeURIComponent).join("%7C")}`,
  );
  const q = isRecord(reply?.query) ? reply.query : undefined;
  // The titles it used for the ones asked: tidied, then redirected.
  const moved = new Map<string, string>();
  for (const list of [q?.normalized, q?.redirects])
    for (const m of Array.isArray(list) ? list : []) {
      if (!isRecord(m)) continue;
      const from = str(m.from),
        to = str(m.to);
      if (from && to) moved.set(from, to);
    }
  const found = new Map<string, JsonObject>();
  for (const p of isRecord(q?.pages) ? Object.values(q.pages) : []) {
    const title = isRecord(p) && !("missing" in p) ? str(p.title) : undefined;
    if (title && isRecord(p)) found.set(title, p);
  }
  for (const name of names) {
    let title = name;
    for (let i = 0; i < 3 && !found.has(title); i++)
      title = moved.get(title) ?? title;
    const page = found.get(title);
    if (page) out.set(name, page);
  }
  return out;
}

/** Several pages in short (50 at most), in one request, by the names they
 * were asked by. */
export async function placeViews(
  names: readonly string[],
  o: Omit<LookUpOptions, "slug">,
): Promise<Map<string, PlaceView>> {
  const pages = await pagesByName(
    names,
    "prop=pageimages%7Ccoordinates%7Cdescription&piprop=thumbnail&pithumbsize=960&pilimit=50&colimit=50",
    o,
  );
  const out = new Map<string, PlaceView>();
  for (const [name, p] of pages) {
    const title = str(p.title) ?? name;
    const description = str(p.description);
    // a list of things with that name, not a place
    if (/^topics referred to by/i.test(description ?? "")) continue;
    const at =
      Array.isArray(p.coordinates) && isRecord(p.coordinates[0])
        ? p.coordinates[0]
        : undefined;
    out.set(name, {
      title,
      description,
      lat: readNumber(at?.lat),
      lon: readNumber(at?.lon),
      image: imageCandidates(
        { title, thumbnail: p.thumbnail ?? null },
        undefined,
      )[0]?.url,
    });
  }
  return out;
}

/** Several pages' intros (20 at most), in one request. */
export async function introsOf(
  names: readonly string[],
  o: Omit<LookUpOptions, "slug">,
): Promise<Map<string, string>> {
  const pages = await pagesByName(
    names,
    "prop=extracts&exintro=1&explaintext=1&exlimit=20",
    o,
  );
  return new Map([...pages].map(([name, p]) => [name, str(p.extract) ?? ""]));
}

/** Publishes pictures already found, each with what it shows. */
export const publishViews = (
  pictures: { url: string; alt: string }[],
  o: LookUpOptions,
): Promise<{ path: string; alt: string }[]> =>
  publishImages(pictures, o, o.fetch ?? fetch, o.log ?? (() => {}));

/** Great-circle distance between two points, in km. */
export function distanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const r = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) *
      Math.cos(lat2 * r) *
      Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The eight compass points, clockwise from north. */
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** The compass direction from one point to another: "N", "NE", ... */
export function compass(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): string {
  const r = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x =
    Math.cos(lat1 * r) * Math.sin(lat2 * r) -
    Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  const deg = (Math.atan2(y, x) / r + 360) % 360;
  return COMPASS[Math.round(deg / 45) % 8] ?? "N";
}

/** The intro as up to three paragraphs, about 1,200 characters at most. */
export function paragraphsOf(text: string): string[] {
  const out: string[] = [];
  let total = 0;
  for (const p of text.split(/\n+/).map((x) => x.trim())) {
    if (!p) continue;
    if (out.length >= 3 || (out.length && total + p.length > 1200)) break;
    out.push(p.length > 900 ? `${p.slice(0, 899).replace(/\s+\S*$/, "")}…` : p);
    total += p.length;
  }
  return out;
}

/** Image files that show the place, not a map, a flag or a logo (an SVG,
 * rendered as a PNG thumbnail, is always one of those). */
const NOT_A_VIEW =
  /\.svg|\.gif$|\.tiff?$|map|flag|coat[_ ]of[_ ]arms|logo|seal|emblem|locator|icon|symbol|location|projection|diagram|chart|signature/i;
/** Captions of pictures that aren't views of it as it is: history, art, people. */
const NOT_A_VIEW_CAPTION =
  /^location of|drainage basin|\b1[5-8]\d\d\b|depiction|painting|portrait|engraving|drawing|illustration|\bmap\b|century|invasion|battle|statue of|coin|banknote|stamp|flag|coat of arms|diagram|chart|graph|settler|warship|\bHMS\b|\bship\b|soldier|army|president|prime minister|\bking\b|\bqueen\b|emperor|signing/i;

/** The images worth trying, in order: the page's own, then its gallery. */
export function imageCandidates(
  summary: JsonObject,
  media: JsonObject | undefined,
): { url: string; alt: string }[] {
  const out: { url: string; alt: string }[] = [];
  const seen = new Set<string>();
  const add = (url: string | undefined, alt: string, caption = "") => {
    if (!url) return;
    let full = url.startsWith("//") ? `https:${url}` : url;
    // A thumbnail's URL names its width: ask for one the panel can use.
    full = full.replace(/\/\d+px-([^/?]+)(\?|$)/, "/960px-$1$2");
    const file = decodeURIComponent(
      (full.split("?")[0] ?? "").split("/").pop() ?? "",
    ).replace(/^\d+px-/, "");
    if (
      !file ||
      NOT_A_VIEW.test(file) ||
      NOT_A_VIEW_CAPTION.test(caption) ||
      seen.has(file)
    )
      return;
    seen.add(file);
    out.push({ url: full, alt });
  };
  const title = str(summary.title) ?? "";
  // The page's image, at a size for the panel (a thumbnail's URL names its width).
  const thumb = isRecord(summary.thumbnail)
    ? str(summary.thumbnail.source)
    : undefined;
  const original = isRecord(summary.originalimage)
    ? summary.originalimage
    : undefined;
  if (thumb && /\/\d+px-/.test(thumb)) add(thumb, title);
  else if (original && (readNumber(original.width) ?? 9999) <= 2000)
    add(str(original.source), title);
  const items =
    isRecord(media) && Array.isArray(media.items) ? media.items : [];
  for (const it of items) {
    if (!isRecord(it) || it.type !== "image" || !Array.isArray(it.srcset))
      continue;
    const srcs = it.srcset.filter(isRecord);
    const src = str(
      (srcs.find((x) => x.scale === "1.5x") ?? srcs.at(-1) ?? srcs[0])?.src,
    );
    const caption = isRecord(it.caption) ? str(it.caption.text) : undefined;
    add(src, caption ?? title, caption ?? "");
  }
  return out;
}

/** An image's extension, by its media type. */
const TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);
const MAX_BYTES = 1_500_000;

/** Downloads the first few candidates that come back as real pictures, and
 * publishes them. Ones that fail are simply left out. */
async function publishImages(
  candidates: { url: string; alt: string }[],
  o: LookUpOptions,
  get: typeof fetch,
  log: (line: string) => void,
): Promise<{ path: string; alt: string }[]> {
  const max = o.maxImages ?? 4;
  const signal = AbortSignal.timeout((o.timeoutMs ?? 6000) + 3000);
  // A few spare, in case some fail; only the first `max` that came are published.
  const tries = candidates.slice(0, max + 2);
  const got = await Promise.all(
    tries.map(async (c) => {
      try {
        const r = await get(c.url, { headers: { "user-agent": UA }, signal });
        const ext = TYPES.get(
          (r.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "",
        );
        if (!r.ok || !ext) return undefined;
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (bytes.byteLength < 2000 || bytes.byteLength > MAX_BYTES)
          return undefined;
        return { bytes, ext, alt: c.alt };
      } catch (e) {
        log(
          `wikipedia: image ${(c.url.split("?")[0] ?? "").split("/").pop()}: ${e instanceof Error ? e.message : String(e)}`,
        );
        return undefined;
      }
    }),
  );
  type Got = NonNullable<(typeof got)[number]>;
  const keep = got.filter((x): x is Got => x !== undefined).slice(0, max);
  return Promise.all(
    keep.map(async (k, i) => {
      const path = `${PLACE_FOLDER}${o.slug}/${i + 1}.${k.ext}`;
      await o.publish?.(path, k.bytes);
      return { path, alt: k.alt };
    }),
  );
}
