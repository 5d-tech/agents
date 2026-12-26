// Decodes wire values that fixture servers capture and tests inspect.
import {
  type AgentEvent,
  type JsonObject,
  parseAgentEvent,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import type { WorkingBrief } from "../src/turn-memory.ts";

const JsonRecord = z.record(z.string(), z.json());
const JsonRecords = z.array(JsonRecord);
const JsonText = z.string();
const JsonNumber = z.number();
const JsonTexts = z.array(JsonText);

function matches<T, V>(value: T, schema: z.ZodType<V>): value is T & V {
  return schema.safeParse(value).success;
}

/** Validate the record while keeping the captured object's identity. */
export function readJsonRecord<T>(value: T): JsonObject {
  if (!matches(value, JsonRecord)) throw Error("Expected a JSON object");
  return value;
}

/** Validate the records while keeping their order and identities. */
export function readJsonRecords<T>(value: T): JsonObject[] {
  if (!matches(value, JsonRecords))
    throw Error("Expected a list of JSON objects");
  return value;
}

export function readJsonText<T>(value: T): string {
  return JsonText.parse(value);
}

export function readJsonNumber<T>(value: T): number {
  return JsonNumber.parse(value);
}

export function readJsonTexts<T>(value: T): string[] {
  if (!matches(value, JsonTexts))
    throw Error("Expected a list of JSON strings");
  return value;
}

/** JSON-serializable fixture results may have optional fields before crossing the wire. */
export type FixtureValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly FixtureValue[]
  | { [field: string]: FixtureValue };

/** Check a fixture wire contract without replacing the received object. */
export function readWire<T, V>(value: T, schema: z.ZodType<V>): V {
  if (!matches(value, schema))
    throw Error("Fixture value failed its wire contract");
  return value;
}

/** Decode an event from the persisted Portal log. */
export function readAgentEvent<T>(value: T): AgentEvent {
  const event = parseAgentEvent(z.json().parse(value));
  if (!event) throw Error("Expected a persisted Portal event");
  return event;
}

/** Decode events in their recorded order. */
export function readAgentEvents<T>(value: T): AgentEvent[] {
  return z.array(z.json()).parse(value).map(readAgentEvent);
}

const WorkingBriefFields = JsonRecord.and(
  z.looseObject({
    objective: JsonText,
    constraints: JsonTexts,
    decisions: JsonTexts,
    openIssues: JsonTexts,
    nextActions: JsonTexts,
    evidence: z.array(
      JsonRecord.and(
        z.looseObject({
          field: JsonText,
          index: JsonNumber,
          refs: JsonTexts,
          status: z.enum(["current", "superseded", "uncertain"]),
        }),
      ),
    ),
    archives: z.array(
      JsonRecord.and(
        z.looseObject({
          id: JsonText,
          label: JsonText,
          terms: JsonTexts,
        }),
      ),
    ),
  }),
);

/** Read stored brief fields without applying the production token or evidence limits. */
export function readWorkingBrief<T>(value: T): WorkingBrief {
  return readWire(value, WorkingBriefFields);
}

/** Read an optional wire object without changing the absence of the field. */
export function readOptionalJsonRecord<T>(value: T): JsonObject | undefined {
  return value === null || value === undefined
    ? undefined
    : readJsonRecord(value);
}

/** Check that a fixture emitted an array before inspecting its elements. */
export function readWireArray<T>(value: T): unknown[] {
  if (!Array.isArray(value)) throw Error("Expected a fixture array");
  return value;
}

export function readOptionalWorkingBrief<T>(
  value: T,
): WorkingBrief | undefined {
  return value === undefined ? undefined : readWorkingBrief(value);
}
