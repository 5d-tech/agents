// Starts morphy with Bun's HTTP server.

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  agrtPublish,
  agrtPull,
  agrtSync,
  aliasModelsFromManifest,
  FilesRootStore,
  filesRootFrom,
  followPublishSpool,
  modelAccessFrom,
  withModelAlias,
} from "@5d-tech/agent-core";
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import { bearerTokenFromEnv, parseJsonText } from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import type { PiAgentOptions } from "./agent.ts";
import { brokerDesignAsk, Designer } from "./designer.ts";
import { describeCalls } from "./memory/describe.ts";
import { Memory } from "./memory/memory.ts";
import { MemoryFiles, memoryDir } from "./memory/store.ts";
import { brokerAsk, Summarizer } from "./memory/summarizer.ts";
import { createMorphyServer } from "./morphy.ts";
import { ScreenStore } from "./saved.ts";
import { setTimingLog } from "./timing.ts";

const bundleRoot = fileURLToPath(new URL("..", import.meta.url));
// The conventional skills folders (axe/specs/file-format.md §5.3), in order.
const skillPaths = [".agents/skills", "skills"]
  .map((folder) => join(bundleRoot, folder))
  .filter((folder) => existsSync(folder));

// Libraries canvas scripts can load: dist/libraries/<name>.js.
const librariesDir = join(bundleRoot, "dist", "libraries");
const libraries = new Map<string, string>();
for (const file of existsSync(librariesDir) ? await readdir(librariesDir) : [])
  if (file.endsWith(".js"))
    libraries.set(
      file.slice(0, -3),
      await readFile(join(librariesDir, file), "utf8"),
    );

/** How long after a save the state folder is synced, so a burst of saves
 * syncs once. */
const SYNC_DELAY_MS = 2_000;
/** The longest a save waits for a sync while more saves keep coming. */
const SYNC_MAX_WAIT_MS = 10_000;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
/** When the oldest save not yet synced happened. */
let unsyncedSince: number | undefined;

/** Commits the state folder with `agrt files sync`: 2 s after the last
 * save, and never more than 10 s after the first one not yet synced.
 * Outside a sandbox there is no agrt, and nothing is kept. */
function syncStateSoon(): void {
  const now = Date.now();
  unsyncedSince ??= now;
  const wait = Math.max(
    0,
    Math.min(SYNC_DELAY_MS, unsyncedSince + SYNC_MAX_WAIT_MS - now),
  );
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    unsyncedSince = undefined;
    agrtSync().catch((error: Error) =>
      console.error(`morphy: the state sync failed: ${error.message}`),
    );
  }, wait);
}

/** The session files folder that the host names ($FILES_ROOT, or the older
 * $ARTIFACTS_ROOT); none for a local run. */
const filesRoot = filesRootFrom(process.env);

/** The session files (the canvas's images, and the files the model writes
 * and publishes). With a files folder, they are written there and each one
 * is published to the host, so the host serves them and keeps them after
 * the sandbox. Without one (a local run), they are in the temp folder and
 * morphy serves them itself. */
const filesStore = filesRoot
  ? // Each file the store writes goes to the host (`agrt files publish`)
    // before the server announces it, so no one is told about bytes the host
    // cannot serve.
    new FilesRootStore(filesRoot, { publish: agrtPublish })
  : undefined;

/** The session file options of the server. */
function sessionFiles(): Pick<
  PiAgentOptions,
  "files" | "filesRoot" | "localFile"
> {
  if (filesRoot === undefined || filesStore === undefined)
    return {
      files: { store: new DiskFileStore(join(tmpdir(), "morphy-files")) },
    };
  return {
    files: { store: filesStore },
    filesRoot,
    localFile: (path, sha256) => filesStore.localPath(path, sha256),
  };
}

/** The host's publish spool (axe/specs/agency.md, "Session files"): one
 * line for each file the host published from $FILES_ROOT, beside the
 * restore record in the parent of $STATE_ROOT. */
function publishSpool(): string | undefined {
  const stateRoot = process.env.STATE_ROOT;
  if (filesRoot === undefined || !stateRoot) return undefined;
  return join(dirname(stateRoot), ".agency-files.published.jsonl");
}

