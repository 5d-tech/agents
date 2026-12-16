// Tests of the buffer agent: the collab authority, spans, the diff the
// model reads, image sizes, and the app with real script Workers and a
// scripted model: the to-do mode, a mode the model writes, a one-shot
// script, and a restart from the state folder.

import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mismatch } from "@5d-tech/scene-loop";
import {
  type FakeModels,
  type FakeReply,
  firstStep,
  testApp,
} from "@5d-tech/scene-loop/testing";
import { ChangeSet, Text } from "@codemirror/state";
import type { RuntimeTools } from "@5d-tech/agent-core";
import type { JsonValue } from "@portal-protocol/core/v1";
import { type Static, type TSchema, Type } from "typebox";
import { createBuffer } from "../src/app.ts";
import {
  edit,
  newBuffer,
  pushToBuffer,
  region,
  setRegion,
  spanAt,
} from "../src/buffers.ts";
import {
  agentChange,
  batchDocChanges,
  diffText,
  emptyDoc,
  findOnce,
  flushDocBatch,
  lineDiff,
  paragraphAt,
  pushUpdates,
  type Update,
} from "../src/doc.ts";
import { imageSize } from "../src/images.ts";
import { TODO_MODE } from "../src/modes.ts";
import { SYSTEM, WELCOME } from "../src/prompt.ts";
import { tagged } from "../src/route.ts";

/** A scene's change to `text`: replace [from, to) with `insert`. */
function change(
  text: string,
  from: number,
  to: number,
  insert: string,
  clientID = "scene-a",
): Update {
  const length = Text.of(text.split("\n")).length;
  return {
    clientID,
    changes: ChangeSet.of({ from, to, insert }, length).toJSON(),
  };
}

/** The header of a PNG of `width` × `height`: enough for imageSize. */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const Loaded = Type.Object({ text: Type.String(), version: Type.Integer() });
const Asked = Type.Object({ id: Type.String(), label: Type.String() });

/** `value` checked against `schema`; throws when it does not fit. */
function read<T extends TSchema>(schema: T, value: JsonValue): Static<T> {
  const wrong = mismatch(schema, value);
  if (wrong !== undefined) throw new Error(wrong);
  // SAFETY: `value` matched the schema just above.
  return value as Static<T>;
}

/** The tool results of a turn's last step, in order. */
function toolResults(messages: { role: string; content?: string | null }[]) {
  const results: string[] = [];
  for (
    let at = messages.length - 1;
    at >= 0 && messages[at]?.role === "tool";
    at--
  )
    results.unshift(String(messages[at]?.content ?? ""));
  return results;
}

/** Waits until `check` holds, for at most two seconds. */
async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > 2000) throw new Error("timed out");
    await Bun.sleep(10);
  }
}

describe("a buffer's text as a collab authority", () => {
  test("applies changes made at the current version, and counts them", () => {
    const doc = emptyDoc("hello");
    expect(pushUpdates(doc, 0, [change("hello", 5, 5, " world")])).toHaveLength(
      1,
    );
    expect(doc.text).toBe("hello world");
    expect(doc.version).toBe(1);
  });

  test("refuses changes made at an old version, and changes nothing", () => {
    const doc = emptyDoc("hello");
    agentChange(doc, 0, 0, "> ");
    expect(pushUpdates(doc, 0, [change("hello", 5, 5, "!")])).toBeUndefined();
    expect(doc.text).toBe("> hello");
  });

  test("refuses a change for a text of another length", () => {
    const doc = emptyDoc("hello");
    expect(() => pushUpdates(doc, 0, [change("hi", 2, 2, "!")])).toThrow();
    expect(doc.text).toBe("hello");
  });

  test("the agent's change is an update a scene can apply", () => {
    const doc = emptyDoc("one\ntwo");
    agentChange(doc, 4, 7, "2");
    const update = doc.updates[0];
    expect(update?.clientID).toBe("agent");
    const applied = ChangeSet.fromJSON(update?.changes).apply(
      Text.of(["one", "two"]),
    );
    expect(applied.toString()).toBe("one\n2");
  });
});

describe("spans", () => {
  test("move with text typed before them, and grow with text typed inside", () => {
    const buffer = newBuffer({ text: "Total: " });
    edit(buffer, 7, 7, "42", { face: "strong", name: "total" });
    pushToBuffer(buffer, 1, [change(buffer.doc.text, 0, 0, "The ")]);
    expect(region(buffer, "total")).toMatchObject({ from: 11, to: 13 });
    pushToBuffer(buffer, 2, [change(buffer.doc.text, 12, 12, "0")]);
    expect(buffer.doc.text).toBe("The Total: 402");
    expect(region(buffer, "total")).toMatchObject({ from: 11, to: 14 });
  });

  test("text typed at a span's end stays outside it, except a field's", () => {
    const buffer = newBuffer();
    edit(buffer, 0, 0, "label", { face: "subtle" });
    edit(buffer, 5, 5, " ", { field: true });
    pushToBuffer(buffer, buffer.doc.version, [
      change(buffer.doc.text, 6, 6, "x"),
    ]);
    expect(spanAt(buffer, 2)).toMatchObject({ from: 0, to: 5 });
    expect(spanAt(buffer, 5)).toMatchObject({
      from: 5,
      to: 7,
      props: { field: true },
    });
  });

  test("a span whose text is deleted is gone", () => {
    const buffer = newBuffer({ text: "a b c" });
    edit(buffer, 2, 3, "B", { face: "accent" });
    edit(buffer, 1, 4, "");
    expect(buffer.spans).toEqual([]);
  });

  test("setRegion redraws one region, and makes it at the end when missing", () => {
    const buffer = newBuffer({ text: "Header" });
    setRegion(buffer, "clock", "12:00", { face: "accent" });
    expect(buffer.doc.text).toBe("Header\n12:00");
    setRegion(buffer, "clock", "12:01:30");
    expect(buffer.doc.text).toBe("Header\n12:01:30");
    expect(region(buffer, "clock")).toMatchObject({
      from: 7,
      to: 15,
      props: { face: "accent", name: "clock" },
    });
  });
});

