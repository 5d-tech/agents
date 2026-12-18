// Starts the Pi Portal proxy with Bun's HTTP server. Built to dist/agent.js
// as the axe bundle entrypoint; `bun src/server.ts` also runs it from source.

import { existsSync, mkdtempSync } from "node:fs";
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
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import { bearerTokenFromEnv, parseJsonText } from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { createPiProxyServer, type PiProxyOptions } from "./pi.ts";

/** The bundle root: parent of dist/ when built, or parent of src/ in dev. */
function bundleRootFrom(here: string): string {
  const parent = join(here, "..");
  return existsSync(join(parent, "agent.json")) ? parent : process.cwd();
}

const bundleRoot = bundleRootFrom(dirname(fileURLToPath(import.meta.url)));
const filesRoot = filesRootFrom(process.env);

/** Session file storage: publishes through agrt in a sandbox, or serves from
 * a local temp directory outside one. */
function sessionFiles(): Pick<
  PiProxyOptions,
  "files" | "filesRoot" | "localFile"
> {
  if (filesRoot === undefined) {
    return {
      files: {
        store: new DiskFileStore(mkdtempSync(join(tmpdir(), "pi-files-"))),
      },
    };
  }
  const store = new FilesRootStore(filesRoot, { publish: agrtPublish });
  return {
    files: { store },
    filesRoot,
    localFile: (path, sha256) => store.localPath(path, sha256),
  };
}

/** The host's publish spool beside the restore record in $STATE_ROOT's parent. */
function publishSpool(): string | undefined {
  const stateRoot = process.env.STATE_ROOT;
  if (filesRoot === undefined || !stateRoot) return undefined;
  return join(dirname(stateRoot), ".agency-files.published.jsonl");
}

/** Where Pi's coding tools operate: a mounted project (AEX_PROJECT_DIR), then
 * persistent STATE_ROOT, then WORKSPACE_ROOT, then the current directory. */
function workspace(): string {
  const projectDir = process.env.AEX_PROJECT_DIR?.trim();
  if (projectDir) return projectDir;
  const stateRoot = process.env.STATE_ROOT?.trim();
  if (stateRoot) return stateRoot;
  return process.env.WORKSPACE_ROOT?.trim() || process.cwd();
}

const manifest = parseJsonText(
  await readFile(join(bundleRoot, "agent.json"), "utf8"),
);

const agent = createPiProxyServer({
  runtime: await connectPiRuntime(process.env, manifest),
  bearerToken: bearerTokenFromEnv(process.env),
  cwd: workspace(),
  agentDir: mkdtempSync(join(tmpdir(), "pi-agent-")),
  ...sessionFiles(),
});

const spool = publishSpool();
if (spool) followPublishSpool({ file: spool, server: agent });

const server = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number.parseInt(process.env.PORT ?? "8080", 10),
  fetch: agent.fetch,
  idleTimeout: 255,
});

console.log(`pi listening on http://localhost:${server.port}`);
