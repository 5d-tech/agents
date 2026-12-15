// The place's photos, sent to the scene through its own messages (ops)
// rather than published as session files: a scene that reads no folders is
// started by Agency without asking, so it can load while
// the chat plays. Each photo goes in pieces under the 64 KiB per event
// limit; the scene (onboarding/stage/expanse/images.js) puts it back
// together and shows it from a blob: URL.

import type { PartIO } from "../part.ts";

/** Raw bytes per piece: base64 makes it a third bigger, still well under
 * the stage's 60 000 bytes per event. */
const PIECE = 40_000;

/** An image's media type, by its extension. */
const TYPES = new Map([
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
  ["gif", "image/gif"],
]);

/** The scene's name for a sent image, as a panel's `src`. */
export const imageSrc = (path: string): string => `image:${path}`;

/** Sends one image to the scene, in pieces, under `path` (its key). */
export function sendImage(io: PartIO, path: string, bytes: Uint8Array): void {
  const type =
    TYPES.get((path.split(".").pop() ?? "").toLowerCase()) ?? "image/jpeg";
  const n = Math.max(1, Math.ceil(bytes.byteLength / PIECE));
  for (let i = 0; i < n; i++) {
    const b64 = Buffer.from(
      bytes.subarray(i * PIECE, (i + 1) * PIECE),
    ).toString("base64");
    io.send([{ ops: [{ op: "image.part", key: path, i, n, type, b64 }] }]);
  }
}
