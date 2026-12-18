// The memory without a model: entries become lines, old lines merge in
// pairs, the view stays between 64 and 128 KB and changes mostly at its end,
// lines a later entry falls inside give way to their parts, and zoom opens
// lines back up.

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import { Memory } from "../src/memory/memory.ts";
import { MemoryFiles } from "../src/memory/store.ts";
import { type Ask, brokerAsk, Summarizer } from "../src/memory/summarizer.ts";
import {
  cover,
  type Entry,
  type MemoryNode,
  nextMerges,
  nodeId,
} from "../src/memory/tree.ts";

type Messages = ContextEvent["messages"];

/** An entry at minute `n`. */
function entry(n: number, chat = "chat-a"): Entry {
  const at = new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
  return {
    id: `${at.replace(/[-:.]/g, "")}-${chat}-${String(n).padStart(5, "0")}`,
    chat,
    at,
    user: `message ${n}`,
    reply: `reply ${n}`,
    did: [],
  };
}

function leaf(of: Entry, text = `line ${of.user}`): MemoryNode {
  return {
    level: 0,
    first: of.id,
    last: of.id,
    count: 1,
    text,
    writer: "w",
    at: of.at,
  };
}

/** A finished turn: the person's message and morphy's answer. */
function exchange(said: string, at: number): Messages {
  return [
    { role: "user", content: said, timestamp: at },
    {
      role: "assistant",
      content: [{ type: "text", text: `answer to ${said}` }],
      api: "openai-completions",
      provider: "test",
      model: "test",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: at,
    },
  ];
}

/** A summarizer that answers at once: a leaf is 300 bytes, a merge too. */
function quickSummarizer(): Summarizer {
  const ask: Ask = async (_system, user) =>
    `${user.includes("Older:") ? "merged" : "leaf"} ${user.replace(/\s+/g, " ").slice(0, 40)} ${"x".repeat(250)}`;
  return new Summarizer(ask);
}

/** A memory in a new folder; `null` for one without a summary model. */
function newMemory(summarizer: Summarizer | null = quickSummarizer()) {
  const dir = mkdtempSync(join(tmpdir(), "morphy-memory-"));
  return {
    dir,
    memory: new Memory({
      files: new MemoryFiles(dir),
      summarizer: summarizer ?? undefined,
      describe: (name) => name,
    }),
  };
}

/** The first choice a fake broker answers with. */
interface FakeChoice {
  finish: string;
  content: string | null;
}

describe("the summarizer", () => {
  test("never runs more than 8 calls at once", async () => {
    let running = 0;
    let most = 0;
    const summarizer = new Summarizer(async () => {
      running += 1;
      most = Math.max(most, running);
      await Bun.sleep(5);
      running -= 1;
      return "line";
    });
    await Promise.all(
      Array.from({ length: 40 }, (_, n) => summarizer.leaf(entry(n))),
    );
    expect(most).toBe(8);
  });

  test("asks the broker without reasoning, and refuses an answer cut at the limit", async () => {
    const bodies: string[] = [];
    let reply: FakeChoice = {
      finish: "stop",
      content: "a short line",
    };
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        bodies.push(await request.text());
        return Response.json({
          choices: [
            {
              finish_reason: reply.finish,
              message: { content: reply.content },
            },
          ],
        });
      },
    });
    try {
      const ask = brokerAsk({
        completionsUrl: `http://localhost:${server.port}/chat/completions`,
        bearer: "token",
        model: "summary",
        via: "broker",
        aliases: {},
      });
      expect(await ask("system", "turn")).toBe("a short line");
      expect(JSON.parse(bodies[0] ?? "")).toMatchObject({
        model: "summary",
        reasoning: { enabled: false },
      });

      // What the model sends when its thinking takes every token.
      reply = { finish: "length", content: null };
      await expect(ask("system", "turn")).rejects.toThrow("ran out of tokens");
      reply = { finish: "length", content: "half a" };
      await expect(ask("system", "turn")).rejects.toThrow("ran out of tokens");
    } finally {
      server.stop(true);
    }
  });
});

