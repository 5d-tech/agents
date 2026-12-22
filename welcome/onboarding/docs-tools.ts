// The docs, for the talk session: two read-only tools over the public docs
// site and the protocols repository's guides, packed into the bundle at dist/docs/ (scripts/docs.ts writes
// onboarding/reference/, the build copies it). Only the pages in its
// index can be read.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { parseJsonText } from "@portal-protocol/core/v1";

/** The packed docs in `dir`: the list of pages, and one page by its path. */
export type Docs = {
  list: string;
  read(path: string): Promise<string>;
};

export async function openDocs(dir: string): Promise<Docs> {
  const index = parseJsonText(await readFile(join(dir, "index.json"), "utf8"));
  const pages = (Array.isArray(index) ? index : []).flatMap((p) => {
    if (!isRecord(p)) return [];
    const path = readString(p.path);
    return path
      ? [
          {
            path,
            line: `- ${path} (${readString(p.section) ?? ""}): ${readString(p.title) ?? ""}. ${readString(p.description) ?? ""}`,
          },
        ]
      : [];
  });
  const paths = new Set(pages.map((p) => p.path));
  const list = pages.map((p) => p.line).join("\n");
  return {
    list,
    async read(asked) {
      const path = asked
        .trim()
        .replace(/^\/+|\/+$/g, "")
        .replace(/\.mdx?$/, "")
        .replace(/^docs\//, "");
      if (!paths.has(path))
        throw new Error(
          `no page "${asked}" in the docs; the pages are:\n${list}`,
        );
      return readFile(join(dir, `${path}.md`), "utf8");
    },
  };
}

const text = (t: string) => ({
  content: [{ type: "text" as const, text: t }],
  details: undefined,
});

/** docs_index and docs_read over `dir` (the bundle's dist/docs/). */
export async function docsTools(dir: string): Promise<ToolDefinition[]> {
  const docs = await openDocs(dir);
  return [
    defineTool({
      name: "docs_index",
      label: "Docs",
      description:
        "List the pages of Agency's public docs (the protocols for building agents: Portal, axe, the runtime APIs, the aex CLI) and the protocols repository's guides (repo/…): each page's path, section, title and summary. Use it to find the page for a question, then read it with docs_read.",
      parameters: Type.Object({}),
      async execute() {
        return text(docs.list);
      },
    }),
    defineTool({
      name: "docs_read",
      label: "Read the docs",
      description:
        "Read one page of Agency's public docs, as Markdown. Its first lines are its title and its online link. `path` is a path from docs_index, such as `protocols/portal/scenes`, `tutorials/first-agent` or `repo/install`.",
      parameters: Type.Object({
        path: Type.String({
          description: "The page's path, as docs_index lists it.",
        }),
      }),
      async execute(_id, params) {
        return text(await docs.read(params.path));
      },
    }),
  ];
}
