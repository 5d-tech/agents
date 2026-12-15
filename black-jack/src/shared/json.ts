// Readers for untrusted JSON. Scene input, model output, tool arguments and
// the event log all arrive as JSON; the agent and the scene read each field
// through one of these and never assert a shape. This file has no Portal
// import, so the engine and the scene can use it too (Json is structurally
// the SDK's JsonValue).

/** Any JSON value. */
export type Json = null | boolean | number | string | Json[] | JsonRecord;

/** A JSON object. */
export interface JsonRecord {
  [key: string]: Json;
}

/** True for a JSON object (not an array, not null). */
export function isRecord(value: Json | undefined): value is JsonRecord {
  return (
    value !== null &&
    value !== undefined &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

/** The object, or an empty one when `value` is not an object. */
export function readRecord(value: Json | undefined): JsonRecord {
  return isRecord(value) ? value : {};
}

/** The array, or undefined. */
export function readArray(value: Json | undefined): Json[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

/** A string, or undefined. */
export function readString(value: Json | undefined): string | undefined {
  return String(value) === value ? value : undefined;
}

/** A finite number, or undefined. */
export function readNumber(value: Json | undefined): number | undefined {
  return Number(value) === value && Number.isFinite(value) ? value : undefined;
}

/** A boolean, or undefined. */
export function readBoolean(value: Json | undefined): boolean | undefined {
  return value === true || value === false ? value : undefined;
}

/** One of `allowed`, or undefined. */
export function readOneOf<T extends string | number>(
  value: Json | undefined,
  allowed: readonly T[],
): T | undefined {
  return allowed.find((item) => item === value);
}

/** The JSON in `text`, or undefined when it does not parse. */
export function parseJson(text: string): Json | undefined {
  try {
    const parsed: Json = JSON.parse(text);
    return parsed;
  } catch {
    return undefined;
  }
}

/**
 * `value` as it goes over the wire: a JSON copy, with undefined fields
 * dropped. Typed records (views, game history) become JSON here, once, before
 * they are sent or read as facts.
 */
export function toJson<T>(value: T): Json {
  const copy: Json = JSON.parse(JSON.stringify(value) ?? "null");
  return copy;
}
