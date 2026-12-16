// Big Mama's photo skill: finds a real, openly licensed photo of the dish
// she just cooked, for its cookbook page. Plain harness code, run inside the
// `dish` update, so no image ever passes through the main model.
//
// 1. Search Openverse (no key needed) for photographs under licenses that
//    allow reuse and editing: CC BY, CC BY-SA, CC0 and public domain. No
//    non-commercial or no-derivatives photos: we crop and shrink them.
// 2. Keep only real photos from trusted sources, a decent size and shape,
//    that she hasn't used yet; score them on how well their title and tags
//    match the dish.
// 3. If an `eyes` model (vision) is available, it looks at the best few and
//    picks the one that clearly shows the dish. When none does, it may pick
//    the closest (marked `close`, and the cookbook says it is not the actual
//    dish), or none. When no photo names the dish at all, a search for what
//    goes into it finds the closest.
// 4. Shrink it to a small JPEG, and keep the photographer's credit for the
//    recipe page. The caller publishes the JPEG as a session file
//    (session.ts), and the scene loads it from there.
//
// Never throws: on any trouble it returns null, and the cookbook page has
// no photo.

import {
  firstChoice,
  isRecord,
  type ModelAccess,
  postChatCompletion,
  readNumber,
  readString,
} from "@5d-tech/agent-core";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";
import jpeg from "jpeg-js";

const OPENVERSE = "https://api.openverse.org/v1";
/** Openverse asks API users to say who they are. */
const USER_AGENT = "Fridge-Forge/0.5 (kitchen recipe photos)";
/** The whole search, look and shrink, at most. */
const BUDGET_MS = 9_000;
/** Searches per dish that name it, from the specific to the broad (one more
 * looks for what goes into it when none does). */
const MAX_SEARCHES = 3;
/** How many of the best candidates the eyes model looks at. */
const LOOK_AT = 3;
/** The photo on the page, in px (3:2, like the cookbook's frame). */
const WIDTH = 480;
const HEIGHT = 320;
/** Small enough to load at once on a slow connection. */
const MAX_JPEG_BYTES = 30_000;

/** Licenses that allow editing and reuse (no NC, no ND). */
const LICENSES = "by,by-sa,cc0,pdm";
/** Sources of real photographs. */
const SOURCES = new Set([
  "flickr",
  "wikimedia",
  "rawpixel",
  "stocksnap",
  "wordpress",
  "nappy",
]);
/** Curated stock sources: usually well lit and well composed. */
const CURATED = new Set(["rawpixel", "stocksnap", "wordpress"]);

const FILLER = new Set(
  "a an and the with of in on for to my your our mama mamas mama's big quick easy simple speedy best homemade style classic one pan pot minute minutes".split(
    " ",
  ),
);
const FOODISH = new Set(
  "food dish meal plate plated bowl dinner lunch breakfast cooking cuisine delicious homemade recipe".split(
    " ",
  ),
);
/** Words that suggest something other than a plate of food. */
const OFF = new Set(
  "menu sign logo market store shop supermarket package packaging label box can drawing illustration painting poster advert advertisement vintage book cookbook card museum statue festival parade costume toy".split(
    " ",
  ),
);

export type PhotoCredit = {
  title: string;
  creator: string;
  license: string;
  url: string;
  source: string;
};
/** How well a photo matches its dish: `exact` shows this dish, `close`
 * shows something similar (the cookbook says it is not the actual dish). */
export type PhotoMatch = "exact" | "close";
/** A photo for a cookbook page: the JPEG, the session file path to publish
 * it at (one per Openverse photo), its credit, and how well it matches. */
export type DishPhoto = {
  jpeg: Uint8Array;
  path: string;
  credit: PhotoCredit;
  match: PhotoMatch;
};

type Candidate = {
  id: string;
  title: string;
  creator: string;
  license: string;
  licenseVersion: string;
  landing: string;
  source: string;
  width: number;
  height: number;
  text: string;
  score: number;
};

export type DishPhotoOptions = {
  /** A vision model to judge the candidates; without one, the best-scored wins. */
  eyes?: ModelAccess;
  /** Openverse's API root (tests point it at a fake). */
  baseUrl?: string;
  budgetMs?: number;
};

export class DishPhotos {
  private used = new Set<string>();
  private cache = new Map<string, DishPhoto | null>();
  private coolUntil = 0;
  private eyesWork = true;

  constructor(private options: DishPhotoOptions = {}) {}