setTimingLog((line) => console.log(line));

const manifest = parseJsonText(
  await readFile(join(bundleRoot, "agent.json"), "utf8"),
);

// The runtime keeps $STATE_ROOT for its state scope (one chat, or one
// person and agent across chats): saved screens and the memory live there.
const stateRoot = process.env.STATE_ROOT;
const screens = stateRoot
  ? new ScreenStore(stateRoot, syncStateSoon)
  : undefined;

/** The memory's summaries come from the `summary` alias in agent.json. */
function summarizer(): Summarizer | undefined {
  const access = modelAccessFrom(
    process.env,
    "default",
    aliasModelsFromManifest(manifest ?? undefined),
  );
  if (!access) return undefined;
  try {
    return new Summarizer(brokerAsk(withModelAlias(access, "summary")));
  } catch (error) {
    console.error(
      `morphy: no summary model, memory lines are cut from the turns: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

/** The canvas's screens come from the `design` alias in agent.json. */
async function designer(): Promise<Designer | undefined> {
  const access = modelAccessFrom(
    process.env,
    "default",
    aliasModelsFromManifest(manifest ?? undefined),
  );
  if (!access) return undefined;
  try {
    return new Designer(
      await readFile(join(bundleRoot, "DESIGN.md"), "utf8"),
      brokerDesignAsk(withModelAlias(access, "design")),
    );
  } catch (error) {
    console.error(
      `morphy: no designer, the model writes screens itself: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

/** Pulls what other chats saved into the state folder, with `agrt files
 * pull`. It applies only while this chat has nothing unsynced, so it is
 * skipped while a save waits for its sync. */
function pullState(): Promise<void> {
  if (unsyncedSince !== undefined) return Promise.resolve();
  return agrtPull().catch((error: Error) =>
    console.error(`morphy: the state pull failed: ${error.message}`),
  );
}

const memory = stateRoot
  ? new Memory({
      files: new MemoryFiles(memoryDir(stateRoot), syncStateSoon),
      summarizer: summarizer(),
      describe: describeCalls((title) => screens?.pathOf(title)),
      refresh: pullState,
    })
  : undefined;

const agent = createMorphyServer({
  runtime: await connectPiRuntime(process.env, manifest),
  bearerToken: bearerTokenFromEnv(process.env),
  systemPrompt: await readFile(join(bundleRoot, "SYSTEM.md"), "utf8"),
  cwd: process.env.WORKSPACE_ROOT ?? process.cwd(),
  agentDir: join(tmpdir(), "morphy-pi"),
  skillPaths,
  canvas: {
    html: await readFile(join(bundleRoot, "dist", "canvas.html"), "utf8"),
    // The welcome picks one of each at random: an app, a restyle and a
    // task, in turn.
    suggestions: [
      "Build me a workout tracker I can log sets in",
      "Make this canvas dark with a neon green accent",
      "Research the best e-bikes under $2,000 and compare them",
      "Make a monthly budget I can fill in",
      "Give this canvas a warm newspaper look",
      "Plan a three-day trip to Lisbon",
      "Build a habit tracker for this week",
      "Restyle everything in soft pastels",
      "Draft a polite email asking for a deadline extension",
      "Build a reading list that tracks my progress",
      "Make the canvas feel like a retro terminal",
      "Find three good beginner houseplants and how to keep them alive",
      "Make a meal planner for the week with a shopping list",
      "Give everything big type and lots of white space",
      "Explain how mortgages work, with a calculator I can play with",
      "Build a countdown to my next vacation",
      "Switch to a dark theme with a warm orange accent",
      "Compare the three most popular note-taking apps",
    ],
    libraries,
    screens,
    designer: await designer(),
  },
  memory,
  ...sessionFiles(),
});

// Each file the host publishes from $FILES_ROOT (a file the model wrote
// there and did not publish itself, say) gets its fileAdded.
const spool = publishSpool();
if (spool) followPublishSpool({ file: spool, server: agent });

const server = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number.parseInt(process.env.PORT ?? "8082", 10),
  fetch: agent.fetch,
  idleTimeout: 255,
});

console.log(`morphy listening on http://localhost:${server.port}`);
