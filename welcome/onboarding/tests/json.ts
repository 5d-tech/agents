// Reading what the agent sends, in the tests: typed values turned into the
// JSON that goes over the wire, and readers that fail the test when a value
// is missing or is not what it should be (rather than asserting a type and
// reading on).

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";

/** `value` as the JSON a client or the scene receives: written as text and
 * read back, so it is exactly what `JSON.stringify` sends. */
export function toJson<T>(value: T): JsonValue {
  const json: JsonValue = JSON.parse(JSON.stringify(value));
  return json;
}

/** Like `toJson`, for a value that is a JSON object on the wire (an event,
 * an op). Throws when it is not. */
export function toJsonObject<T>(value: T): JsonObject {
  return obj(toJson(value));
}

/** An event as the JSON a client receives, to deliver to the scene. */
export function eventJson(event: AgentEvent): JsonObject {
  return toJsonObject(event);
}

/** `value`, which the test needs to be there; throws when it is missing. */
export function defined<T>(value: T | undefined, what = "a value"): T {
  if (value === undefined) throw new Error(`expected ${what}, got none`);
  return value;
}

/** A JSON object; throws for anything else. */
export function obj(value: JsonValue | undefined): JsonObject {
  if (!isRecord(value))
    throw new Error(`expected an object, got ${JSON.stringify(value)}`);
  return value;
}

/** A JSON array; throws for anything else. */
export function list(value: JsonValue | undefined): JsonValue[] {
  if (!Array.isArray(value))
    throw new Error(`expected an array, got ${JSON.stringify(value)}`);
  return value;
}

/** A string; throws for anything else. */
export function str(value: JsonValue | undefined): string {
  const text = readString(value);
  if (text === undefined)
    throw new Error(`expected a string, got ${JSON.stringify(value)}`);
  return text;
}

/** A finite number; throws for anything else. */
export function num(value: JsonValue | undefined): number {
  const n = readNumber(value);
  if (n === undefined)
    throw new Error(`expected a number, got ${JSON.stringify(value)}`);
  return n;
}

/** A JSON array of finite numbers; throws for anything else. */
export function nums(value: JsonValue | undefined): number[] {
  return list(value).map(num);
}

/** The ops of a stage event (`custom`, named "stage"), each an object; none
 * for any other event. */
export function stageOps(event: AgentEvent): JsonObject[] {
  const p = event.payload;
  if (p.type !== "custom" || p.name !== "stage" || !isRecord(p.data)) return [];
  const ops = p.data.ops;
  return Array.isArray(ops) ? ops.map(obj) : [];
}
