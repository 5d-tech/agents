// The docs Welcome can read (onboarding/reference/, from scripts/docs.ts):
// the public site's navigation, minus EXCLUDED, with the cut passages gone and
// nothing internal-looking in it; and the tools read only those pages.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  BANNED,
  EXCLUDED,
  guard,
  navPages,
  OUT,
  SITE,
} from "../../scripts/docs.ts";
import { docsTools, openDocs } from "../docs-tools.ts";

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }))
    if (e.isDirectory()) out.push(...(await walk(join(dir, e.name))));
    else out.push(relative(OUT, join(dir, e.name)));
  return out;
}

// Needs a protocols checkout (scripts/docs.ts, PROTOCOLS); skipped without one.
test.skipIf(!existsSync(SITE))(
  "the reference is the site's navigation, minus what's left out, and nothing else",
  async () => {
    const nav = (await navPages())
      .filter(({ file }) => !EXCLUDED.some((x) => x.page.test(file)))
      .map(({ file }) => file.replace(/\.mdx$/, "").replace(/\/index$/, ""));
    expect(nav.length).toBeGreaterThan(15);
    const files = (await walk(OUT)).sort();
    expect(files).toEqual([...nav.map((p) => `${p}.md`), "index.json"].sort());
    // never the Agency host's internals, nor the raw specifications
    expect(files.some((f) => f.includes("implementation-notes"))).toBe(false);
    expect(files.some((f) => f.includes("specification"))).toBe(false);
  },
);

test("the cut passages are gone, and nothing internal is left", async () => {
  const all = (
    await Promise.all(
      (await walk(OUT)).map((f) => readFile(join(OUT, f), "utf8")),
    )
  ).join("\n");
  for (const [, re] of BANNED) expect(all).not.toMatch(re);
  expect(all).not.toContain("ghcr.io/5d-tech");
  expect(all).not.toContain("scene URL token");
  expect(all).not.toContain("until it is switched on");
  // what stays: the protocol itself
  expect(all).toContain("a scene is an HTML document");
  // no site components or imports left
  expect(all).not.toMatch(/<(Callout|Cards?|CodeBlockTab|include)\b/);
});

test("the guard catches what it should", () => {
  expect(() => guard("t", "see staging.agency")).toThrow();
  expect(() => guard("t", "mail ops@5d.tech")).toThrow();
  expect(() => guard("t", "ghcr.io/5d-tech/silver/agrt")).toThrow();
  expect(() => guard("t", "it's in ~/.local/bin")).not.toThrow();
});

test("the tools read only pages in the index", async () => {
  const docs = await openDocs(OUT);
  expect(docs.list).toContain("protocols/portal/scenes");
  expect(await docs.read("protocols/portal/scenes")).toStartWith("# Scenes");
  expect(await docs.read("/docs/tutorials/first-agent.mdx")).toStartWith("# ");
  for (const path of ["../SYSTEM", "../../agent.json", "/etc/passwd", "nope"])
    await expect(docs.read(path)).rejects.toThrow("no page");
  const tools = await docsTools(OUT);
  expect(tools.map((t) => t.name)).toEqual(["docs_index", "docs_read"]);
});
