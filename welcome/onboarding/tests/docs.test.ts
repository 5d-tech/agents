// The docs Welcome can read (onboarding/reference/, from scripts/docs.ts):
// the public site's navigation, minus EXCLUDED, and the repository's guide
// files, each with its online link, with the cut passages gone and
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
  placeComponents,
  REPO_FILES,
  REPO_URL,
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
  "the reference is the site's navigation, minus what's left out, the repository's guides, and nothing else",
  async () => {
    const nav = (await navPages())
      .filter(({ file }) => !EXCLUDED.some((x) => x.page.test(file)))
      .map(({ file }) => file.replace(/\.mdx$/, "").replace(/\/index$/, ""));
    expect(nav.length).toBeGreaterThan(15);
    const files = (await walk(OUT)).sort();
    const repo = REPO_FILES.map((r) => `${r.path}.md`);
    expect(files).toEqual(
      [...nav.map((p) => `${p}.md`), ...repo, "index.json"].sort(),
    );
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
  expect(all).not.toMatch(/^import .*\/components\//m);
  expect(all).not.toMatch(/^<[A-Z]\w*[^>]*\/>$/m);
});

test("Getting started has the prompt it says to copy", async () => {
  const page = await readFile(join(OUT, "getting-started.md"), "utf8");
  expect(page).toContain("```text\nHelp me run or build an agent with aex.");
  expect(page).toContain("npm install --global @5d-tech/aex-cli");
  expect(page).toContain("https://app.agency/agents");
});

test("a site component the packer doesn't know stops it", async () => {
  const page = 'import { New } from "../../components/New.tsx";\n\n<New />\n';
  await expect(placeComponents("a.mdx", page)).rejects.toThrow("<New>");
  expect(await placeComponents("a.mdx", "No components.")).toBe(
    "No components.",
  );
});

test("every page starts with its online link, and has no other", async () => {
  for (const f of await walk(OUT)) {
    if (!f.endsWith(".md")) continue;
    const text = await readFile(join(OUT, f), "utf8");
    const path = f.replace(/\.md$/, "");
    const url = text.match(/^# .+\n\nOnline: (\S+)\n/)?.[1];
    if (path.startsWith("repo")) expect(url).toStartWith(REPO_URL);
    else
      expect(url).toBe(
        path === "index"
          ? "https://app.agency/docs"
          : `https://app.agency/docs/${path}`,
      );
    // links in the text are reduced to their words
    expect(text.match(/\]\((https?:|\.|\/)/g)).toBeNull();
  }
  expect(
    (await readFile(join(OUT, "repo/install.md"), "utf8")).split("\n")[2],
  ).toBe(`Online: ${REPO_URL}/blob/main/INSTALL.md`);
  expect((await readFile(join(OUT, "repo.md"), "utf8")).split("\n")[2]).toBe(
    `Online: ${REPO_URL}`,
  );
});

test("the guard catches what it should", () => {
  expect(() => guard("t", "see staging.agency")).toThrow();
  expect(() => guard("t", "mail ops@5d.tech")).toThrow();
  expect(() => guard("t", "ghcr.io/5d-tech/image")).toThrow();
  expect(() => guard("t", "in ~/.config/old/config.json")).toThrow();
  expect(() => guard("t", "in ~/.config/aex/config.json")).not.toThrow();
  expect(() => guard("t", "it's in ~/.local/bin")).not.toThrow();
});

test("the tools read only pages in the index", async () => {
  const docs = await openDocs(OUT);
  expect(docs.list).toContain("protocols/portal/scenes");
  expect(docs.list).toContain("repo/install (Repository)");
  expect(await docs.read("protocols/portal/scenes")).toStartWith("# Scenes");
  expect(await docs.read("/docs/tutorials/first-agent.mdx")).toStartWith("# ");
  for (const path of ["../SYSTEM", "../../agent.json", "/etc/passwd", "nope"])
    await expect(docs.read(path)).rejects.toThrow("no page");
  const tools = await docsTools(OUT);
  expect(tools.map((t) => t.name)).toEqual(["docs_index", "docs_read"]);
});
