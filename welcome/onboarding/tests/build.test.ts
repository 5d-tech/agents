// What a build must not carry: the folder it was built in, which names the
// person who built it.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const REPO = join(ROOT, "..");

test("the built agent doesn't say where it was built", async () => {
  for (const file of ["agent.js", "stage.html"]) {
    const text = await readFile(
      join(ROOT, "agents", "welcome", "dist", file),
      "utf8",
    );
    expect(text.includes(REPO)).toBe(false);
  }
});
