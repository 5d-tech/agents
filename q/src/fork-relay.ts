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
