// Writes onboarding/reference/: the public docs site (docs/content/pages in
// 5d-tech/protocols, as served at app.agency/docs), and the repository's own
// guide files (REPO_FILES), as plain Markdown, each with its online link, for the talk session's
// docs_index and docs_read tools (onboarding/docs-tools.ts). The build copies
// it into each agent's dist/docs/.
//
// Only the pages the site's navigation lists (each folder's meta.json), and
// the shared pages they include, minus EXCLUDED. Nothing else from the
// repository. Passages
// about Agency's own internals, or a state that will go stale, are cut
// (CUTS), and the result must not contain anything in BANNED: the script
// fails if it does. Run it again whenever the docs change:
//
//   bun scripts/docs.ts           write onboarding/reference/
//   bun scripts/docs.ts --check   fail if it's out of date
//
// Nothing checks that automatically: a docs change must never fail
// Welcome's tests, so the copy is updated by hand, when it's worth it.

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");
// The docs site is in the protocols repository: a checkout named by
// PROTOCOLS, or one beside this repository's.
const PROTOCOLS = process.env.PROTOCOLS ?? join(ROOT, "..", "..", "protocols");
export const SITE = join(PROTOCOLS, "docs", "content", "pages");
export const OUT = join(ROOT, "onboarding", "reference");

/** Where the docs site is online. */
export const DOCS_URL = "https://app.agency/docs";
/** Where the protocols repository is online. */
export const REPO_URL = "https://github.com/5d-tech/protocols";

/** The repository's own files that help someone use it (what it holds, how
 * to install and contribute, where the specs are), packed under "repo/"
 * after the site's pages. Not the specs themselves: the site's guide pages
 * explain them. */
export const REPO_FILES: { file: string; path: string; description: string }[] =
  [
    {
      file: "README.md",
      path: "repo",
      description:
        "The protocols repository: what it holds, its layout, its status, where the SDKs and example agents are, and why Portal isn't built on JSON-RPC.",
    },
    {
      file: "INSTALL.md",
      path: "repo/install",
      description:
        "Install the tools from a clone: Bun, Node, aex, signing in, then making, running and publishing an agent.",
    },
    {
      file: "CONTRIBUTING.md",
      path: "repo/contributing",
      description:
        "How to contribute: setup, the checks before a pull request, and the repository's rules.",
    },
    {
      file: "portal/README.md",
      path: "repo/portal",
      description:
        "The portal/ folder: what Portal is, its spec files and its implementations.",
    },
    {
      file: "portal/specs/README.md",
      path: "repo/portal/specs",
      description:
        "The Portal spec folder: the files in it and how to compile the TypeSpec schema.",
    },
    {
      file: "axe/README.md",
      path: "repo/axe",
      description:
        "The axe/ folder: what axe is (the bundle, the process contract, PIC) and its spec files.",
    },
    {
      file: "axe/specs/README.md",
      path: "repo/axe/specs",
      description:
        "The axe spec folder: the index of the specs and the definition of PIC.",
    },
  ];

/** A repository file's page on GitHub: a folder's README is the folder. */
export function repoUrl(file: string): string {
  if (file === "README.md") return REPO_URL;
  const dir = file.match(/^(.*)\/README\.md$/)?.[1];
  return dir ? `${REPO_URL}/tree/main/${dir}` : `${REPO_URL}/blob/main/${file}`;
}

/** Cut from the text, in order, before the checks. Each is a passage on the
 * public site that a welcome agent has no reason to repeat. */
/** Pages in the navigation that are left out, and why. */
export const EXCLUDED: { why: string; page: RegExp }[] = [
  {
    why: "how Agency's own host is built inside (axe/specs/agency.md)",
    page: /^agency\/implementation-notes\.mdx$/,
  },
  {
    why: "the whole specifications, included verbatim: the guide pages explain them, and a spec is too long to read in one go",
    page: /\/specification\//,
  },
];

