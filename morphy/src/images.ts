// Images for the canvas. A scene loads nothing from the network, so an
// `<img src="https://…">` would stay empty. Before a change is sent, morphy
// fetches each image in it (the sandbox can reach the web) and publishes the
// bytes as a session file under `images/` (Portal.md, "Files"). The canvas
// declares that folder in its `fileAccess`, so the `<img>` loads the file
// from `files/images/<id>.<ext>`, relative to the scene document. The bytes
// never go into the event log, and each image is published once per
// session: a canvas installed later in the same session reads the same file.
// The URL stays in `data-src`, so a saved screen can be shown again in
// another session (`withImageUrls`).
//
// `find_images` gives the model real, openly licensed photos to use, from
// Openverse, with the credit to show.

import { createHash } from "node:crypto";
import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { Type } from "@earendil-works/pi-ai";
import {
  type AgentToolResult,
  defineTool,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
  type AgentEvent,
  type JsonValue,
  parseJsonText,
  sceneFileUrlPath,
} from "@portal-protocol/core/v1";
import { parse } from "node-html-parser";
import { seconds, timingLine } from "./timing.ts";
import type { UiOp } from "./ui-ops.ts";

/** The session file folder morphy publishes images in. The canvas declares
 * it in `fileAccess`. */
export const IMAGE_FOLDER = "images/";

/** The largest image morphy publishes. */
const MAX_IMAGE_BYTES = 1_500_000;
/** How long one image may take to fetch. */
const FETCH_TIMEOUT_MS = 10_000;
/** Images fetched for one change; the rest are left out. */
const MAX_IMAGES_PER_CHANGE = 12;

/** The file extension for each image type morphy publishes. A scene host
 * serves a file with its own type only when the extension is one it knows,
 * so other types are refused. */
const IMAGE_EXTENSIONS: ReadonlyMap<string, string> = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/svg+xml", "svg"],
]);

/** One fetched image, ready to publish as a session file. */
export type ImageFile = {
  /** The image's id: a hash of its URL. */
  id: string;
  /** The session file path, under `images/`. */
  path: string;
  mimeType: string;
  bytes: Uint8Array;
};

/** A change ready to send: its operations, the images to publish first, and
 * the images that could not be shown. */
export type PreparedChange = {
  ops: UiOp[];
  /** The images to publish before the change goes out; the caller records
   * them as published once it has done so. */
  files: ImageFile[];
  failed: string[];
};

/** The part of `fetch` the images use; tests pass a function. */
export type ImageFetcher = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

/** The id an image is published under. */
function imageId(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 16);
}

/** The id of a published image from its path: the file name without its
 * extension. Undefined for a path outside `images/`. */
export function imageIdOf(path: string): string | undefined {
  if (!path.startsWith(IMAGE_FOLDER)) return undefined;
  const name = path.slice(IMAGE_FOLDER.length);
  const dot = name.lastIndexOf(".");
  return dot > 0 && !name.includes("/") ? name.slice(0, dot) : undefined;
}

/** The images this session has published, by id, from its log: each
 * current `fileAdded` under `images/` that morphy sent. */
export function publishedImages(
  history: readonly AgentEvent[],
): Map<string, string> {
  const published = new Map<string, string>();
  for (const event of history) {
    const payload = event.payload;
    if (payload.type !== "fileAdded" && payload.type !== "fileRemoved")
      continue;
    const id = imageIdOf(payload.path);
    if (id === undefined) continue;
    if (payload.type === "fileAdded" && event.sender?.kind === "agent")
      published.set(id, payload.path);
    else published.delete(id);
  }
  return published;
}

/** One fetched image, or why it could not be fetched. */
export type Fetched =
  | { ok: true; mimeType: string; bytes: Uint8Array }
  | { ok: false; reason: string };

/** Fetches one image, as bytes and its type, and logs how long it took. */
async function fetchImage(
  url: string,
  fetcher: ImageFetcher,
): Promise<Fetched> {
  const start = performance.now();
  const result = await fetchImageBytes(url, fetcher);
  timingLine(
    `image ${seconds(performance.now() - start)} ${result.ok ? `${Math.round(result.bytes.byteLength / 1024)} KB` : `failed (${result.reason})`} ${url}`,
  );
  return result;
}

