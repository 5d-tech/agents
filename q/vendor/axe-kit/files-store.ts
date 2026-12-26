// A `SessionFileStore` (the TypeScript Portal SDK's file store) over the
// session's files folder, `FILES_ROOT` (axe/specs/Harness.md, "Session files
// in FILES_ROOT").
//
// The SDK's stores keep bytes by SHA-256; the folder keeps them by path. This
// store bridges the two:
//
// - A file that the agent publishes (`publishFile`) is written at its path,
//   by a temporary name and a rename, and then handed to the host's
//   `publish` hook, so the host has the bytes before the `fileAdded` event.
// - An upload that the agent's own route takes waits in a staging folder
//   until the server picks its path, then moves to `uploads/<name>`.
// - An upload that the host fetched into `uploads/` is found by its path,
//   and an `addFile` for it waits until the fetch is complete. Once an
//   `addFile` has claimed an upload, its file stays, but it is no longer an
//   upload that waits: a second `addFile` of it is refused.
// - A read by digest finds the file whose bytes hash to it, and waits for a
//   file that has not arrived yet. Digests are cached by size and mtime.
//
// The folder holds one session's files, so the store serves one session: a
// host gives each agent process the folder of the session it serves. The
// `sessionId` arguments are not used to separate files.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { finished } from "node:stream/promises";
import {
  DEFAULT_FILE_WAIT_MS,
  hashFile,
  sessionFilePath,
  waitForSessionFile,
} from "@5d-tech/agent-core";
import {
  type ByteRange,
  fileTypeFromPath,
  isSha256Hex,
  isUploadPath,
  type ResolvedFile,
  type SessionFileStore,
  type StoredBytes,
  type TurnContext,
  type UploadedFile,
  validFilePath,
} from "@portal-protocol/core/v1";

/** How often a wait for a digest scans the folder again. */
const SCAN_POLL_MS = 250;
// At most 8 MiB of archived text per session (128 versions, 64 KiB each).
const MAX_ARCHIVED_VERSIONS = 128;
const MAX_REVISION_BYTES = 64 * 1024;

/** What a `FilesRootStore` is built with. */
export type FilesRootStoreOptions = {
  /**
   * Makes a file that the agent wrote at `path` readable through the host,
   * before the server emits its `fileAdded`. On Agency this runs
   * `agrt files publish <path>` (axe/specs/agency.md, "Agent folders"). A
   * host that serves the file routes from this process needs none.
   */
  publish?: (
    path: string,
    stored: StoredBytes,
    verifyCommit?: boolean,
  ) => Promise<void>;
  /** Separate durable, private directory for immutable prior revisions. */
  versionRoot?: string;
  /** How long an `addFile` or a read waits for a file that the host has not
   * fetched yet. Default `DEFAULT_FILE_WAIT_MS`. */
  waitMs?: number;
  /** Where uploads to the agent's own route wait for their path. Default: a
   * new folder in the system's temporary folder. */
  staging?: string;
};

/** The digest of one file, with what it was computed from. */
type Hashed = { sha256: string; size: number; mtimeMs: number };
type Revision = {
  readonly context: TurnContext;
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly expected: Pick<ResolvedFile, "sha256" | "sequence">;
};

/** A session file store over the `FILES_ROOT` folder (see the file comment). */
export class FilesRootStore implements SessionFileStore {
  readonly #root: string;
  readonly #publish: FilesRootStoreOptions["publish"];
  readonly #waitMs: number;
  readonly #staging: string;
  readonly #versionRoot?: string;
  readonly #revision = new AsyncLocalStorage<Revision>();
  /** Digests by session file path. */
  readonly #hashed = new Map<string, Hashed>();
  /** Uploads recorded by the agent's own route, by path. */
  readonly #uploads = new Map<string, UploadedFile>();
  /** Uploads that an `addFile` claimed: the digest of each, by path. */
  readonly #claimed = new Map<string, string>();

