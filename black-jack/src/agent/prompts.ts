// Loads every prompt file from prompts/ at start: prompts/casino (Delphine
// and the floor), prompts/blackjack, and one folder per other table. The agent looks beside the
// bundled entrypoint first (dist/../prompts), then beside the source
// (src/agent/../../prompts), then the working directory, so the same code
// runs from a packed bundle, from source, and from tests.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleId } from "../casino/module.ts";
import {
  type LineLibrary,
  mergeLibraries,
  parseLines,
} from "../dealer/lines.ts";

/** One table's words: its callouts and how it answers in chat. */
export interface TablePrompts {
  lines: LineLibrary;
  chat: string;
}

export interface Prompts {
  dir: string;
  /** Blackjack's callouts and coach lines. */
  lines: LineLibrary;
  /** Delphine at every table (prompts/casino/persona.md). */
  persona: string;
  /** Chat on the floor, before the player sits down. */
  floor: string;
  /** The other tables, by id (prompts/<id>/). */
  tables: { [M in ModuleId]: TablePrompts };
  banter: string;
  chat: string;
  coachVoice: string;
  teacher: string;
}

function findPromptsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.BLACKJACK_PROMPTS_DIR,
    join(here, "..", "prompts"),
    join(here, "..", "..", "prompts"),
    join(process.cwd(), "prompts"),
  ].filter((p): p is string => !!p);
  const found = candidates.find((dir) =>
    existsSync(join(dir, "blackjack", "dealer-lines.md")),
  );
  if (!found)
    throw new Error(`prompts/ not found (looked in ${candidates.join(", ")})`);
  return found;
}

/** The part of a prompt file the model sees: everything after the first
 * `---` line. What comes before it is notes for the people editing it. */
export function promptBody(markdown: string): string {
  const match = /^---\s*$/m.exec(markdown);
  return (
    match ? markdown.slice(match.index + match[0].length) : markdown
  ).trim();
}

export function loadPrompts(dir = findPromptsDir()): Prompts {
  const read = (name: string) =>
    readFileSync(join(dir, "blackjack", name), "utf8");
  const readIn = (folder: string, name: string) =>
    readFileSync(join(dir, folder, name), "utf8");
  const table = (id: ModuleId): TablePrompts => {
    const lines = join(dir, id, "dealer-lines.md");
    return {
      lines: existsSync(lines)
        ? parseLines(readFileSync(lines, "utf8"))
        : new Map(),
      chat: promptBody(readIn(id, "chat.md")),
    };
  };
  return {
    dir,
    lines: mergeLibraries(
      parseLines(read("dealer-lines.md")),
      parseLines(read("coach-lines.md")),
    ),
    persona: promptBody(readIn("casino", "persona.md")),
    floor: promptBody(readIn("casino", "floor.md")),
    tables: { baccarat: table("baccarat"), holdem: table("holdem") },
    banter: promptBody(read("banter.md")),
    chat: promptBody(read("chat.md")),
    coachVoice: promptBody(read("coach-voice.md")),
    teacher: promptBody(read("teacher.md")),
  };
}