  /**
   * A photo for the dish. `query` is what the plated dish looks like
   * ("spinach feta frittata"); `name` is the recipe's name, as a fallback.
   */
  async find(
    query: string,
    name: string,
    outer?: AbortSignal,
  ): Promise<DishPhoto | null> {
    const t0 = performance.now();
    const words = keywords(query || name);
    if (!words.length) return null;
    const key = words.join(" ");
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    if (Date.now() < this.coolUntil) return null;
    const timeout = AbortSignal.timeout(this.options.budgetMs ?? BUDGET_MS);
    const signal = outer ? AbortSignal.any([outer, timeout]) : timeout;
    try {
      const found = await this.search(
        words,
        keywords(`${query} ${name}`),
        signal,
      );
      log(
        `photo for a dish: ${found ? "found" : "none suitable"} in ${Math.round(performance.now() - t0)} ms`,
      );
      // An aborted search may have missed a photo that is there: try again
      // next time rather than remember "none".
      if (found || !signal.aborted) this.cache.set(key, found);
      return found;
    } catch (error) {
      log(
        `photo search failed after ${Math.round(performance.now() - t0)} ms: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private async search(
    words: string[],
    allWords: string[],
    signal: AbortSignal,
  ): Promise<DishPhoto | null> {
    // The last word is usually the dish itself ("…frittata", "…curry").
    const head = words.at(-1) ?? "";
    const queries = unique([
      words.slice(-3).join(" "),
      words.slice(-2).join(" "),
      head,
    ]).slice(0, MAX_SEARCHES);
    const seen = new Map<string, Candidate>();
    for (const q of queries) {
      for (const c of await this.query(q, signal)) {
        if (seen.has(c.id) || this.used.has(c.id)) continue;
        c.score = score(c, allWords, head);
        if (c.score > 0) seen.set(c.id, c);
      }
      // Enough good ones: no need to broaden the search.
      if ([...seen.values()].filter((c) => c.score >= 6).length >= LOOK_AT)
        break;
    }
    // No photo names the dish: the closest one, from what goes into it
    // ("coconut chickpea" for a coconut chickpea curry). Only ever `close`.
    const rest = words.slice(0, -1).slice(-2);
    const closeOnly = seen.size === 0 && rest.length > 0;
    if (closeOnly)
      for (const c of await this.query(rest.join(" "), signal)) {
        if (this.used.has(c.id)) continue;
        c.score = closeness(c, allWords);
        if (c.score > 0) seen.set(c.id, c);
      }
    const best = [...seen.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, this.options.eyes && this.eyesWork ? LOOK_AT : 1);
    if (!best.length) return null;

    const shrunk = (
      await Promise.all(
        best.map((c) => this.thumbnail(c, signal).catch(() => null)),
      )
    ).filter((x): x is { c: Candidate; jpeg: Uint8Array } => !!x);
    if (!shrunk.length) return null;
    let pick = shrunk[0];
    // Without a vision model: exact when the photo's title and tags name
    // every word of the dish.
    let match: PhotoMatch =
      !closeOnly && allNamed(pick.c, words) ? "exact" : "close";
    if (this.options.eyes && this.eyesWork && !signal.aborted) {
      const chosen = await this.look(words.join(" "), shrunk, signal);
      if (chosen === null) return null; // it saw none that is even close
      if (chosen !== undefined) {
        pick = shrunk[chosen.index];
        match = closeOnly ? "close" : chosen.match;
      }
    }
    this.used.add(pick.c.id);
    return {
      jpeg: pick.jpeg,
      path: photoPath(pick.c.id),
      credit: credit(pick.c),
      match,
    };
  }

  private async query(q: string, signal: AbortSignal): Promise<Candidate[]> {
    const url = new URL(`${this.options.baseUrl ?? OPENVERSE}/images/`);
    url.search = new URLSearchParams({
      q,
      license: LICENSES,
      category: "photograph",
      mature: "false",
      page_size: "20",
    }).toString();
    const res = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
      signal,
    });
    if (res.status === 429) {
      // Openverse's anonymous limits: back off for a while, use the bundled photos.
      this.coolUntil = Date.now() + 10 * 60_000;
      throw new Error("Openverse rate limit");
    }
    if (!res.ok) throw new Error(`Openverse search ${res.status}`);
    const body = parseJsonText(await res.text());
    const results =
      isRecord(body) && Array.isArray(body.results) ? body.results : [];
    const out: Candidate[] = [];
    for (const r of results) {
      if (!isRecord(r)) continue;
      const width = readNumber(r.width) ?? 0;
      const height = readNumber(r.height) ?? 0;
      const source = str(r.source);
      if (!SOURCES.has(source) || r.mature === true) continue;
      if (Math.max(width, height) < 800 || Math.min(width, height) < 500)
        continue;
      const ratio = width / height;
      if (ratio < 0.6 || ratio > 2) continue;
      const tags = Array.isArray(r.tags)
        ? r.tags.map((t) => (isRecord(t) ? str(t.name) : "")).join(" ")
        : "";
      out.push({
        id: str(r.id),
        title: str(r.title).slice(0, 160),
        creator: str(r.creator).slice(0, 80),
        license: str(r.license),
        licenseVersion: str(r.license_version),
        landing: str(r.foreign_landing_url),
        source,
        width,
        height,
        text: ` ${normalise(`${str(r.title)} ${tags}`)} `,
        score: 0,
      });
    }
    // The id names the photo's session file, so it must be a plain one.
    return out.filter(
      (c) => /^[A-Za-z0-9-]{1,64}$/.test(c.id) && /^https:\/\//.test(c.landing),
    );
  }

  /** Openverse's own 600 px thumbnail, cropped and shrunk for the page. */
  private async thumbnail(
    c: Candidate,
    signal: AbortSignal,
  ): Promise<{ c: Candidate; jpeg: Uint8Array }> {
    const res = await fetch(
      `${this.options.baseUrl ?? OPENVERSE}/images/${encodeURIComponent(c.id)}/thumb/`,
      {
        headers: { "user-agent": USER_AGENT },
        signal,
      },
    );
    if (!res.ok) throw new Error(`thumbnail ${res.status}`);
    return { c, jpeg: shrink(new Uint8Array(await res.arrayBuffer())) };
  }

  /** Asks the eyes model which photo shows the dish, or comes closest: its
   * index and how well it matches, null for none, undefined if it can't say. */
  private async look(
    dish: string,
    photos: { jpeg: Uint8Array }[],
    signal: AbortSignal,
  ): Promise<{ index: number; match: PhotoMatch } | null | undefined> {
    const t0 = performance.now();
    try {
      const body = await postChatCompletion(
        this.options.eyes!,
        {
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text:
                    `You pick the photo for a recipe card of: ${dish}.\n` +
                    `Photos are numbered 1 to ${photos.length}, in order. Choose the one that clearly shows this dish, plated and appetising, ` +
                    "in focus, with no people, faces, text or logos taking up the picture. A close variation of the dish counts as this dish.\n" +
                    "If none shows this dish, choose the one that comes closest (the same kind of dish, or its main ingredients cooked) and add the word close. " +
                    "Raw ingredients, a menu or a blurry, dark or cluttered shot never count.\n" +
                    "Answer with just the number, like `2`; the number and close, like `2 close`; or 0 if none is even close.",
                },
                ...photos.map((p) => ({
                  type: "image_url",
                  image_url: {
                    url: `data:image/jpeg;base64,${Buffer.from(p.jpeg).toString("base64")}`,
                  },
                })),
              ],
            },
          ],
          max_tokens: 300,
          reasoning_effort: "low",
          temperature: 0,
        },
        { signal, timeoutMs: 6_000 },
      );
      const answer =
        readString(firstChoice(parseJsonText(body))?.message.content) ?? "";
      const n = Number(/\d+/.exec(answer)?.[0] ?? Number.NaN);
      const match: PhotoMatch = /close/i.test(answer) ? "close" : "exact";
      log(
        `eyes looked at ${photos.length} photos in ${Math.round(performance.now() - t0)} ms: ${Number.isNaN(n) ? "no answer" : n === 0 ? "none" : `#${n} ${match}`}`,
      );
      if (n === 0) return null;
      return n >= 1 && n <= photos.length ? { index: n - 1, match } : undefined;
    } catch (error) {
      if (!signal.aborted) {
        // No vision model this run (the alias is optional): stop asking.
        this.eyesWork = false;
        log(
          `eyes unavailable: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return undefined;
    }
  }
}

/** How well a candidate's title and tags match the dish. 0 or less: not it. */
export function score(
  c: Pick<Candidate, "text" | "source" | "width" | "height">,
  words: string[],
  head: string,
): number {
  // The dish itself has to be named, or it's some other food.
  if (!c.text.includes(` ${head} `) && !c.text.includes(` ${head}s `)) return 0;
  let s = 0;
  for (const w of new Set(words))
    if (c.text.includes(` ${w} `) || c.text.includes(` ${w}s `))
      s += w === head ? 4 : 2;
  for (const w of FOODISH) if (c.text.includes(` ${w} `)) s += 1;
  for (const w of OFF) if (c.text.includes(` ${w} `)) s -= 4;
  if (CURATED.has(c.source)) s += 2;
  if (Math.max(c.width, c.height) >= 1500) s += 1;
  return s;
}

/** How close a candidate comes to a dish it does not name: what goes into
 * it. 0 or less: not even close. */
export function closeness(
  c: Pick<Candidate, "text" | "source" | "width" | "height">,
  words: string[],
): number {
  const named = words.filter((w) => namedIn(c.text, w)).length;
  if (named === 0) return 0;
  let s = named * 2;
  for (const w of FOODISH) if (c.text.includes(` ${w} `)) s += 1;
  for (const w of OFF) if (c.text.includes(` ${w} `)) s -= 4;
  if (CURATED.has(c.source)) s += 2;
  return s;
}

/** True when the candidate's title and tags name every word. */
function allNamed(c: Pick<Candidate, "text">, words: string[]): boolean {
  return words.every((w) => namedIn(c.text, w));
}

/** True when `text` (spaced at both ends) has the word or its plural. */
const namedIn = (text: string, w: string) =>
  text.includes(` ${w} `) || text.includes(` ${w}s `);

/** The words that describe the dish, lower case, without filler. */
export function keywords(text: string): string[] {
  return normalise(text)
    .split(" ")
    .filter((w) => w.length > 1 && !FILLER.has(w))
    .slice(0, 6);
}

function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Centre-crops to WIDTH×HEIGHT (box filter) and encodes a JPEG under MAX_JPEG_BYTES. */
export function shrink(input: Uint8Array): Uint8Array {
  const src = jpeg.decode(input, {
    useTArray: true,
    formatAsRGBA: true,
    maxMemoryUsageInMB: 128,
  });
  let last: Uint8Array | undefined;
  for (const [w, h] of [
    [WIDTH, HEIGHT],
    [400, 267],
    [360, 240],
  ]) {
    const pixels = cropResize(src, w, h);
    for (const quality of [72, 62, 52, 44]) {
      last = jpeg.encode({ data: pixels, width: w, height: h }, quality).data;
      if (last.length <= MAX_JPEG_BYTES) return last;
    }
  }
  if (last && last.length <= MAX_JPEG_BYTES * 1.2) return last;
  throw new Error("photo too detailed to shrink");
}

function cropResize(
  src: { width: number; height: number; data: Uint8Array },
  W: number,
  H: number,
): Uint8Array {
  const s = Math.max(W / src.width, H / src.height);
  const ox = (src.width - W / s) / 2;
  const oy = (src.height - H / s) / 2;
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const y0 = Math.min(src.height - 1, Math.floor(oy + y / s));
    const y1 = Math.min(
      src.height,
      Math.max(y0 + 1, Math.floor(oy + (y + 1) / s)),
    );
    for (let x = 0; x < W; x++) {
      const x0 = Math.min(src.width - 1, Math.floor(ox + x / s));
      const x1 = Math.min(
        src.width,
        Math.max(x0 + 1, Math.floor(ox + (x + 1) / s)),
      );
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
          n++;
        }
      }
      const o = (y * W + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return out;
}

/** The session file path of an Openverse photo (its id is letters, digits
 * and dashes): under `photos/`, the folder the kitchen scene may read (its
 * `fileAccess`). */
export function photoPath(id: string): string {
  return `photos/${id}.jpg`;
}

function credit(c: Candidate): PhotoCredit {
  const license =
    c.license === "cc0"
      ? "CC0"
      : c.license === "pdm"
        ? "Public domain"
        : `CC ${c.license.toUpperCase()}${c.licenseVersion ? ` ${c.licenseVersion}` : ""}`;
  return {
    title: c.title || "Untitled",
    creator: c.creator,
    license,
    url: c.landing,
    source: c.source,
  };
}

const unique = <T>(xs: T[]) => [...new Set(xs)];
/** A JSON string field, trimmed; "" for anything else. */
const str = (v: JsonValue | undefined) => readString(v)?.trim() ?? "";

/** Timings and outcomes only; never queries or images. */
function log(message: string): void {
  console.error(`fridge-forge: ${message}`);
}