  /** A store over the folder `root`, the session's `FILES_ROOT`. */
  constructor(root: string, options: FilesRootStoreOptions = {}) {
    this.#root = root;
    this.#publish = options.publish;
    this.#waitMs = options.waitMs ?? DEFAULT_FILE_WAIT_MS;
    this.#staging =
      options.staging ?? join(tmpdir(), `files-root-staging-${randomUUID()}`);
    this.#versionRoot = options.versionRoot;
  }

  /**
   * The absolute path of the session file at `path`, once the version
   * `sha256` (or any version) is present: it waits for a file that the host
   * has not fetched yet. Undefined when it does not arrive in time.
   */
  localPath(path: string, sha256?: string): Promise<string | undefined> {
    return waitForSessionFile(
      this.#root,
      path,
      sha256 === undefined
        ? { timeoutMs: this.#waitMs }
        : { timeoutMs: this.#waitMs, sha256 },
    );
  }

  /** Attaches the expected identity to one Portal publish when revisions can be kept. */
  versionPublisher(context: TurnContext) {
    if (!this.#versionRoot) return undefined;
    return (
      path: string,
      bytes: Uint8Array,
      expected: Revision["expected"],
    ) => {
      context.signal.throwIfAborted();
      const current = context.fileInfo(path);
      if (
        current?.sha256 !== expected.sha256 ||
        current.sequence !== expected.sequence
      )
        throw Error("The file changed. Refresh files.list before retrying.");
      return this.#revision.run({ context, path, bytes, expected }, () =>
        context.publishFile(path, bytes, current.mimeType),
      );
    };
  }

  /** Writes the bytes: at `path` for a published file, else to staging. */
  async put(
    sessionId: string,
    bytes: ReadableStream<Uint8Array> | Uint8Array,
    path?: string,
  ): Promise<StoredBytes> {
    if (path === undefined) {
      await mkdir(this.#staging, { recursive: true });
      const temporary = join(this.#staging, `.tmp-${randomUUID()}`);
      const stored = await writeHashed(temporary, bytes);
      await rename(temporary, join(this.#staging, stored.sha256));
      return stored;
    }
    if (!validFilePath(path) || isUploadPath(path))
      throw new TypeError("an agent file needs a valid path outside uploads/");
    const revision = this.#revision.getStore();
    if (revision) {
      const { context, expected } = revision;
      context.signal.throwIfAborted();
      // Portal calls put while holding its session file lock. A queued publish
      // cannot reuse an older sequence, even when the new version has equal bytes.
      const latest = context.fileInfo(path);
      if (
        revision.path !== path ||
        context.sessionId !== sessionId ||
        revision.bytes !== bytes ||
        latest?.sha256 !== expected.sha256 ||
        latest.sequence !== expected.sequence
      )
        throw Error("The file changed. Refresh files.list before retrying.");
      return this.#revise(sessionId, revision.bytes, path, expected.sha256);
    }
    const file = sessionFilePath(this.#root, path);
    await mkdir(dirname(file), { recursive: true });
    const temporary = join(dirname(file), `.tmp-${randomUUID()}`);
    const stored = await writeHashed(temporary, bytes);
    await rename(temporary, file);
    await this.#remember(path, file, stored.sha256);
    await this.#publish?.(path, stored);
    return stored;
  }

  #archive(sessionId: string, sha256: string): string {
    // The normal host gives a store one session's root; also isolate the archive
    // by session ID so the version lookup never consults another session.
    const namespace = createHash("sha256").update(sessionId).digest("hex");
    return join(this.#versionRoot!, namespace, sha256);
  }

  async #revise(
    sessionId: string,
    bytes: Uint8Array,
    path: string,
    expected: string,
  ): Promise<StoredBytes> {
    if (!validFilePath(path) || isUploadPath(path) || !isSha256Hex(expected))
      throw new TypeError(
        "an editable file must be an agent output with a valid digest",
      );
    const file = sessionFilePath(this.#root, path);
    const info = await lstat(file).catch(() => undefined);
    if (
      bytes.byteLength > MAX_REVISION_BYTES ||
      (info?.size ?? 0) > MAX_REVISION_BYTES
    )
      throw Error(
        "Historical file revisions are limited to 64 KiB; nothing was edited.",
      );
    if (!info?.isFile() || (await hashFile(file)) !== expected)
      throw Error(
        "Local file bytes do not match the expected version; nothing was edited.",
      );
    const archive = this.#archive(sessionId, expected);
    const archiveDir = dirname(archive);
    await mkdir(archiveDir, { recursive: true, mode: 0o700 });
    const candidate = createHash("sha256").update(bytes).digest("hex");
    const guard = join(
      archiveDir,
      `pending-${createHash("sha256").update(path).digest("hex")}`,
    );
    if (this.#publish) {
      const pending = await lstat(guard).catch((error) => {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
          )
        )
          throw error;
        return undefined;
      });
      if (pending) {
        if (
          !pending.isFile() ||
          pending.size !== 64 ||
          (await readFile(guard, "utf8")) !== expected
        )
          throw Error(
            "An earlier edit outcome is unknown. Q will not retry this path until the host shows that new version as current.",
          );
        // The callers checked the exact current Portal version under its file
        // lock; the on-disk digest above agrees. This is positive reconciliation.
        await rm(guard);
      }
    }
    if (
      !(await lstat(archive).catch(() => undefined)) &&
      (await readdir(archiveDir)).filter(isSha256Hex).length >=
        MAX_ARCHIVED_VERSIONS
    )
      throw Error(
        "Historical file storage reached its safety limit; no edit was made.",
      );
    const archiveTemp = `${archive}.tmp-${randomUUID()}`;
    const next = join(dirname(file), `.tmp-${randomUUID()}`);
    const rollback = join(dirname(file), `.tmp-${randomUUID()}`);
    let swapped = false,
      guarded = false;
    try {
      // Keep an independent snapshot: a hard link to the live path would
      // let an in-place writer silently change old download links.
      await copyFile(file, archiveTemp);
      if ((await hashFile(archiveTemp)) !== expected)
        throw Error(
          "The output changed while preserving its previous version; nothing was edited.",
        );
      try {
        await link(archiveTemp, archive);
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
          )
        )
          throw error;
      }
      if ((await hashFile(archive)) !== expected)
        throw Error(
          "Previous file archive did not match the expected digest; nothing was edited.",
        );
      const stored = await writeHashed(next, bytes);
      if (!(await lstat(file)).isFile() || (await hashFile(file)) !== expected)
        throw Error("Local file changed during the edit; nothing was edited.");
      if (this.#publish) {
        // Persist intent before entering the host publication boundary. A
        // crash or an ambiguous response cannot silently authorize a retry.
        await writeFile(guard, candidate, { flag: "wx", mode: 0o600 });
        guarded = true;
      }
      await rename(next, file);
      swapped = true;
      await this.#remember(path, file, stored.sha256);
      await this.#publish?.(path, stored, true);
      if (guarded) await rm(guard).catch(() => undefined);
      return stored;
    } catch (error) {
      if (swapped) {
        this.#hashed.delete(path);
        // A lost reply is not proof that the host did not commit. Do not
        // emit a new reference, or roll over a local version someone else set.
        try {
          if ((await hashFile(file)) === candidate) {
            await copyFile(archive, rollback);
            await rename(rollback, file);
            await this.#remember(path, file, expected);
          }
        } catch (restore) {
          throw new AggregateError(
            [error, restore],
            "Edit receipt unavailable and local restore failed; the historical download remains archived.",
          );
        }
      }
      if (guarded && !swapped) await rm(guard).catch(() => undefined);
      throw error;
    } finally {
      await Promise.all(
        [archiveTemp, next, rollback].map((tmp) =>
          rm(tmp, { force: true }).catch(() => undefined),
        ),
      );
    }
  }

  /** True when a staged upload or a file in the folder has the digest. */
  async has(sessionId: string, sha256: string): Promise<boolean> {
    return (await this.#find(sessionId, sha256)) !== undefined;
  }

  /** Streams the bytes with the digest, or one range of them. Waits for a
   * file that has not arrived yet, up to the store's wait. */
  async read(
    sessionId: string,
    sha256: string,
    range?: ByteRange,
  ): Promise<ReadableStream<Uint8Array> | undefined> {
    if (!isSha256Hex(sha256)) return undefined;
    const deadline = Date.now() + this.#waitMs;
    let file = await this.#find(sessionId, sha256);
    while (file === undefined && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS));
      file = await this.#find(sessionId, sha256);
    }
    if (file === undefined) return undefined;
    if (range !== undefined && range.end <= range.start)
      return new ReadableStream({ start: (c) => c.close() });
    return webStream(
      createReadStream(
        file,
        range === undefined ? {} : { start: range.start, end: range.end - 1 },
      ),
    );
  }

  /** Deletes a staged upload and the uploads in the folder with the digest.
   * The agent's own files are never deleted here. */
  async delete(_sessionId: string, sha256: string): Promise<void> {
    if (!isSha256Hex(sha256)) return;
    await rm(join(this.#staging, sha256), { force: true });
    for (const [path, hashed] of this.#hashed) {
      if (hashed.sha256 !== sha256 || !isUploadPath(path)) continue;
      await rm(sessionFilePath(this.#root, path), { force: true });
      this.#hashed.delete(path);
      this.#claimed.delete(path);
    }
  }

  /** Moves a staged upload to its path, unless a file is already there. */
  async reserveUpload(
    _sessionId: string,
    upload: UploadedFile,
  ): Promise<boolean> {
    if (!isUploadPath(upload.path) || this.#uploads.has(upload.path))
      return false;
    const file = sessionFilePath(this.#root, upload.path);
    if (await stat(file).catch(() => undefined)) return false;
    this.#uploads.set(upload.path, { ...upload });
    try {
      await mkdir(dirname(file), { recursive: true });
      const staged = join(this.#staging, upload.sha256);
      const temporary = join(dirname(file), `.tmp-${randomUUID()}`);
      await rename(staged, temporary).catch(async () => {
        // The staging folder can be on another file system.
        await copyFile(staged, temporary);
        await rm(staged, { force: true });
      });
      await rename(temporary, file);
      await this.#remember(upload.path, file, upload.sha256);
      return true;
    } catch (error) {
      this.#uploads.delete(upload.path);
      throw error;
    }
  }

  /** The upload at a path: one this store took, or one the host fetched
   * into `uploads/`, waiting for a fetch that is not complete. */
  async upload(
    _sessionId: string,
    path: string,
  ): Promise<UploadedFile | undefined> {
    const taken = this.#uploads.get(path);
    if (taken !== undefined) return { ...taken };
    if (!isUploadPath(path)) return undefined;
    const file = await waitForSessionFile(this.#root, path, {
      timeoutMs: this.#waitMs,
    });
    if (file === undefined) return undefined;
    const hashed = await this.#digest(path, file);
    if (hashed === undefined || this.#claimed.get(path) === hashed.sha256)
      return undefined;
    return {
      path,
      sha256: hashed.sha256,
      size: hashed.size,
      mimeType: fileTypeFromPath(path),
    };
  }

  /** The uploads that the agent's own route took and that no `addFile` has
   * claimed yet. An upload that the host fetched is not listed: the host
   * keeps its record. */
  async uploads(_sessionId: string): Promise<UploadedFile[]> {
    return [...this.#uploads.values()].map((upload) => ({ ...upload }));
  }

  /** Forgets the upload record at a path, after an `addFile` claimed it or
   * when the upload is dropped. The file stays: it is a session file now,
   * and a removal deletes it by digest (`delete`). */
  async deleteUpload(_sessionId: string, path: string): Promise<void> {
    const sha256 =
      this.#uploads.get(path)?.sha256 ?? this.#hashed.get(path)?.sha256;
    this.#uploads.delete(path);
    if (sha256 !== undefined && isUploadPath(path))
      this.#claimed.set(path, sha256);
  }

  /** Records the digest of a file this store just wrote. */
  async #remember(path: string, file: string, sha256: string): Promise<void> {
    const info = await stat(file);
    this.#hashed.set(path, { sha256, size: info.size, mtimeMs: info.mtimeMs });
  }

  /** The digest of the file at `path`: cached while its size and mtime stay
   * the same. Undefined when it is not a regular file. */
  async #digest(path: string, file: string): Promise<Hashed | undefined> {
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) {
      this.#hashed.delete(path);
      return undefined;
    }
    const cached = this.#hashed.get(path);
    if (cached?.size === info.size && cached.mtimeMs === info.mtimeMs)
      return cached;
    const hashed = {
      sha256: await hashFile(file),
      size: info.size,
      mtimeMs: info.mtimeMs,
    };
    this.#hashed.set(path, hashed);
    return hashed;
  }

  /** The file with the digest: a staged upload, then a cached path, then a
   * scan of the folder. */
  async #find(sessionId: string, sha256: string): Promise<string | undefined> {
    if (!isSha256Hex(sha256)) return undefined;
    if (this.#versionRoot) {
      const archived = this.#archive(sessionId, sha256);
      const archivedInfo = await lstat(archived).catch(() => undefined);
      if (
        archivedInfo?.isFile() &&
        (await hashFile(archived).catch(() => undefined)) === sha256
      )
        return archived;
    }
    const staged = join(this.#staging, sha256);
    if ((await stat(staged).catch(() => undefined))?.isFile()) return staged;
    for (const [path, hashed] of this.#hashed) {
      if (hashed.sha256 !== sha256) continue;
      const file = sessionFilePath(this.#root, path);
      if ((await this.#digest(path, file))?.sha256 === sha256) return file;
    }
    for (const path of await this.#paths()) {
      const file = sessionFilePath(this.#root, path);
      if ((await this.#digest(path, file))?.sha256 === sha256) return file;
    }
    return undefined;
  }

  /** The session file paths in the folder now. Temporary names (a leading
   * `.tmp-`) and paths that are not valid session file paths are left out. */
  async #paths(): Promise<string[]> {
    const entries = await readdir(this.#root, {
      recursive: true,
      withFileTypes: true,
    }).catch(() => []);
    return entries.flatMap((entry) => {
      if (!entry.isFile() || entry.name.startsWith(".tmp-")) return [];
      const path = relative(this.#root, join(entry.parentPath, entry.name))
        .split(sep)
        .join("/");
      return validFilePath(path) ? [path] : [];
    });
  }
}

/** Writes bytes to `file` while it hashes them. Deletes the file when the
 * stream fails. */
async function writeHashed(
  file: string,
  bytes: ReadableStream<Uint8Array> | Uint8Array,
): Promise<StoredBytes> {
  const hash = createHash("sha256");
  const out = createWriteStream(file);
  let size = 0;
  try {
    for await (const chunk of chunksOf(bytes)) {
      hash.update(chunk);
      size += chunk.byteLength;
      if (!out.write(chunk))
        await new Promise((resolve) => out.once("drain", resolve));
    }
    out.end();
    await finished(out);
    return { sha256: hash.digest("hex"), size };
  } catch (error) {
    out.destroy();
    await rm(file, { force: true });
    throw error;
  }
}

/** The chunks of a web stream, or the one chunk of a byte array. */
async function* chunksOf(
  bytes: ReadableStream<Uint8Array> | Uint8Array,
): AsyncGenerator<Uint8Array> {
  if (bytes instanceof Uint8Array) {
    yield bytes;
    return;
  }
  const reader = bytes.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/** A web stream of a Node file stream's chunks. Cancelling it closes the
 * file. */
function webStream(
  source: ReturnType<typeof createReadStream>,
): ReadableStream<Uint8Array> {
  const chunks = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) controller.close();
      else controller.enqueue(new Uint8Array(next.value));
    },
    cancel() {
      source.destroy();
    },
  });
}
