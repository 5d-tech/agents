// The stage's words, shelf settings and instant reactions. They live in the
// study-scene skill (assets/stage.json) and are read in at build time, so the
// scene carries no story text of its own. Anything missing or malformed falls
// back to a neutral default.
import stageText from "../../../.agents/skills/study-scene/assets/stage.json?raw";
import type { BookBinding } from "../components/book";
import type { ShelfName } from "../components/scene";
import { type Cue, readCues } from "../contract";
import {
  isRecord,
  readBoolean,
  readNumber,
  readOneOf,
  readString,
  readStrings,
} from "../scene/json";
import type { JsonValue } from "../scene/types";

export interface ShelfConfig {
  binding: BookBinding;
  editable: boolean;
  /** The hint under the stage while this shelf is shown. */
  note: string;
}

/**
 * Moments the stage reacts to at once, without a model turn. Each plays its
 * look keys and its `nod`, `startle` or `gesture`; other actions are ignored.
 */
export type Reaction = "userInput" | "swapStart" | "swapEnd" | "bookPicked";

export interface StageConfig {
  suggestions: string[];
  shelves: Record<ShelfName, ShelfConfig>;
  notes: { readOnly: string; saving: string };
  report: { button: string; said: string };
  voice: { lettersPerSecond: number };
  reactions: Record<Reaction, Cue[]>;
}

const BINDINGS = ["red", "green"] as const satisfies BookBinding[];

const record = (value: JsonValue | undefined) => (isRecord(value) ? value : {});

function readShelf(
  value: JsonValue | undefined,
  fallback: ShelfConfig,
): ShelfConfig {
  const v = record(value);
  return {
    binding: readOneOf(v.binding, BINDINGS) ?? fallback.binding,
    editable: readBoolean(v.editable) ?? fallback.editable,
    note: readString(v.note) ?? fallback.note,
  };
}

/** Reads stage.json, with a neutral default for anything missing. */
export function readStage(value: JsonValue): StageConfig {
  const v = record(value);
  const shelves = record(v.shelves);
  const notes = record(v.notes);
  const report = record(v.report);
  const reactions = record(v.reactions);
  const cps = readNumber(record(v.voice).lettersPerSecond);
  return {
    suggestions: readStrings(v.suggestions),
    shelves: {
      repercussion: readShelf(shelves.repercussion, {
        binding: "red",
        editable: true,
        note: "",
      }),
      lore: readShelf(shelves.lore, {
        binding: "green",
        editable: false,
        note: "",
      }),
    },
    notes: {
      readOnly: readString(notes.readOnly) ?? "",
      saving: readString(notes.saving) ?? "",
    },
    report: {
      button: readString(report.button) ?? "Request a report",
      said: readString(report.said) ?? "Please write a report.",
    },
    voice: { lettersPerSecond: cps && cps > 0 ? cps : 50 },
    reactions: {
      userInput: readCues(reactions.userInput),
      swapStart: readCues(reactions.swapStart),
      swapEnd: readCues(reactions.swapEnd),
      bookPicked: readCues(reactions.bookPicked),
    },
  };
}

/** Parses stage.json; a file that does not parse gives every default. */
function parseStage(text: string): JsonValue {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const STAGE = readStage(parseStage(stageText));
