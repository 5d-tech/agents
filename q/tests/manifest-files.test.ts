// Q's release allowlist admits the runtime and fork review inputs and leaves out checkout tooling.
// Uses the real manifest and SDK matcher, including when no build outputs exist yet.

import { expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { compileFilesFilter, parseManifest } from "@axe-protocol/core";
import { z } from "zod";
import { readWire } from "./wire-fixture.ts";

const root = new URL("../", import.meta.url);
const manifest = parseManifest(
  await Bun.file(new URL("agent.json", root)).text(),
);
const files: readonly string[] = manifest.files ?? [];
const runtimes = ["dist/server.js", "dist/child.js"];

test("every literal release path other than the generated runtimes exists", () => {
  const literal = files.filter(
    (entry) => !/[*?[]/.test(entry) && !runtimes.includes(entry),
  );
  expect(literal.length).toBeGreaterThan(0);
  expect(literal.filter((entry) => !existsSync(new URL(entry, root)))).toEqual(
    [],
  );
});

test("the release allowlist keeps the runtime and editable fork inputs", () => {
  const filter = compileFilesFilter(
    files,
    (path) =>
      statSync(new URL(path, root), { throwIfNoEntry: false })?.isDirectory() ??
      false,
  );
  const required = [
    ...runtimes,
    "bun.lock",
    "scene/terminal.js",
    "scene/terminal.bundle.js",
    "src/server.ts",
    "tests/execute.test.ts",
    "tests/fixtures/context-metrics.js",
    "tests/fixtures/preview-palettes.ts",
    "tests/fixtures/saved-results-memory.ts",
    "vendor/LICENSE.protocols",
    "docs/TESTING.md",
    "icon.png",
  ];
  const checkoutOnly = [
    "dist/server.js.map",
    "dist/child.js.map",
    "art/cover.png",
    "probe/terminal-preview.ts",
    "scripts/preview-scene.ts",
    "scripts/mutate.ts",
    "scripts/mutate-context.ts",
  ];
  expect(checkoutOnly.filter(filter.includes)).toEqual([]);
  expect(required.filter((path) => !filter.includes(path))).toEqual([]);
});

test("the window's upload limits match the session's", async () => {
  const win = readWire(
    await import("../scene/fork-window.js"),
    z.looseObject({
      PIECE_BYTES: z.number(),
      FILE_MAX_BYTES: z.number(),
      MESSAGE_FILES_MAX: z.number(),
    }),
  );
  const s = await import("../src/fork-session.ts");
  expect(win.PIECE_BYTES).toBe((s.SESSION_FILE_PIECE_CHARS / 4) * 3);
  expect(win.FILE_MAX_BYTES).toBe(s.SESSION_FILE_MAX_BYTES);
  expect(win.MESSAGE_FILES_MAX).toBe(s.MESSAGE_FILES_MAX);
});
