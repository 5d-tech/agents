// The handoff: what one part of the onboarding passes the next, and what a
// part keeps between its own beats. Each part reads what it needs and adds
// what it learned or made. The real agent starts from an empty handoff; a
// test agent starts later in the arc from a sample (handoffs/sample.json).
//
// It's JSON, because the director records it in the conversation log, and a
// reopened chat reads it back from there.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import {
  type JsonObject,
  type JsonValue,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";

export type Handoff = {
  /** What they asked to be called, if they said (name.ts). */
  name?: string;
  /** The place they picked on the globe. */
  place?: string;
  /** The beatmaker's session (onboarding/beat/part.ts): JSON, read by beat/. */
  beat?: JsonObject;
  /** How many times they typed while the welcome played and no beat was
   * waiting for words (aside.ts). */
  asides?: number;
  /** What they typed then, oldest first: the model answers it after the
   * welcome. */
  typed?: string[];
};

export const EMPTY_HANDOFF: Handoff = {};

/** A handoff from JSON (the log, or a sample file); anything missing or
 * malformed is left out. */
export function readHandoff(value: JsonValue | undefined): Handoff {
  if (!isRecord(value)) return structuredClone(EMPTY_HANDOFF);
  const text = (v: JsonValue | undefined) => readString(v)?.trim() || undefined;
  const name = text(value.name);
  const place = text(value.place);
  const handoff: Handoff = {};
  if (name) handoff.name = name;
  if (place) handoff.place = place;
  if (isRecord(value.beat)) handoff.beat = value.beat;
  const asides = readNumber(value.asides);
  if (asides !== undefined && Number.isInteger(asides) && asides > 0)
    handoff.asides = asides;
  if (Array.isArray(value.typed)) {
    const typed = value.typed.flatMap((v) => text(v) ?? []);
    if (typed.length) handoff.typed = typed;
  }
  return handoff;
}

/** The handoff as JSON for the log: unset fields left out. */
export function handoffJson(h: Handoff): JsonObject {
  return parseJsonObjectText(JSON.stringify(h)) ?? {};
}
