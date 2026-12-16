// JavaScript libraries for canvas scripts. A script asks for one with
// `await morphy.use("three")`. The canvas has no network and is not built
// with them, so morphy sends a library's source the first time a change
// uses it, as `library` events cut to fit the event limit, before the change
// itself. The canvas runs it as an inline script.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import type { AgentEvent } from "@portal-protocol/core/v1";
import type { UiOp } from "./ui-ops.ts";

/** The custom event name the canvas reads library chunks from. */
export const LIBRARY_EVENT = "library";

/** Characters a chunk starts from. */
const CHUNK_CHARS = 45_000;
/** The most a chunk's source may take once JSON-escaped and UTF-8 encoded:
 * with its other fields, the event stays under the 64 KiB custom limit. */
const CHUNK_MAX_BYTES = 56_000;

/** Library sources by name, from dist/libraries. */
export type Libraries = ReadonlyMap<string, string>;

/** One chunk of one library's source. */
export type LibraryChunk = {
  name: string;
  index: number;
  count: number;
  data: string;
};

const USE = /morphy\.use\(\s*["'`]([\w-]+)["'`]\s*\)/g;

/** The libraries the markup of these operations asks for. */
export function librariesUsed(ops: readonly UiOp[]): string[] {
  const names = new Set<string>();
  for (const op of ops) {
    if (!("html" in op)) continue;
    for (const match of op.html.matchAll(USE))
      if (match[1]) names.add(match[1]);
  }
  return [...names];
}

/** The libraries a session has sent already, from its log. */
export function sentLibraries(
  history: readonly AgentEvent[],
  sceneId: string | undefined,
): Set<string> {
  const sent = new Set<string>();
  for (const event of history) {
    const payload = event.payload;
    if (
      payload.type !== "custom" ||
      payload.sceneId !== sceneId ||
      payload.name !== LIBRARY_EVENT ||
      !isRecord(payload.data)
    )
      continue;
    const name = readString(payload.data.name);
    const index = readNumber(payload.data.index);
    const count = readNumber(payload.data.count);
    if (name && index !== undefined && index === (count ?? 0) - 1)
      sent.add(name);
  }
  return sent;
}

/** The bytes a piece of source takes in an event: JSON-escaped, UTF-8. */
function encodedBytes(piece: string): number {
  return new TextEncoder().encode(JSON.stringify(piece)).length;
}

/** Cuts one library's source into chunks that each fit in one event, by
 * their encoded size: quotes, backslashes and non-ASCII text grow when
 * escaped. */
export function libraryChunks(name: string, source: string): LibraryChunk[] {
  const pieces: string[] = [];
  for (let start = 0; start < source.length || pieces.length === 0; ) {
    let length = Math.min(CHUNK_CHARS, source.length - start);
    while (
      length > 1 &&
      encodedBytes(source.slice(start, start + length)) > CHUNK_MAX_BYTES
    )
      length = Math.floor(length / 2);
    // Never split a surrogate pair: half of one cannot be encoded.
    const last = source.charCodeAt(start + length - 1);
    if (length > 1 && last >= 0xd800 && last <= 0xdbff) length -= 1;
    pieces.push(source.slice(start, start + length));
    start += length;
  }
  return pieces.map((data, index) => ({
    name,
    index,
    count: pieces.length,
    data,
  }));
}