describe("finding text", () => {
  test("finds text that is there once", () => {
    expect(findOnce("a cat sat", "cat")).toEqual({ from: 2, to: 5 });
  });

  test("refuses text that is missing or there twice", () => {
    expect(() => findOnce("a cat sat", "dog")).toThrow(/not in the buffer/);
    expect(() => findOnce("at at", "at")).toThrow(/more than once/);
  });

  test("a paragraph is the lines between blank lines", () => {
    const text = "# Title\n\none\ntwo\n\nthree";
    const range = paragraphAt(text, text.indexOf("two") + 1);
    expect(text.slice(range.from, range.to)).toBe("one\ntwo");
  });
});

describe("the diff the model reads", () => {
  test("names the lines that changed, in the new text", () => {
    const before = "a\nb\nc\nd\ne";
    const after = "a\nB\nc\nd\ne\nf";
    expect(lineDiff(before, after)).toEqual([
      { line: 2, removed: ["b"], added: ["B"] },
      { line: 6, removed: [], added: ["f"] },
    ]);
    expect(diffText(before, after)).toBe(
      "At line 2:\n- b\n+ B\n\nAt line 6:\n+ f",
    );
  });
});

describe("image sizes", () => {
  test("reads a PNG's size from its header, and nothing from other bytes", () => {
    expect(imageSize(pngHeader(640, 480))).toEqual({ width: 640, height: 480 });
    expect(imageSize(new TextEncoder().encode("<html>"))).toBeUndefined();
  });
});

