// The buffer's images. The buffer outlives any one chat, but a session file
// belongs to one chat, so the agent keeps each image's bytes itself (in its
// state folder, by content) and publishes them to a chat when a scene there
// draws the image. The pixel size is read from the bytes once, so the
// editor can reserve an image's height before it loads.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Static, Type } from "typebox";

/** The session folder the buffer's own images are published under. */
export const IMAGES_FOLDER = "images/";

/** The types `web_fetch` returns as images, and their file extensions. */
const EXTENSIONS = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
]);

export const ImageInfo = Type.Object({
  mimeType: Type.String(),
  width: Type.Integer({ minimum: 1 }),
  height: Type.Integer({ minimum: 1 }),
  /** Where it came from: a URL, untrusted. */
  source: Type.String(),
});
export type ImageInfo = Static<typeof ImageInfo>;

/** Image bytes by session path (`images/<hash>.<ext>`): in a folder, or in
 * memory when there is none (tests, a dev run). */
export class ImageStore {
  readonly #dir: string | undefined;
  readonly #memory = new Map<string, Uint8Array>();

  constructor(dir?: string) {
    this.#dir = dir;
  }

  /** Keeps `bytes`, and returns the path the buffer refers to them by. The
   * same bytes get the same path. */
  put(bytes: Uint8Array, mimeType: string): string {
    const extension = EXTENSIONS.get(mimeType);
    if (extension === undefined)
      throw new Error(`${mimeType} is not an image the buffer can show`);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const path = `${IMAGES_FOLDER}${hash.slice(0, 16)}.${extension}`;
    this.#memory.set(path, bytes);
    if (this.#dir !== undefined) {
      mkdirSync(join(this.#dir, IMAGES_FOLDER), { recursive: true });
      writeFileSync(join(this.#dir, path), bytes);
    }
    return path;
  }

  /** The bytes of an image `put` kept, or undefined. */
  get(path: string): Uint8Array | undefined {
    if (!isImagePath(path)) return undefined;
    const kept = this.#memory.get(path);
    if (kept !== undefined || this.#dir === undefined) return kept;
    try {
      const bytes = new Uint8Array(readFileSync(join(this.#dir, path)));
      this.#memory.set(path, bytes);
      return bytes;
    } catch {
      return undefined;
    }
  }
}

/** A path `put` could have made: no folders, no `..`. */
export function isImagePath(path: string): boolean {
  return /^images\/[0-9a-f]{16}\.(png|jpg|gif|webp)$/u.test(path);
}

/** The MIME type of an image path, from its extension. */
export function imageType(path: string): string | undefined {
  const extension = path.slice(path.lastIndexOf(".") + 1);
  for (const [type, known] of EXTENSIONS) if (known === extension) return type;
  return undefined;
}

/** An image's size in pixels, read from its header: PNG, JPEG, GIF or
 * WebP. Undefined when the bytes are not one of them. */
export function imageSize(
  bytes: Uint8Array,
): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at: number, length: number) =>
    String.fromCharCode(...bytes.subarray(at, at + length));
  const size = (width: number, height: number) =>
    width > 0 && height > 0 ? { width, height } : undefined;
  if (bytes.length >= 24 && ascii(1, 3) === "PNG")
    return size(view.getUint32(16), view.getUint32(20));
  if (bytes.length >= 10 && ascii(0, 4) === "GIF8")
    return size(view.getUint16(6, true), view.getUint16(8, true));
  if (bytes.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP")
    return webpSize(bytes, view, ascii(12, 4));
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8)
    return jpegSize(bytes, view);
  return undefined;
}

function webpSize(
  bytes: Uint8Array,
  view: DataView,
  chunk: string,
): { width: number; height: number } | undefined {
  const u24 = (at: number) =>
    (bytes[at] ?? 0) |
    ((bytes[at + 1] ?? 0) << 8) |
    ((bytes[at + 2] ?? 0) << 16);
  if (chunk === "VP8X") return { width: u24(24) + 1, height: u24(27) + 1 };
  if (chunk === "VP8L") {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 ")
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    };
  return undefined;
}

function jpegSize(
  bytes: Uint8Array,
  view: DataView,
): { width: number; height: number } | undefined {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return undefined;
    const marker = bytes[at + 1] ?? 0;
    // A start of frame (SOF0–SOF15, but not DHT, JPG or DAC) holds the size.
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    )
      return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    at += 2 + view.getUint16(at + 2);
  }
  return undefined;
}
