// Readers for untrusted JSON: a value of unknown shape in, a typed value or
// nothing out. Everything that reads input from outside (the event log, a
// scene's events, an agent's data) goes through these, so malformed input is
// dropped, never drawn.

/** A JSON value, as it arrives over the wire. */
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonPrimitive = string | number | boolean | null;
export interface JsonObject {
  [key: string]: JsonValue;
}

/** A JSON object (not an array or null). */
export function isRecord(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== null &&
    value !== undefined &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

/** The fields of a JSON object; an empty object for anything else. */
export function fields(value: JsonValue | undefined): JsonObject {
  return isRecord(value) ? value : {};
}

/** A string, or undefined. */
export function readString(value: JsonValue | undefined): string | undefined {
  return String(value) === value ? value : undefined;
}

/** A finite number, or undefined. */
export function readNumber(value: JsonValue | undefined): number | undefined {
  return Number(value) === value && Number.isFinite(value) ? value : undefined;
}

/** An array, or an empty one. */
export function readArray(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

/** An array of finite numbers (exactly `length` of them when given), or undefined. */
export function readNumbers(
  value: JsonValue | undefined,
  length?: number,
): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (length !== undefined && value.length !== length) return undefined;
  const out: number[] = [];
  for (const item of value) {
    const n = readNumber(item);
    if (n === undefined) return undefined;
    out.push(n);
  }
  return out;
}

/** The strings in an array; anything else in it is skipped. */
export function readStrings(value: JsonValue | undefined): string[] {
  return readArray(value).flatMap((item) => {
    const s = readString(item);
    return s === undefined ? [] : [s];
  });
}
