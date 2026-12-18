// The chalk skill in this agent's bundle is a copy of chalk/skills/chalk
// (the scene inlines its chalk.js). When chalk changes, copy it again:
//   rm -rf .agents/skills/chalk && cp -R ../chalk/skills/chalk .agents/skills/chalk

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const source = join(import.meta.dir, "..", "..", "chalk", "skills", "chalk");
const copy = join(import.meta.dir, "..", ".agents", "skills", "chalk");

/** Every file under `root`, as relative path → contents. */
function tree(root: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  }))
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files.set(relative(root, path), readFileSync(path, "utf8"));
    }
  return files;
}

test("the bundled chalk skill matches chalk/skills/chalk", () => {
  const want = tree(source);
  const have = tree(copy);
  expect([...have.keys()].sort()).toEqual([...want.keys()].sort());
  for (const [path, text] of want)
    expect(have.get(path) === text, `${path} differs`).toBe(true);
});
