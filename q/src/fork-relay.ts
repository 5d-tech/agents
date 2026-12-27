// Scene relay for nested fork tests (step 3). Sends the fork's page and events to Q's scene as durable custom events, live as they arrive.
// Agency caps `custom` data at 64 KiB per event, so everything here is chunked or clipped well under it. This data goes only to the scene:
// it is never part of a tool result, the model's context or a local record.

import {
  type AgentEvent,
  isJsonObject,
  type JsonObject,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";
import { isObjectValue, isString } from "./runtime-value.ts";

type SetScene = Extract<AgentEvent["payload"], { type: "setScene" }>;
interface ScenePage {
  html?: string;
  fileAccess?: string[];
  notShown?: string;
}

/**
 * The page a fork's `setScene` shows, as one HTML document: its `html`, or the entry of a page sent as files (`entry`, `files`, `fileAccess`; Studio
 * Session sends one) when the entry is inline text and the only file. Anything else is not shown, and `notShown` says why (no fork needs it yet).
 */
export function scenePage(payload: JsonObject): ScenePage {
  if (isString(payload.html)) return { html: payload.html };
  const files = payload.files;
  if (!isString(payload.entry) || !isJsonObject(files)) return {};
  const count = Object.keys(files).length;
  if (count > 1)
    return {
      notShown: `The fork's page has ${count} files; the test window shows only a one-file page.`,
    };
  const entry = files[payload.entry];
  if (!entry)
    return { notShown: "The fork's page names an entry file it did not send." };
  if (!isJsonObject(entry) || !isString(entry.text))
    return {
      notShown:
        "The fork's page is a saved file; the test window shows only a page sent as text.",
    };
  const access = Array.isArray(payload.fileAccess)
    ? payload.fileAccess.filter((x): x is string => isString(x)).slice(0, 16)
    : [];
  const record = { html: entry.text };
  if (access.length) return { ...record, fileAccess: access };
  return record;
}
/** A `setScene` payload kept without its page (over the memory budget): no `html`, and a page sent as files keeps only its files' sizes. */
export function withoutPage(payload: JsonObject): JsonObject {
  const { html: _html, ...rest } = withoutPageText(payload, undefined);
  return rest;
}
/** A `setScene` payload with its page text replaced by a note (the page itself travels as `q.forkScene` chunks or in `scenes`). */
export function withoutPageText(
  payload: SetScene,
  note: string | undefined,
): SetScene;
export function withoutPageText(
  payload: JsonObject,
  note: string | undefined,
): JsonObject;
export function withoutPageText(
  payload: SetScene | JsonObject,
  note: string | undefined,
) {
  if (isString(payload.html))
    return note ? { ...payload, html: note } : payload;
  const files = payload.files;
  if (!files || !isObjectValue(files) || Array.isArray(files)) return payload;
  return {
    ...payload,
    files: Object.fromEntries(
      Object.entries(files).map(([path, value]) => [
        path,
        value && isObjectValue(value) && "text" in value && isString(value.text)
          ? { text: `[${Buffer.byteLength(value.text)} bytes]` }
          : value,
      ]),
    ),
  };
}

/** Scene HTML is cut into pieces whose JSON form stays under this many bytes (the Agency limit is 65,536 for the whole event). */
export const MAX_SCENE_CHUNK_BYTES = 32 * 1024;
/** An event whose relayed form would pass this is clipped and marked, never dropped silently. */
export const MAX_EVENT_BYTES = 48 * 1024;
/** More than this many events per test are counted as omitted in the final summary instead of being sent. */
export const MAX_RELAY_EVENTS = 1500;
/** Total serialized event characters per test; mirrors `LIMITS.maxEventChars` in scene/fork-test-state.js, which counts events past it as omitted. Keep the two equal. */
export const MAX_RELAY_EVENT_CHARS = 1_500_000;
/** A scene page larger than this is not relayed; the summary says so. */
export const MAX_SCENE_BYTES = 2 * 1024 * 1024;
/** The scene accepts at most this many chunks per page (scene/fork-test-state.js `LIMITS.maxChunks`, checked by a test). A page that needs more, such as one full of control characters, is not relayed. */
export const MAX_SCENE_CHUNKS = 128;

const jsonBytes = (value: string) => Buffer.byteLength(JSON.stringify(value));

/** Split text into chunks whose JSON-escaped size is at most `maxBytes`, never splitting a surrogate pair. */
export function sceneChunks(
  text: string,
  maxBytes = MAX_SCENE_CHUNK_BYTES,
): string[] {
  const out: string[] = [];
  let at = 0;
  while (at < text.length) {
    let end = Math.min(text.length, at + 32_768);
    for (;;) {
      const last = text.charCodeAt(end - 1);
      if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
      if (end - at <= 1 || jsonBytes(text.slice(at, end)) <= maxBytes) break;
      end = at + Math.floor((end - at) / 2);
    }
    out.push(text.slice(at, end));
    at = end;
  }
  return out.length ? out : [""];
}

/** At most `max` characters of `text`, without NUL characters and never ending inside a surrogate pair. */
export function safePreview(text: string, max: number): string {
  const clean = text.replace(/\0/g, "");
  let end = Math.min(clean.length, max);
  const last = clean.charCodeAt(end - 1);
  if (end < clean.length && last >= 0xd800 && last <= 0xdbff) end--;
  return clean.slice(0, end);
}

/** Which field names the nested run in relayed data: `testId` for fork tests, `sessionId` for live test sessions (same chunk and event format otherwise). */
export type RelayIdKey = "testId" | "sessionId";

interface RelayEvent {
  sequence?: number;
  payload?: AgentEvent["payload"] | JsonObject;
}
interface RelayedEvent {
  data: JsonObject;
  clipped: boolean;
}

/** The `q.forkEvent` payload for one fork event, clipped and marked when it would exceed the limit. */
export function eventData(
  testId: string,
  seq: number,
  event: RelayEvent,
  idKey: RelayIdKey = "testId",
): RelayedEvent {
  const serialized = JSON.stringify({ [idKey]: testId, seq, event });
  if (Buffer.byteLength(serialized) <= MAX_EVENT_BYTES) {
    const data = parseJsonObjectText(serialized);
    if (data) return { data, clipped: false };
  }
  const text = JSON.stringify(event);
  return {
    clipped: true,
    data: {
      [idKey]: testId,
      seq,
      clipped: true,
      event: {
        sequence: event.sequence ?? null,
        payload: {
          type: "clipped",
          originalType: String(event.payload?.type ?? "unknown"),
          originalBytes: Buffer.byteLength(text),
          preview: safePreview(text, 1500),
        },
      },
    } satisfies JsonObject,
  };
}

export interface RelayStats {
  events: number;
  omittedEvents: number;
  clippedEvents: number;
  sceneBytes: number;
  sceneChunks: number;
  sceneOmitted: boolean;
  failedSends: number;
}

/** Relays one nested test to the scene. `send` is `ctx.custom` bound to Q's scene; failures are counted, never thrown into the test. */
export class ForkRelay {
  readonly stats: RelayStats = {
    events: 0,
    omittedEvents: 0,
    clippedEvents: 0,
    sceneBytes: 0,
    sceneChunks: 0,
    sceneOmitted: false,
    failedSends: 0,
  };
  private seq = 0;
  private eventChars = 0;
  private sceneSent = false;
  constructor(
    private readonly send: (name: string, data: JsonObject) => void,
    readonly testId: string,
    readonly reviewId?: string,
    private readonly idKey: RelayIdKey = "testId",
  ) {}
  /** True when the send succeeded. */
  private emit(name: string, data: JsonObject): boolean {
    try {
      this.send(name, data);
      return true;
    } catch {
      this.stats.failedSends++;
      return false;
    }
  }
  /** The test's status for the scene's panel: `running` at the start, the compact result at the end. */
  status(test: JsonObject) {
    this.emit(
      "q.forkTest",
      (() => {
        const record = { testId: this.testId };
        let withReviewId: { reviewId: string } | undefined;
        if (this.reviewId) withReviewId = { reviewId: this.reviewId };
        return {
          ...record,
          ...withReviewId,
          test: { ...test, testId: this.testId },
          relay: { ...this.stats },
        };
      })() satisfies JsonObject,
    );
  }
  /** A live session's state for the scene's window (`q.forkSession`). The id is always the relay's own. */
  sessionStatus(view: JsonObject) {
    this.emit("q.forkSession", {
      ...view,
      sessionId: this.testId,
    } satisfies JsonObject);
  }
  /** `fileAccess`: the folders of session files the page reads (a page sent as files), sent with the first chunk so the window can serve them. */
  scene(sceneId: string, html: string | undefined, fileAccess?: string[]) {
    if (this.sceneSent || html === undefined) return;
    this.sceneSent = true;
    const bytes = Buffer.byteLength(html);
    this.stats.sceneBytes = bytes;
    if (bytes > MAX_SCENE_BYTES) {
      this.stats.sceneOmitted = true;
      return;
    }
    const parts = sceneChunks(html);
    if (parts.length > MAX_SCENE_CHUNKS) {
      this.stats.sceneOmitted = true;
      return;
    }
    this.stats.sceneChunks = parts.length;
    parts.forEach((text, index) => {
      this.emit(
        "q.forkScene",
        (() => {
          const record = {
            [this.idKey]: this.testId,
            sceneId,
            index,
            count: parts.length,
            text,
          };
          if (index === 0 && fileAccess?.length)
            return { ...record, fileAccess };
          return record;
        })(),
      );
    });
  }
  /** Relay durable events for nested scenes so the same events can be replayed. */
  event(event: RelayEvent) {
    if (event.sequence === undefined) return;
    const payload = event.payload;
    let shown = event;
    if (
      payload?.type === "setScene" &&
      isJsonObject(payload) &&
      isString(payload.html)
    ) {
      const projection: JsonObject = { ...payload };
      projection.html = `[${Buffer.byteLength(payload.html)} bytes, sent as q.forkScene]`;
      shown = { ...event, payload: projection };
    }
    if (this.seq >= MAX_RELAY_EVENTS) {
      this.stats.omittedEvents++;
      return;
    }
    const { data, clipped } = eventData(
      this.testId,
      this.seq,
      shown,
      this.idKey,
    );
    const size = JSON.stringify(data.event).length;
    if (this.eventChars + size > MAX_RELAY_EVENT_CHARS) {
      this.stats.omittedEvents++;
      return;
    }
    // The scene needs contiguous seqs, so a failed send must not use one up.
    if (!this.emit("q.forkEvent", data)) return;
    this.seq++;
    this.eventChars += size;
    this.stats.events++;
    if (clipped) this.stats.clippedEvents++;
  }
}

// ---- scene bundles -------------------------------------------------------------------------------------------------------------
// A scene sent as files (`entry` + `files`) loads its other files by relative URL, which Agency serves beside the entry document.
// The nested frame is one srcdoc document whose policy loads only inline code, so a bundle is folded into one document here: classic
// scripts and stylesheets become inline, images, fonts and media become `data:` URLs, and CSS `url()`/`@import` and static module
// imports are rewritten the same way. A module's imports become `data:text/javascript` URLs, which the frame policy allows for scripts.

/** Reads one of the fork's session files (a bundle file sent as a `files:` reference). */
export type SessionFileReader = (
  path: string,
  sha256: string | undefined,
) => Uint8Array | undefined;

const BUNDLE_MIME: Record<string, string> = {
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
  json: "application/json",
  wasm: "application/wasm",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  mp4: "video/mp4",
  webm: "video/webm",
};
const mimeOf = (path: string) =>
  BUNDLE_MIME[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ??
  "application/octet-stream";
const isModulePath = (path: string) => /\.m?js$/i.test(path);

/** A bundle path named by `ref` relative to the folder of `from`, or undefined when `ref` is not a relative reference into the bundle. */
function bundlePath(from: string, ref: string): string | undefined {
  const clean = ref.trim().split(/[?#]/)[0] ?? "";
  if (
    !clean ||
    /^[a-z][a-z0-9+.-]*:/i.test(clean) ||
    clean.startsWith("//") ||
    clean.startsWith("/")
  )
    return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    return undefined;
  }
  const parts = from.split("/").slice(0, -1);
  for (const seg of decoded.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return undefined;
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return parts.join("/");
}

const escapeScript = (js: string) => js.replace(/<\/(script)/gi, "<\\/$1");
const escapeStyle = (css: string) => css.replace(/<\/(style)/gi, "<\\/$1");
const escapeAttr = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** True when a `setScene` payload is a bundle of more than the one inline entry document `scenePage` already shows. */
export function isSceneBundle(payload: JsonObject): boolean {
  if (isString(payload.html) || !isString(payload.entry)) return false;
  const files = payload.files as Record<string, unknown> | undefined;
  if (!files || typeof files !== "object") return false;
  const entry = files[payload.entry as string] as
    | { text?: unknown }
    | undefined;
  return (
    Object.keys(files).length > 1 ||
    (entry !== undefined && !isString(entry.text))
  );
}

/**
 * Fold a scene bundle into one HTML document. `read` supplies files sent as `files:` references.
 * Returns `notShown` with the reason when the bundle cannot be folded (a missing file, a module loaded by a classic script tag).
 */
export function foldSceneBundle(
  payload: JsonObject,
  read: SessionFileReader,
): { html?: string; fileAccess?: string[]; notShown?: string } {
  const entry = String(payload.entry ?? "");
  const files = (payload.files ?? {}) as Record<
    string,
    { text?: unknown; file?: unknown }
  >;
  const problems: string[] = [];
  const cache = new Map<string, Uint8Array | undefined>();
  const bytesOf = (path: string): Uint8Array | undefined => {
    if (cache.has(path)) return cache.get(path);
    const f = Object.hasOwn(files, path) ? files[path] : undefined;
    let bytes: Uint8Array | undefined;
    if (f && typeof f.text === "string")
      bytes = new TextEncoder().encode(f.text);
    else if (f && typeof f.file === "string" && f.file.startsWith("files:")) {
      const rest = f.file.slice(6),
        q = rest.indexOf("?");
      let p: string | undefined;
      try {
        p = decodeURIComponent(q < 0 ? rest : rest.slice(0, q));
      } catch {
        p = undefined;
      }
      const sha =
        q >= 0 && /^sha256=[0-9a-f]{64}$/.test(rest.slice(q + 1))
          ? rest.slice(q + 8)
          : undefined;
      if (p !== undefined) bytes = read(p, sha);
    }
    cache.set(path, bytes);
    return bytes;
  };
  const textOf = (path: string) => {
    const b = bytesOf(path);
    return b === undefined ? undefined : new TextDecoder().decode(b);
  };
  const dataUrl = (path: string, mime = mimeOf(path)) => {
    const b = bytesOf(path);
    return b === undefined
      ? undefined
      : `data:${mime};base64,${Buffer.from(b).toString("base64")}`;
  };

  // CSS: url(...) and @import of bundle files become data: URLs (stylesheets recursively).
  const foldCss = (css: string, from: string, depth: number): string =>
    css
      .replace(
        /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?([^;]*);/gi,
        (m, _q, ref: string) => {
          const p = bundlePath(from, ref);
          if (p === undefined || depth > 8) return m;
          const text = textOf(p);
          if (text === undefined) {
            problems.push(p);
            return m;
          }
          return `${foldCss(text, p, depth + 1)}\n`;
        },
      )
      .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (m, _q, ref: string) => {
        const p = bundlePath(from, ref);
        if (p === undefined) return m;
        const url = dataUrl(p);
        if (url === undefined) {
          problems.push(p);
          return m;
        }
        return `url("${url}")`;
      });

  // Modules: static and dynamic imports of bundle files become data: URLs of the folded module.
  const modules = new Map<string, string>();
  const foldModule = (path: string, stack: string[]): string | undefined => {
    const done = modules.get(path);
    if (done !== undefined) return done;
    const src = textOf(path);
    if (src === undefined) return undefined;
    if (stack.includes(path)) return src; // a cycle: left as written
    const rewrite = (m: string, pre: string, q: string, ref: string) => {
      const p = bundlePath(path, ref);
      if (p === undefined) return m;
      const folded = isModulePath(p)
        ? foldModule(p, [...stack, path])
        : undefined;
      const url =
        folded !== undefined
          ? `data:text/javascript;base64,${Buffer.from(folded).toString("base64")}`
          : !isModulePath(p)
            ? dataUrl(p)
            : undefined;
      if (url === undefined) {
        problems.push(p);
        return m;
      }
      return `${pre}${q}${url}${q}`;
    };
    const out = src
      .replace(
        /(\b(?:import|export)\s*(?:[^;"']*?\bfrom\s*)?)(["'])([^"'\n]+)\2/g,
        rewrite,
      )
      .replace(/(\bimport\s*\(\s*)(["'])([^"'\n]+)\2/g, rewrite);
    modules.set(path, out);
    return out;
  };

  const entryHtml = textOf(entry);
  if (entryHtml === undefined)
    return {
      notShown:
        "The fork's page names an entry file it did not send, or sent as a file that could not be read.",
    };

  const attr = (tag: string, name: string): string | undefined => {
    const m = new RegExp(
      `\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s"'>]+)`,
      "i",
    ).exec(tag);
    if (!m) return undefined;
    const v = m[1] ?? "";
    return /^["']/.test(v) ? v.slice(1, -1) : v;
  };
  let html = entryHtml.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
    (m, attrs: string, body: string) => {
      const src = attr(`<script ${attrs}>`, "src");
      const type = (attr(`<script ${attrs}>`, "type") ?? "").toLowerCase();
      const module = type === "module";
      if (src === undefined) {
        if (!module) return m;
        // An inline module may import bundle files.
        const folded = body
          .replace(
            /(\b(?:import|export)\s*(?:[^;"']*?\bfrom\s*)?)(["'])([^"'\n]+)\2/g,
            (mm, pre, q, ref) => modRef(entry, mm, pre, q, ref),
          )
          .replace(/(\bimport\s*\(\s*)(["'])([^"'\n]+)\2/g, (mm, pre, q, ref) =>
            modRef(entry, mm, pre, q, ref),
          );
        return `<script${attrs}>${escapeScript(folded)}</script>`;
      }
      const p = bundlePath(entry, src);
      if (p === undefined) return m;
      const text = module ? foldModule(p, []) : textOf(p);
      if (text === undefined) {
        problems.push(p);
        return m;
      }
      const kept = attrs.replace(
        /\ssrc\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/i,
        "",
      );
      return `<script${kept}>${escapeScript(text)}</script>`;
    },
  );
  function modRef(
    from: string,
    m: string,
    pre: string,
    q: string,
    ref: string,
  ) {
    const p = bundlePath(from, ref);
    if (p === undefined) return m;
    const folded = isModulePath(p) ? foldModule(p, []) : undefined;
    const url =
      folded !== undefined
        ? `data:text/javascript;base64,${Buffer.from(folded).toString("base64")}`
        : !isModulePath(p)
          ? dataUrl(p)
          : undefined;
    if (url === undefined) {
      problems.push(p);
      return m;
    }
    return `${pre}${q}${url}${q}`;
  }
  // Stylesheets.
  html = html.replace(/<link\b[^>]*>/gi, (m) => {
    const rel = (attr(m, "rel") ?? "").toLowerCase().split(/\s+/);
    const href = attr(m, "href");
    if (href === undefined) return m;
    const p = bundlePath(entry, href);
    if (p === undefined) return m;
    if (rel.includes("stylesheet")) {
      const css = textOf(p);
      if (css === undefined) {
        problems.push(p);
        return m;
      }
      return `<style>${escapeStyle(foldCss(css, p, 0))}</style>`;
    }
    if (rel.includes("icon")) {
      const url = dataUrl(p);
      return url === undefined ? m : m.replace(href, url);
    }
    return m;
  });
  // Inline styles.
  html = html.replace(
    /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi,
    (_m, attrs: string, css: string) =>
      `<style${attrs}>${escapeStyle(foldCss(css, entry, 0))}</style>`,
  );
  // Media and images.
  html = html.replace(
    /<(img|audio|video|source|track|input)\b[^>]*>/gi,
    (m) => {
      let out = m;
      for (const name of ["src", "poster"]) {
        const v = attr(m, name);
        if (v === undefined) continue;
        const p = bundlePath(entry, v);
        if (p === undefined) continue;
        const url = dataUrl(p);
        if (url === undefined) {
          problems.push(p);
          continue;
        }
        out = out.replace(v, escapeAttr(url));
      }
      return out;
    },
  );
  const access = Array.isArray(payload.fileAccess)
    ? payload.fileAccess.filter((x): x is string => isString(x)).slice(0, 16)
    : [];
  if (problems.length)
    return {
      notShown: `The fork's page is a bundle whose file ${[...new Set(problems)].slice(0, 3).join(", ")} could not be read, so the test window cannot show it.`,
    };
  return { html, ...(access.length ? { fileAccess: access } : {}) };
}
