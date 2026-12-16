// The scene's UI channel from the harness: `stage` custom events carrying
// `{ ops }` (beat changes go as `beat` events, song.ts). Each event is checked
// against the protocol's 64 KiB cap.

import type { JsonObject, TurnOutputContext } from "@portal-protocol/core/v1";

/** The custom event name the scene listens for. */
export const STAGE_EVENT = "stage";

/** Under the protocol's 64 KiB per custom event, with room for the envelope. */
const MAX_EVENT_BYTES = 60_000;

/** Sends ops to the scene in one event; throws if they are over the cap. */
export function sendOps(
  ctx: TurnOutputContext,
  sceneId: string | undefined,
  ops: JsonObject[],
): void {
  if (!sceneId || !ops.length) return;
  const data: JsonObject = { ops };
  const bytes = Buffer.byteLength(JSON.stringify(data), "utf8");
  if (bytes > MAX_EVENT_BYTES)
    throw new Error(`a scene update of ${bytes} bytes is over the limit`);
  ctx.custom(sceneId, STAGE_EVENT, data);
}

/** Sends one chat line from the agent, outside the model. */
export function say(ctx: TurnOutputContext, text: string): void {
  const message = ctx.message();
  message.text(text);
  message.end();
}
