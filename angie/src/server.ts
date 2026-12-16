// Starts Angie with Bun's HTTP server. Built to bundle/dist/agent.js, the
// agent file's entrypoint; `bun src/server.ts` also runs it from source.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  agrtPublish,
  FilesRootStore,
  filesRootFrom,
  followPublishSpool,
} from "@5d-tech/agent-core";
import { connectPiRuntime, promptFiles } from "@5d-tech/agent-core/pi";
import { bearerTokenFromEnv, parseJsonText } from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { type AngieOptions, createAngieServer } from "./angie.ts";

/** The bundle folder: the parent of dist/ when built, ../bundle from src/. */
function bundleRootFrom(here: string): string {
  const parent = join(here, "..");
  return existsSync(join(parent, "agent.json"))
    ? parent
    : join(parent, "bundle");
}

const bundleRoot = bundleRootFrom(dirname(fileURLToPath(import.meta.url)));
const skillPaths = [join(bundleRoot, "skills")].filter((folder) =>
  existsSync(folder),
);

/** The session files folder the host names; none for a local run. */
const filesRoot = filesRootFrom(process.env);

/** The session file options of the server. With a files folder, each file
 * the store writes is published to the host (`agrt files publish`) before
 * the server announces it. Without one, files live in the temp folder and
 * Angie serves them herself. */
function sessionFiles(): Pick<
  AngieOptions,
  "files" | "filesRoot" | "localFile"
> {
  if (filesRoot === undefined)
    return {
      files: { store: new DiskFileStore(join(tmpdir(), "angie-files")) },
    };
  const store = new FilesRootStore(filesRoot, { publish: agrtPublish });
  return {
    files: { store },
    filesRoot,
    localFile: (path, sha256) => store.localPath(path, sha256),
  };
}

/** The host's publish spool (agency.md, "Session files"), beside the
 * restore record in the parent of $STATE_ROOT. */
function publishSpool(): string | undefined {
  const stateRoot = process.env.STATE_ROOT;
  if (filesRoot === undefined || !stateRoot) return undefined;
  return join(dirname(stateRoot), ".agency-files.published.jsonl");
}

/** Where Angie works: the state folder, which the host restores before
 * she starts and saves after each turn, so what she builds outlives the
 * sandbox and her bundle stays as it was packed. A local run without one
 * works in the bundle root. */
function workspace(): string {
  const stateRoot = process.env.STATE_ROOT?.trim();
  if (stateRoot) return stateRoot;
  return process.env.WORKSPACE_ROOT?.trim() || process.cwd();
}

const manifest = parseJsonText(
  await readFile(join(bundleRoot, "agent.json"), "utf8"),
);
const opening = (
  await readFile(join(bundleRoot, "OPENING.md"), "utf8").catch(() => "")
).trim();

const agent = createAngieServer({
  runtime: await connectPiRuntime(process.env, manifest),
  bearerToken: bearerTokenFromEnv(process.env),
  systemPrompt: await promptFiles(bundleRoot),
  openingPrompt: opening || undefined,
  cwd: workspace(),
  agentDir: join(tmpdir(), "angie-pi"),
  skillPaths,
  ...sessionFiles(),
});

// Each file the host publishes from $FILES_ROOT gets its fileAdded.
const spool = publishSpool();
if (spool) followPublishSpool({ file: spool, server: agent });

const server = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number.parseInt(process.env.PORT ?? "8082", 10),
  fetch: agent.fetch,
  idleTimeout: 255,
});

console.log(`angie listening on http://localhost:${server.port}`);
