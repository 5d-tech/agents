// The scene's large text reaches the client as session files: read once at
// start, published by each session the first time it installs the scene,
// and not again when the same session installs it again. The folder is a
// stand-in for the Vite build (dist/scene is not built in CI) with a JS file
// of the build's size.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(30_000);

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  MemoryFileStore,
  parseFileReference,
  sceneBundleBytes,
} from "@portal-protocol/core/v1";
import { blackjackAgent } from "../../src/agent/brain.ts";
import { loadPrompts } from "../../src/agent/prompts.ts";
import { readSceneFolder } from "../../src/agent/scene-files.ts";

const prompts = loadPrompts();
/** The size of the build's JS when this test was written. */
const JS_BYTES = 1_250_683;
const INLINE_BUDGET = 262_144;
const JS_PATH = "assets/index.js";

const root = await mkdtemp(join(tmpdir(), "black-jack-scene-"));
await mkdir(join(root, "assets"));
await writeFile(
  join(root, "index.html"),
  '<!doctype html><script type="module" src="./assets/index.js"></script><link rel="stylesheet" href="./assets/index.css">',
);
await writeFile(join(root, JS_PATH), `// ${"x".repeat(JS_BYTES - 4)}\n`);
await writeFile(join(root, "assets/index.css"), "body{margin:0}");

afterAll(() => rm(root, { recursive: true, force: true }));

/** Polls until `predicate` holds, or fails after five seconds. */
async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** The `fileAdded` events in a log. */
function fileAddeds(log: readonly AgentEvent[]): AgentEvent[] {
  return log.filter((event) => event.payload.type === "fileAdded");
}

/** The `setScene` payloads in a log. */
function setScenes(log: readonly AgentEvent[]) {
  return log.flatMap((event) =>
    event.payload.type === "setScene" ? [event.payload] : [],
  );
}

describe("the scene folder", () => {
  test("keeps the large JS as a pinned session file and the inline text under 256 KiB", async () => {
    const scene = await readSceneFolder(root);
    const js = scene.files[JS_PATH];
    expect(js?.text).toBeUndefined();
    const reference = js?.file ? parseFileReference(js.file) : undefined;
    expect(reference?.path).toBe(`scene-files/${JS_PATH}`);
    expect(reference?.sha256).toBe(
      scene.uploads.get(`scene-files/${JS_PATH}`)?.sha256,
    );
    expect(scene.files["index.html"]?.text).toContain("index.js");
    expect(sceneBundleBytes(scene.files)).toBeLessThanOrEqual(INLINE_BUDGET);
    expect([...scene.uploads.keys()]).toEqual([`scene-files/${JS_PATH}`]);
  });
});

describe("a session", () => {
  test("publishes the JS once at its first install, and nothing when it installs the scene again", async () => {
    const scene = await readSceneFolder(root);
    const agent = createAgentServer({
      ...blackjackAgent({ prompts, scene }),
      files: { store: new MemoryFileStore() },
    });
    const server = Bun.serve({ port: 0, fetch: agent.fetch });
    const client = new AgentClient({
      baseUrl: `http://localhost:${server.port}`,
    });
    const session = await client.createSession();
    await session.connect();
    try {
      await waitFor(
        () => session.log.some((e) => e.payload.type === "turnEnd"),
        "opening turn",
      );
      const first = setScenes(session.log)[0];
      if (!first) throw new Error("no scene");
      expect(fileAddeds(session.log)).toHaveLength(1);
      const added = fileAddeds(session.log)[0]?.payload;
      expect(added?.type === "fileAdded" && added.path).toBe(
        `scene-files/${JS_PATH}`,
      );
      expect(added?.type === "fileAdded" && added.size).toBe(JS_BYTES);
      expect(sceneBundleBytes(first.files ?? {})).toBeLessThanOrEqual(
        INLINE_BUDGET,
      );

      await session.rejectScene(first.sceneId);
      await waitFor(
        () => session.log.some((e) => e.payload.type === "removeScene"),
        "removal",
      );
      await session.promptAndWait("let's play again");
      const scenes = setScenes(session.log);
      expect(scenes).toHaveLength(2);
      expect(scenes[1]?.files?.[JS_PATH]).toEqual(first.files?.[JS_PATH]);
      expect(fileAddeds(session.log)).toHaveLength(1);
    } finally {
      session.dispose();
      await server.stop(true);
    }
  });
});
