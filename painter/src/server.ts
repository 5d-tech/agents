// Starts Painter with Bun's HTTP server. Built to dist/agent.js as the
// bundle's entrypoint; `bun src/server.ts` also runs it from source.
//
// In a sandbox, session files live in $FILES_ROOT and are published through
// agrt; the host's publish spool brings the person's uploads in. Outside one,
// they live in a temp folder.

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
import { connectPiRuntime, promptFiles } from "@5d-tech/agent-core/pi";
import { bearerTokenFromEnv, parseJsonText } from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { createPainter, type PainterOptions } from "./painter.ts";

/** The bundle root: parent of dist/ when built, or parent of src/ in dev. */
function bundleRootFrom(here: string): string {
  const parent = join(here, "..");
  return existsSync(join(parent, "agent.json")) ? parent : process.cwd();
}

const bundleRoot = bundleRootFrom(dirname(fileURLToPath(import.meta.url)));
const filesRoot = filesRootFrom(process.env);

/** Session file storage: through agrt in a sandbox, a temp folder outside one. */
function sessionFiles(): Pick<
  PainterOptions,
  "files" | "filesRoot" | "localFile"
> {
  if (filesRoot === undefined) {
    return {
      files: {
        store: new DiskFileStore(mkdtempSync(join(tmpdir(), "painter-files-"))),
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

const manifest = parseJsonText(
  await readFile(join(bundleRoot, "agent.json"), "utf8"),
);

const agent = createPainter({
  runtime: await connectPiRuntime(process.env, manifest),
  systemPrompt: await promptFiles(bundleRoot),
  bearerToken: bearerTokenFromEnv(process.env),
  cwd: process.env.STATE_ROOT?.trim() || process.cwd(),
  agentDir: mkdtempSync(join(tmpdir(), "painter-agent-")),
  ...sessionFiles(),
});

const spool = publishSpool();
if (spool) followPublishSpool({ file: spool, server: agent });

const server = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number.parseInt(process.env.PORT ?? "8080", 10),
  fetch: agent.fetch,
  // Above the SDK's 5-second heartbeat, so event streams stay open.
  idleTimeout: 255,
});

console.log(`painter listening on http://localhost:${server.port}`);
