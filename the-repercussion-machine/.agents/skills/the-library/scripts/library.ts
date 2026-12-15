// The library's files, kept under $STATE_ROOT/library. Run with bun:
//
//   bun library.ts restore                 every update_scene call that restores the study
//   bun library.ts save <shelf> <book>     write the book JSON read from stdin
//                                          ({ title?, pages, cue? })
//   bun library.ts next-free <shelf>       the lowest book number with no file
//   bun library.ts canon [shelf]           every book on a shelf as text, with page markers
//   bun library.ts read <shelf> <book>     one book's file
//
// `restore` and `save` print {"send": [{name, data}, ...]}: pass each entry
// to update_scene as it is, in order. A `cue` given to `save` (a study.cue
// payload) comes last, after the book it may open. No dependencies beyond node: modules.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const SHELVES = ["repercussion", "lore"] as const;
type Shelf = (typeof SHELVES)[number];
const BOOKS = 64;
const MAX_BYTES = 60_000;

interface Page {
  title: string;
  body: string;
}
interface Book {
  shelf: Shelf;
  book: number;
  title: string;
  pages: Page[];
}
interface Call {
  name: string;
  data: unknown;
}

class UsageError extends Error {}

function libraryRoot(): string {
  const state = process.env.STATE_ROOT;
  if (!state) throw new UsageError("STATE_ROOT is not set");
  return join(state, "library");
}

const shelfDir = (shelf: Shelf) => join(libraryRoot(), shelf);
const bookFile = (shelf: Shelf, book: number) =>
  join(shelfDir(shelf), `${String(book).padStart(2, "0")}.json`);

function readShelf(value: string | undefined): Shelf {
  if (SHELVES.includes(value as Shelf)) return value as Shelf;
  throw new UsageError(`shelf must be one of: ${SHELVES.join(", ")}`);
}

function readBookNumber(value: string | undefined): number {
  const n = Number(value);
  if (Number.isInteger(n) && n >= 1 && n <= BOOKS) return n;
  throw new UsageError(`book must be a whole number from 1 to ${BOOKS}`);
}

/** The books on a shelf, by number. A file that does not parse is skipped. */
function books(shelf: Shelf): Book[] {
  const dir = shelfDir(shelf);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .flatMap((name) => {
      const match = /^(\d{2})\.json$/.exec(name);
      if (!match) return [];
      const n = Number(match[1]);
      try {
        const book = normalize(
          JSON.parse(readFileSync(join(dir, name), "utf8")),
          shelf,
          n,
        );
        return book.pages.length > 0 ? [book] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.book - b.book);
}

function normalize(value: unknown, shelf: Shelf, book: number): Book {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new UsageError("the book must be a JSON object with pages");
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.pages))
    throw new UsageError("pages must be an array of { title, body }");
  const pages = record.pages.map((page, i) => {
    const p = (page ?? {}) as Record<string, unknown>;
    if (typeof p.title !== "string" || typeof p.body !== "string")
      throw new UsageError(`page ${i + 1} needs a string title and body`);
    return { title: p.title, body: p.body };
  });
  const written = pages.some((p) => p.title.trim() || p.body.trim());
  const title =
    typeof record.title === "string" && record.title.trim()
      ? record.title
      : (pages[0]?.title ?? "");
  return { shelf, book, title, pages: written ? pages : [] };
}

function shelfList(shelf: Shelf): Call {
  return {
    name: "study.shelf",
    data: {
      shelf,
      books: books(shelf).map(({ book, title }) => ({ book, title })),
    },
  };
}

function restore(): Call[] {
  const calls = SHELVES.map(shelfList);
  for (const shelf of SHELVES)
    for (const book of books(shelf))
      calls.push({ name: "study.book", data: book });
  return calls;
}

/** The cue script to send after the book, if one came with it. */
function readCue(value: unknown, shelf: Shelf, book: number): Call[] {
  if (value === undefined) return [];
  const cue = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(cue.cues) || cue.cues.length === 0)
    throw new UsageError(
      "cue must be a study.cue payload: { id?, cues: [...] }",
    );
  const id = typeof cue.id === "string" && cue.id ? cue.id : `${shelf}-${book}`;
  return [{ name: "study.cue", data: { id, cues: cue.cues } }];
}

function save(shelf: Shelf, n: number, input: string): Call[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    throw new UsageError(
      "stdin must be the book as JSON: { title?, pages, cue? }",
    );
  }
  const book = normalize(parsed, shelf, n);
  const cue = readCue((parsed as Record<string, unknown>).cue, shelf, n);
  const file = bookFile(shelf, n);
  if (book.pages.length === 0) {
    rmSync(file, { force: true });
  } else {
    const text = `${JSON.stringify(book, null, 2)}\n`;
    const bytes = Buffer.byteLength(text);
    if (bytes > MAX_BYTES)
      throw new UsageError(
        `the book is ${bytes} bytes, over ${MAX_BYTES}: continue it in the next free book`,
      );
    mkdirSync(shelfDir(shelf), { recursive: true });
    // Write beside the book, then rename over it, so a failed write never
    // leaves a book half written. Each save has its own temporary file, so
    // two saves of one book never write into the same one.
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, text, { flag: "wx" });
      renameSync(temp, file);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }
  return [{ name: "study.book", data: book }, shelfList(shelf), ...cue];
}

/** The first number with no file, so a file that does not parse is kept. */
function nextFree(shelf: Shelf): number | null {
  const dir = shelfDir(shelf);
  const taken = new Set(
    existsSync(dir)
      ? readdirSync(dir).flatMap((name) => {
          const match = /^(\d{2})\.json$/.exec(name);
          return match ? [Number(match[1])] : [];
        })
      : [],
  );
  for (let n = 1; n <= BOOKS; n++) if (!taken.has(n)) return n;
  return null;
}

/** A shelf as plain text, cited as "(Title, p. N)". */
function canon(shelf: Shelf): string {
  const all = books(shelf);
  if (all.length === 0) return `The ${shelf} shelf is empty.`;
  return all
    .map((b) =>
      [
        `# Book ${b.book}: ${b.title}`,
        ...b.pages.map(
          (p, i) => `## ${b.title}, p. ${i + 1}: ${p.title}\n\n${p.body}`,
        ),
      ].join("\n\n"),
    )
    .join("\n\n");
}

async function main(args: string[]): Promise<string> {
  const [command, a, b] = args;
  switch (command) {
    case "restore":
      return JSON.stringify({ send: restore() });
    case "save":
      return JSON.stringify({
        send: save(readShelf(a), readBookNumber(b), await Bun.stdin.text()),
      });
    case "next-free":
      return JSON.stringify({ book: nextFree(readShelf(a)) });
    case "canon":
      return canon(readShelf(a ?? "repercussion"));
    case "read": {
      const file = bookFile(readShelf(a), readBookNumber(b));
      return existsSync(file) ? readFileSync(file, "utf8") : "null";
    }
    default:
      throw new UsageError(
        "usage: library.ts restore | save <shelf> <book> | next-free <shelf> | canon [shelf] | read <shelf> <book>",
      );
  }
}

if (import.meta.main) {
  try {
    process.stdout.write(`${await main(process.argv.slice(2))}\n`);
  } catch (error) {
    process.stderr.write(
      `${error instanceof UsageError ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }
}

export { main };