describe("the memory's tree", () => {
  test("covers each run with the highest node that still fits its count", () => {
    const entries = [entry(1), entry(2), entry(3), entry(4)];
    const [a, b, c, d] = entries;
    if (!a || !b || !c || !d) throw new Error("no entries");
    const pair: MemoryNode = {
      level: 1,
      first: a.id,
      last: b.id,
      count: 2,
      text: "a and b",
      writer: "w",
      at: b.at,
    };
    const lines = cover(entries, [leaf(a), leaf(b), leaf(c), pair]);
    expect(lines.map((line) => line.text)).toEqual([
      "a and b",
      "line message 3",
      expect.stringContaining('The person: "message 4"'),
    ]);

    // An entry from another chat lands between a and b: the pair no longer
    // covers exactly its count, so its parts stand in.
    const late = { ...entry(1), id: `${a.id}~`, chat: "chat-b" };
    const withLate = [a, late, b, c, d];
    expect(
      cover(withLate, [leaf(a), leaf(b), pair]).map((l) => l.text),
    ).toEqual([
      "line message 1",
      expect.stringContaining("message 1"),
      "line message 2",
      expect.stringContaining("message 3"),
      expect.stringContaining("message 4"),
    ]);
  });

  test("merges the oldest pairs first, and only pairs of one level with nodes", () => {
    const entries = Array.from({ length: 8 }, (_, n) => entry(n));
    const nodes = entries.slice(0, 6).map((e) => leaf(e));
    const lines = cover(entries, nodes);
    const merges = nextMerges(lines, entries.length, 2);
    expect(merges.map((m) => [m.left.from, m.right.to])).toEqual([
      [0, 1],
      [2, 3],
    ]);
    // Entries 6 and 7 have no leaves: never merged.
    expect(
      nextMerges(lines, entries.length, 10).some((m) => m.right.to >= 6),
    ).toBe(false);
  });
});

