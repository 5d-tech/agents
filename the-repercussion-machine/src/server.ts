// The entrypoint: reads the agent folder, connects to the runtime and serves
// the Scholar. Built to dist/agent.js (`bun run build`); `bun src/server.ts`
// also runs it from source.

import { mkdtempSync } from "node:fs";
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
import { createRepercussionMachine } from "./agent.ts";
import { scholarPrompt } from "./prompt.ts";

/** The agent folder: the parent of src/ or of dist/. */
const bundleRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The session files folder the host names; none for a local run. */
const filesRoot = filesRootFrom(process.env);

/** The session file options. With a files folder, each file the store
 * writes is published to the host (`agrt files publish`) before the server
 * announces it: the scene's large files go this way. Without one, files
 * live in a temp folder. */
function sessionFiles() {
  if (filesRoot === undefined)
    return {
      files: {
        store: new DiskFileStore(
          mkdtempSync(join(tmpdir(), "repercussion-files-")),
        ),
      },
    };
  const store = new FilesRootStore(filesRoot, { publish: agrtPublish });
  return {
    files: { store },
    filesRoot,
    localFile: (path: string, sha256?: string) => store.localPath(path, sha256),
  };
}

const manifest = parseJsonText(
  await readFile(join(bundleRoot, "agent.json"), "utf8"),
);
const opening = (await readFile(join(bundleRoot, "OPENING.md"), "utf8")).trim();

const agent = createRepercussionMachine({
  runtime: await connectPiRuntime(process.env, manifest),
  bearerToken: bearerTokenFromEnv(process.env),
  systemPrompt: scholarPrompt(bundleRoot),
  openingPrompt: opening,
  cwd: bundleRoot,
  agentDir: mkdtempSync(join(tmpdir(), "repercussion-pi-")),
  ...sessionFiles(),
});

// Each file the host publishes from $FILES_ROOT gets its fileAdded
// (agency.md, "Session files"): the spool is beside $STATE_ROOT.
const stateRoot = process.env.STATE_ROOT?.trim();
if (filesRoot !== undefined && stateRoot)
  followPublishSpool({
    file: join(dirname(stateRoot), ".agency-files.published.jsonl"),
    server: agent,
  });

Bun.serve({
  hostname: process.env.HOST,
  port: Number(process.env.PORT ?? 8080),
  fetch: agent.fetch,
  // Above the SDK's 5-second heartbeat, so event streams stay open.
  idleTimeout: 255,
});