export const CUTS: { why: string; find: RegExp; with?: string }[] = [
  {
    why: "the security internals of Agency's scene URLs",
    find: /<Callout[^>]*>\s*Agency's scene URL token[\s\S]*?<\/Callout>\s*/g,
  },
  {
    why: "a rollout state that will go stale",
    find: /\s*Agency\s+is\s+rolling\s+this\s+out:[^|]*?internet\s+on\./g,
  },
  {
    why: "a rollout state that will go stale",
    find: /\s*Agency\s+is\s+rolling\s+out\s+its\s+enforcement:[\s\S]*?internet\s+on\./g,
  },
  {
    why: "the guest image's name",
    find: /(Default|The default is)\s+`ghcr\.io\/[^`]*`\.\s*/g,
  },
  {
    why: "the guest image's name",
    find: /\s*`ghcr\.io\/[^`]*`/g,
  },
  {
    why: "an old settings path (INSTALL.md)",
    find: /\s*An\s+earlier\s+build\s+used\s+`~\/\.config\/[^/`]+\/`;[^.]*\./g,
  },
];

/** Nothing like these may be in the packed text. */
export const BANNED: [string, RegExp][] = [
  ["the guest image's name", /ghcr\.io\/5d-tech/i],
  ["an old settings path", /~\/\.config\/(?!aex\b)/],
  ["a staging host", /staging/i],
  ["a company email", /@5d\.tech/i],
  ["security internals", /AES-|platform secret|HMAC key|signing key/i],
  ["a rollout state", /rolling (this )?out/i],
  ["a private address", /\b(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+/],
  ["a secret", /\b(sk|pk|ghp|xox[bp])[-_][A-Za-z0-9]{16,}/],
  ["a private host", /https?:\/\/[^\s/]*\.(internal|corp|lan|local)\b/i],
];

export type DocPage = {
  /** Where it is on the site, as docs_read takes it: "portal/scenes". */
  path: string;
  section: string;
  title: string;
  description: string;
};

/** The pages the site's navigation lists, in its order. */
export async function navPages(
  dir = SITE,
  section = "Docs",
): Promise<{ file: string; section: string }[]> {
  const meta = JSON.parse(await readFile(join(dir, "meta.json"), "utf8")) as {
    title?: string;
    pages: string[];
  };
  const out: { file: string; section: string }[] = [];
  const here = meta.title ?? section;
  for (const page of meta.pages) {
    const sub = join(dir, page);
    const isDir = await readdir(sub).then(
      () => true,
      () => false,
    );
    if (isDir) out.push(...(await navPages(sub)));
    else out.push({ file: relative(SITE, `${sub}.mdx`), section: here });
  }
  return out;
}

/** What each of the site's own components is in plain Markdown. */
const COMPONENTS: Record<string, () => Promise<string>> = {
  // The button copies a prompt: the prompt, from where the site takes it.
  StarterPromptButton: async () => {
    const setup = (await import(
      join(PROTOCOLS, "docs", "lib", "setup.ts")
    )) as {
      starterPrompt(site: { origin: string }): string;
    };
    const prompt = setup.starterPrompt({ origin: new URL(DOCS_URL).origin });
    return `\`\`\`text\n${prompt}\n\`\`\``;
  },
};

/** A page's text with the site's own components in plain Markdown, and their
 * imports gone. Throws on one it doesn't know, so none is lost unnoticed. */
export async function placeComponents(
  file: string,
  text: string,
): Promise<string> {
  const names: string[] = [];
  let out = text.replace(
    /^import \{([^}]*)\} from "[^"]*\/components\/[^"]*";\n+/gm,
    (_, list: string) => {
      names.push(...list.split(",").map((n) => n.trim()));
      return "";
    },
  );
  for (const name of names.filter(Boolean)) {
    const markdown = await COMPONENTS[name]?.();
    if (markdown === undefined)
      throw new Error(
        `${file}: the site's component <${name}> has no Markdown; add it to COMPONENTS in scripts/docs.ts`,
      );
    out = out.replace(new RegExp(`^<${name}\\b[^>]*/>$`, "gm"), () => markdown);
  }
  return out;
}

/** One page as plain Markdown: the includes in place, the cuts made, the
 * site's components flattened, links reduced to their words. */
