// Screens morphy keeps. Every screen the canvas shows is saved, and saved
// again after each patch, as one JSON file in $STATE_ROOT/morphy/screens
// named after its title (a readable slug and a short hash of the title).
// The runtime keeps that folder for its state scope: one chat (every new
// Agency chat), or one person and agent across chats. Within it a screen
// can be listed and opened again (`saved_screens`, `open_screen`), also
// after the sandbox restarts. The runtime
// keeps only what is synced, and morphy has no turn the runtime can see, so
// `onSaved` runs after each save (server.ts syncs there).

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";
import {
  LAYOUTS,
  type Layout,
  MOODS,
  type Mood,
  PATTERNS,
  type Pattern,
  type ScreenFrame,
} from "./ui-ops.ts";

/** A saved screen: its frame, its markup, and when it was saved. */
export type SavedScreen = ScreenFrame & { html: string; savedAt: string };

/** The longest file name a title becomes. */
const SLUG_CHARS = 60;

/** The file name a title is saved under: lowercase words joined by `-`. */
export function slugOf(title: string): string {
  const slug = title
    .normalize("NFKD")
    // Accents come apart from their letters; drop them.
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_CHARS)
    .replace(/-+$/, "");
  return slug || "untitled";
}

/** A title as people mean it: case and spacing do not make another
 * screen. */
function sameTitle(title: string): string {
  return title.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The file a title is saved in: its slug, and a short hash of the title,
 * so titles that slug alike ("東京旅行" and "Плани" are both "untitled";
 * "Q1 Plan" and "Q1-plan") keep their own files. */
export function fileNameOf(title: string): string {
  const hash = createHash("sha256")
    .update(sameTitle(title))
    .digest("hex")
    .slice(0, 8);
  return `${slugOf(title)}-${hash}.json`;
}

/** The saved screens of one person, in a folder. */
export class ScreenStore {
  readonly #dir: string;
  readonly #onSaved: () => void;
  /** Saves run one at a time, in order, so a later save always wins. */
  #saving: Promise<void> = Promise.resolve();

  /** `stateRoot` is the folder the runtime keeps for the person; `onSaved`
   * runs after each save. */
  constructor(stateRoot: string, onSaved: () => void = () => {}) {
    this.#dir = join(stateRoot, "morphy", "screens");
    this.#onSaved = onSaved;
  }

  /** Saves a screen under its title, replacing an earlier one with it. */
  save(frame: ScreenFrame, html: string): Promise<void> {
    const saved: SavedScreen = {
      ...frame,
      html,
      savedAt: new Date().toISOString(),
    };
    const file = join(this.#dir, fileNameOf(frame.title));
    // Written whole, then renamed: the runtime's sync never sees half a file.
    const write = async () => {
      await mkdir(this.#dir, { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(saved));
      await rename(`${file}.tmp`, file);
      await this.#dropOlderName(frame.title);
      this.#onSaved();
    };
    this.#saving = this.#saving.then(write, write);
    return this.#saving;
  }

  /** Every saved screen, the most recently saved first. */
  async list(): Promise<SavedScreen[]> {
    const files = await readdir(this.#dir).catch(() => []);
    const screens = await Promise.all(
      files
        .filter((file) => file.endsWith(".json"))
        .map((file) => this.#read(join(this.#dir, file))),
    );
    return screens
      .flatMap((screen) => (screen ? [screen] : []))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  /** The file a screen with this title is saved in, when one is. */
  pathOf(title: string): string | undefined {
    if (!title) return undefined;
    const path = join(this.#dir, fileNameOf(title));
    return existsSync(path) ? path : undefined;
  }

  /** The most recently saved screens, at most `count`: only their files
   * are read. */
  async recent(count: number): Promise<SavedScreen[]> {
    const files = await readdir(this.#dir).catch(() => []);
    const dated = await Promise.all(
      files
        .filter((file) => file.endsWith(".json"))
        .map(async (file) => {
          const path = join(this.#dir, file);
          const changed = await stat(path).then(
            (info) => info.mtimeMs,
            () => 0,
          );
          return { path, changed };
        }),
    );
    const newest = dated
      .sort((a, b) => b.changed - a.changed)
      .slice(0, count)
      .map(({ path }) => this.#read(path));
    return (await Promise.all(newest)).flatMap((screen) =>
      screen ? [screen] : [],
    );
  }

  /** The screen saved under this title, if there is one. */
  async load(title: string): Promise<SavedScreen | undefined> {
    const saved = await this.#read(join(this.#dir, fileNameOf(title)));
    if (saved) return saved;
    // Saved before file names had a hash.
    const older = await this.#read(join(this.#dir, `${slugOf(title)}.json`));
    return older && sameTitle(older.title) === sameTitle(title)
      ? older
      : undefined;
  }

  /** Removes the file this title had before file names had a hash. */
  async #dropOlderName(title: string): Promise<void> {
    const path = join(this.#dir, `${slugOf(title)}.json`);
    const older = await this.#read(path);
    if (older && sameTitle(older.title) === sameTitle(title))
      await rm(path, { force: true });
  }

  async #read(file: string): Promise<SavedScreen | undefined> {
    const text = await readFile(file, "utf8").catch(() => undefined);
    const data = text === undefined ? undefined : parseJsonText(text);
    if (!isRecord(data)) return undefined;
    const title = readString(data.title);
    const html = readString(data.html);
    if (!title || html === undefined) return undefined;
    return {
      title,
      pattern: oneOf(PATTERNS, readString(data.pattern)) ?? "custom",
      mood: oneOf(MOODS, readString(data.mood)) ?? "default",
      layout: oneOf(LAYOUTS, readString(data.layout)) ?? "column",
      html,
      savedAt: readString(data.savedAt) ?? "",
    };
  }
}

/** `value` when it is one of `options`. */
function oneOf<T extends Pattern | Mood | Layout>(
  options: readonly T[],
  value: string | undefined,
): T | undefined {
  return options.find((option) => option === value);
}
