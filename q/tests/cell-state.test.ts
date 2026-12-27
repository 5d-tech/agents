import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  type TurnContext,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { execute } from "../src/execute.ts";
import { SavedResults } from "../src/saved-results.ts";
import { Workspace } from "../src/workspace.ts";
import { fixtureTurn } from "./turn-fixture.ts";
// Cross-cell state (q.state): persistence across cells, turns and restarts, budgets, isolation.
import { readAgentEvents, readJsonText, readWire } from "./wire-fixture.ts";

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));

/** In-process chat: local records written by one turn appear in the next turn's history, like Portal's audit. */
function chat() {
  const history: AgentEvent[] = [];
  let seq = 0;
  const turn = () => {
    const pending = new Map<
      string,
      AgentEvent & {
        payload: Extract<AgentEvent["payload"], { type: "toolCall" }>;
      }
    >();
    const ctx = fixtureTurn({
      sessionId: "cells",
      history,
      turnId: "t" + seq,
      toolCall: (name, _input, title) => {
        const id = "c" + ++seq;
        return {
          toolCallId: id,
          fail() {
            throw Error("Unexpected failed local state record");
          },
          block() {
            throw Error("Unexpected blocked local state record");
          },
          inProgress() {
            pending.set(id, {
              sessionId: "cells",
              sequence: ++seq,
              sender: { kind: "agent" },
              payload: {
                type: "toolCall",
                toolCallId: id,
                turnId: "t" + seq,
                toolName: name,
                title,
                status: "inProgress",
              },
            });
          },
          complete(output) {
            const e = pending.get(id)!;
            history.push({
              ...e,
              payload: {
                ...e.payload,
                status: "completed",
                output,
              },
            });
          },
        };
      },
    });
    const ws = new Workspace(ctx, new SavedResults(history));
    return async (code: string) => {
      const r = await execute(code, {
        workerPath,
        signal: new AbortController().signal,
        invoke: async () => {
          throw Error("no provider");
        },
        retrieve: (name, args) => ws.call(name, args),
      });
      return r;
    };
  };
  return { history, turn };
}
const val = (r: { status: string; value?: unknown; error?: string }) => {
  if (r.status !== "completed") throw Error("cell failed: " + r.error);
  return r.value;
};

test("state persists primitives, objects and arrays across sequential cells in one turn", async () => {
  const c = chat();
  const run = c.turn();
  expect(
    val(
      await run(
        'await q.state.set("n", 42); await q.state.set("obj", {a:[1,{b:"x"}], c:null}); await q.state.set("arr", [1,"two",false]); return (await q.state.get("missing")) === undefined;',
      ),
    ),
  ).toBe(true);
  expect(
    val(
      await run(
        'return [await q.state.get("n"), await q.state.get("obj"), await q.state.get("arr")];',
      ),
    ),
  ).toEqual([42, { a: [1, { b: "x" }], c: null }, [1, "two", false]]);
});

test("state persists across turns (new Workspace per turn)", async () => {
  const c = chat();
  val(await c.turn()('await q.state.set("cursor", {page: 3}); return 1;'));
  expect(val(await c.turn()('return await q.state.get("cursor");'))).toEqual({
    page: 3,
  });
});

test("overwrite, delete, keys, clear", async () => {
  const c = chat();
  const run = c.turn();
  const receipt = readWire(
    val(await run('return await q.state.set("b", 1);')),
    z.looseObject({ ok: z.boolean(), key: z.string(), bytes: z.number() }),
  );
  expect(receipt).toMatchObject({ ok: true, key: "b", bytes: 1 });
  val(
    await run(
      'await q.state.set("a", "zz"); await q.state.set("b", 2); await q.state.set("c", true);',
    ),
  );
  expect(val(await run('return await q.state.get("b");'))).toBe(2);
  const keyList = z.looseObject({
    keys: z.array(
      z.looseObject({
        key: z.string(),
        bytes: z.number(),
        updatedAt: z.string(),
      }),
    ),
    keyCount: z.number(),
  });
  let keys = readWire(val(await run("return await q.state.keys();")), keyList);
  expect(keys.keys.map((k) => k.key)).toEqual(["a", "b", "c"]);
  expect(keys.keys[0]!.bytes).toBe(4);
  expect(val(await run('return await q.state.delete("a");'))).toMatchObject({
    ok: true,
    deleted: true,
  });
  expect(val(await run('return await q.state.delete("a");'))).toMatchObject({
    ok: true,
    deleted: false,
  });
  expect(val(await run('return (await q.state.get("a")) === undefined;'))).toBe(
    true,
  );
  expect(val(await run("return await q.state.clear();"))).toMatchObject({
    ok: true,
    cleared: 2,
  });
  keys = readWire(val(await run("return await q.state.keys();")), keyList);
  expect(keys.keys).toEqual([]);
  // Later turn sees the cleared store.
  expect(val(await c.turn()("return (await q.state.keys()).keyCount;"))).toBe(
    0,
  );
});

test("concurrent Promise.all writes and reads do not lose updates", async () => {
  const c = chat();
  const run = c.turn();
  val(
    await run(
      'await Promise.all(Array.from({length: 60}, (_, i) => q.state.set("k" + String(i).padStart(2,"0"), i))); return 1;',
    ),
  );
  const got = readWire(
    val(
      await c.turn()(
        "const ks = (await q.state.keys()).keys.map(k => k.key); return [ks.length, await Promise.all(ks.map(k => q.state.get(k)))];",
      ),
    ),
    z.tuple([z.number(), z.array(z.number())]),
  );
  expect(got[0]).toBe(60);
  expect(got[1]).toEqual(Array.from({ length: 60 }, (_, i) => i));
});

