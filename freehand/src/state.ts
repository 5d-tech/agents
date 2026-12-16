// Keeps accepted model memory bound to the Portal history that produced it.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  type ChatMessage,
  isRecord,
  readNumber,
  readString,
} from "@5d-tech/agent-core";
import { type AgentEvent, parseJsonText } from "@portal-protocol/core/v1";
import { readTranscript } from "./context.ts";

export interface SavedState {
  turnId: string;
  sourceLength: number;
  sourceDigest: string;
  messages: ChatMessage[];
  inputTokens: number;
  outputTokens: number;
}

/** Hashes the exact source prefix so edited or forked histories cannot reuse stale memory. */
export function digest(events: readonly AgentEvent[]): string {
  return createHash("sha256").update(JSON.stringify(events)).digest("hex");
}

/** Reads an optional state file, distinguishing absence from unreadable or corrupt data. */
export async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return undefined;
    throw error;
  }
}

/** Commits a complete state revision with a rename. */
export async function atomicWrite(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
}

/** Loads saved memory only when its source is a prefix of this Portal history. */
export async function loadState(
  path: string,
  history: readonly AgentEvent[],
): Promise<SavedState | undefined> {
  const text = await readOptional(path);
  if (text === undefined) return undefined;
  const value = parseJsonText(text);
  if (!isRecord(value)) throw new Error("Invalid saved Freehand state");
  const turnId = readString(value.turnId);
  const sourceLength = readNumber(value.sourceLength);
  const sourceDigest = readString(value.sourceDigest);
  const inputTokens = readNumber(value.inputTokens);
  const outputTokens = readNumber(value.outputTokens);
  if (
    !turnId ||
    sourceLength === undefined ||
    !Number.isSafeInteger(sourceLength) ||
    sourceLength < 1 ||
    !sourceDigest ||
    inputTokens === undefined ||
    inputTokens < 0 ||
    outputTokens === undefined ||
    outputTokens < 0
  )
    throw new Error("Invalid saved Freehand state");
  if (
    sourceLength > history.length ||
    digest(history.slice(0, sourceLength)) !== sourceDigest
  )
    throw new Error("Saved working memory does not match this Portal history");
  return {
    turnId,
    sourceLength,
    sourceDigest,
    inputTokens,
    outputTokens,
    messages: readTranscript(JSON.stringify(value.messages)),
  };
}
