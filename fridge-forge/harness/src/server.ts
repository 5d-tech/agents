// Starts Fridge-Forge's custom harness with Bun's HTTP server.

import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agrtPublish,
  aliasModelsFromManifest,
  createRuntimeTools,
  FilesRootStore,
  filesRootFrom,
  modelAccessFrom,
  runtimeAccessFrom,
  withModelAlias,
} from "@5d-tech/agent-core";
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import type { PiAgentServerOptions } from "@portal-protocol/core/pi";
import { bearerTokenFromEnv, parseJsonText } from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { DishPhotos } from "./dishPhoto.ts";
import { createFridgeForgeServer } from "./fridge-forge.ts";
import { GossipLane } from "./gossip.ts";
import { findBundleRoot } from "./paths.ts";
import { loadPrompts } from "./prompt.ts";

const root = findBundleRoot();
const manifest = parseJsonText(
  await readFile(join(root, "agent.json"), "utf8"),
);
const prompts = await loadPrompts(root);
const runtimeAccess = runtimeAccessFrom(process.env);
const modelAccess = modelAccessFrom(
  process.env,
  "default",
  aliasModelsFromManifest(manifest),
);
/** The optional `eyes` (vision) model that judges dish photos. */
function eyes() {
  try {
    return modelAccess ? withModelAlias(modelAccess, "eyes") : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The session files (the kitchen's images and the dish photos). With the
 * host's files folder ($FILES_ROOT), each file is written there and
 * published to the host (`agrt files publish`) before the agent announces
 * it, so the host serves it. Without one (a local run), the files are kept
 * in the temp folder and this process serves them.
 */
function sessionFiles(): Pick<
  PiAgentServerOptions,
  "files" | "filesRoot" | "localFile"
> {
  const filesRoot = filesRootFrom(process.env);
  if (!filesRoot)
    return {
      files: { store: new DiskFileStore(join(tmpdir(), "fridge-forge-files")) },
    };
  const store = new FilesRootStore(filesRoot, { publish: agrtPublish });
  return {
    files: { store },
    filesRoot,
    localFile: (path, sha256) => store.localPath(path, sha256),
  };
}

const agent = createFridgeForgeServer({
  ...sessionFiles(),
  runtime: await connectPiRuntime(process.env, manifest),
  root,
  // The host's token for Portal requests (axe agent-process.md, "Environment").
  bearerToken: bearerTokenFromEnv(process.env),
  cwd: process.env.WORKSPACE_ROOT ?? process.cwd(),
  agentDir: join(tmpdir(), "fridge-forge-pi"),
  mainPrompt: prompts.main,
  gossip: new GossipLane({
    access: modelAccess,
    runtimeTools: runtimeAccess ? createRuntimeTools(runtimeAccess) : undefined,
    prompt: prompts.gossip,
    // Test-only pacing overrides; unset in a real run.
    timing: {
      firstMs: Number(process.env.FF_GOSSIP_FIRST_MS) || undefined,
      betweenMs: Number(process.env.FF_GOSSIP_BETWEEN_MS) || undefined,
    },
  }),
  photos: new DishPhotos({
    eyes: eyes(),
    baseUrl: process.env.FF_OPENVERSE_URL || undefined,
  }),
});

const server = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number.parseInt(process.env.PORT ?? "8082", 10),
  fetch: agent.fetch,
  idleTimeout: 255,
});

console.log(`fridge-forge listening on http://localhost:${server.port}`);
