// The memory's shape, without any input or output: entries (one per turn,
// from every chat), nodes (512-byte lines that each summarize a run of
// entries), the lines that cover all the entries (the view), and which pairs
// of lines to merge next. See plans/2026-10-08-morphy-memory.md.
//
// A node names the first and last entry it covers, and how many. Entries
// from another chat can arrive later and land inside a node's range; such a
// node no longer matches its count and is skipped in favor of its parts, so
// the memory stays correct while two chats write at once.

import { createHash } from "node:crypto";

/** One turn of one chat. */
export type Entry = {
  /** Time-ordered: entries from every chat sort into one sequence by id. */
  id: string;
  /** The chat (Portal session) the turn was in. */
  chat: string;
  /** When the turn started, ISO 8601. */
  at: string;
  /** What the person said, verbatim. */
  user: string;
  /** morphy's reply. */
  reply: string;
  /** What morphy did, one short line each. */
  did: string[];
};

/** A line of at most 512 bytes summarizing `count` entries, `first` to
 * `last`. Level 0 summarizes one entry; level l merges two of level l - 1. */
export type MemoryNode = {
  level: number;
  first: string;
  last: string;
  count: number;
  text: string;
  /** The process that wrote it; two chats can write the same range. */
  writer: string;
  at: string;
};

/** The most a line's text takes. */
export const LINE_MAX_BYTES = 512;

/** One line of the view: a node, or an entry with no leaf yet. */
export type Line = {
  /** Short id the model passes to `zoom`. */
  id: string;
  level: number;
  /** Positions of the first and last entry covered. */
  from: number;
  to: number;
  text: string;
  node: MemoryNode | undefined;
};

/** The short id of a node, from what it covers. */
export function nodeId(level: number, first: string, last: string): string {
  return createHash("sha256")
    .update(`${level}:${first}:${last}`)
    .digest("hex")
    .slice(0, 8);
}

/** UTF-8 bytes. */
export function bytesOf(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** A line for an entry that has no leaf yet: its date, the start of what
 * the person said, and what morphy did. */
export function plainLine(entry: Entry): string {
  const said = entry.user.replace(/\s+/g, " ").trim();
  return cutBytes(
    `${entry.at.slice(0, 10)} The person: "${said}" morphy: ${entry.did.join("; ") || entry.reply.replace(/\s+/g, " ").trim()}`,
    LINE_MAX_BYTES,
  );
}

/** `text` cut to at most `max` UTF-8 bytes, on a character boundary,
 * with an ellipsis when it was cut. */
export function cutBytes(text: string, max: number): string {
  if (bytesOf(text) <= max) return text;
  const room = max - bytesOf("…");
  let cut = "";
  let size = 0;
  for (const char of text) {
    const width = bytesOf(char);
    if (size + width > room) break;
    cut += char;
    size += width;
  }
  return `${cut}…`;
}

/**
 * The lines that cover the entries, oldest first. At each entry the
 * highest-level node that starts there and still covers exactly its count is
 * used; an entry without a usable node becomes a plain line.
 */
export function cover(
  entries: readonly Entry[],
  nodes: readonly MemoryNode[],
): Line[] {
  const position = new Map(entries.map((entry, index) => [entry.id, index]));
  const starting = new Map<string, MemoryNode[]>();
  for (const node of nodes) {
    const list = starting.get(node.first) ?? [];
    list.push(node);
    starting.set(node.first, list);
  }
  for (const list of starting.values()) list.sort((a, b) => b.level - a.level);

  const lines: Line[] = [];
  for (let from = 0; from < entries.length; ) {
    const entry = entries[from];
    if (!entry) break;
    const node = (starting.get(entry.id) ?? []).find((candidate) => {
      const to = position.get(candidate.last);
      return to !== undefined && to - from + 1 === candidate.count;
    });
    if (node) {
      const to = position.get(node.last) ?? from;
      lines.push({
        id: nodeId(node.level, node.first, node.last),
        level: node.level,
        from,
        to,
        text: node.text,
        node,
      });
      from = to + 1;
    } else {
      lines.push({
        id: nodeId(0, entry.id, entry.id),
        level: 0,
        from,
        to: from,
        text: plainLine(entry),
        node: undefined,
      });
      from += 1;
    }
  }
  return lines;
}

/** A pair of adjacent lines to merge into one node. */
export type Merge = { left: Line; right: Line; level: number };

/**
 * The next pairs to merge, most due first, none sharing a line. Two adjacent
 * lines of the same level, both with nodes, can merge. A pair is due by
 * `(T - last) / 2^level`: old pairs first, and coarse lines more slowly, so
 * old lines settle and the view changes mostly at its end. `last` is the
 * position of the pair's last entry, not its first: measured from the first,
 * old lines would keep changing.
 */
export function nextMerges(
  lines: readonly Line[],
  total: number,
  limit: number,
): Merge[] {
  const candidates: { merge: Merge; due: number; index: number }[] = [];
  for (let index = 0; index + 1 < lines.length; index += 1) {
    const left = lines[index];
    const right = lines[index + 1];
    if (!left?.node || !right?.node || left.level !== right.level) continue;
    candidates.push({
      merge: { left, right, level: left.level + 1 },
      due: (total - right.to) / 2 ** left.level,
      index,
    });
  }
  candidates.sort((a, b) => b.due - a.due);
  const used = new Set<number>();
  const picked: Merge[] = [];
  for (const candidate of candidates) {
    if (picked.length >= limit) break;
    if (used.has(candidate.index) || used.has(candidate.index + 1)) continue;
    used.add(candidate.index);
    used.add(candidate.index + 1);
    picked.push(candidate.merge);
  }
  return picked;
}

/** One line as the model reads it: its id, its dates, how many turns it
 * covers, and its text. */
export function renderLine(line: Line, entries: readonly Entry[]): string {
  const first = entries[line.from]?.at.slice(0, 10) ?? "";
  const last = entries[line.to]?.at.slice(0, 10) ?? "";
  const dates = first === last ? first : `${first}…${last}`;
  const turns = line.to - line.from + 1;
  return `#${line.id} ${dates}${turns > 1 ? ` (${turns} turns)` : ""} | ${line.text}`;
}
