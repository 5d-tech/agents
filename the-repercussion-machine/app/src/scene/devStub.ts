// A stand-in for the scene host and the agent, for `vite dev` only. It
// answers scene.send with the worked examples from the agent's own skills
// (each skill's examples/ folder), after a short "turn", so the whole flow can
// be clicked through without an agent, and the examples the model reads are
// the ones you see. It does not enforce the sandbox; test the real bridge
// with `aex run`.
import reportText from "../../../.agents/skills/cohesion-report/examples/report.json?raw";
import traceText from "../../../.agents/skills/repercussion-trace/examples/trace.json?raw";
import savedNodText from "../../../.agents/skills/scholar-direction/examples/saved-nod.json?raw";
import workingText from "../../../.agents/skills/scholar-direction/examples/working.json?raw";
import greetingText from "../../../.agents/skills/study-opening/examples/greeting.json?raw";
import {
  BOOKS_PER_SHELF,
  type Book,
  readBookData,
  STUDY_BOOK,
  STUDY_CUE,
  STUDY_SHELF,
  toJson,
} from "../contract";
import type { CONTRACT } from "../contract.generated";
import { isKeyOf, isRecord, readArray } from "./json";
import type {
  AgentEvent,
  JsonValue,
  SceneStatus,
  SceneWindowApi,
} from "./types";

/** An example file's JSON. */
function parse(text: string): JsonValue {
  return JSON.parse(text);
}

/** The cues of an example script; the stub numbers scripts itself. */
function cuesOf(script: JsonValue | undefined): JsonValue[] {
  return isRecord(script) ? readArray(script.cues) : [];
}

// A green book the agent writes: what it pipes to `library.ts save`.
const report = parse(reportText);
const trace = parse(traceText);
const savedNod = parse(savedNodText);
const working = parse(workingText);
const greeting = parse(greetingText);

const SEED: Book[] = [
  {
    shelf: "repercussion",
    book: 1,
    title: "The Iron League",
    pages: [
      {
        title: "The Iron League",
        body: "Seven mining towns in the northern hills swore a compact two centuries ago. They hold the only iron south of the ice.",
      },
      {
        title: "The River Toll",
        body: "Every barge that passes Kessel Ford pays the League a tenth of its cargo. The southern kingdoms have never contested it.",
      },
    ],
  },
  {
    shelf: "repercussion",
    book: 2,
    title: "The Southern Crowns",
    pages: [
      {
        title: "The Southern Crowns",
        body: "Three kingdoms share the plains. Their armies field heavy cavalry in steel barding.",
      },
    ],
  },
];

/** Helpers for clicking through by hand: window.__dev.readOnly() etc. */
interface DevHelpers {
  readOnly: () => void;
  live: () => void;
}
declare global {
  interface Window {
    __dev?: DevHelpers;
  }
}

export function createDevStub(): SceneWindowApi {
  const eventListeners: ((event: AgentEvent, replay: boolean) => void)[] = [];
  const statusListeners: ((s: SceneStatus) => void)[] = [];
  const log: AgentEvent[] = [];
  let status: SceneStatus = { mode: "replay", busy: true, visible: true };
  let sequence = 0;
  let cue = 0;
  const books = new Map<string, Book>();

  const setStatus = (next: Partial<SceneStatus>) => {
    status = { ...status, ...next };
    for (const listener of statusListeners) listener(status);
  };
  const push = (event: AgentEvent) => {
    log.push(event);
    for (const listener of eventListeners) listener(event, false);
  };
  const emit = (name: string, data: JsonValue) => {
    sequence += 1;
    push({ sequence, payload: { type: "custom", sceneId: "dev", name, data } });
  };
  const cues = (list: JsonValue[]) =>
    emit(STUDY_CUE, { id: `cue-${++cue}`, cues: list });
  const putBook = (book: Book) => {
    books.set(`${book.shelf}:${book.book}`, book);
    emit(STUDY_BOOK, toJson(book));
    emit(STUDY_SHELF, {
      shelf: book.shelf,
      books: [...books.values()]
        .filter((b) => b.shelf === book.shelf)
        .map((b) => ({ book: b.book, title: b.title })),
    });
  };
  const turn = async (work: () => void, ms = 1400) => {
    setStatus({ busy: true });
    await new Promise((r) => setTimeout(r, ms));
    work();
    setStatus({ busy: false });
  };

  /**
   * Writes an example green book into the next free book, then its cue. On a
   * full shelf nothing is written, and the cue plays without its open.
   */
  const writeLore = (example: JsonValue) => {
    if (!isRecord(example)) return;
    const free = Array.from({ length: BOOKS_PER_SHELF }, (_, i) => i + 1).find(
      (n) => !books.has(`lore:${n}`),
    );
    if (free === undefined) {
      cues(cuesOf(example.cue).filter((cue) => !(isRecord(cue) && cue.open)));
      return;
    }
    const book = readBookData({ ...example, shelf: "lore", book: free });
    if (book) putBook(book);
    cues(
      cuesOf(example.cue).map((cue) =>
        isRecord(cue) && isRecord(cue.open)
          ? { ...cue, open: { ...cue.open, book: free } }
          : cue,
      ),
    );
  };

  /** One answer per scene input in the contract. */
  const answers = {
    "book.save": (data) => {
      const saved = readBookData(
        isRecord(data) ? { ...data, shelf: "repercussion" } : null,
      );
      return turn(() => {
        if (saved) putBook(saved);
        cues(cuesOf(savedNod));
      }, 500);
    },
    "chat.ask": () => {
      cues(cuesOf(working));
      return turn(() => writeLore(trace), 2400);
    },
    "library.report": () => {
      cues(cuesOf(working));
      return turn(() => writeLore(report), 2400);
    },
  } satisfies {
    [K in keyof typeof CONTRACT.receive]: (data: JsonValue) => Promise<void>;
  };
  const respond = (name: string, data: JsonValue) => {
    if (isKeyOf(answers, name)) answers[name](data);
  };

  window.__dev = {
    readOnly: () => setStatus({ mode: "readOnly" }),
    live: () => setStatus({ mode: "live" }),
  };

  // The opening turn, as the agentist.json messageFirst prompt asks for.
  let opened = false;
  const opening = () =>
    turn(() => {
      for (const book of SEED) putBook(book);
      cues(cuesOf(greeting));
    }, 700);

  return {
    onInit: (fn) => fn(null),
    onEvent: (fn) => {
      eventListeners.push(fn);
      // Replay the log so far, then go live, as a real host does.
      for (const event of log) fn(event, true);
      queueMicrotask(() => {
        setStatus({ mode: "live", busy: false });
        if (!opened) {
          opened = true;
          opening();
        }
      });
    },
    onStatus: (fn) => {
      statusListeners.push(fn);
      fn(status);
    },
    send: async (name, data) => {
      if (status.mode !== "live" || status.busy)
        throw new Error("not-ready-or-busy");
      sequence += 1;
      push({
        sequence,
        commandId: `cmd-${sequence}`,
        payload: {
          type: "echoCommand",
          command: { type: "custom", name, data },
        },
      });
      respond(name, data);
      return { sequence };
    },
    minimize: async () => {},
  };
}