/** A response body, up to `max` bytes. When the body is longer, the rest is
 * not read, the stream is cancelled, and `truncated` is true. */
async function bytesAtMost(
  response: Response,
  max: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let read = 0;
  let truncated = false;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value.subarray(0, max - read);
    chunks.push(chunk);
    read += chunk.byteLength;
    if (chunk.byteLength < value.byteLength) {
      truncated = true;
      break;
    }
    if (read === max) {
      truncated = !(await reader.read()).done;
      break;
    }
  }
  if (truncated) await reader?.cancel();
  const bytes = new Uint8Array(read);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return { bytes, truncated };
}

/** The text of a response body, up to `max` bytes: the rest is not read,
 * and the stream is cancelled. */
async function textAtMost(response: Response, max: number): Promise<string> {
  return new TextDecoder().decode((await bytesAtMost(response, max)).bytes);
}

/** Fetches one image, as bytes and its type. */
async function fetchImageBytes(
  url: string,
  fetcher: ImageFetcher,
): Promise<Fetched> {
  try {
    const response = await fetcher(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const mimeType = response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase();
    if (!response.ok) return { ok: false, reason: `HTTP ${response.status}` };
    if (!mimeType?.startsWith("image/"))
      return { ok: false, reason: `not an image (${mimeType ?? "no type"})` };
    if (!IMAGE_EXTENSIONS.has(mimeType))
      return { ok: false, reason: `${mimeType} is not shown` };
    // At most MAX_IMAGE_BYTES are read: a body that never ends is cut off.
    const { bytes, truncated } = await bytesAtMost(response, MAX_IMAGE_BYTES);
    if (truncated)
      return { ok: false, reason: `over ${MAX_IMAGE_BYTES} bytes, too large` };
    if (bytes.byteLength === 0) return { ok: false, reason: "empty" };
    return { ok: true, mimeType, bytes };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Fetches the new images in a change, all at once, and points its `<img>`
 * elements at their session files. `published` holds the images the session
 * has already, by id; it is not changed here. `failures`, when given, holds
 * the images that could not be loaded earlier, by id, with why: they are
 * not fetched again, and new failures are added to it.
 */
export async function prepareImages(
  ops: readonly UiOp[],
  published: ReadonlyMap<string, string>,
  fetcher: ImageFetcher = fetch,
  failures?: Map<string, string>,
  /** Fetches started already, by URL (`startImageFetches`). */
  started?: ReadonlyMap<string, Promise<Fetched>>,
): Promise<PreparedChange> {
  const parsed = ops.map((op) => {
    if (!("html" in op)) return { op, images: [] };
    const root = parse(op.html);
    const images = root
      .querySelectorAll("img")
      .filter((img) => /^https?:\/\//i.test(img.getAttribute("src") ?? ""));
    return { op, root, images };
  });

  // The images the session does not have, each fetched once.
  const wanted = new Map<string, string>();
  for (const { images } of parsed)
    for (const img of images) {
      const url = img.getAttribute("src") ?? "";
      const id = imageId(url);
      if (!published.has(id) && !failures?.has(id)) wanted.set(id, url);
    }
  const fetchStart = performance.now();
  const results = new Map<string, Fetched>(
    await Promise.all(
      [...wanted].map(
        async ([id, url], index): Promise<[string, Fetched]> => [
          id,
          index < MAX_IMAGES_PER_CHANGE
            ? await (started?.get(url) ?? fetchImage(url, fetcher))
            : { ok: false, reason: "too many images in one change" },
        ],
      ),
    ),
  );

  if (wanted.size > 0)
    timingLine(
      `${wanted.size} images fetched in ${seconds(performance.now() - fetchStart)}`,
    );

  const files: ImageFile[] = [];
  const paths = new Map(published);
  for (const [id, result] of results)
    if (result.ok) {
      const path = `${IMAGE_FOLDER}${id}.${IMAGE_EXTENSIONS.get(result.mimeType)}`;
      files.push({ id, path, mimeType: result.mimeType, bytes: result.bytes });
      paths.set(id, path);
    } else failures?.set(id, result.reason);
  for (const [id, reason] of failures ?? [])
    if (!results.has(id)) results.set(id, { ok: false, reason });

  const failed: string[] = [];
  const prepared = parsed.map(({ op, root, images }): UiOp => {
    if (!root || !("html" in op) || images.length === 0) return op;
    for (const img of images) {
      const url = img.getAttribute("src") ?? "";
      const path = paths.get(imageId(url));
      img.removeAttribute("srcset");
      img.setAttribute("data-src", url);
      if (path) img.setAttribute("src", sceneFileUrlPath(path));
      else {
        const result = results.get(imageId(url));
        img.removeAttribute("src");
        img.setAttribute("data-missing", "");
        failed.push(
          `${url} (${result?.ok === false ? result.reason : "failed"})`,
        );
      }
    }
    return { ...op, html: root.toString() };
  });
  return { ops: prepared, files, failed };
}

/** The web images in some markup: `<img src="https://…">`. */
function webImages(root: ReturnType<typeof parse>) {
  return root
    .querySelectorAll("img")
    .filter((img) => /^https?:\/\//i.test(img.getAttribute("src") ?? ""));
}

/**
 * Starts fetching the web images in markup that is still being written, so
 * they are ready when it is done. Each URL is fetched once; `started` holds
 * the fetches by URL, for `prepareImages`.
 */
export function startImageFetches(
  html: string,
  started: Map<string, Promise<Fetched>>,
  fetcher: ImageFetcher = fetch,
): void {
  for (const img of webImages(parse(html))) {
    const url = img.getAttribute("src") ?? "";
    if (started.size >= MAX_IMAGES_PER_CHANGE || started.has(url)) continue;
    started.set(url, fetchImage(url, fetcher));
  }
}

/**
 * Markup still being written, with its web images waiting: the canvas has
 * no network, so an `<img>` that names a web address would show as broken
 * until its file is published. Each one keeps its URL in `data-src` and
 * shows as a placeholder (`data-loading`) until the finished screen points
 * it at its file.
 */
export function withPendingImages(html: string): string {
  const root = parse(html);
  const images = webImages(root);
  if (images.length === 0) return html;
  for (const img of images) {
    img.setAttribute("data-src", img.getAttribute("src") ?? "");
    img.removeAttribute("src");
    img.removeAttribute("srcset");
    img.setAttribute("data-loading", "");
  }
  return root.toString();
}

/** Markup whose images point at their URLs again, as the model wrote
 * them, so they are fetched and published anew. Screens saved by an older
 * morphy carry `data-asset` in place of `src`; it goes too. */
export function withImageUrls(html: string): string {
  const root = parse(html);
  const images = root.querySelectorAll("img[data-src]");
  if (images.length === 0) return html;
  for (const img of images) {
    img.setAttribute("src", img.getAttribute("data-src") ?? "");
    img.removeAttribute("data-src");
    img.removeAttribute("data-asset");
    img.removeAttribute("data-missing");
  }
  return root.toString();
}

/** One image `find_images` found. */
type FoundImage = {
  url: string;
  alt: string;
  credit: string;
  width?: number;
  height?: number;
};

/** Searches Openverse for openly licensed photos. */
export async function findImages(
  query: string,
  count: number,
  fetcher: ImageFetcher = fetch,
): Promise<FoundImage[]> {
  const url = new URL("https://api.openverse.org/v1/images/");
  url.searchParams.set("q", query);
  url.searchParams.set("page_size", String(Math.min(Math.max(count, 1), 20)));
  url.searchParams.set("mature", "false");
  const response = await fetcher(url.toString(), {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!response.ok)
    throw new Error(`the image search answered HTTP ${response.status}`);
  const body = parseJsonText(await response.text());
  const results =
    isRecord(body) && Array.isArray(body.results) ? body.results : [];
  return results.flatMap((result) => {
    if (!isRecord(result)) return [];
    const thumbnail = readString(result.thumbnail) ?? readString(result.url);
    if (!thumbnail) return [];
    const title = readString(result.title) ?? query;
    const creator = readString(result.creator);
    const license = readString(result.license)?.toUpperCase();
    const version = readString(result.license_version);
    return [
      {
        url: thumbnail,
        alt: title,
        credit: [
          `"${title}"`,
          creator ? `by ${creator}` : "",
          license ? `(CC ${license}${version ? ` ${version}` : ""})` : "",
        ]
          .filter(Boolean)
          .join(" "),
        width: readNumber(result.width),
        height: readNumber(result.height),
      },
    ];
  });
}

/** The `find_images` tool. */
export function findImagesTool(fetcher: ImageFetcher = fetch): ToolDefinition {
  return defineTool({
    name: "find_images",
    label: "Find images",
    description:
      "Find real, openly licensed photos, for several subjects at once: one query per subject (each day, place or dish). Use a result's url in <img src>, and its credit in a small caption.",
    parameters: Type.Object({
      queries: Type.Array(
        Type.String({
          description: "What the photos should show, in a few words.",
        }),
        { minItems: 1, maxItems: 8 },
      ),
      count: Type.Optional(
        Type.Number({
          description: "How many for each query, 1 to 20. Default 4.",
        }),
      ),
    }),
    async execute(_id, params): Promise<AgentToolResult<undefined>> {
      const results = await Promise.all(
        params.queries.map(async (query) => ({
          query,
          found: await findImages(query, params.count ?? 4, fetcher),
        })),
      );
      const text = results
        .map(({ query, found }) => {
          const list =
            found.length > 0
              ? found
                  .map(
                    (image) =>
                      `- url: ${image.url}\n  alt: ${image.alt}\n  credit: ${image.credit}${
                        image.width && image.height
                          ? `\n  size: ${image.width}×${image.height}`
                          : ""
                      }`,
                  )
                  .join("\n")
              : "No photos found. Try other words, or draw it with inline SVG.";
          return `## ${query}\n${list}`;
        })
        .join("\n\n");
      return { content: [{ type: "text", text }], details: undefined };
    },
  });
}

/** The most images `page_images` returns. */
const PAGE_IMAGES = 24;
/** The most of a page `page_images` reads, in bytes. The rest is left out:
 * the images a page shares are in its head. */
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
/** The longest `srcset` `page_images` reads, in characters. A longer one is
 * left out, and the `<img>` element's `src` is used. */
const MAX_SRCSET_CHARS = 32 * 1024;
/** Image addresses that are almost never the subject of a page. */
const NOT_THE_SUBJECT =
  /logo|icon|sprite|avatar|badge|placeholder|pixel|tracking|\.svg(\?|$)/i;

/**
 * The images of a web page, its own first: the image it shares
 * (`og:image`, `twitter:image`), the images its product data names
 * (JSON-LD), then its large `<img>` elements. For a specific product,
 * place or person, these are the real thing, unlike a photo search.
 */
export async function pageImages(
  url: string,
  fetcher: ImageFetcher = fetch,
): Promise<FoundImage[]> {
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { accept: "text/html" },
  });
  if (!response.ok)
    throw new Error(`the page answered HTTP ${response.status}`);
  // The page up to MAX_PAGE_BYTES: its images can be anywhere in it.
  const html = await textAtMost(response, MAX_PAGE_BYTES);
  const page = parse(html);
  const base = response.url || url;
  const site = new URL(base).hostname.replace(/^www\./, "");
  const title =
    page.querySelector('meta[property="og:title"]')?.getAttribute("content") ??
    page.querySelector("title")?.textContent.trim() ??
    site;

  const found: { src: string; alt: string }[] = [];
  const add = (src: string | undefined, alt: string) => {
    if (src) found.push({ src, alt });
  };
  for (const selector of [
    'meta[property="og:image:secure_url"]',
    'meta[property="og:image"]',
    'meta[name="twitter:image"]',
  ])
    for (const meta of page.querySelectorAll(selector))
      add(meta.getAttribute("content"), title);
  for (const script of page.querySelectorAll(
    'script[type="application/ld+json"]',
  ))
    for (const src of jsonLdImages(parseJsonText(script.textContent)))
      add(src, title);
  for (const img of page.querySelectorAll("img")) {
    const width = Number(img.getAttribute("width") ?? 0);
    if (width > 0 && width < 300) continue;
    const srcset =
      img.getAttribute("srcset") ?? img.getAttribute("data-srcset");
    add(
      (srcset ? widestOf(srcset) : undefined) ??
        img.getAttribute("data-src") ??
        img.getAttribute("src"),
      img.getAttribute("alt") ?? title,
    );
  }

  const seen = new Set<string>();
  const images: FoundImage[] = [];
  for (const { src, alt } of found) {
    let absolute: string;
    try {
      absolute = new URL(src, base).toString();
    } catch {
      continue;
    }
    if (!/^https?:/i.test(absolute) || NOT_THE_SUBJECT.test(absolute)) continue;
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    images.push({
      url: absolute,
      alt: alt.trim() || title,
      credit: `Image: ${site}`,
    });
    if (images.length >= PAGE_IMAGES) break;
  }
  return images;
}

/**
 * The widest image of a `srcset`. Candidates are an address, then an
 * optional width (`800w`) or density (`2x`), separated by commas; an address
 * can hold commas itself (image CDNs put sizes in the path), so a comma
 * ends an address only at its end, and otherwise ends the descriptors
 * after it. This follows the HTML parse of `srcset` in one pass, so the
 * work is linear in the length of the attribute (a page sets it, so it can
 * be long and malformed). A `srcset` longer than `MAX_SRCSET_CHARS` is
 * left out.
 */
export function widestOf(srcset: string): string | undefined {
  if (srcset.length > MAX_SRCSET_CHARS) return undefined;
  let widest: { url: string; size: number } | undefined;
  let at = 0;
  while (at < srcset.length) {
    while (at < srcset.length && /[\s,]/.test(srcset.charAt(at))) at++;
    const start = at;
    while (at < srcset.length && !/\s/.test(srcset.charAt(at))) at++;
    let end = at;
    while (end > start && srcset.charAt(end - 1) === ",") end--;
    const url = srcset.slice(start, end);
    let descriptors = "";
    if (end === at) {
      // The descriptors run to the next comma outside parentheses.
      const from = at;
      let inParens = false;
      for (; at < srcset.length; at++) {
        const char = srcset.charAt(at);
        if (char === "(") inParens = true;
        else if (char === ")") inParens = false;
        else if (char === "," && !inParens) break;
      }
      descriptors = srcset.slice(from, at);
    }
    if (!url) continue;
    const size = candidateSize(descriptors);
    if (widest === undefined || size > widest.size) widest = { url, size };
  }
  return widest?.url;
}

/** The size of one `srcset` candidate from its descriptors: its width for
 * `800w`, a thousand times its density for `2x`, and 1 without either. */
function candidateSize(descriptors: string): number {
  for (const descriptor of descriptors.split(/\s+/)) {
    const match = /^(\d+(?:\.\d+)?)([wx])$/.exec(descriptor);
    if (match) return Number(match[1]) * (match[2] === "x" ? 1_000 : 1);
  }
  return 1;
}

/** The image addresses in a page's JSON-LD: `image` as a string, a list,
 * or objects with a `url`, at any depth. */
function jsonLdImages(data: JsonValue | undefined): string[] {
  if (Array.isArray(data)) return data.flatMap((item) => jsonLdImages(item));
  if (!isRecord(data)) return [];
  const own = data.image;
  const listed = Array.isArray(own) ? own : own === undefined ? [] : [own];
  const images = listed.flatMap((item) => {
    const address =
      readString(item) ?? (isRecord(item) ? readString(item.url) : undefined);
    return address ? [address] : [];
  });
  const nested = Object.entries(data)
    .filter(([key]) => key !== "image")
    .flatMap(([, value]) => jsonLdImages(value));
  return [...images, ...nested];
}

/** The `page_images` tool. */
export function pageImagesTool(fetcher: ImageFetcher = fetch): ToolDefinition {
  return defineTool({
    name: "page_images",
    label: "Page images",
    description:
      "The images of a web page: a product's official page, a place's own site, an article. For a specific product, place or person, use this (find the page with web_search) instead of find_images, which only has generic photos.",
    parameters: Type.Object({
      url: Type.String({ description: "The page's address." }),
    }),
    async execute(_id, params): Promise<AgentToolResult<undefined>> {
      const found = await pageImages(params.url, fetcher);
      const text =
        found.length > 0
          ? `${found
              .map(
                (image) =>
                  `- url: ${image.url}\n  alt: ${image.alt}\n  credit: ${image.credit}`,
              )
              .join(
                "\n",
              )}\nThe first is the image the page shares; use it for the main picture. Show a product with class="product", so the whole of it is seen, and credit the site.`
          : "No images found on that page. Try the maker's own product page.";
      return { content: [{ type: "text", text }], details: undefined };
    },
  });
}
