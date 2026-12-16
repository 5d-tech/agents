// The memory's files in $STATE_ROOT/morphy/memory. Every file is written
// once and never changed: two chats can run at once, and the runtime's sync
// refuses a change to a path the other chat also changed. Entries are named
// by their own id, nodes by their range and their writer, so no two chats
// write one path.

import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";
import type { Entry, MemoryNode } from "./tree.ts";

/** The memory's folder in a state folder. */
export function memoryDir(stateRoot: string): string {
  return join(stateRoot, "morphy", "memory");
}

/** Reads and writes the memory's files. */
export class MemoryFiles {
  readonly #entries: string;
  readonly #nodes: string;
  readonly #onWritten: () => void;

  /** `onWritten` runs after each write (server.ts syncs there). */
  constructor(dir: string, onWritten: () => void = () => {}) {
    this.#entries = join(dir, "entries");
    this.#nodes = join(dir, "nodes");
    this.#onWritten = onWritten;
  }

  async writeEntry(entry: Entry): Promise<void> {
    await this.#write(this.#entries, `${entry.id}.json`, entry);
  }

  async writeNode(node: MemoryNode): Promise<void> {
    await this.#write(
      join(this.#nodes, String(node.level)),
      `${node.first}__${node.last}.${node.writer}.json`,
      node,
    );
  }

  /** Every entry, in id order. */
  async entries(): Promise<Entry[]> {
    const read = await this.#readAll(this.#entries);
    return read
      .flatMap((data) => {
        const entry = entryFrom(data);
        return entry ? [entry] : [];
      })
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Every node, at every level. */
  async nodes(): Promise<MemoryNode[]> {
    const levels = await readdir(this.#nodes).catch(() => []);
    const read = await Promise.all(
      levels.map((level) => this.#readAll(join(this.#nodes, level))),
    );
    return read.flat().flatMap((data) => {
      const node = nodeFrom(data);
      return node ? [node] : [];
    });
  }

  /** Writes a whole file, then renames it: the sync never sees half. */
  async #write(dir: string, name: string, data: Entry | MemoryNode) {
    await mkdir(dir, { recursive: true });
    const file = join(dir, name);
    await writeFile(`${file}.tmp`, JSON.stringify(data));
    await rename(`${file}.tmp`, file);
    this.#onWritten();
  }

  async #readAll(dir: string) {
    const files = await readdir(dir).catch(() => []);
    return Promise.all(
      files
        .filter((file) => file.endsWith(".json"))
        .map(async (file) =>
          parseJsonText(
            await readFile(join(dir, file), "utf8").catch(() => ""),
          ),
        ),
    );
  }
}

function entryFrom(data: ReturnType<typeof parseJsonText>): Entry | undefined {
  if (!isRecord(data)) return undefined;
  const id = readString(data.id);
  const chat = readString(data.chat);
  const at = readString(data.at);
  if (!id || !chat || !at) return undefined;
  return {
    id,
    chat,
    at,
    user: readString(data.user) ?? "",
    reply: readString(data.reply) ?? "",
    did: Array.isArray(data.did)
      ? data.did.flatMap((line) => {
          const text = readString(line);
          return text ? [text] : [];
        })
      : [],
  };
}

function nodeFrom(
  data: ReturnType<typeof parseJsonText>,
): MemoryNode | undefined {
  if (!isRecord(data)) return undefined;
  const level = readNumber(data.level);
  const count = readNumber(data.count);
  const first = readString(data.first);
  const last = readString(data.last);
  const text = readString(data.text);
  if (level === undefined || !count || !first || !last || !text)
    return undefined;
  return {
    level,
    first,
    last,
    count,
    text,
    writer: readString(data.writer) ?? "",
    at: readString(data.at) ?? "",
  };
}
