// The layers' rule: engine/ never imports from onboarding/ or agents/, and
// onboarding/ never imports from agents/. The engine is meant for other
// agents too, so it can't know about Welcome.

import { expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** Every source file under a folder (scripts, styles, pages), skipping built output. */
async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(ROOT, dir), {
    withFileTypes: true,
    recursive: true,
  })) {
    const path = join(e.parentPath, e.name);
    if (
      !e.isFile() ||
      path.includes("/dist/") ||
      path.includes("/node_modules/")
    )
      continue;
    if (/\.(ts|js|mjs|html|css)$/.test(e.name)) out.push(path);
  }
  return out;
}

/** Where each relative import or link in a file points, as a repository path. */
async function targets(file: string): Promise<string[]> {
  const text = await readFile(file, "utf8");
  const specs = [
    ...text.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g),
    ...text.matchAll(/(?:src|href)="(\.{1,2}\/[^"]+)"/g),
  ].map((m) => m[1] ?? "");
  return specs.map((s) => relative(ROOT, resolve(dirname(file), s)));
}

const RULES: [string, string[]][] = [
  ["engine", ["onboarding", "agents"]],
  ["onboarding", ["agents"]],
];

for (const [layer, forbidden] of RULES) {
  test(`${layer}/ doesn't import from ${forbidden.join(" or ")}/`, async () => {
    const bad: string[] = [];
    for (const file of await sources(layer))
      for (const t of await targets(file))
        if (forbidden.some((f) => t === f || t.startsWith(`${f}/`)))
          bad.push(`${relative(ROOT, file)} → ${t}`);
    expect(bad).toEqual([]);
  });
}
