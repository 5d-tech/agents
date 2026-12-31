import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  type FileHandle,
  lstat,
  open,
  readdir,
  realpath,
} from "node:fs/promises";
import { join } from "node:path";
import {
  MAX_MANIFEST_BYTES,
  parseManifest,
  RESERVED_FILES,
  walkBundle,
} from "@axe-protocol/core";
import { errorCode } from "./runtime-value.ts";

const FILE_FLAGS =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const DIRECTORY_FLAGS =
  constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

/** Open a bundle input by its walk path, refusing links. Linux anchors each component to an open directory. */
async function openInput(root: FileHandle, dir: string, path: string) {
  if (process.platform !== "linux") {
    const abs = join(dir, path);
    if ((await realpath(abs)) !== abs) throw Error("Linked bundle input");
    return open(abs, FILE_FLAGS);
  }
  const parts = path.split("/");
  const name = parts.pop();
  if (!name) throw Error("Missing bundle input path");
  const parents: FileHandle[] = [];
  try {
    let parent = root;
    for (const part of parts) {
      parent = await open(
        `/proc/self/fd/${parent.fd}/${part}`,
        DIRECTORY_FLAGS,
      );
      parents.push(parent);
    }
    return await open(`/proc/self/fd/${parent.fd}/${name}`, FILE_FLAGS);
  } finally {
    await Promise.all(parents.map((parent) => parent.close()));
  }
}

/** Read exactly the bytes reported by the opened file, in bounded chunks, and reject changes during the read. */
async function fingerprintInput(
  file: FileHandle,
  buffer: Buffer,
  capture?: Buffer,
) {
  const before = await file.stat({ bigint: true });
  if (!before.isFile() || (capture && before.size > BigInt(capture.length)))
    throw Error("Invalid bundle input");
  const hash = createHash("sha256");
  const length = Number(before.size);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(
      buffer,
      0,
      Math.min(buffer.length, length - offset),
      offset,
    );
    if (bytesRead === 0) throw Error("Bundle input shrank during read");
    const bytes = buffer.subarray(0, bytesRead);
    hash.update(bytes);
    capture?.set(bytes, offset);
    offset += bytesRead;
  }
  const after = await file.stat({ bigint: true });
  if (after.ctimeNs !== before.ctimeNs || after.size !== before.size)
    throw Error("Bundle input changed during read");
  return {
    digest: hash.digest("hex"),
    executable: (before.mode & 0o111n) !== 0n,
    size: length,
  };
}

/** Fingerprint one path, closing its descriptor even if the read fails. */
async function fingerprintPath(
  root: FileHandle,
  dir: string,
  path: string,
  buffer: Buffer,
  capture?: Buffer,
) {
  const file = await openInput(root, dir, path);
  try {
    return await fingerprintInput(file, buffer, capture);
  } finally {
    await file.close();
  }
}

/** Walk the same inputs as the packer, inspecting only the metadata of other files. */
async function bundleContents(root: FileHandle, dir: string) {
  const path = RESERVED_FILES.manifest;
  const stat = await lstat(join(dir, path)).catch((error) => {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES)
    throw Error("Invalid manifest input");
  // Use one chunk per read in flight. The serial SDK walk already sorted the
  // inputs, so batches can read in parallel and still feed the tree hash in order.
  const buffers = Array.from({ length: 8 }, () => Buffer.alloc(64 * 1024));
  const raw = Buffer.alloc(stat.size);
  const manifestInput = await fingerprintPath(root, dir, path, buffers[0], raw);
  const { files } = parseManifest(raw.toString("utf8", 0, manifestInput.size));
  const hash = createHash("sha256");
  const entries = await walkBundle(dir, { files });
  for (let i = 0; i < entries.length; i += buffers.length) {
    const batch = entries.slice(i, i + buffers.length);
    // Let every read finish before an error can close the shared root descriptor.
    const inputs = await Promise.allSettled(
      batch.map(async (entry, j) => {
        const input =
          entry.path === path
            ? manifestInput
            : await fingerprintPath(root, dir, entry.path, buffers[j]);
        if (input.size !== entry.size || input.executable !== entry.executable)
          throw Error("Bundle input changed during walk");
        return JSON.stringify([entry.path, input.executable, input.digest]);
      }),
    );
    for (const result of inputs) {
      if (result.status === "rejected") throw result.reason;
      hash.update(result.value);
    }
  }
  return hash.digest("hex");
}

/** Retain rename, size, timestamp and executable checks for every file. Work in batches so large installs never stall the event loop. */
async function treeMetadata(dir: string): Promise<string> {
  const files: string[] = [];
  const rels = await readdir(dir, { recursive: true });
  for (let i = 0; i < rels.length; i += 256) {
    const chunk = rels.slice(i, i + 256);
    const stats = await Promise.all(chunk.map((rel) => lstat(join(dir, rel))));
    stats.forEach((st, j) => {
      if (st.isFile() || st.isSymbolicLink())
        files.push(
          JSON.stringify([
            chunk[j],
            st.size,
            st.mtimeMs,
            (st.mode & 0o111) !== 0,
            st.isSymbolicLink(),
          ]),
        );
    });
  }
  return `${files.length}:${createHash("sha256").update(files.sort().join("\n")).digest("hex")}`;
}

/** Fingerprint bundle inputs by content as well as metadata. Plain scratch folders retain the metadata-only check. */
export async function treeFingerprint(dir: string): Promise<string> {
  try {
    const root = await open(dir, DIRECTORY_FLAGS);
    try {
      const canonical = await realpath(dir);
      const contents = await bundleContents(root, canonical);
      const metadata = await treeMetadata(canonical);
      const opened = await root.stat({ bigint: true });
      const current = await lstat(dir, { bigint: true });
      if (opened.dev !== current.dev || opened.ino !== current.ino)
        return "unreadable";
      return contents ? `${metadata}:${contents}` : metadata;
    } finally {
      await root.close();
    }
  } catch {
    return "unreadable";
  }
}
