// A scene as a bundle (Portal.md, "Scene bundles"): an entry page and the
// files it loads, approved together as one installation.
//
// A one-document scene is capped at 1 MiB of text. A bundle's small text
// files travel inline in the `setScene`; its big ones, and every binary file,
// are session files that the `setScene` names (`{ file }`), which don't count
// against that cap (an entry up to 32 MiB, other files up to the session's
// limits). So a scene can carry the engine, three.js, the audio engine and
// its samples.
//
// The entry page goes inline too when it's text and fits under the cap
// with the rest (Welcome's packed page does): then there's nothing to upload
// for it, and the scene is installed the moment the turn sends it.
//
// Session files belong to one session. Each session publishes the bundle's
// files the first time it installs the scene (`publishFile`, which emits the
// `fileAdded` before the `setScene` that names them); a version the session
// has already isn't published again. They're published all at once, not one
// after another: on Agency each is its own `agrt files publish`, an upload,
// and the scene can't be sent until they're all there. Keep the count low
// (pack many small files into one) and the bytes small: this is time the
// person waits before the scene even asks to be approved.
//
// Where the bytes go: on a host that gives the agent a files folder
// (FILES_ROOT: Agency, and `aex run`), they're written there and published to
// the host with `agrt files publish` (axe/specs/agency.md, "Session files"),
// so the host serves the scene's files. Without one (the tests, a local run),
// they're kept in the temp folder and this process serves them.

import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agrtPublish,
  FilesRootStore,
  filesRootFrom,
} from "@5d-tech/agent-core";
import {
  formatFileReference,
  parseSceneBundle,
  SCENE_BUNDLE_MAX_BYTES,
  type SceneBundleFile,
  type SessionFileStore,
  type TurnOutputContext,
} from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";

/** Text at or under this many bytes goes inline; above it, a session file
 * (the entry page excepted: it goes inline whenever it fits the cap). */
export const INLINE_TEXT_MAX = 64 * 1024;
/** Room kept under the bundle's 1 MiB of inline text. */
const INLINE_HEADROOM = 16 * 1024;

/** The bundle's source for one `setScene`: `entry` and `files`. */
export type BundleSource = {
  entry: string;
  files: Record<string, SceneBundleFile>;
};

/** What publishing needs from a turn. */
export type Publisher = Pick<TurnOutputContext, "publishFile" | "fileInfo">;

/** What a bundle carries: inline text bytes, published bytes, and its
 * file count. */
export type BundleSize = { inline: number; published: number; files: number };

/** One file to publish: its session path and bytes. */
type Upload = { path: string; bytes: Uint8Array; sha256: string };

/** A bundle read once, at start: the same for every session. */
export class SceneBundle {
  readonly entry: string;
  /** The `files` of its `setScene`. */
  readonly files: Record<string, SceneBundleFile>;
  readonly #uploads: Upload[];

  /**
   * `files` maps each path in the scene to its content: a string is text,
   * bytes are binary. Text up to `INLINE_TEXT_MAX` goes inline; everything
   * else is published under `folder/` in the session. Throws if the result
   * breaks the bundle rules (paths, extensions, counts, the inline cap).
   */
  constructor(
    entry: string,
    files: Record<string, string | Uint8Array>,
    folder = "scene",
  ) {
    this.entry = entry;
    this.files = {};
    this.#uploads = [];
    const size = (c: string | Uint8Array) =>
      c instanceof Uint8Array ? c.byteLength : Buffer.byteLength(c);
    // Small text inline; the entry too, when it's text and all of it fits
    // under the bundle's cap: then the scene needs no upload for it.
    const small = Object.entries(files).filter(
      ([, c]) => !(c instanceof Uint8Array) && size(c) <= INLINE_TEXT_MAX,
    );
    const page = files[entry];
    const entryInline =
      page !== undefined &&
      !(page instanceof Uint8Array) &&
      size(page) > INLINE_TEXT_MAX &&
      small.reduce((n, [, c]) => n + size(c), 0) + size(page) <=
        SCENE_BUNDLE_MAX_BYTES - INLINE_HEADROOM;
    for (const [path, content] of Object.entries(files)) {
      const bytes =
        content instanceof Uint8Array
          ? content
          : new TextEncoder().encode(content);
      if (
        !(content instanceof Uint8Array) &&
        (bytes.byteLength <= INLINE_TEXT_MAX || (path === entry && entryInline))
      ) {
        this.files[path] = { text: content };
        continue;
      }
      const session = `${folder}/${path}`;
      this.#uploads.push({
        path: session,
        bytes,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
      this.files[path] = { file: formatFileReference(session) };
    }
    if (parseSceneBundle(entry, this.files) === undefined)
      throw new Error(
        `not a valid scene bundle with entry ${entry}: check the paths, the file count and the inline size (Portal.md, "Scene bundles")`,
      );
  }

  /** The bytes this bundle publishes, and how many of them are inline text. */
  get size(): BundleSize {
    let inline = 0;
    for (const f of Object.values(this.files))
      if (f.text !== undefined)
        inline += new TextEncoder().encode(f.text).byteLength;
    const published = this.#uploads.reduce((n, u) => n + u.bytes.byteLength, 0);
    return { inline, published, files: Object.keys(this.files).length };
  }

  /** Publishes what this session doesn't have yet, all at once, then gives
   * the source for its `setScene`. `published` says what it published and
   * how long it took. */
  async source(
    ctx: Publisher,
  ): Promise<
    BundleSource & { published: { files: number; bytes: number; ms: number } }
  > {
    const t0 = performance.now();
    const todo = this.#uploads.filter(
      (u) => ctx.fileInfo(u.path, u.sha256) === undefined,
    );
    await Promise.all(todo.map((u) => ctx.publishFile(u.path, u.bytes)));
    const published = {
      files: todo.length,
      bytes: todo.reduce((n, u) => n + u.bytes.byteLength, 0),
      ms: Math.round(performance.now() - t0),
    };
    return { entry: this.entry, files: this.files, published };
  }
}

/** The session file store: FILES_ROOT, published to the host, when the host
 * gives one; else a folder in the temp folder, served by this process. */
export function sessionFileStore(
  env: Record<string, string | undefined>,
  name: string,
): SessionFileStore {
  const root = filesRootFrom(env);
  return root
    ? new FilesRootStore(root, { publish: agrtPublish })
    : new DiskFileStore(join(tmpdir(), `${name}-files`));
}
