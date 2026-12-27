// What the request wire adds to the bare messages the projector counts, measured from the wire builder itself (never a copy of its rules), so the
// projector can budget the WHOLE request body. On the broker path every user message is a one-part text array (cache-marker.ts: about 28 chars each)
// and up to four breakpoints add `cache_control`; the body also carries the tools and framing. Measured on a real 120k chat: 124.0-124.1k of
// messages and 125.0-125.2k whole body for a projection the projector counted as 120k.
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { CACHE_CONTROL, MAX_CACHE_MARKERS } from "./cache-marker.ts";
import type { WireOverhead } from "./model-results.ts";

/** Slack for the fields a round may add to the body (`tool_choice`), which the probe does not carry. */
const BODY_SLACK = 24;
/** One marker as the wire writes it: the `cache_control` member and the comma that joins it. */
const MARKER_CHARS =
  JSON.stringify(CACHE_CONTROL).length + `,"cache_control":`.length;

export function wireOverhead(
  wireOf: (body: JsonObject) => JsonObject,
  tools: JsonObject[],
  maxTokens: number,
): WireOverhead {
  const size = (value: JsonValue | undefined) => JSON.stringify(value).length;
  const body = (messages: JsonObject[]) =>
    ({ messages, tools, max_tokens: maxTokens }) satisfies JsonObject;
  const system = { role: "system", content: "s" },
    user = { role: "user", content: "u" };
  const gap = (messages: JsonObject[]) =>
    size(wireOf(body(messages))) - size(body(messages));
  // Four user messages against three: the marked tail is in both, so the difference is one ordinary wrapped user message.
  const perUser = gap([system, user, user, user]) - gap([system, user, user]);
  // System and tail markers (with the system message's own form) beyond the per-user wrapper, plus the turn-start markers the probe has none of.
  const markers =
    gap([system, user]) > 0
      ? Math.max(0, gap([system, user]) - perUser) +
        (MAX_CACHE_MARKERS - 2) * MARKER_CHARS
      : 0;
  const framing = size(wireOf(body([]))) - 2; // the projector's own count starts at the two array brackets
  return {
    fixed: framing + markers + BODY_SLACK,
    perUser: Math.max(0, perUser),
  };
}
