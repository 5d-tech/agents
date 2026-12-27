// Prompt-cache markers for work-model requests routed through the Agency broker.
//
// Without any marker the provider caches the whole request prefix automatically, so a projector pass that changes message index 1
// rewrites the entire prompt, tools and system included. With a marker on the system message the provider reads tools + system
// (~9k tokens) and writes only what changed. But any marker switches the automatic tail caching off, so the tail needs its own
// marker: a system marker alone made every ordinary round about twelve times dearer (probe arm B1).
//
// Moving the tail marker must not change how a message is rendered. The broker merges runs of consecutive user messages into one turn, and a
// string joins differently from a one-part array: when the tail sat on a user message (marked -> array) and the next request sent the same
// message as a plain string, the provider saw a different prefix and read only tools + system (measured: 5 of 5 user tails; live probe
// $0.086: 9,065 cached against 13,987 once every user message is a stable array). So on the broker path every user message with text is
// sent as a one-part text array, marked or not; the marker only adds cache_control.
//
// Turn-start anchors. A turn's own rounds are native tool calls and results, while every later turn sees the same turn as ended history (text
// messages), so the tail entry of a finished turn is never reused: the first request of the next turn reads only tools + system and
// writes the whole earlier history again (measured: 9 of 9 breaks read 9,053 tokens). What IS identical across the two requests is the
// history up to the finished turn's own prompt. The first message of the current turn and of the turn before it carry TURN_START
// (history.ts); each request marks them too (the provider allows four breakpoints: system, previous start, current start, tail). The
// current start writes the entry the next turn's first request reads through its "previous start" marker.
//
// This only builds the wire body. The projector, the history and the stored messages are never touched.

import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import type { ModelAccess } from "../vendor/axe-kit/model.ts";
import { isObjectValue, isString } from "./runtime-value.ts";

export const CACHE_CONTROL = { type: "ephemeral" } as const;
/** Set (true) on the first message of the current turn and of the turn before it. A symbol: it survives the projector's object spreads and never reaches the wire. */
export const TURN_START = Symbol("q.turnStart");
/** The provider accepts at most four breakpoints per request. */
export const MAX_CACHE_MARKERS = 4;

type Message = JsonObject & { [TURN_START]?: true };

const isObject = (value: JsonValue | undefined): value is Message =>
  isObjectValue(value) && value !== null && !Array.isArray(value);

function countMarkers(body: JsonObject): number {
  let count = 0;
  for (const message of Array.isArray(body.messages) ? body.messages : []) {
    if (isObject(message) && Array.isArray(message.content))
      for (const part of message.content)
        if (isObject(part) && part.cache_control !== undefined) count++;
  }
  return count;
}

/**
 * A user message, or a system message after the first, with plain string content as a one-part text array (same text, same cache key
 * whether marked or not). A system note after a user message (the round-14 note after steering) may be merged into the user turn by the
 * broker, so it gets the same stable form; messages[0] keeps its own handling.
 */
function stableForm(message: JsonValue, index: number): JsonValue {
  if (
    !isObject(message) ||
    (message.role !== "user" && !(message.role === "system" && index > 0)) ||
    !isString(message.content) ||
    message.content === ""
  )
    return message;
  return { ...message, content: [{ type: "text", text: message.content }] };
}

/** A copy of `message` whose last text part carries the marker, or undefined when it has no text to mark. */
function marked(message: Message): Message | undefined {
  const { content } = message;
  if (isString(content))
    return content === ""
      ? undefined
      : {
          ...message,
          content: [
            { type: "text", text: content, cache_control: CACHE_CONTROL },
          ],
        };
  if (!Array.isArray(content)) return undefined; // null (an assistant message that only calls tools) or a shape we do not know
  for (let i = content.length - 1; i >= 0; i--) {
    const part = content[i];
    if (
      isObject(part) &&
      part.type === "text" &&
      isString(part.text) &&
      part.text !== ""
    ) {
      if (part.cache_control !== undefined) return message; // already marked
      return {
        ...message,
        content: content.map((p, j) =>
          j === i ? { ...part, cache_control: CACHE_CONTROL } : p,
        ),
      };
    }
  }
  return undefined;
}

/**
 * Wire body with a cache marker on the system message (messages[0], when it is a system message) and on the last message that
 * has text to mark. Messages with no text part (an assistant message that only carries tool calls, an array of images) cannot carry
 * one, so the marker goes on the nearest earlier message that can: the cached prefix is then slightly shorter, never missing.
 * Direct providers get the body unchanged. Returns a new body; the input is not mutated.
 */
export function withCacheMarkers(
  body: JsonObject,
  access: Pick<ModelAccess, "via">,
): JsonObject {
  if (
    access.via !== "broker" ||
    !Array.isArray(body.messages) ||
    body.messages.length === 0
  )
    return body;
  const messages = body.messages.map(stableForm);
  let budget = MAX_CACHE_MARKERS - countMarkers(body);
  let first = 0;
  if (budget > 0 && isObject(messages[0]) && messages[0].role === "system") {
    const next = marked(messages[0]);
    if (next && next !== messages[0]) {
      messages[0] = next;
      budget--;
    }
    first = 1;
  }
  if (budget > 0) {
    for (let i = messages.length - 1; i >= first; i--) {
      const message = messages[i];
      if (!isObject(message)) continue;
      const next = marked(message);
      // An already-marked tail was counted in `budget` by countMarkers: it costs nothing more.
      if (next) {
        if (next !== message) budget--;
        messages[i] = next;
        break;
      }
    }
  }
  // Turn starts, oldest first, while breakpoints remain (system + tail + two starts = four). A start that is also the tail is already marked.
  for (let i = first; i < messages.length && budget > 0; i++) {
    const message = messages[i];
    if (!isObject(message) || message[TURN_START] !== true) continue;
    const next = marked(message);
    if (next && next !== message) {
      messages[i] = next;
      budget--;
    }
  }
  return { ...body, messages };
}