describe("the memory", () => {
  test("keeps the view between 64 and 128 KB, and changes it mostly at its end", async () => {
    const { memory } = newMemory();
    await memory.ready();
    let previous = "";
    let rewrites = 0;
    for (let n = 0; n < 1_200; n += 1) {
      await memory.add(entry(n));
      await memory.settled();
      const view = memory.view() ?? "";
      const lines = view.split("\n").slice(0, -2);
      const before = previous.split("\n").slice(0, -2);
      // Between batches the old view, minus its last line, is a prefix.
      if (
        previous &&
        lines.slice(0, Math.max(0, before.length - 1)).join("\n") !==
          before.slice(0, -1).join("\n")
      )
        rewrites += 1;
      previous = view;
      expect(Buffer.byteLength(view, "utf8")).toBeLessThan(140 * 1024);
    }
    expect(Buffer.byteLength(previous, "utf8")).toBeGreaterThan(40 * 1024);
    // About 300 bytes a leaf: a batch roughly every few hundred turns.
    expect(rewrites).toBeGreaterThan(0);
    expect(rewrites).toBeLessThan(40);
  }, 60_000);

  test("is read back from its files by a new process", async () => {
    const { dir, memory } = newMemory();
    await memory.ready();
    await memory.add(entry(1));
    await memory.add(entry(2, "chat-b"));
    await memory.settled();
    const again = new Memory({
      files: new MemoryFiles(dir),
      summarizer: quickSummarizer(),
      describe: (name) => name,
    });
    await again.settled();
    expect(again.view()).toBe(memory.view());
    expect(again.turnsIn("chat-b")).toBe(1);
  });

  test("leaves out the latest turns of the asking chat, which it has word for word", async () => {
    const { memory } = newMemory();
    await memory.ready();
    const entries = [entry(0), entry(1), entry(2)];
    for (const e of entries) await memory.add(e);
    await memory.settled();
    // The two latest are in the request: only the oldest turn's line.
    const view = memory.view(new Set(entries.slice(1).map((e) => e.id))) ?? "";
    expect(view.match(/^#/gm)).toHaveLength(1);
    expect(view).toContain("00:00");
    // Without them left out, all three.
    expect(memory.view()?.match(/^#/gm)).toHaveLength(3);
  });

  test("without a summary model, keeps plain lines", async () => {
    const { memory } = newMemory(
      new Summarizer(async () => {
        throw new Error("model unavailable");
      }),
    );
    await memory.ready();
    await memory.add(entry(1));
    await memory.settled();
    expect(memory.view()).toContain('The person: "message 1"');
  });

  test("zoom opens a merged line into its parts, and a leaf into the turn", async () => {
    const { memory } = newMemory();
    await memory.ready();
    const entries = Array.from({ length: 700 }, (_, n) => entry(n));
    for (const e of entries) await memory.add(e);
    await memory.settled();
    const view = memory.view() ?? "";
    const merged = /#(\w{8}) [^|]*\((\d+) turns\)/.exec(view);
    if (!merged?.[1]) throw new Error("nothing was merged");
    const parts = memory.zoom(merged[1], 1).split("\n");
    expect(parts).toHaveLength(2);

    const first = entries[0];
    if (!first) throw new Error("no entry");
    const turn = memory.zoom(nodeId(0, first.id, first.id), 1);
    expect(turn).toContain("The person: message 0");
    expect(turn).toContain("morphy: reply 0");
    expect(memory.zoom("nope", 1)).toContain("There is no line");
  }, 60_000);

  test("without a summary model, plain lines still merge and the view stays bounded", async () => {
    const { memory } = newMemory(null);
    await memory.ready();
    for (let n = 0; n < 900; n += 1) {
      await memory.add({
        ...entry(n),
        user: `message ${n} ${"y".repeat(300)}`,
      });
      await memory.settled();
    }
    const view = memory.view() ?? "";
    expect(Buffer.byteLength(view, "utf8")).toBeLessThan(140 * 1024);
    expect(view).toMatch(/\(\d+ turns\)/);
  }, 60_000);

  test("turns with no entry are written into the memory before they leave the request", async () => {
    const { memory } = newMemory();
    await memory.ready();
    // A chat from before the memory: ten finished turns, none recorded.
    const turns: Messages = [
      ...Array.from({ length: 10 }, (_, n) =>
        exchange(`old turn ${n}`, n),
      ).flat(),
      { role: "user", content: "the turn running now", timestamp: 99 },
    ];
    const text = JSON.stringify(await memory.request(turns, "old-chat"));
    await memory.settled();
    expect(memory.turnsIn("old-chat")).toBe(10);
    // The latest turns stay word for word; the older ones are in the view.
    expect(text).toContain('"content":"old turn 9"');
    expect(text).toContain('"content":"old turn 5"');
    expect(text).not.toContain('"content":"old turn 4"');
    expect(text).toContain("<memory>");
    // A second request finds them all recorded and writes nothing more.
    await memory.request(turns, "old-chat");
    await memory.settled();
    expect(memory.turnsIn("old-chat")).toBe(10);
  });

  test("a checkpoint's summary is not a turn, so no turn goes missing", async () => {
    const { memory } = newMemory();
    await memory.ready();
    const twenty = { ...entry(20, "chat-c"), user: "Step 20." };
    const twentyOne = { ...entry(21, "chat-c"), user: "Step 21." };
    await memory.add(twenty);
    await memory.add(twentyOne);
    await memory.settled();
    // A conversation rebuilt from a checkpoint after turn 20.
    const turns: Messages = [
      {
        role: "user",
        content:
          "Historical continuation summary:\nThe earlier turns are in your memory.",
        timestamp: 1,
      },
      ...exchange("Step 21.", 2),
      { role: "user", content: "Step 22.", timestamp: 3 },
    ];
    const text = JSON.stringify(await memory.request(turns, "chat-c"));
    // Turn 21 is word for word; turn 20 is in the view, not lost.
    expect(text).toContain("00:20");
    expect(text).not.toContain("00:21");
    expect(text).toContain('"content":"Step 21."');
  });

  test("picks up turns another chat wrote, when it reloads", async () => {
    const { dir, memory: mine } = newMemory();
    const theirs = new Memory({
      files: new MemoryFiles(dir),
      summarizer: quickSummarizer(),
      describe: (name) => name,
    });
    await mine.ready();
    await theirs.ready();
    await theirs.add(entry(5, "their-chat"));
    await theirs.settled();
    expect(mine.turnsIn("their-chat")).toBe(0);
    await mine.reload();
    expect(mine.turnsIn("their-chat")).toBe(1);
    expect(mine.view()).toContain("00:05");
  });
});