export async function pageText(file: string): Promise<{
  title: string;
  description: string;
  body: string;
}> {
  const path = join(SITE, file);
  let text = await readFile(path, "utf8");
  const front = text.match(/^---\n([\s\S]*?)\n---\n/);
  const field = (k: string) =>
    (front?.[1]?.match(new RegExp(`^${k}:\\s*(.*)$`, "m"))?.[1]?.trim() ?? "")
      // a quoted value (a title that starts with "@")
      .replace(/^(["'])(.*)\1$/, "$2");
  const title = field("title");
  const description = field("description");
  text = text.slice(front?.[0].length ?? 0);
  // <include>../shared/x.mdx</include>, without its own front matter
  const parts: string[] = [];
  let at = 0;
  for (const m of text.matchAll(/<include>([^<]+)<\/include>/g)) {
    parts.push(text.slice(at, m.index));
    const inc = await readFile(join(dirname(path), m[1] ?? ""), "utf8");
    parts.push(inc.replace(/^---\n[\s\S]*?\n---\n/, ""));
    at = (m.index ?? 0) + m[0].length;
  }
  parts.push(text.slice(at));
  text = parts.join("");

  for (const c of CUTS) text = text.replace(c.find, c.with ?? "");

  text = await placeComponents(file, text);

  text = text
    // Callouts: a quoted note with its title
    .replace(
      /<Callout([^>]*)>([\s\S]*?)<\/Callout>/g,
      (_, attrs: string, body: string) => {
        const t = attrs.match(/\btitle="([^"]*)"/)?.[1];
        return `> ${t ? `**${t}.** ` : ""}${body.trim().replace(/\n\s*/g, "\n> ")}`;
      },
    )
    // Cards: a list of where to read next
    .replace(
      /<Card\s+title="([^"]*)"[^>]*?description="([^"]*)"[^>]*\/>/g,
      "- $1: $2",
    )
    .replace(/<\/?Cards>\n?/g, "")
    // Code tabs: the code, each under its tab's name
    .replace(/<CodeBlockTabsList>[\s\S]*?<\/CodeBlockTabsList>\n?/g, "")
    .replace(/<CodeBlockTab\s+value="([^"]*)"[^>]*>/g, "$1:\n")
    .replace(/<\/?CodeBlockTabs?[^>]*>\n?/g, "")
    // Links: their words only (the page's own link is the one the agent
    // gives)
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, description, body: text };
}

/** A file of the repository as plain Markdown: its first heading as the
 * title, the cuts made, links reduced to their words (the page's own link is
 * the one the agent gives). */
export async function repoText(
  file: string,
): Promise<{ title: string; body: string }> {
  let text = await readFile(join(PROTOCOLS, file), "utf8");
  for (const c of CUTS) text = text.replace(c.find, c.with ?? "");
  const head = text.match(/^#\s+(.+)\n/m);
  const title = head?.[1]?.trim() ?? file;
  if (head) text = text.slice((head.index ?? 0) + head[0].length);
  text = text
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, body: text };
}

/** Every file under `dir`, as paths relative to it. */
export async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .sort();
}

/** Throws if any text has something BANNED in it. */
export function guard(name: string, text: string): void {
  for (const [what, re] of BANNED) {
    const m = text.match(re);
    if (m)
      throw new Error(
        `${name}: ${what} ("${m[0]}") is in the docs for Welcome; add a cut to scripts/docs.ts`,
      );
  }
}

/** Every page, packed: the index and each page's text. */
export async function pack(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const index: DocPage[] = [];
  for (const { file, section } of await navPages()) {
    if (EXCLUDED.some((x) => x.page.test(file))) continue;
    const { title, description, body } = await pageText(file);
    const path = file.replace(/\.mdx$/, "").replace(/\/index$/, "");
    const url = path === "index" ? DOCS_URL : `${DOCS_URL}/${path}`;
    const text = `# ${title}\n\nOnline: ${url}\n\n${description ? `${description}\n\n` : ""}${body}\n`;
    guard(file, text);
    files.set(`${path}.md`, text);
    index.push({ path, section, title, description });
  }
  for (const { file, path, description } of REPO_FILES) {
    const { title, body } = await repoText(file);
    const text = `# ${title}\n\nOnline: ${repoUrl(file)}\n\n${body}\n`;
    guard(file, text);
    files.set(`${path}.md`, text);
    index.push({ path, section: "Repository", title, description });
  }
  const json = `${JSON.stringify(index, null, 2)}\n`;
  guard("index.json", json);
  files.set("index.json", json);
  return files;
}

if (import.meta.main) {
  const files = await pack();
  if (process.argv.includes("--check")) {
    const there = await listFiles(OUT);
    const extra = there.filter((name) => !files.has(name));
    if (extra.length) {
      console.error(
        `onboarding/reference/ has pages the docs no longer list (${extra.join(", ")}): bun scripts/docs.ts`,
      );
      process.exit(1);
    }
    for (const [name, text] of files) {
      const now = await readFile(join(OUT, name), "utf8").catch(() => "");
      if (now !== text) {
        console.error(
          `onboarding/reference/${name} is out of date: bun scripts/docs.ts`,
        );
        process.exit(1);
      }
    }
    console.log("onboarding/reference/ is up to date");
  } else {
    await rm(OUT, { recursive: true, force: true });
    let bytes = 0;
    for (const [name, text] of files) {
      await mkdir(dirname(join(OUT, name)), { recursive: true });
      await writeFile(join(OUT, name), text);
      bytes += Buffer.byteLength(text);
    }
    console.log(
      `onboarding/reference/: ${files.size - 1} pages, ${(bytes / 1024).toFixed(0)} KiB`,
    );
  }
}
