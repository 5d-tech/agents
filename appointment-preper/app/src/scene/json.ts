// Readers that turn untrusted JSON from the host into plain values. Each one
// returns undefined for anything that does not fit, so callers branch on a
// parsed value rather than on the raw shape of the input.
import type { JsonObject, JsonValue } from "./types";

/** True for a JSON object (not null, not an array). */
export function isRecord(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== null &&
    value !== undefined &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

/** A string, or undefined. */
export function readString(value: JsonValue | undefined): string | undefined {
  return String(value) === value ? value : undefined;
}

/** A finite number, or undefined. */
export function readNumber(value: JsonValue | undefined): number | undefined {
  return Number(value) === value && Number.isFinite(value) ? value : undefined;
}

/** A boolean, or undefined. */
export function readBoolean(value: JsonValue | undefined): boolean | undefined {
  return value === true || value === false ? value : undefined;
}

/** One of `allowed`, or undefined. */
export function readOneOf<T extends string>(
  value: JsonValue | undefined,
  allowed: readonly T[],
): T | undefined {
  const text = readString(value);
  return allowed.find((item) => item === text);
}

/** The items of a JSON array (none for anything else). */
export function readArray(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

/** The strings in a JSON array; other items are dropped. */
export function readStrings(value: JsonValue | undefined): string[] {
  return readArray(value).flatMap((item) => readString(item) ?? []);
}
