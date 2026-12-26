// The manifest's files allowlist names only files that exist; a deleted probe left behind fails here.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { z } from "zod";
import { readJsonTexts, readWire } from "./wire-fixture.ts";

const root = new URL("../", import.meta.url).pathname;
const manifest = await Bun.file(`${root}agent.json`).json();

test("every literal path in the manifest's files list exists", () => {
  const literal = readJsonTexts(manifest.files).filter(
    (entry) => !/[*?[]/.test(entry),
  );
  expect(literal.length).toBeGreaterThan(0);
  expect(literal.filter((entry) => !existsSync(root + entry))).toEqual([]);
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