test("budget and validation errors are actionable and leave existing keys intact", async () => {
  const c = chat();
  const run = c.turn();
  val(await run('await q.state.set("keep", {v: 1});'));
  const attempt = async (code: string) =>
    readJsonText(
      val(
        await run(
          "try { " +
            code +
            '; return "no error"; } catch (e) { return e.message; }',
        ),
      ),
    );
  expect(await attempt('await q.state.set("", 1)')).toContain(
    "non-empty string",
  );
  expect(await attempt('await q.state.set("bad key!", 1)')).toContain(
    "unsupported characters",
  );
  expect(await attempt('await q.state.set("x".repeat(129), 1)')).toContain(
    "limit is 128",
  );
  expect(await attempt("await q.state.get(5)")).toContain("non-empty string");
  expect(
    await attempt('const o = {}; o.self = o; await q.state.set("circ", o)'),
  ).toContain("circular");
  expect(await attempt('await q.state.set("fn", {f: () => 1})')).toContain(
    "function",
  );
  expect(await attempt('await q.state.set("big", 10n)')).toContain("bigint");
  expect(await attempt('await q.state.set("undef", undefined)')).toContain(
    "undefined",
  );
  expect(
    await attempt('await q.state.set("huge", "x".repeat(50 * 1024))'),
  ).toContain("per-key limit");
  // key count
  val(
    await run('for (let i = 1; i < 100; i++) await q.state.set("n" + i, i);'),
  );
  expect(await attempt('await q.state.set("one-more", 1)')).toContain(
    "limit 100",
  );
  expect(
    val(
      await run(
        'await q.state.set("keep", {v: 2}); return (await q.state.keys()).keyCount;',
      ),
    ),
  ).toBe(100); // overwrite allowed at the limit
  // total size
  val(await run("await q.state.clear();"));
  let stored = 0;
  for (let i = 0; i < 60; i++) {
    const m = await attempt(
      'await q.state.set("big' + i + '", "x".repeat(47 * 1024))',
    );
    if (m === "no error") stored++;
    else {
      expect(m).toContain("session state limit");
      break;
    }
  }
  expect(stored).toBeGreaterThan(40);
  expect(stored).toBeLessThan(46);
  const after = c.turn();
  expect(val(await after("return (await q.state.keys()).keyCount;"))).toBe(
    stored,
  );
});

test("two chats do not see each other's state", async () => {
  const a = chat(),
    b = chat();
  val(await a.turn()('await q.state.set("secret", "a");'));
  expect(
    val(
      await b.turn()(
        'return (await q.state.get("secret")) === undefined ? "missing" : "present";',
      ),
    ),
  ).toBe("missing");
  expect(
    val(
      await a.turn()(
        'return (await q.state.get("secret")) === undefined ? "missing" : "present";',
      ),
    ),
  ).toBe("present");
});

test("a local variable named state still works (q.state does not reserve state)", async () => {
  const c = chat();
  expect(
    val(
      await c.turn()("const state = {internet: true}; return state.internet;"),
    ),
  ).toBe(true);
});

test("state survives multiple turns and a fresh process", async () => {
  const dir = await mkdtemp(join(tmpdir(), "q-cell-state-"));
  const processes: ReturnType<typeof Bun.spawn>[] = [];
  async function start() {
    const proc = Bun.spawn(
      [
        process.execPath,
        fileURLToPath(
          new URL("./fixtures/workspace-server.ts", import.meta.url),
        ),
        dir,
      ],
      { stdout: "pipe", stderr: "inherit" },
    );
    processes.push(proc);
    const reader = proc.stdout.getReader();
    const chunk = await reader.read();
    reader.releaseLock();
    return {
      proc,
      client: new AgentClient({
        baseUrl: `http://127.0.0.1:${Number(new TextDecoder().decode(chunk.value).trim())}`,
      }),
    };
  }
  const out = async (
    chat: { promptAndWait(p: string): Promise<{ text: string }> },
    code: string,
  ) => {
    const r = JSON.parse((await chat.promptAndWait(code)).text);
    if (r.status !== "completed") throw Error(JSON.stringify(r));
    return r.value;
  };
  try {
    const first = await start();
    const s = await first.client.createSession({ platform: "test" });
    await s.connect();
    await out(
      s,
      'await q.state.set("cursor", {page: 2, ids: ["a","b"]}); await q.state.set("count", 7); return 1;',
    );
    await out(
      s,
      'await q.state.set("count", (await q.state.get("count")) + 1); return 1;',
    );
    const other = await first.client.createSession({ platform: "test" });
    await other.connect();
    expect(await out(other, "return (await q.state.keys()).keyCount;")).toBe(0);
    const id = s.id;
    await writeFile(join(dir, "audit.json"), JSON.stringify(s.log));
    await s.close();
    first.proc.kill();
    await first.proc.exited;
    const second = await start();
    const persisted = readAgentEvents(
      JSON.parse(await readFile(join(dir, "audit.json"), "utf8")),
    );
    const resumed = await second.client.resumeSession(id, persisted);
    expect(
      await out(
        resumed,
        'return [await q.state.get("cursor"), await q.state.get("count")];',
      ),
    ).toEqual([{ page: 2, ids: ["a", "b"] }, 8]);
  } finally {
    for (const p of processes) p.kill();
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
