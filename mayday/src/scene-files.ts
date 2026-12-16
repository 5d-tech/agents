// The built cockpit (dist/cockpit) as a bundle, and the session files that
// carry its large text.
//
// The cockpit's JS is about 680 KiB: under the 1 MiB that a scene sends
// inline (Portal.md, "Scene bundles"), but sent inline it would ride in
// the session log, and in every replay of it. So the SDK's
// `sceneFilesFromDirectory` decides, once at start, which files stay inline
// and which are session files (text above 64 KiB, and the largest text while
// the inline text passes 256 KiB). It is given a publisher that only keeps
// the bytes: session files belong to one session, so nothing is published at
// start. Each session gets the files once, through `publishFile`, before the
// first `setScene` that names them; a later install in the same session
// (after a decline) names the versions it already has. The `setScene`
// event carries only small text.
//
// The store that holds the session files is the host's on Agency: with
// FILES_ROOT, the files are written there and each one is published with
// `agrt files publish <path>` (axe/specs/agency.md, "Session files"), so the
// host serves the scene's files. Without it (a local run), they are kept in
// the temp folder and this process serves them.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FilesRootStore, filesRootFrom } from "@5d-tech/agent-core";
import type {
  AgentEvent,
  SceneBundleFile,
  SessionFileStore,
  TurnOutputContext,
} from "@portal-protocol/core/v1";
import {
  DiskFileStore,
  type SceneDirectoryOptions,
  sceneFilesFromDirectory,
} from "@portal-protocol/core/v1/node";

/** One file of the scene that each session publishes: its bytes and their
 * SHA-256. */
export interface SceneUpload {
  bytes: Uint8Array;
  sha256: string;
}

/** The scene read once: the bundle's `files` (text inline, and a pinned
 * `files:` reference for each session file), and the bytes behind each
 * reference by session path. */
export interface SceneFolder {
  files: Record<string, SceneBundleFile>;
  uploads: Map<string, SceneUpload>;
}

/** What publishing the scene's files needs from a turn. */
export type ScenePublisher = Pick<
  TurnOutputContext,
  "publishFile" | "fileInfo"
>;

/** A scene with text only and nothing to publish (tests use it). */
export function inlineScene(
  files: Record<string, SceneBundleFile>,
): SceneFolder {
  return { files, uploads: new Map() };
}

/**
 * Reads the built scene once. The SDK's `sceneFilesFromDirectory` picks the
 * files that go to session files and checks the bundle; its publisher here
 * only keeps each file's bytes and SHA-256, so the references are pinned and
 * the same for every session. `options` passes the thresholds through
 * (tests lower them). Throws when the folder is not a valid bundle with
 * `index.html`.
 */
export async function readSceneFolder(
  root: string,
  options: Pick<
    SceneDirectoryOptions,
    "inlineTextMaxBytes" | "inlineTextBudgetBytes"
  > = {},
): Promise<SceneFolder> {
  const uploads = new Map<string, SceneUpload>();
  const files = await sceneFilesFromDirectory(root, {
    ...options,
    publishFile: async (path, bytes): Promise<AgentEvent> => {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      uploads.set(path, { bytes, sha256 });
      return {
        sessionId: "",
        payload: {
          type: "fileAdded",
          path,
          sha256,
          size: bytes.byteLength,
          mimeType: "application/octet-stream",
        },
      };
    },
  });
  return { files, uploads };
}

/**
 * The bundle's `files` for one install in a session. A file that the session
 * does not have at the same SHA-256 is published first, so its `fileAdded`
 * comes before the `setScene` that names it; a file it has is not published
 * again.
 */
export async function sceneFilesFor(
  folder: SceneFolder,
  ctx: ScenePublisher,
): Promise<Record<string, SceneBundleFile>> {
  for (const [path, upload] of folder.uploads)
    if (ctx.fileInfo(path, upload.sha256) === undefined)
      await ctx.publishFile(path, upload.bytes);
  return folder.files;
}

/** Gives one file that the store wrote in FILES_ROOT to the host with
 * `agrt files publish <path>`. It rejects when the command fails, so no one
 * is told about bytes the host cannot serve. */
function publishToHost(path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      "agrt",
      ["files", "publish", path],
      { timeout: 60_000 },
      (error, _stdout, stderr) =>
        error
          ? reject(
              new Error(
                `agrt files publish failed: ${stderr.trim() || error.message}`,
              ),
            )
          : resolve(),
    );
  });
}

/** The session file store: FILES_ROOT published to the host when the host
 * names one, else a folder in the temp folder. */
export function sessionFileStore(
  env: Record<string, string | undefined>,
): SessionFileStore {
  const root = filesRootFrom(env);
  return root
    ? new FilesRootStore(root, { publish: publishToHost })
    : new DiskFileStore(join(tmpdir(), "mayday-files"));
}