describe("the app", () => {
  const codemirror = new TextEncoder().encode("window.CM = {};");
  const running: { stop(): void }[] = [];
  afterEach(() => {
    for (const agent of running.splice(0)) agent.stop();
  });

  /** The agent with a scripted model, started as main.ts starts it. */
  async function agent(
    options: {
      agrt?: string;
      stateDir?: string;
      sessions?: string[];
      complete?: FakeModels["complete"];
      decide?: FakeModels["decide"];
      shell?: boolean;
      runtime?: RuntimeTools;
    } = {},
  ) {
    const buffer = createBuffer({
      codemirror,
      stateDir: options.stateDir,
      agrt: options.agrt,
    });
    running.push(buffer);
    const t = await testApp(buffer.app, {
      models: { complete: options.complete, decide: options.decide },
      shell: options.shell,
      sessions: options.sessions,
      runtime: options.runtime,
    });
    await buffer.start(t.engine);
    await t.engine.settled();
    const text = async (name: string) => {
      return read(Loaded, await t.send("buffer.load", { buffer: name })).text;
    };
    return { t, text };
  }

  test("typing costs no model call", async () => {
    const { t } = await agent();
    const reply = await t.send("buffer.push", {
      buffer: "notes",
      version: 0,
      updates: [change(WELCOME, 0, 0, "Groceries\n\n")],
    });
    expect(reply).toEqual({ ok: true, version: 1 });
    expect(t.completions()).toEqual([]);
  });

  test("a new page is an empty scratch buffer with the next free name", async () => {
    const { t, text } = await agent();
    expect(await t.send("buffer.new")).toBe("page-1");
    expect(await t.send("buffer.new")).toBe("page-2");
    expect(await text("page-2")).toBe("");
    expect(Object.fromEntries(t.family("doc"))).toMatchObject({
      "page-2": { syntax: "plain", version: 0, updates: [] },
    });
    expect(t.view("buffers")).toMatchObject([
      { name: "notes" },
      { name: "output" },
      { name: "audit", permanent: true },
      { name: "prompt", permanent: true },
      { name: "page-1", title: "page-1" },
      { name: "page-2" },
    ]);
    expect(t.completions()).toEqual([]);
  });

  test("closing a tab forgets its buffer; notes stays", async () => {
    const { t } = await agent();
    await t.send("buffer.new");
    await t.send("buffer.close.tab", { buffer: "page-1" });
    expect([...t.family("doc").keys()]).toEqual([
      "notes",
      "output",
      "audit",
      "prompt",
    ]);
    await expect(
      t.send("buffer.close.tab", { buffer: "output" }),
    ).rejects.toThrow("output stays open");
    await expect(
      t.send("buffer.close.tab", { buffer: "notes" }),
    ).rejects.toThrow("notes stays open");
    expect(t.completions()).toEqual([]);
  });

  test("the to-do mode draws its buffer at start, and runs keys with no model call", async () => {
    const { t, text } = await agent();
    await t.send("buffer.open", { name: "todo", mode: "todo" });
    expect(await text("todo")).toContain("Nothing yet.");

    // "a" asks for the item in the minibuffer: a prompt cue, then an answer.
    await t.send("buffer.command", { buffer: "todo", command: "add", pos: 0 });
    await until(() => t.cues("prompt").length === 1);
    const [asked] = t.cues("prompt");
    expect(asked).toMatchObject({ label: "New to-do:" });
    const { id } = read(Asked, asked ?? null);
    await t.send("minibuffer.answer", { id, text: "Buy milk" });
    await until(async () => (await text("todo")).includes("☐ Buy milk"));

    // Enter or a click on the line ticks it.
    const now = await text("todo");
    await t.send("buffer.command", {
      buffer: "todo",
      command: "toggle",
      pos: now.indexOf("Buy milk"),
    });
    await until(async () => (await text("todo")).includes("☑ Buy milk"));
    expect(await text("todo")).toContain("0 open.");
    expect(t.completions()).toEqual([]);
  });

  test("buffers, modes and stores outlive a restart", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "buffer-test-"));
    // A saved 0.1 workspace with a user-owned buffer already named output.
    writeFileSync(
      join(stateDir, "buffer.json"),
      JSON.stringify({
        buffers: {
          notes: newBuffer({ text: WELCOME }),
          todo: newBuffer({ mode: "todo" }),
          output: newBuffer({ text: "Existing work" }),
          audit: newBuffer({ text: "My audit notes" }),
          prompt: newBuffer({ text: "My own prompt" }),
        },
        order: ["notes", "todo", "output", "audit", "prompt"],
        modes: { todo: TODO_MODE },
        seen: {},
        images: {},
        ask: null,
        edited: false,
      }),
    );
    const first = await agent({ stateDir });
    await first.t.send("buffer.command", {
      buffer: "todo",
      command: "add",
      pos: 0,
    });
    await until(() => first.t.cues("prompt").length === 1);
    const [asked] = first.t.cues("prompt");
    const { id } = read(Asked, asked ?? null);
    await first.t.send("minibuffer.answer", { id, text: "Call Ana" });
    await until(async () => (await first.text("todo")).includes("Call Ana"));
    await first.t.engine.settled();
    for (const one of running.splice(0)) one.stop();

    const second = await agent({ stateDir });
    expect(await second.text("todo")).toContain("☐ Call Ana");
    expect(await second.text("notes")).toBe(WELCOME);
    expect(await second.text("output")).toBe("Existing work");
    expect(await second.text("output-2")).toBe("");
    expect(await second.text("audit")).toBe("My audit notes");
    expect(await second.text("audit-2")).toBe("");
    expect(await second.text("prompt")).toBe("My own prompt");
    expect(await second.text("prompt-2")).toBe(SYSTEM);
    expect(Object.fromEntries(second.t.family("doc"))).toMatchObject({
      "audit-2": { readOnly: true },
      "prompt-2": { readOnly: true },
    });
  });

  test("the model writes a mode, opens a buffer with it, and its key runs", async () => {
    const code = `
let count = (await buf.get("count")) ?? 0;
buf.set("Clicks\\n", { face: "title" });
buf.setRegion("count", "Count: " + count, { action: "inc" });
buf.command("inc", async () => {
  count += 1;
  await buf.put("count", count);
  await buf.setRegion("count", "Count: " + count);
});
buf.key("+", "inc");
await buf.readOnly(true);
`;
    const results: string[] = [];
    const { t, text } = await agent({
      complete: (_alias, messages): FakeReply => {
        if (!firstStep(messages)) results.push(...toolResults(messages));
        if (firstStep(messages))
          return {
            calls: [
              { name: "mode_write", args: { name: "counter", code } },
              {
                name: "buffer_open",
                args: { name: "clicks", title: "Clicks", mode: "counter" },
              },
            ],
          };
        return "Made a counter.";
      },
    });
    await t.send("minibuffer", { text: "make me a click counter" });
    expect(results[1]).toContain('"ok":true');
    expect(await text("clicks")).toBe("Clicks\nCount: 0");
    expect(Object.fromEntries(t.family("doc"))).toMatchObject({
      clicks: { readOnly: true, keys: { "+": "inc" } },
    });
    expect(t.cues("show")).toEqual([{ buffer: "clicks" }]);
    expect(t.view("reply")).toMatchObject({ buffer: "clicks" });

    const before = t.completions().length;
    await t.send("buffer.command", {
      buffer: "clicks",
      command: "inc",
      pos: 9,
    });
    await until(async () => (await text("clicks")).endsWith("Count: 1"));
    expect(t.completions()).toHaveLength(before);
  });

  test("a mode that throws at start says why, to the model", async () => {
    const results: string[] = [];
    const { t } = await agent({
      complete: (_alias, messages): FakeReply => {
        if (!firstStep(messages)) results.push(...toolResults(messages));
        if (firstStep(messages))
          return {
            calls: [
              {
                name: "mode_write",
                args: {
                  name: "broken",
                  code: "throw new Error('no data yet');",
                },
              },
              { name: "buffer_open", args: { name: "b", mode: "broken" } },
            ],
          };
        return "It failed.";
      },
    });
    await t.send("minibuffer", { text: "make something" });
    expect(results[1]).toContain("no data yet");
    expect(results[1]).toContain('"ok":false');
  });

  test("a timer that fails every tick is an error each time, and one note", async () => {
    const { t } = await agent({
      complete: (_alias, messages): FakeReply => {
        if (firstStep(messages))
          return {
            calls: [
              {
                name: "mode_write",
                args: {
                  name: "ticker",
                  code: "buf.every(10, () => { throw new Error('tick broke'); });",
                },
              },
              { name: "buffer_open", args: { name: "tick", mode: "ticker" } },
            ],
          };
        return "Made a ticker.";
      },
    });
    await t.send("minibuffer", { text: "make a ticker" });
    await until(() => t.cues("error").length >= 3);
    const broke = t.notes().filter((note) => note.includes("tick broke"));
    expect(broke).toHaveLength(1);
    expect(broke[0]).toContain("failed in timer");
  });

  test("a one-shot script changes the buffer and returns its value", async () => {
    const results: string[] = [];
    const { t, text } = await agent({
      complete: (_alias, messages): FakeReply => {
        if (!firstStep(messages)) results.push(...toolResults(messages));
        if (firstStep(messages))
          return {
            calls: [
              {
                name: "script_run",
                args: {
                  buffer: "notes",
                  code: "const lines = await buf.lines(); await buf.set([...lines].sort().join('\\n')); console.log('sorted'); return lines.length;",
                },
              },
            ],
          };
        return "Sorted.";
      },
    });
    await t.send("buffer.push", {
      buffer: "notes",
      version: 0,
      updates: [change(WELCOME, 0, WELCOME.length, "pear\napple\nfig")],
    });
    await t.send("minibuffer", { text: "sort my notes" });
    expect(await text("notes")).toBe("apple\nfig\npear");
    const result: JsonValue = JSON.parse(results[0] ?? "null");
    expect(result).toEqual({ ok: true, value: 3, logs: ["sorted"] });
  });

  test("a script discovers a tool, preserves approval state and writes its result", async () => {
    const dir = mkdtempSync(join(tmpdir(), "buf-agrt-"));
    try {
      const agrt = join(dir, "agrt");
      writeFileSync(
        agrt,
        `#!/bin/sh
case "$1" in
  tools) echo '{"tools":[{"name":"maintenance","_meta":{"agency.rt/invocation":"harness"}},{"name":"lookup"}]}' ;;
  tool)
    [ "$2" = lookup ] && [ "$3" = '{"query":"one & two"}' ] || exit 2
    if [ "$#" = 3 ]; then
      echo '{"status":"input_required","requestState":"pending-1"}'
    elif [ "$#" = 5 ] && [ "$4" = --state ] && [ "$5" = pending-1 ]; then
      echo '{"status":"result","isError":false,"content":[{"type":"text","text":"found"}]}'
    else exit 3
    fi ;;
  *) exit 4 ;;
esac
`,
        { mode: 0o700 },
      );
      const { t, text } = await agent({ agrt });
      const result = await t.send("script.run", {
        buffer: "notes",
        code: `
        const { tools } = await agrt.tools();
        const pending = await agrt.tool(tools[0].name, { query: "one & two" });
        await buf.put("pending", pending.requestState);
        return pending.status;
      `,
      });
      expect(result).toMatchObject({ ok: true, value: "input_required" });
      const resumed = await t.send("script.run", {
        buffer: "notes",
        code: `
        const result = await agrt.tool("lookup", { query: "one & two" }, await buf.get("pending"));
        await buf.set(result.content[0].text);
        return result.status;
      `,
      });
      expect(resumed).toMatchObject({ ok: true, value: "result" });
      expect(await text("notes")).toBe("found");
      expect(
        (await text("audit"))
          .trim()
          .split("\n")
          .map((line) => line.split("  ").slice(1)),
      ).toEqual([
        ["mcp", "tools/list", "{}"],
        ["mcp", "lookup", '{"query":"one & two"}'],
        ["mcp", "lookup", '{"query":"one & two"}'],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Cmd-Enter asks about the paragraph, and the answer goes under it", async () => {
    const inputs: string[] = [];
    const { t, text } = await agent({
      complete: (_alias, messages) => {
        inputs.push(String(messages.at(-1)?.content ?? ""));
        return firstStep(messages)
          ? {
              calls: [
                { name: "buffer_answer", args: { text: "Eggs and bread." } },
              ],
            }
          : "Answered.";
      },
    });
    const body = "# Notes\n\nWhat do I need from the shop?\n\nLater.";
    await t.send("buffer.push", {
      buffer: "notes",
      version: 0,
      updates: [change(WELCOME, 0, WELCOME.length, body)],
    });
    const at = body.indexOf("shop");
    await t.send("buffer.ask", {
      buffer: "notes",
      version: 1,
      from: at,
      to: at,
    });
    expect(inputs[0]).toContain(
      "<request>\nWhat do I need from the shop?\n</request>",
    );
    expect(inputs[0]).toContain("+ What do I need from the shop?");
    expect(await text("notes")).toBe(
      "# Notes\n\nWhat do I need from the shop?\n\nEggs and bread.\n\nLater.",
    );
  });

  test("the scene names the buffer on screen; the model works on it", async () => {
    const { t, text } = await agent({
      complete: (_alias, messages): FakeReply =>
        firstStep(messages)
          ? { calls: [{ name: "buffer_append", args: { text: "Milk." } }] }
          : "Added.",
    });
    // Changing tabs sends nothing: the minibuffer line names the buffer.
    await t.send("buffer.new", { name: "list" });
    await t.send("minibuffer", { text: "add milk", buffer: "list" });
    expect(await text("list")).toBe("Milk.\n");
    expect(await text("output")).toBe("Added.\n");
    expect(await text("notes")).toBe(WELCOME);
  });

  test("a bash command writes to a buffer with an __EVENT= line", async () => {
    const results: string[] = [];
    const line = JSON.stringify({
      event: "buffer.append",
      args: { buffer: "notes", text: "6 × 7 = 42" },
    });
    const { t, text } = await agent({
      shell: true,
      complete: (_alias, messages): FakeReply => {
        if (!firstStep(messages)) results.push(...toolResults(messages));
        return firstStep(messages)
          ? {
              calls: [
                {
                  name: "bash",
                  args: { command: `echo '__EVENT=${line}'` },
                },
              ],
            }
          : "Done.";
      },
    });
    await t.send("minibuffer", { text: "what is 6 times 7?" });
    expect(await text("notes")).toEndWith("\n\n6 × 7 = 42\n");
    expect(results[0]).toContain("buffer.append");
    expect(
      (await text("audit"))
        .trim()
        .split("\n")
        .map((line) => line.split("  ").slice(1)),
    ).toEqual([
      ["model", "bash", JSON.stringify({ command: `echo '__EVENT=${line}'` })],
      [
        "shell",
        "buffer.append",
        JSON.stringify({ buffer: "notes", text: "6 × 7 = 42" }),
      ],
    ]);
  });

  test("the audit records actual invocations and survives a restart", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "buffer-audit-"));
    const lookup = Promise.withResolvers<void>();
    try {
      const { t, text } = await agent({
        stateDir,
        runtime: {
          listTools: async () => [],
          callTool: async () => {
            await lookup.promise;
            return { text: "found", awaitingApproval: false, isError: false };
          },
          park() {},
          isParked: () => false,
          redeem: async () => {
            throw new Error("no pending approval");
          },
        },
        complete: (_alias, messages): FakeReply =>
          firstStep(messages)
            ? {
                calls: [
                  { name: "buffer_read", args: { buffer: "notes" } },
                  { name: "use_tool", args: { name: "lookup", arguments: {} } },
                  {
                    name: "buffer_append",
                    args: { buffer: "audit", text: "forged\nrow" },
                  },
                ],
              }
            : "I ran some_other_tool.",
      });
      const turn = t.prompt("look this up");
      await until(() =>
        JSON.stringify(t.family("doc").get("audit")).includes("mcp  lookup"),
      );
      lookup.resolve();
      await turn;
      const history = await text("audit");
      expect(
        history
          .trimEnd()
          .split("\n")
          .slice(-4)
          .map((line) => line.slice(line.indexOf("  ") + 2)),
      ).toEqual([
        'model  buffer_read  {"buffer":"notes"}',
        'model  use_tool  {"name":"lookup","arguments":{}}',
        "mcp  lookup  {}",
        'model  buffer_append  {"buffer":"audit","text":"forged\\nrow"}',
      ]);
      expect(history).not.toContain("some_other_tool");
      expect(await (await agent({ stateDir })).text("audit")).toBe(history);
    } finally {
      lookup.resolve();
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  test("audit permits reads and refuses edits from the scene, tools and scripts", async () => {
    const { t, text } = await agent();
    await expect(
      t.send("buffer.push", {
        buffer: "audit",
        version: 0,
        updates: [change("", 0, 0, "fake")],
      }),
    ).rejects.toThrow("read-only");
    await expect(
      t.send("buffer.open", { name: "audit", mode: "todo" }),
    ).rejects.toThrow("read-only");
    await expect(t.send("buffer.close", { name: "audit" })).rejects.toThrow(
      "stays open",
    );
    expect(
      await t.send("script.run", {
        code: 'return await agent.buffer("audit").text()',
      }),
    ).toMatchObject({ ok: true, value: "" });
    expect(
      await t.send("script.run", {
        code: 'await agent.buffer("audit").set("fake")',
      }),
    ).toMatchObject({ ok: false });
    expect(
      await t.send("script.run", {
        buffer: "audit",
        code: "await buf.readOnly(false)",
      }),
    ).toMatchObject({ ok: false });
    expect(await text("audit")).toBe("");
    expect(t.family("doc").get("audit")).toMatchObject({ readOnly: true });
  });

  test("the new prompt is visible while the model is answering", async () => {
    const reply = Promise.withResolvers<string>();
    const { t } = await agent({ complete: () => reply.promise });
    const turn = t.prompt("Inspect the workspace");
    try {
      await until(() =>
        JSON.stringify(t.view("prompt")).includes("Inspect the workspace"),
      );
      expect(t.view("reply")).toBeNull();
    } finally {
      reply.resolve("Reviewed.");
      await turn;
    }
  });

  test("the prompt mirrors the latest model round per session and survives restart", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "buf-prompt-"));
    try {
      const { t, text } = await agent({
        stateDir,
        sessions: ["s1", "s2"],
        complete: (_alias, messages) =>
          firstStep(messages)
            ? { calls: [{ name: "buffer_read", args: { buffer: "notes" } }] }
            : "Reviewed.",
      });
      expect(await text("prompt")).toBe(SYSTEM);
      await t.prompt("first chat request");
      await t.send("minibuffer", {
        buffer: "notes",
        text: "@fast review [[notes]]",
      });
      const snapshot = await text("prompt");
      const last = t.completions().at(-1);
      expect(last?.alias).toBe("fast");
      expect(snapshot).toStartWith("Model: fast");
      for (const message of last?.messages ?? []) {
        if (message.content) expect(snapshot).toContain(message.content);
        if (message.role === "tool")
          expect(snapshot).toContain(message.tool_call_id);
      }
      expect(snapshot).toContain("Referenced buffer [[notes]]");
      expect(snapshot).toContain('"name": "buffer_read"');
      expect(snapshot).toContain('"parameters":');
      expect(t.view("prompt", "s1")).toMatchObject({ text: snapshot });
      expect(t.view("prompt", "s2")).toMatchObject({ text: SYSTEM });
      await t.prompt("separate chat", "s2");
      expect(await text("prompt")).toBe(snapshot);
      expect(
        await t.send("script.run", {
          buffer: "prompt",
          code: "return await buf.text()",
        }),
      ).toMatchObject({ value: snapshot });
      await expect(
        t.send("buffer.append", { buffer: "prompt", text: "fake" }),
      ).rejects.toThrow("read-only");
      await expect(
        t.send("buffer.close.tab", { buffer: "prompt" }),
      ).rejects.toThrow("stays open");
      expect(await (await agent({ stateDir })).text("prompt")).toBe(snapshot);
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  test("a minibuffer answer is saved in the output tab", async () => {
    const { t, text } = await agent({
      complete: () => "def answer():\n    return 42\n",
    });
    await t.send("minibuffer", { text: "show the function" });
    expect(await text("output")).toBe("def answer():\n    return 42\n");
    expect(t.view("reply")).toMatchObject({
      buffer: "output",
      from: 0,
      version: 1,
    });
    expect(await text("notes")).toBe(WELCOME);
  });

  test("a chat reply after clearing notes reveals the start of the new output", async () => {
    const { t, text } = await agent({
      complete: (_alias, messages): FakeReply =>
        firstStep(messages)
          ? {
              calls: [
                {
                  name: "buffer_replace",
                  args: { buffer: "notes", find: WELCOME, replace: "" },
                },
              ],
            }
          : "The repo contains Portal and axe.",
    });
    await t.send("buffer.append", {
      buffer: "output",
      text: "Previous reply.",
    });
    await t.prompt("Clear the notes tab and tell me about the current repo");
    expect(await text("notes")).toBe("");
    const output = await text("output");
    expect(output).toBe(
      "Previous reply.\n\nThe repo contains Portal and axe.\n",
    );
    expect(t.view("reply")).toMatchObject({
      buffer: "output",
      from: output.indexOf("The repo"),
      version: 2,
    });
  });

  test("an answer requested in a named tab opens there after the chat confirmation", async () => {
    const { t, text } = await agent({
      complete: (_alias, messages): FakeReply =>
        firstStep(messages)
          ? {
              calls: [
                {
                  name: "buffer_answer",
                  args: { buffer: "plan", text: "Run the tests." },
                },
              ],
            }
          : "Wrote the plan.",
    });
    await t.send("buffer.new", { name: "plan" });
    await t.prompt("Write the next step in [[plan]]");
    expect(await text("plan")).toBe("Run the tests.\n");
    expect(await text("output")).toBe("Wrote the plan.\n");
    expect(t.view("reply")).toMatchObject({
      buffer: "plan",
      from: 0,
      version: 1,
    });
  });

  test("comments follow edits across restart and referenced tabs reach the model", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "buf-review-"));
    const first = await agent({ stateDir });
    for (const [name, body] of [
      ["draft", "return 1;"],
      ["test plan", "Run the unit tests"],
    ] as const) {
      await first.t.send("buffer.new", { name });
      await first.t.send("buffer.push", {
        buffer: name,
        version: 0,
        updates: [change("", 0, 0, body)],
      });
    }
    const comment = {
      buffer: "draft",
      from: 7,
      to: 8,
      version: 1,
      text: "Handle zero",
    };
    await first.t.send("buffer.comment", comment);
    await first.t.send("buffer.push", {
      buffer: "draft",
      version: 1,
      updates: [change("return 1;", 0, 0, "// todo\n")],
    });
    await expect(first.t.send("buffer.comment", comment)).rejects.toThrow(
      /selection changed/i,
    );
    expect(first.t.completions()).toEqual([]);
    await first.t.engine.settled();
    const inputs: string[] = [];
    const second = await agent({
      stateDir,
      complete: (_alias, messages) => {
        inputs.push(String(messages.at(-1)?.content));
        return "Reviewed";
      },
    });
    await expect(
      second.t.send("minibuffer", { text: "Review [[missing]]" }),
    ).rejects.toThrow("Unknown buffer");
    await second.t.send("minibuffer", {
      text: "Review [[draft]] against [[test plan]]",
      buffer: "notes",
    });
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain('Line 2, "1": Handle zero');
    expect(inputs[0]).toContain("Run the unit tests");
    expect(await second.text("output")).toBe("Reviewed\n");
  });

  /** The models each request ran on, by alias. */
  const aliases = (t: { completions(): { alias: string }[] }) =>
    t.completions().map((call) => call.alias);

  test("Jev sends a small request to fast, when it is sure", async () => {
    const { t } = await agent({
      complete: () => "Tuesday.",
      decide: () => ({ size: { choice: "small", probability: 0.9 } }),
    });
    await t.send("minibuffer", { text: "what day is it?" });
    expect(aliases(t)).toEqual(["fast"]);
    expect(t.cues("routed")).toEqual([
      { model: "fast", why: "router: small 90%" },
    ]);
  });

  test("a big request, or one Jev is unsure of, goes to default", async () => {
    let probability = 0.9;
    const { t } = await agent({
      complete: () => "OK.",
      decide: () => ({ size: { choice: "big", probability } }),
    });
    await t.send("minibuffer", { text: "make me a habit tracker" });
    probability = 0.55;
    await t.send("minibuffer", { text: "hmm" });
    expect(aliases(t)).toEqual(["default", "default"]);
  });

  test("with no router, every request goes to default", async () => {
    const { t } = await agent({ complete: () => "OK." });
    await t.send("minibuffer", { text: "what day is it?" });
    expect(aliases(t)).toEqual(["default"]);
    expect(t.cues("routed")).toEqual([{ model: "default", why: "no router" }]);
  });

  test("@max forces the strongest model, past Jev, and leaves the request", async () => {
    const inputs: string[] = [];
    const { t } = await agent({
      complete: (_alias, messages) => {
        inputs.push(String(messages.at(-1)?.content ?? ""));
        return "OK.";
      },
      decide: () => ({ size: "small" }),
    });
    await t.send("minibuffer", { text: "@max write me a chess mode" });
    expect(aliases(t)).toEqual(["max"]);
    expect(inputs[0]).toContain("write me a chess mode");
    expect(inputs[0]).not.toContain("@max");
  });

  test("chat prompts route @max/@fast and inline [[tab]] references", async () => {
    const inputs: string[] = [];
    const { t } = await agent({
      complete: (_alias, messages) => {
        inputs.push(String(messages.at(-1)?.content ?? ""));
        return "Reviewed.";
      },
      decide: () => ({ size: "small" }),
    });
    await t.send("buffer.new", { name: "spec" });
    await t.send("buffer.append", { buffer: "spec", text: "Ship fast." });
    await t.prompt("@max review [[spec]]");
    expect(aliases(t)).toEqual(["max"]);
    expect(inputs[0]).toContain("Referenced buffer [[spec]]:");
    expect(inputs[0]).toContain("Ship fast.");
    expect(inputs[0]).not.toContain("@max");
  });

  test("a multi-append script batch coalesces into a single collab update", async () => {
    const { t, text } = await agent();
    await t.send("buffer.new", { name: "list" });
    const result = await t.send("script.run", {
      buffer: "list",
      code: `
        buf.set("Header\\n", { face: "title" });
        for (let i = 0; i < 60; i++) {
          buf.append("item-" + i, { data: { i } });
          buf.append("\\n");
        }
        return (await buf.spans()).length;
      `,
    });
    expect(result).toMatchObject({ ok: true, value: 61 });
    expect(await text("list")).toContain("item-59\n");
    expect(t.family("doc").get("list")).toMatchObject({ version: 1 });
  });

  test("rewriting a mode clears removed keybindings", async () => {
    const { t } = await agent();
    await t.send("mode.write", {
      name: "keys-demo",
      code: `buf.key("a", "noop"); buf.key("b", "noop"); buf.command("noop", () => {});`,
    });
    await t.send("buffer.open", { name: "demo", mode: "keys-demo" });
    expect(t.family("doc").get("demo")).toMatchObject({
      keys: { a: "noop", b: "noop" },
    });
    await t.send("mode.write", {
      name: "keys-demo",
      code: `buf.key("b", "noop"); buf.command("noop", () => {});`,
    });
    const doc = read(
      Type.Object({ keys: Type.Record(Type.String(), Type.String()) }),
      t.family("doc").get("demo") ?? null,
    );
    expect(doc.keys).toEqual({ b: "noop" });
  });

  test("prototype property names are not treated as existing buffers", async () => {
    const { t } = await agent();
    await expect(t.send("buffer.read", { buffer: "toString" })).rejects.toThrow(
      "there is no buffer toString",
    );
  });

  test("interleaving agrt.tools inside a script batch never publishes two docs at one version", async () => {
    const dir = mkdtempSync(join(tmpdir(), "buf-batch-"));
    try {
      const agrt = join(dir, "agrt");
      writeFileSync(agrt, "#!/bin/sh\necho '{\"tools\":[]}'\n", {
        mode: 0o700,
      });
      const { t, text } = await agent({ agrt });
      await t.send("buffer.new", { name: "scratch" });
      const result = await t.send("script.run", {
        buffer: "scratch",
        code: `
          buf.append("a");
          const tools = agrt.tools();
          buf.append("b");
          await tools;
          return await buf.text();
        `,
      });
      expect(result).toMatchObject({ ok: true, value: "ab" });
      expect(await text("scratch")).toBe("ab");
      const doc = read(
        Type.Object({
          version: Type.Integer(),
          length: Type.Integer(),
          updates: Type.Array(
            Type.Object({
              clientID: Type.String(),
            }),
          ),
        }),
        t.family("doc").get("scratch") ?? null,
      );
      expect(doc.version).toBe(1);
      expect(doc.length).toBe(2);
      expect(doc.updates).toHaveLength(1);
      // Direct invariant: flushing mid-batch forces the next edit onto a new version.
      const local = emptyDoc("");
      batchDocChanges(() => {
        agentChange(local, 0, 0, "a", "script");
        flushDocBatch(local);
        agentChange(local, 1, 1, "b", "script");
      });
      expect(local.version).toBe(2);
      expect(local.updates).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a huge tool argument truncates visibly without erasing the audit tab", async () => {
    const huge = "x".repeat(210_000);
    const { t, text } = await agent({
      complete: (_alias, messages): FakeReply =>
        firstStep(messages)
          ? {
              calls: [
                {
                  name: "buffer_append",
                  args: { buffer: "notes", text: huge },
                },
              ],
            }
          : "Done.",
    });
    await t.prompt("write something huge");
    const audit = await text("audit");
    expect(audit.length).toBeGreaterThan(0);
    expect(audit).toContain("model  buffer_append");
    expect(audit).toContain("[truncated ");
  });

  test("a failed save stays dirty and retries on the next event", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "buf-save-retry-"));
    try {
      const first = await agent({ stateDir });
      await first.t.send("buffer.new", { name: "plan" });
      await first.t.engine.settled();
      // Force the next save to fail by making the state directory read-only.
      chmodSync(stateDir, 0o500);
      await first.t.send("buffer.append", {
        buffer: "plan",
        text: "must reach disk",
      });
      // Restore write permission and trigger a read-only event; dirty flag must retry save.
      chmodSync(stateDir, 0o700);
      await first.t.send("buffer.load", { buffer: "plan" });
      await first.t.engine.settled();
      const second = await agent({ stateDir });
      expect(await second.text("plan")).toBe("must reach disk\n");
    } finally {
      chmodSync(stateDir, 0o700);
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  test("more than ten chats each keep their persistent prompt across restarts", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "buf-many-prompts-"));
    const sessions = Array.from({ length: 12 }, (_, i) => `s${i + 1}`);
    try {
      const first = await agent({
        stateDir,
        sessions,
        complete: () => "OK.",
      });
      for (const id of sessions) await first.t.prompt(`request for ${id}`, id);
      const s1Before = first.t.view("prompt", "s1");
      expect(JSON.stringify(s1Before)).toContain("request for s1");
      const second = await agent({ stateDir, sessions });
      expect(second.t.view("prompt", "s1")).toEqual(s1Before);
      expect(JSON.stringify(second.t.view("prompt", "s12"))).toContain(
        "request for s12",
      );
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  test("read-only mode buffers still accept review comments while audit and prompt are flagged", async () => {
    const { t } = await agent();
    await t.send("buffer.open", { name: "todo", mode: "todo" });
    const id = await t.send("buffer.comment", {
      buffer: "todo",
      version: 1,
      from: 0,
      to: 5,
      text: "Nice header",
    });
    expect(read(Type.String({ minLength: 1 }), id).length).toBeGreaterThan(0);
    expect(t.view("buffers")).toMatchObject([
      { name: "notes", audit: false, prompt: false },
      { name: "output", audit: false, prompt: false },
      { name: "audit", audit: true, prompt: false },
      { name: "prompt", audit: false, prompt: true },
      { name: "todo", audit: false, prompt: false },
    ]);
  });
});

describe("tags", () => {
  test("@max and @fast name a model, anywhere, and come out of the text", () => {
    expect(tagged("@max plan my week")).toEqual({
      model: "max",
      text: "plan my week",
    });
    expect(tagged("plan my week @FAST.")).toEqual({
      model: "fast",
      text: "plan my week.",
    });
    expect(tagged("mail me at a@max.com")).toBeUndefined();
    expect(tagged("@maximum")).toBeUndefined();
  });
});
