// morphy's memory of every conversation with one person, across all chats
// (plans/2026-10-08-morphy-memory.md). Each turn becomes an entry; a cheap
// model summarizes each entry into a line and merges old lines in pairs; the
// model sees a view of 64 to 128 KB that covers everything, oldest first,
// then the latest turns of this chat word for word. `zoom` opens a line back
// up. Pi's compaction is off: the view keeps the request in bounds.
//
// One Memory serves every chat in the process. Each chat adds a Pi
// extension (`extension`) that records its turns and shapes its requests.

import { randomUUID } from "node:crypto";
import { type JsonObject, Type } from "@earendil-works/pi-ai";
import {
  type ContextEvent,
  defineTool,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { MemoryFiles } from "./store.ts";
import type { Summarizer } from "./summarizer.ts";
import {
  bytesOf,
  cover,
  cutBytes,
  type Entry,
  LINE_MAX_BYTES,
  type Line,
  type MemoryNode,
  nextMerges,
  nodeId,
  plainLine,
  renderLine,
} from "./tree.ts";

type Messages = ContextEvent["messages"];
type Message = Messages[number];

/** Over this, old lines merge, until the view is under VIEW_LOW_BYTES. */
const VIEW_HIGH_BYTES = 128 * 1024;
const VIEW_LOW_BYTES = 64 * 1024;
/** Merges asked for at once. */
const MERGE_BATCH = 8;
/** Turns of the current chat kept word for word after the view. */
const RECENT_TURNS = 6;
/** The most `zoom` returns. */
const ZOOM_MAX_CHARS = 20_000;
/** The most of one turn an entry keeps. */
const ENTRY_TEXT_CHARS = 8_000;

const VIEW_INTRO = `Your memory of every conversation with this person, across all chats, oldest first. Each line is #id, its date, how many turns it covers, and a summary; recent lines cover one turn, older lines cover more. The latest turns of this chat follow word for word. When something from the past matters, call zoom with a line's id to open it into the lines it was made from, or into the turn itself, and keep zooming until you have the whole of it before you guess, ask or act.`;

/** What a turn did, as one line for its entry. */
export type Describe = (name: string, args: JsonObject) => string;

export type MemoryOptions = {
  files: MemoryFiles;
  /** Writes the lines; without it, a turn's line is cut from the turn, and
   * two old lines merge by cutting and joining them. */
  summarizer: Summarizer | undefined;
  /** How a tool call reads in an entry. */
  describe: Describe;
  /** Brings in what other chats wrote to the state folder (server.ts runs
   * `agrt files pull`). Asked at most every 30 seconds, as a turn starts;
   * then the memory reads the files it does not have yet. */
  refresh?: () => Promise<void>;
};

/** How often, at most, the memory looks for other chats' writes. */
const REFRESH_EVERY_MS = 30_000;

/** The memory of one person, shared by every chat in this process. */
export class Memory {
  readonly #files: MemoryFiles;
  readonly #summarizer: Summarizer | undefined;
  readonly #describe: Describe;
  readonly #refresh: (() => Promise<void>) | undefined;
  #refreshed = 0;
  /** Names the nodes this process writes. */
  readonly #writer = randomUUID().slice(0, 8);
  #entries: Entry[] = [];
  #nodes: MemoryNode[] = [];
  /** The view's lines as the model last saw them; replaced only when a
   * leaf is added (at the end) or a batch of merges is done. */
  #lines: Line[] = [];
  #merging = false;
  readonly #loaded: Promise<void>;
  /** Background work still running: leaves and merges. */
  readonly #working = new Set<Promise<void>>();

  constructor(options: MemoryOptions) {
    this.#files = options.files;
    this.#summarizer = options.summarizer;
    this.#describe = options.describe;
    this.#refresh = options.refresh;
    this.#refreshed = Date.now();
    this.#loaded = this.#load();
  }

  /** Resolves once the memory has been read from its files. */
  ready(): Promise<void> {
    return this.#loaded;
  }

  /** Resolves once no line is being written or merged. */
  async settled(): Promise<void> {
    await this.#loaded;
    while (this.#working.size > 0) await Promise.all([...this.#working]);
  }

  /** Runs work in the background, counted for `settled`. */
  #background(work: Promise<void>) {
    this.#working.add(work);
    void work.finally(() => this.#working.delete(work));
  }

  async #load() {
    this.#entries = await this.#files.entries();
    this.#nodes = await this.#files.nodes();
    this.#publish();
    const leaves = new Set(
      this.#nodes.filter((node) => node.level === 0).map((node) => node.first),
    );
    for (const entry of this.#entries)
      if (!leaves.has(entry.id)) this.#background(this.#leaf(entry));
    this.#background(this.#mergeIfLarge());
  }

  /** Adds a turn: its entry now, its line in the background. */
  async add(entry: Entry): Promise<void> {
    await this.#loaded;
    await this.#files.writeEntry(entry);
    this.#entries.push(entry);
    this.#entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    // Mid-batch, the view waits for the batch, as with a leaf.
    if (!this.#merging) this.#publish();
    this.#background(this.#leaf(entry));
  }

  /** How many entries a chat has. */
  turnsIn(chat: string): number {
    return this.#entries.filter((entry) => entry.chat === chat).length;
  }

  /** The view, without the entries in `skip` (they are in the request word
   * for word), or undefined when there is nothing yet. */
  view(skip: ReadonlySet<string> = new Set()): string | undefined {
    // A line all of whose turns are in the request word for word is left
    // out; one that covers older turns too stays.
    const lines = this.#lines
      .filter(
        (line) =>
          !this.#entries
            .slice(line.from, line.to + 1)
            .every((entry) => skip.has(entry.id)),
      )
      .map((line) => renderLine(line, this.#entries));
    if (lines.length === 0) return undefined;
    return `<memory>\n${VIEW_INTRO}\n\n${lines.join("\n")}\n</memory>`;
  }

  /** Opens a line: into the lines it was made from, `depth` levels deep, or
   * into the turn it summarizes. */
  zoom(id: string, depth: number): string {
    const line = this.#find(id);
    if (!line) return `There is no line #${id}. Use an id from the memory.`;
    const out = this.#open(line, Math.max(1, Math.min(depth, 4)));
    return out.length > ZOOM_MAX_CHARS
      ? `${out.slice(0, ZOOM_MAX_CHARS)}\n… (cut; zoom into a smaller line)`
      : out;
  }

  /** A Pi extension for one chat: records its turns as entries, and puts
   * the view in front of each request with only its latest turns kept. */
  extension(chat: string): (pi: ExtensionAPI) => void {
    return (pi) => {
      let turn:
        | { at: string; user: string[]; reply: string[]; did: string[] }
        | undefined;
      pi.on("agent_start", () => {
        turn = { at: new Date().toISOString(), user: [], reply: [], did: [] };
      });
      pi.on("message_end", (event) => {
        if (!turn) return;
        const message = event.message;
        if (message.role === "user") turn.user.push(textOf(message));
        else if (message.role === "assistant")
          for (const block of message.content) {
            if (block.type === "text") turn.reply.push(block.text);
            else if (block.type === "toolCall")
              turn.did.push(this.#describe(block.name, block.arguments));
          }
      });
      pi.on("agent_end", async () => {
        const done = turn;
        turn = undefined;
        if (!done || done.user.join("").trim() === "") return;
        await this.add({
          id: entryId(done.at, chat),
          chat,
          at: done.at,
          user: done.user.join("\n").slice(0, ENTRY_TEXT_CHARS),
          reply: done.reply.join("\n").slice(0, ENTRY_TEXT_CHARS),
          did: done.did,
        });
      });
      pi.on("context", async (event) => {
        await this.#loaded;
        await this.#refreshIfDue();
        return { messages: await this.request(event.messages, chat) };
      });
    };
  }

  /** The `zoom` tool. */
  tool(): ToolDefinition {
    return defineTool({
      name: "zoom",
      label: "Remember",
      description:
        "Open a line of your memory: into the lines it was made from, or into the turn itself, word for word. Use it whenever something from the past matters, before you guess or ask.",
      parameters: Type.Object({
        id: Type.String({ description: "A line's id, without the #." }),
        depth: Type.Optional(
          Type.Number({
            description: "Levels to open at once, 1 to 4. Default 1.",
          }),
        ),
      }),
      execute: async (_id, params) => {
        await this.#loaded;
        const text = this.zoom(params.id.replace(/^#/, ""), params.depth ?? 1);
        return { content: [{ type: "text", text }], details: undefined };
      },
    });
  }

  /** The request: the view first, then this chat's turns since the view's
   * end (at least the last few), then whatever followed them. */
  async request(messages: Messages, chat: string): Promise<Messages> {
    const turns = this.#turns(messages, chat);
    // A finished turn with no entry (the chat began before the memory, or
    // its entry was not written) gets one now, from its messages, so the
    // memory has every turn the request leaves out.
    for (const [index, turn] of turns.entries()) {
      if (turn.entry || index === turns.length - 1) continue;
      const entry = this.#entryFrom(
        messages.slice(turn.start, turns[index + 1]?.start),
        chat,
      );
      if (entry) {
        await this.add(entry);
        turn.entry = entry;
      }
    }
    // The latest turns stay word for word, and their entries stay out of
    // the view; everything before them is in the view.
    const kept = turns.slice(-RECENT_TURNS);
    const cut = turns.length > RECENT_TURNS ? (kept[0]?.start ?? 0) : 0;
    const view = this.view(
      new Set(kept.flatMap((turn) => (turn.entry ? [turn.entry.id] : []))),
    );
    if (!view) return messages.slice(cut);
    const memory: Message = {
      role: "custom",
      customType: "memory",
      content: view,
      display: false,
      timestamp: 0,
    };
    return [memory, ...messages.slice(cut)];
  }

  /** The turns in Pi's messages, each matched to the next of the chat's
   * entries whose words it opens with. A user message that matches none
   * starts a turn of its own unless it came mid-turn (a steer). The
   * checkpoint summary a rebuilt conversation opens with is not a turn. */
  #turns(messages: Messages, chat: string): Turn[] {
    const own = this.#entries.filter((entry) => entry.chat === chat);
    const used = new Set<number>();
    let next = 0;
    const turns: Turn[] = [];
    for (const [index, message] of messages.entries()) {
      if (message.role !== "user") continue;
      const text = textOf(message);
      if (text.trimStart().startsWith(CHECKPOINT_SUMMARY)) continue;
      const found = matchEntry(own, used, next, text);
      if (found !== undefined) {
        turns.push({ start: index, entry: own[found] });
        used.add(found);
        next = found + 1;
      } else if (startsTurn(messages, index)) {
        turns.push({ start: index, entry: undefined });
      }
    }
    return turns;
  }

  /** An entry for a turn from its messages: what the person said, the
   * reply, and the tool calls. */
  #entryFrom(turn: Messages, chat: string): Entry | undefined {
    const user: string[] = [];
    const reply: string[] = [];
    const did: string[] = [];
    let at = Date.now();
    for (const message of turn) {
      if (message.role === "user") {
        user.push(textOf(message));
        if (message.timestamp > 0) at = Math.min(at, message.timestamp);
      } else if (message.role === "assistant")
        for (const block of message.content) {
          if (block.type === "text") reply.push(block.text);
          else if (block.type === "toolCall")
            did.push(this.#describe(block.name, block.arguments));
        }
    }
    if (user.join("").trim() === "") return undefined;
    const started = new Date(at).toISOString();
    return {
      id: entryId(started, chat),
      chat,
      at: started,
      user: user.join("\n").slice(0, ENTRY_TEXT_CHARS),
      reply: reply.join("\n").slice(0, ENTRY_TEXT_CHARS),
      did,
    };
  }

  /** Brings in other chats' writes, at most every 30 seconds. A failure
   * leaves the memory as it was. */
  async #refreshIfDue() {
    if (!this.#refresh || Date.now() - this.#refreshed < REFRESH_EVERY_MS)
      return;
    this.#refreshed = Date.now();
    try {
      await this.#refresh();
      await this.reload();
    } catch (error) {
      console.error(
        `morphy: reading other chats' memory failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Reads the entries and lines in the files that the memory does not
   * have yet: the ones another chat wrote. */
  async reload(): Promise<void> {
    await this.#loaded;
    const knownEntries = new Set(this.#entries.map((entry) => entry.id));
    const freshEntries = (await this.#files.entries()).filter(
      (entry) => !knownEntries.has(entry.id),
    );
    const knownNodes = new Set(this.#nodes.map(nodeKey));
    const freshNodes = (await this.#files.nodes()).filter(
      (node) => !knownNodes.has(nodeKey(node)),
    );
    if (freshEntries.length === 0 && freshNodes.length === 0) return;
    this.#entries.push(...freshEntries);
    this.#entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    this.#nodes.push(...freshNodes);
    if (!this.#merging) this.#publish();
  }

  /** Writes the leaf of one entry, then merges if the view grew too large. */
  async #leaf(entry: Entry) {
    try {
      // Without the summary model, the turn's plain line is its leaf, so
      // old lines still merge (cut and joined) and the view stays bounded.
      const text = this.#summarizer
        ? await this.#summarizer.leaf(entry).catch((error) => {
            console.error(
              `morphy: the summary model failed, keeping a plain line: ${error instanceof Error ? error.message : String(error)}`,
            );
            return plainLine(entry);
          })
        : plainLine(entry);
      await this.#addNode({
        level: 0,
        first: entry.id,
        last: entry.id,
        count: 1,
        text,
        writer: this.#writer,
        at: new Date().toISOString(),
      });
      if (!this.#merging) this.#publish();
      await this.#mergeIfLarge();
    } catch (error) {
      console.error(
        `morphy: the memory line for a turn failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Merges old lines in batches until the view is under 64 KB, once it
   * is over 128 KB; the model sees the result only when the batch is done. */
  async #mergeIfLarge() {
    if (this.#merging || this.#size() <= VIEW_HIGH_BYTES) return;
    this.#merging = true;
    try {
      let lines = cover(this.#entries, this.#nodes);
      while (sizeOf(lines, this.#entries) > VIEW_LOW_BYTES) {
        const merges = nextMerges(lines, this.#entries.length, MERGE_BATCH);
        if (merges.length === 0) break;
        await Promise.all(
          merges.map(async ({ left, right, level }) => {
            // Read the range now: another chat's turn can be added, and
            // the positions move, while the model writes the line.
            const first = this.#entries[left.from]?.id;
            const last = this.#entries[right.to]?.id;
            const count = right.to - left.from + 1;
            if (!first || !last) return;
            // Without the summary model, the two lines are cut and joined.
            const cut = cutBytes(
              `${left.text} · ${right.text}`,
              LINE_MAX_BYTES,
            );
            const text = this.#summarizer
              ? await this.#summarizer
                  .merge(left.text, right.text)
                  .catch(() => cut)
              : cut;
            await this.#addNode({
              level,
              first,
              last,
              count,
              text,
              writer: this.#writer,
              at: new Date().toISOString(),
            });
          }),
        );
        lines = cover(this.#entries, this.#nodes);
      }
    } catch (error) {
      console.error(
        `morphy: merging memory lines failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.#merging = false;
      this.#publish();
    }
  }

  async #addNode(node: MemoryNode) {
    await this.#files.writeNode(node);
    this.#nodes.push(node);
  }

  #publish() {
    this.#lines = cover(this.#entries, this.#nodes);
  }

  #size(): number {
    return sizeOf(cover(this.#entries, this.#nodes), this.#entries);
  }

  /** The line with this id: a node at any level, or an entry's own. */
  #find(id: string): Line | undefined {
    const position = new Map(
      this.#entries.map((entry, index) => [entry.id, index]),
    );
    for (const node of this.#nodes) {
      if (nodeId(node.level, node.first, node.last) !== id) continue;
      const from = position.get(node.first);
      const to = position.get(node.last);
      if (from === undefined || to === undefined) continue;
      return { id, level: node.level, from, to, text: node.text, node };
    }
    const index = this.#entries.findIndex(
      (entry) => nodeId(0, entry.id, entry.id) === id,
    );
    const entry = this.#entries[index];
    if (!entry) return undefined;
    return {
      id,
      level: 0,
      from: index,
      to: index,
      text: entry.user,
      node: undefined,
    };
  }

  /** A line opened `depth` levels: its parts, or its turn word for word. */
  #open(line: Line, depth: number): string {
    if (line.level === 0) {
      const entry = this.#entries[line.from];
      return entry ? turnText(entry) : "";
    }
    const parts = cover(
      this.#entries.slice(line.from, line.to + 1),
      this.#nodes.filter((node) => node.level < line.level),
    ).map((part) => ({
      ...part,
      from: part.from + line.from,
      to: part.to + line.from,
    }));
    return parts
      .map((part) =>
        depth > 1
          ? this.#open(part, depth - 1)
          : renderLine(part, this.#entries),
      )
      .join("\n");
  }
}

/** What tells two nodes apart: what they cover, and who wrote them. */
function nodeKey(node: MemoryNode): string {
  return `${node.level}:${node.first}:${node.last}:${node.writer}`;
}

/** One turn of Pi's messages: where it starts, and its entry, if any. */
type Turn = { start: number; entry: Entry | undefined };

/** The words the SDK opens a rebuilt conversation's checkpoint summary
 * with: that message is not a turn. */
const CHECKPOINT_SUMMARY = "Historical continuation summary";

/** How many of a message's first characters are compared with an entry. */
const MATCH_CHARS = 200;

function words(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The position of an entry of `own`, not yet `used`, whose person's
 * words open with this message's: the nearest from `from` on, then the
 * nearest before it. Undefined when none does. */
function matchEntry(
  own: readonly Entry[],
  used: ReadonlySet<number>,
  from: number,
  text: string,
): number | undefined {
  const opening = words(text).slice(0, MATCH_CHARS);
  if (opening === "") return undefined;
  const positions = [...own.keys()];
  const order = [
    ...positions.filter((index) => index >= from),
    ...positions.filter((index) => index < from),
  ];
  return order.find(
    (index) =>
      !used.has(index) && words(own[index]?.user ?? "").startsWith(opening),
  );
}

/** The view's size in bytes. */
function sizeOf(lines: readonly Line[], entries: readonly Entry[]): number {
  return lines.reduce(
    (total, line) => total + bytesOf(renderLine(line, entries)) + 1,
    0,
  );
}

/** A time-ordered entry id: the turn's start, its chat, and a few random
 * characters, so ids from two chats never meet. */
function entryId(at: string, chat: string): string {
  const time = at.replace(/[-:.]/g, "");
  return `${time}-${chat.replace(/[^\w]/g, "").slice(-8)}-${randomUUID().slice(0, 4)}`;
}

/** One turn, word for word, as `zoom` shows it. */
function turnText(entry: Entry): string {
  return [
    `Turn of ${entry.at.slice(0, 16).replace("T", " ")} (chat ${entry.chat.slice(-8)}):`,
    `The person: ${entry.user}`,
    entry.reply ? `morphy: ${entry.reply}` : "",
    entry.did.length > 0 ? `morphy did: ${entry.did.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The text of a user message. */
function textOf(message: Extract<Message, { role: "user" }>): string {
  const content = message.content;
  if (!Array.isArray(content)) return String(content);
  return content
    .flatMap((block) => (block.type === "text" ? [block.text] : ["[image]"]))
    .join("\n");
}

/** Whether a message starts a turn: a user message that does not answer
 * tool calls mid-turn (steering does). */
function startsTurn(messages: Messages, index: number): boolean {
  const message = messages[index];
  if (message?.role !== "user") return false;
  const before = messages[index - 1];
  if (!before || before.role === "user" || before.role === "custom")
    return true;
  return (
    before.role === "assistant" &&
    !before.content.some((block) => block.type === "toolCall")
  );
}
