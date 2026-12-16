// The cockpit as a bundle: built from source into a temp folder, read once,
// and installed by a session. Its script reaches the client as a session
// file, published once per session, so the `setScene` event carries only
// small text.

import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  MemoryFileStore,
  OPENING_TURN_ID,
  parseFileReference,
  sceneBundleBytes,
} from "@portal-protocol/core/v1";
import { buildCockpit } from "../scripts/build-cockpit.ts";
import { currentSceneIn, maydayAgent } from "../src/agent.ts";
import { readSceneFolder } from "../src/scene-files.ts";

/** The most inline text a cockpit install may carry (the SDK's budget). */
const INLINE_BUDGET = 262_144;

const temp = await mkdtemp(join(tmpdir(), "mayday-cockpit-"));
const scriptBytes = await buildCockpit(temp);

afterAll(() => rm(temp, { recursive: true, force: true }));

/** Polls until `predicate` holds, or fails after five seconds. */
async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** The `fileAdded` events in a log. */
function fileAddeds(log: readonly AgentEvent[]): AgentEvent[] {
  return log.filter(({ payload }) => payload.type === "fileAdded");
}

test("the cockpit is a bundle whose script is a session file, published once per session", async () => {
  const cockpit = await readSceneFolder(temp);
  expect(cockpit.files["index.html"]?.text).toContain("cockpit.js");
  const script = cockpit.files["cockpit.js"];
  expect(script?.text).toBeUndefined();
  expect(script?.file ? parseFileReference(script.file)?.path : undefined).toBe(
    "scene-files/cockpit.js",
  );

  const agent = createAgentServer({
    ...maydayAgent({ cockpit, model: undefined, newSeed: () => 7 }),
    files: { store: new MemoryFileStore() },
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const session = await new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  }).createSession();
  await session.connect();
  try {
    await waitFor(() =>
      session.log.some(
        ({ payload }) =>
          payload.type === "turnEnd" && payload.turnId === OPENING_TURN_ID,
      ),
    );
    const install = session.log.find(
      ({ payload }) => payload.type === "setScene",
    )?.payload;
    if (install?.type !== "setScene") throw new Error("no cockpit");
    expect(install.html).toBeUndefined();
    expect(install.entry).toBe("index.html");
    expect(sceneBundleBytes(install.files ?? {})).toBeLessThanOrEqual(
      INLINE_BUDGET,
    );
    const added = fileAddeds(session.log).map(({ payload }) =>
      payload.type === "fileAdded" ? [payload.path, payload.size] : [],
    );
    expect(added).toEqual([["scene-files/cockpit.js", scriptBytes]]);

    // Declined and offered again: the same session already has the script.
    await session.rejectScene(install.sceneId);
    await waitFor(() => currentSceneIn(session.log) === undefined);
    await session.promptAndWait("ok, show me");
    expect(currentSceneIn(session.log)).toBeDefined();
    expect(fileAddeds(session.log)).toHaveLength(1);
  } finally {
    session.dispose();
    await server.stop(true);
  }
});
