// The scene's state, rebuilt only from the event log, plus the host status.
// It subscribes to window.scene when this module loads, before React
// renders, so no replayed event is missed.
//
// The log becomes one timeline: what the user said (input echoes) and the
// Scholar's cue scripts, in order. The stage plays it from the start; lines
// that arrived during replay are applied at once, never performed.
import { useSyncExternalStore } from "react";
import type { ShelfName } from "./components/scene";
import {
  BOOK_SAVE,
  type Book,
  bookKey,
  CHAT_ASK,
  type CueScript,
  LIBRARY_REPORT,
  readAsk,
  readBookData,
  readCueScript,
  readPromptText,
  readShelfList,
  type Titles,
  toJson,
} from "./contract";
import type { CONTRACT } from "./contract.generated";
import { canSend, scene } from "./scene/bridge";
import { isKeyOf, isRecord, readPayload, readString } from "./scene/json";
import type { AgentEvent, JsonValue, SceneStatus } from "./scene/types";
import { STAGE } from "./stage/config";

export type Entry =
  | { kind: "user"; id: string; text: string; replay: boolean }
  | { kind: "cues"; id: string; script: CueScript; replay: boolean };

export interface Snapshot {
  status: SceneStatus;
  /** Titles of the books that hold writing, by shelf and book number. */
  shelves: Record<ShelfName, Titles>;
  /** Book contents, by `bookKey`. A save not yet echoed shows the user's copy. */
  books: Record<string, Book>;
  /** Keys of red books saved here but not yet confirmed by the agent. */
  unsaved: string[];
  timeline: Entry[];
}

let snapshot: Snapshot = {
  status: { mode: "replay", busy: true, visible: true },
  shelves: { repercussion: {}, lore: {} },
  books: {},
  unsaved: [],
  timeline: [],
};
const listeners = new Set<() => void>();

function update(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

/** Saves waiting for the host to be free, by book key (latest copy wins). */
const queue = new Map<string, Book>();
let sending = false;

async function flush() {
  if (sending || !canSend(snapshot.status)) return;
  const [key, book] = queue.entries().next().value ?? [];
  if (!key || !book) return;
  sending = true;
  try {
    await scene.send(
      BOOK_SAVE,
      toJson({ book: book.book, title: book.title, pages: book.pages }),
    );
    if (queue.get(key) === book) queue.delete(key);
  } catch {
    // Busy or refused: it stays queued for the next idle status.
  } finally {
    sending = false;
  }
}

/**
 * What each scene input shows in the side chat as the user's words, read
 * back from its echo. An input added to the contract fails to compile here
 * until it says how it reads (undefined shows nothing).
 */
const ECHOES = {
  "book.save": () => undefined,
  "chat.ask": readAsk,
  "library.report": () => STAGE.report.said,
} satisfies {
  [K in keyof typeof CONTRACT.receive]: (
    data: JsonValue | undefined,
  ) => string | undefined;
};

function onEcho(event: AgentEvent, replay: boolean) {
  const command = event.payload.command;
  if (!isRecord(command)) return;
  const id =
    event.commandId ?? `e${event.sequence ?? snapshot.timeline.length}`;
  let text: string | undefined;
  if (command.type === "prompt") text = readPromptText(command);
  else if (command.type === "custom") {
    const name = readString(command.name);
    if (isKeyOf(ECHOES, name)) text = ECHOES[name](command.data);
  }
  if (text)
    update({
      timeline: [...snapshot.timeline, { kind: "user", id, text, replay }],
    });
}

/**
 * One handler per message the agent sends. A message added to the contract
 * fails to compile here until it has a handler.
 */
const HANDLERS = {
  "study.shelf": (data) => {
    const list = readShelfList(data);
    if (!list) return;
    const titles: Titles = {};
    for (const { book, title } of list.books) titles[book] = title;
    update({ shelves: { ...snapshot.shelves, [list.shelf]: titles } });
  },
  "study.book": (data) => {
    const book = readBookData(data);
    if (!book) return;
    const key = bookKey(book.shelf, book.book);
    // A newer copy is still waiting to be saved: keep showing that one.
    if (queue.has(key)) return;
    const books = { ...snapshot.books };
    if (book.pages.length === 0) delete books[key];
    else books[key] = book;
    const shelf = { ...snapshot.shelves[book.shelf] };
    if (book.pages.length === 0) delete shelf[book.book];
    else shelf[book.book] = book.title;
    update({
      books,
      shelves: { ...snapshot.shelves, [book.shelf]: shelf },
      unsaved: snapshot.unsaved.filter((k) => k !== key),
    });
  },
  "study.cue": (data, event, replay) => {
    const script = readCueScript(data);
    if (!script) return;
    const id = `c${event.sequence ?? snapshot.timeline.length}`;
    update({
      timeline: [...snapshot.timeline, { kind: "cues", id, script, replay }],
    });
  },
} satisfies {
  [K in keyof typeof CONTRACT.send]: (
    data: JsonValue | undefined,
    event: AgentEvent,
    replay: boolean,
  ) => void;
};

scene.onEvent((event, replay) => {
  const p = event.payload;
  if (p.type === "echoCommand") return onEcho(event, replay);
  if (p.type !== "custom" || event.commandId) return;
  if (isKeyOf(HANDLERS, p.name))
    HANDLERS[p.name](readPayload(p.data), event, replay);
});

scene.onStatus((status) => {
  update({ status });
  flush();
});

/** Keep the user's writing in a red book and send it when the host is free. */
export function saveBook(book: Book) {
  const key = bookKey(book.shelf, book.book);
  queue.set(key, book);
  const shelf = { ...snapshot.shelves[book.shelf] };
  if (book.pages.length > 0) shelf[book.book] = book.title;
  update({
    books: { ...snapshot.books, [key]: book },
    shelves: { ...snapshot.shelves, [book.shelf]: shelf },
    unsaved: snapshot.unsaved.includes(key)
      ? snapshot.unsaved
      : [...snapshot.unsaved, key],
  });
  flush();
}

/** Ask the Scholar something. Resolves false when the host refused it. */
export async function ask(text: string): Promise<boolean> {
  try {
    await scene.send(CHAT_ASK, { text });
    return true;
  } catch {
    return false;
  }
}

export async function requestReport(): Promise<boolean> {
  try {
    await scene.send(LIBRARY_REPORT, {});
    return true;
  } catch {
    return false;
  }
}

export function useStudy(): Snapshot {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}
