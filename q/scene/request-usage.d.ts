import type {
  JsonObject,
  JsonValue,
  SceneEventPayload,
} from "@portal-protocol/core/v1";

export function foldUsage<T extends JsonObject | undefined>(
  prev: T,
  data: JsonValue | SceneEventPayload | undefined,
): JsonObject | T;
