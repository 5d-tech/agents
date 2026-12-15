// The event contract between the agent's model and the scene. Its source is
// the study-scene skill's references/contract.json, which
// scripts/contract.mjs turns into contract.generated.ts; the model learns the
// same contract from the study-scene and scholar-direction skills.
//
// Agent → scene (update_scene name):
//   "study.shelf"  { shelf, books: [{ book, title }] }   which books hold writing
//   "study.book"   { shelf, book, title, pages }        one whole book
//   "study.cue"    { id, cues: Cue[] }                  a script to play in order
// Scene → agent (scene.send name):
//   "book.save"       { book, title, pages }  the user closed a red book they changed
//   "chat.ask"        { text }                the user wrote in the side chat
//   "library.report"  {}                      the user asked for a cohesion report
//
// Books are numbered 1–64 per shelf, row by row from the top left.

import type { ShelfName } from "./components/scene";
import type {
  Facing,
  ScholarExpression,
  ScholarGesture,
  ScholarPose,
} from "./components/scholar_avatar";
import { CONTRACT } from "./contract.generated";
import {
  isRecord,
  readArray,
  readBoolean,
  readNumber,
  readOneOf,
  readString,
} from "./scene/json";
import type { JsonValue } from "./scene/types";

export const STUDY_SHELF = "study.shelf" satisfies keyof typeof CONTRACT.send;
export const STUDY_BOOK = "study.book" satisfies keyof typeof CONTRACT.send;
export const STUDY_CUE = "study.cue" satisfies keyof typeof CONTRACT.send;
export const BOOK_SAVE = "book.save" satisfies keyof typeof CONTRACT.receive;
export const CHAT_ASK = "chat.ask" satisfies keyof typeof CONTRACT.receive;
export const LIBRARY_REPORT =
  "library.report" satisfies keyof typeof CONTRACT.receive;

export const BOOKS_PER_SHELF = CONTRACT.books.last;

// Each list must be drawable by its component: a value the contract adds that
// a component lacks fails to compile here.
const SHELVES = CONTRACT.shelves satisfies readonly ShelfName[];
const EXPRESSIONS = CONTRACT.cue.look
  .expression satisfies readonly ScholarExpression[];
const POSES = CONTRACT.cue.look.pose satisfies readonly ScholarPose[];
const GESTURES = CONTRACT.cue.actions
  .gesture satisfies readonly ScholarGesture[];
const FACINGS = CONTRACT.cue.look.facing satisfies readonly Facing[];
const MAX_WAIT = CONTRACT.cue.actions.wait.max;

export interface Page {
  title: string;
  body: string;
}

export interface Book {
  shelf: ShelfName;
  /** 1–64. */
  book: number;
  title: string;
  pages: Page[];
}

export interface ShelfEntry {
  book: number;
  title: string;
}

/** Titles of the books that hold writing on one shelf, by book number or index. */
export type Titles = Record<number, string>;

export interface ShelfList {
  shelf: ShelfName;
  books: ShelfEntry[];
}

/** How he looks: props held until a later cue changes them. */
export interface Look {
  expression?: ScholarExpression;
  pose?: ScholarPose;
  facing?: Facing;
  thought?: boolean;
  motes?: boolean | "surge";
}

/** The one thing a cue does, played to its end before the next cue. */
export type Action =
  | { kind: "say"; text: string }
  | { kind: "gesture"; gesture: ScholarGesture }
  | { kind: "nod" }
  | { kind: "startle" }
  | { kind: "shelf"; shelf: ShelfName }
  | { kind: "open"; shelf: ShelfName; book: number; page: number }
  | { kind: "close" }
  | { kind: "wait"; ms: number };

/** One cue: a change of look, then at most one action. */
export interface Cue {
  look: Look;
  action?: Action;
}

export interface CueScript {
  id: string;
  cues: Cue[];
}

const readBook = (value: JsonValue | undefined) => {
  const n = readNumber(value);
  return n !== undefined &&
    Number.isInteger(n) &&
    n >= 1 &&
    n <= BOOKS_PER_SHELF
    ? n
    : undefined;
};

function readPages(value: JsonValue | undefined): Page[] {
  return readArray(value).flatMap((item) => {
    if (!isRecord(item)) return [];
    return [
      {
        title: readString(item.title) ?? "",
        body: readString(item.body) ?? "",
      },
    ];
  });
}

export function readShelfList(
  value: JsonValue | undefined,
): ShelfList | undefined {
  if (!isRecord(value)) return undefined;
  const shelf = readOneOf(value.shelf, SHELVES);
  if (!shelf) return undefined;
  const books = readArray(value.books).flatMap((item) => {
    if (!isRecord(item)) return [];
    const book = readBook(item.book);
    return book ? [{ book, title: readString(item.title) ?? "" }] : [];
  });
  return { shelf, books };
}

export function readBookData(value: JsonValue | undefined): Book | undefined {
  if (!isRecord(value)) return undefined;
  const shelf = readOneOf(value.shelf, SHELVES);
  const book = readBook(value.book);
  if (!shelf || !book) return undefined;
  const pages = readPages(value.pages);
  return {
    shelf,
    book,
    title: readString(value.title) ?? pages[0]?.title ?? "",
    pages,
  };
}

