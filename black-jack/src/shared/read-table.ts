// Readers shared by every new table's view reader: cards, cues and a
// refusal. A view from the agent is still JSON to the scene; each field is
// read, never asserted.

import { type CardCode, isCardCode } from "./cards.ts";
import { EMOTIONS, GESTURES } from "./delphine.ts";
import {
  type Json,
  readArray,
  readBoolean,
  readNumber,
  readOneOf,
  readRecord,
  readString,
} from "./json.ts";
import type { Refusal, TableCue } from "./table-cues.ts";

export function readCard(value: Json | undefined): CardCode | undefined {
  const code = readString(value);
  return code && isCardCode(code) ? code : undefined;
}

/** `read` over an array, dropping items it can't read. */
export function readList<T>(
  value: Json | undefined,
  read: (item: Json) => T | undefined,
): T[] {
  return (readArray(value) ?? []).flatMap((item) => {
    const read1 = read(item);
    return read1 === undefined ? [] : [read1];
  });
}

const CHIP_DIRS = ["collect", "pay", "push", "bet"] as const;

/** One cue of the shared timeline, or undefined for an unknown cue. */
export function readTableCue(value: Json): TableCue | undefined {
  const raw = readRecord(value);
  const ms = readNumber(raw.ms);
  switch (raw.k) {
    case "shuffle": {
      const shoe = readNumber(raw.shoe);
      return shoe === undefined ? undefined : { k: "shuffle", shoe };
    }
    case "burn": {
      const count = readNumber(raw.count);
      return count === undefined ? undefined : { k: "burn", count };
    }
    case "deal": {
      const to = readString(raw.to);
      const cardId = readString(raw.cardId);
      if (!to || !cardId) return undefined;
      return readBoolean(raw.faceDown)
        ? { k: "deal", to, cardId, faceDown: true }
        : { k: "deal", to, cardId };
    }
    case "flip": {
      const cardId = readString(raw.cardId);
      return cardId ? { k: "flip", cardId } : undefined;
    }
    case "chips": {
      const dir = readOneOf(raw.dir, CHIP_DIRS);
      const spot = readString(raw.spot);
      const amount = readNumber(raw.amount);
      if (!dir || !spot || amount === undefined) return undefined;
      return { k: "chips", dir, spot, amount };
    }
    case "say": {
      const id = readString(raw.id);
      const text = readString(raw.text);
      if (!id || !text) return undefined;
      return {
        k: "say",
        id,
        text,
        emotion: readOneOf(raw.emotion, EMOTIONS) ?? "neutral",
        gesture: readOneOf(raw.gesture, GESTURES) ?? "none",
        channel:
          readOneOf(raw.channel, ["callout", "coach", "banter"] as const) ??
          "callout",
        interrupt: readBoolean(raw.interrupt) ?? false,
      };
    }
    case "gesture": {
      const gesture = readOneOf(raw.gesture, GESTURES);
      return gesture ? { k: "gesture", gesture } : undefined;
    }
    case "act": {
      const seat = readNumber(raw.seat);
      const action = readString(raw.action);
      if (seat === undefined || !action) return undefined;
      const amount = readNumber(raw.amount);
      return amount === undefined
        ? { k: "act", seat, action }
        : { k: "act", seat, action, amount };
    }
    case "beat":
      return ms === undefined ? undefined : { k: "beat", ms };
    default:
      return undefined;
  }
}

export function readRefusal(value: Json | undefined): Refusal | undefined {
  const raw = readRecord(value);
  const command = readString(raw.command);
  const reason = readString(raw.reason);
  return command && reason ? { command, reason } : undefined;
}
