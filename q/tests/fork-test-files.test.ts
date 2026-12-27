// A fork in the test window can use Portal files: the child gets its own per-run FILES_ROOT inside the fork's directory (without it
// every file command, and so `q.fork({action:"start"})` saving its snapshot, failed with "invalid-command: this agent has no files").
// Real built fork and real Portal server; only the model upstream is a fake. Deliberate change: the child's environment had no files.
import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import {
  FORK_TEST_ENV_KEYS,
  FORK_TEST_FILES_PREFIX,
  ForkHost,
} from "../src/fork-test.ts";
import { createForkFixture } from "./fork-test-fixture.ts";

setDefaultTimeout(60_000);

const { BROKER_TOKEN, forkDir, fakeBroker, readEnv } =
  await createForkFixture();

async function withHost<T>(fn: (host: ForkHost) => Promise<T>): Promise<T> {
  const broker = fakeBroker({ usage: true });
  const host = ForkHost.create({
    forkDir,
    budgetUsd: 5,
    model: { completionsUrl: broker.url, bearer: BROKER_TOKEN },
    startupTimeoutMs: 20_000,
    onHalt: () => {},
  });
  try {
    await host.launch();
    expect(await host.connect(() => false)).toBe(true);
    return await fn(host);
  } finally {
    await host.close();
    broker.stop();
  }
}

test("a fork in the test window can save files: its file store is a per-run folder inside the fork's directory, removed with the run", async () => {
  let filesRoot = "";
  await withHost(async (host) => {
    // The real Portal server accepts a file command (this was `invalid-command: this agent has no files`).
    const { file } = await host.session!.uploadFile(new Blob(["hello files"]), {
      name: "note.txt",
    });
    filesRoot = (await readEnv()).FILES_ROOT ?? "";
    expect(FORK_TEST_ENV_KEYS).toContain("FILES_ROOT");
    // Isolation: the folder is under the fork's own directory (not a shared or host path, not the parent's own FILES_ROOT).
    expect(filesRoot).not.toBe("");
    expect(dirname(filesRoot)).toBe(forkDir);
    expect(
      filesRoot.slice(forkDir.length + 1).startsWith(FORK_TEST_FILES_PREFIX),
    ).toBe(true);
    expect(
      realpathSync(filesRoot).startsWith(`${realpathSync(forkDir)}${sep}`),
    ).toBe(true);
    expect(filesRoot).not.toBe(process.env.FILES_ROOT);
    expect(readFileSync(join(filesRoot, file.path), "utf8")).toBe(
      "hello files",
    );
    expect(
      (await host.session!.listFiles()).files.map((f) => f.path),
    ).toContain(file.path);
  });
  expect(existsSync(filesRoot)).toBe(false);
});

test("each run gets its own empty files folder: nothing from an earlier run is visible", async () => {
  const roots: string[] = [];
  for (const name of ["first.txt", "second.txt"]) {
    await withHost(async (host) => {
      const env = await readEnv();
      roots.push(env.FILES_ROOT ?? "");
      expect((await host.session!.listFiles()).files).toEqual([]);
      await host.session!.uploadFile(new Blob([name]), { name });
    });
  }
  expect(roots[0]).not.toBe(roots[1]);
  expect(roots.every((r) => r !== "" && !existsSync(r))).toBe(true);
});