type LookKey = keyof typeof CONTRACT.cue.look;
type ActionKey = keyof typeof CONTRACT.cue.actions;
type Reader<T> = (value: JsonValue | undefined) => T | undefined;

/**
 * One reader per look key in the contract. A key added to contract.json
 * fails to compile here until `Look` and this map both have it.
 */
const LOOK_READERS = {
  expression: (v) => readOneOf(v, EXPRESSIONS),
  pose: (v) => readOneOf(v, POSES),
  facing: (v) => readOneOf(v, FACINGS),
  thought: readBoolean,
  motes: (v) => (v === "surge" ? "surge" : readBoolean(v)),
} satisfies { [K in LookKey]: Reader<Look[K]> };

const flag =
  <A extends Action>(action: A): Reader<A> =>
  (v) =>
    v === true ? action : undefined;

/**
 * One reader per action in the contract, tried in this order; the first that
 * reads wins. An action added to contract.json fails to compile here until
 * `Action` and this map both have it (and then the stage's performers).
 */
const ACTION_READERS = {
  say: (v) => {
    const text = readString(v);
    return text ? { kind: "say", text } : undefined;
  },
  gesture: (v) => {
    const gesture = readOneOf(v, GESTURES);
    return gesture ? { kind: "gesture", gesture } : undefined;
  },
  nod: flag({ kind: "nod" }),
  startle: flag({ kind: "startle" }),
  shelf: (v) => {
    const shelf = readOneOf(v, SHELVES);
    return shelf ? { kind: "shelf", shelf } : undefined;
  },
  open: (v) => {
    if (!isRecord(v)) return undefined;
    const shelf = readOneOf(v.shelf, SHELVES);
    const book = readBook(v.book);
    const page = readNumber(v.page);
    return shelf && book
      ? {
          kind: "open",
          shelf,
          book,
          page: page && page >= 1 ? Math.floor(page) : 1,
        }
      : undefined;
  },
  close: flag({ kind: "close" }),
  wait: (v) => {
    const ms = readNumber(v);
    return ms === undefined
      ? undefined
      : { kind: "wait", ms: Math.min(Math.max(ms, 0), MAX_WAIT) };
  },
} satisfies { [K in ActionKey]: Reader<Action> };

/** The own keys of a reader map, typed as its keys. */
function keys<T extends object>(o: T): (keyof T)[] {
  // SAFETY: the maps are object literals checked with `satisfies` against a
  // mapped type, so their own keys are exactly `keyof T`.
  return Object.keys(o) as (keyof T)[];
}

/** Sets one look key when its reader found a value. */
function setLook<K extends LookKey>(look: Look, key: K, value: Look[K]) {
  if (value !== undefined) look[key] = value;
}

/**
 * One cue. Look keys apply at once; then the first action key found plays.
 * A cue with neither is dropped.
 */
function readCue(value: JsonValue): Cue | undefined {
  if (!isRecord(value)) return undefined;
  const look: Look = {};
  for (const key of keys(LOOK_READERS))
    setLook(look, key, LOOK_READERS[key](value[key]));
  let action: Action | undefined;
  for (const key of keys(ACTION_READERS)) {
    action = ACTION_READERS[key](value[key]);
    if (action) break;
  }
  if (!action && Object.keys(look).length === 0) return undefined;
  return action ? { look, action } : { look };
}

/** The cues in a JSON list, for scripts and for the stage's own reactions. */
export function readCues(value: JsonValue | undefined): Cue[] {
  return readArray(value).flatMap((c) => readCue(c) ?? []);
}

export function readCueScript(
  value: JsonValue | undefined,
): CueScript | undefined {
  if (!isRecord(value)) return undefined;
  const cues = readCues(value.cues);
  if (cues.length === 0) return undefined;
  return { id: readString(value.id) ?? "", cues };
}

/** The text of a `chat.ask` the scene sent, read back from its input echo. */
export function readAsk(value: JsonValue | undefined): string | undefined {
  return isRecord(value) ? readString(value.text) : undefined;
}

/** The text of a prompt typed in the host's own chat, from its input echo. */
export function readPromptText(
  value: JsonValue | undefined,
): string | undefined {
  if (!isRecord(value)) return undefined;
  const text = readArray(value.content)
    .flatMap((block) =>
      isRecord(block) && block.type === "text"
        ? (readString(block.text) ?? [])
        : [],
    )
    .join("\n")
    .trim();
  return text || undefined;
}

export const bookKey = (shelf: ShelfName, book: number) => `${shelf}:${book}`;

/** The scene's shelf index (0–63) to the contract's book number (1–64). */
export const bookNumber = (index: number) => index + 1;
export const bookIndex = (book: number) => book - 1;

/** A book (or a save, which has no shelf) as plain JSON for the wire. */
export function toJson(value: Book | Omit<Book, "shelf">): JsonValue {
  return JSON.parse(JSON.stringify(value));
}
