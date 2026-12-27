import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";

export interface ForkRelayEntry {
  events: JsonObject[];
  omitted: number;
}

export function reduceRelay(
  entry: ForkRelayEntry,
  name: string,
  data: JsonValue,
): boolean;
