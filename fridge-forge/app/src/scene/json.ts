// Readers for the JSON the scene host hands over: events, scene input and the
// agent's update data all arrive untyped, so every field is read through one
// of these and never asserted. The same readers as @5d-tech/agent-core's json.ts,
// which this app (outside the Bun workspace) cannot import.

/** A JSON value. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** A JSON object. */
export type JsonObject = { [key: string]: JsonValue };

/** True for a JSON object (not an array, not null). */
export function isRecord(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== null &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

/** A string, or undefined. */
export function readString(value: JsonValue | undefined): string | undefined {
  return String(value) === value ? value : undefined;
}

/** The JSON a string holds, or undefined when it holds none. */
export function parseJson(text: string): JsonValue | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
