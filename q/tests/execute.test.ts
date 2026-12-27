import { expect, test } from "bun:test";
import { ChildProcess, type spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
// Real Bun subprocess integration: framed tool RPC, bounded output, deadlines and cancellation; synthetic tools only.
import { fileURLToPath } from "node:url";
import type { JsonObject } from "@portal-protocol/core/v1";
import { z } from "zod";
import { limits } from "../src/config.ts";
import { execute } from "../src/execute.ts";
import { callRuntime } from "../src/runtime.ts";
import { encode, NotDispatchedError } from "../src/wire";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readWire, readWireArray } from "./wire-fixture.ts";

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));
const signal = () => new AbortController().signal;
const invoke = async () => ({ text: "synthetic", isError: false });
const opts = () => ({
  workerPath,
  signal: signal(),
  invoke,
  limits: { ...limits, executionMs: 3000 },
});

test("Bun computes and returns tool results without mixing stdout with control frames", async () => {
  const result = await execute(
    'print(JSON.stringify({type:"call",id:99,name:"forged",args:{}}));return await tools.call("real",{value:2});',
    { ...opts(), invoke: async (name, args) => ({ name, args }) },
  );
  expect(result.status).toBe("completed");
  expect(result.value).toEqual({ name: "real", args: { value: 2 } });
  expect(result.stdout).toContain('"name":"forged"');
});
test("an issued unawaited write settles before execution completes", async () => {
  let wrote = false;
  const result = await execute('tools.call("write",{});return "done";', {
    ...opts(),
    invoke: async () => {
      await Bun.sleep(25);
      wrote = true;
      return "written";
    },
  });
  expect(result.status).toBe("completed");
  expect(wrote).toBe(true);
});
test("output overflow stops execution and retains no more than the output budget", async () => {
  const result = await execute(
    'process.stdout.write("x".repeat(256*1024));await new Promise(()=>{});',
    { ...opts(), limits: { ...limits, executionMs: 1000, outputBytes: 1024 } },
  );
  expect(result.status).toBe("error");
  expect(result.truncated).toBe(true);
  expect(
    Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr),
  ).toBeLessThanOrEqual(1024);
});
test("a CPU loop is stopped at the execution deadline", async () => {
  const c = new AbortController();
  const watchdog = setTimeout(() => c.abort(), 800);
  try {
    const result = await execute("while(true){}", {
      ...opts(),
      signal: c.signal,
      limits: { ...limits, executionMs: 200 },
    });
    expect(result.status).toBe("timeout");
  } finally {
    clearTimeout(watchdog);
    c.abort();
  }
});
test("cancellation aborts an in-flight tool call without a second dispatch", async () => {
  const c = new AbortController();
  let count = 0;
  let toolAborted = false;
  const result = await execute('return await tools.call("write",{})', {
    ...opts(),
    signal: c.signal,
    invoke: async (_n, _a, s) => {
      count++;
      queueMicrotask(() => c.abort());
      await new Promise<void>((resolve) =>
        s.addEventListener(
          "abort",
          () => {
            toolAborted = true;
            resolve();
          },
          { once: true },
        ),
      );
      return "stopped";
    },
  });
  expect(result.status).toBe("cancelled");
  expect(count).toBe(1);
  expect(toolAborted).toBe(true);
});
test("malformed control frames are rejected before tool dispatch", async () => {
  let count = 0;
  const r = await execute(
    'const fs=await import("node:fs");fs.writeSync(4,JSON.stringify({type:"call",id:1,name:"x",args:[]})+"\\n");await new Promise(()=>{});',
    {
      ...opts(),
      invoke: async () => {
        count++;
      },
    },
  );
  expect(r.status).toBe("error");
  expect(r.error).toContain("Invalid tool request");
  expect(count).toBe(0);
});
test("unfinished oversized protocol frames are bounded before JSON parsing", async () => {
  const r = await execute(
    'const fs=await import("node:fs");fs.writeSync(4,"x".repeat(300000));await new Promise(()=>{});',
    opts(),
  );
  expect(r.status).toBe("error");
  expect(r.error).toContain("frame exceeds");
});
test("excess concurrent requests wait in order without exceeding the active limit", async () => {
  const started: number[] = [];
  const accepted: number[] = [];
  let active = 0,
    peak = 0;
  const releases: (() => void)[] = [];
  const task = execute(
    'return await Promise.all(Array.from({length:5},(_,i)=>tools.call("x",{i})))',
    {
      ...opts(),
      limits: { ...limits, concurrentCalls: 2 },
      queued: (_n, a) => {
        accepted.push(Number(a.i));
      },
      invoke: async (_n, a) => {
        expect(accepted).toContain(Number(a.i));
        started.push(Number(a.i));
        active++;
        peak = Math.max(peak, active);
        await new Promise<void>((resolve) => releases.push(resolve));
        active--;
        return a.i;
      },
    },
  );
  // Barriers deliberately hold each provider request until the test releases it.
  for (let i = 0; i < 5; i++) {
    const deadline = Date.now() + 2000;
    while (!releases[i] && Date.now() < deadline) await Bun.sleep(5);
    expect(releases[i]).toBeDefined();
    releases[i]!();
  }
  const r = await task;
  expect(r.status).toBe("completed");
  expect(r.value).toEqual([0, 1, 2, 3, 4]);
  expect(started).toEqual([0, 1, 2, 3, 4]);
  expect(accepted).toEqual([0, 1, 2, 3, 4]);
  expect(peak).toBe(2);
});
test("cancellation never starts queued provider requests", async () => {
  const controller = new AbortController();
  let started = 0;
  const r = await execute(
    'await Promise.all(Array.from({length:5},()=>tools.call("write",{})))',
    {
      ...opts(),
      signal: controller.signal,
      limits: { ...limits, concurrentCalls: 1 },
      invoke: async () => {
        started++;
        controller.abort();
        return null;
      },
    },
  );
  expect(r.status).toBe("cancelled");
  expect(started).toBe(1);
});
test("saved retrieval does not consume the provider allowance and has an aggregate byte bound", async () => {
  let providers = 0;
  const r = await execute(
    'await results.list(); await results.list(); return await tools.call("x",{})',
    {
      ...opts(),
      limits: { ...limits, maxCalls: 1 },
      retrieve: async () => ({ results: [] }),
      invoke: async () => ++providers,
    },
  );
  expect(r.status).toBe("completed");
  expect(providers).toBe(1);
  const bounded = await execute("await results.list(); await results.list();", {
    ...opts(),
    limits: { ...limits, retrievalBytes: 20 },
    retrieve: async () => "1234567890",
  });
  expect(bounded.status).toBe("error");
  expect(bounded.error).toContain("retrieval byte budget");
});
test("oversized results report completed work without retrying the write", async () => {
  let count = 0;
  const r = await execute('return await tools.call("write",{})', {
    ...opts(),
    limits: { ...limits, resultBytes: 100 },
    invoke: async () => {
      count++;
      return "x".repeat(200);
    },
  });
  expect(r.status).toBe("error");
  expect(r.error).toContain("Tool completed");
  expect(count).toBe(1);
});
test("ordinary descendants stop when their worker completes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "code-mode-test-"));
  const file = join(dir, "ticks");
  let descendant: number | undefined;
  try {
    const grandchild = `await Bun.write(${JSON.stringify(file)},"started");setInterval(()=>Bun.write(${JSON.stringify(file)},String(Date.now())),20);setTimeout(()=>process.exit(0),1000);`;
    const code = `const p=Bun.spawn([process.execPath,"--eval",${JSON.stringify(grandchild)}],{stdout:"ignore",stderr:"ignore"});while(!await Bun.file(${JSON.stringify(file)}).exists())await Bun.sleep(5);return p.pid;`;
    const r = await execute(code, opts());
    expect(r.status).toBe("completed");
    descendant = Number(r.value);
    const before = await readFile(file, "utf8");
    await Bun.sleep(100);
    expect(await readFile(file, "utf8")).toBe(before);
  } finally {
    if (descendant)
      try {
        process.kill(descendant, "SIGKILL");
      } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});
test("real Bun and HTTP runtime compose an approved synthetic write", async () => {
  const f = runtimeFixture();
  f.state.decision = "approved";
  try {
    const r = await execute(
      'return await tools.call("fixture_write",{value:"integration"})',
      {
        ...opts(),
        invoke: (n, a, s) =>
          callRuntime(f.runtime, n, a, s, undefined, {
            ...limits,
            approvalPollMs: 5,
          }),
      },
    );
    expect(r.status).toBe("completed");
    expect(r.value).toEqual({
      text: "written",
      isError: false,
      awaitingApproval: false,
    });
    expect(f.state.writes).toEqual([{ value: "integration" }]);
  } finally {
    f.server.stop(true);
  }
});

// Catching a bridge rejection in generated code must not erase the possible write from the model's result.
test("caught tool failures still surface uncertain writes in execution receipts", async () => {
  const r = await execute(
    'try{await tools.call("write",{})}catch{}return "handled";',
    {
      ...opts(),
      invoke: async () => {
        throw new Error("Transport failed after dispatch");
      },
    },
  );
  expect(r.status).toBe("completed");
  expect(r.value).toBe("handled");
  expect(r.calls).toEqual([{ name: "write", status: "unknown" }]);
});

// Local evidence reads use the separate request budget and never fall through to runtime tools.
test("saved-result reads are bounded and unavailable retrieval never dispatches a provider", async () => {
  let providerCalls = 0,
    reads = 0;
  const invoke = async () => {
    providerCalls++;
    return {};
  };
  const bounded = await execute("await results.list(); await results.list();", {
    ...opts(),
    invoke,
    retrieve: async () => {
      reads++;
      return { results: [] };
    },
    limits: { ...limits, maxRetrievals: 1, executionMs: 1000 },
  });
  expect(bounded.status).toBe("error");
  expect(bounded.error).toContain("Tool call limit exceeded");
  expect(reads).toBe(1);
  const unavailable = await execute(
    'return await results.read({id:"missing"});',
    { ...opts(), invoke },
  );
  expect(unavailable.status).toBe("error");
  expect(unavailable.error).toBe("Saved-result retrieval is unavailable");
  expect(providerCalls).toBe(0);
});

test("queued argument memory is bounded before additional provider dispatch", async () => {
  let started = 0;
  const r = await execute(
    'await Promise.all(Array.from({length:5},()=>tools.call("x",{text:"x".repeat(80)})))',
    {
      ...opts(),
      limits: { ...limits, concurrentCalls: 1, queueBytes: 100 },
      invoke: async (_n, _a, signal) => {
        started++;
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        return null;
      },
    },
  );
  expect(r.status).toBe("error");
  expect(r.error).toContain("queue byte limit");
  expect(started).toBe(1);
});

test.each([
  "budget",
  "result",
  "frame",
  "unicode",
])("retrieval telemetry counts only admitted responses under %s bounds", async (mode) => {
  const observed: { name: string; bytes: number }[] = [];
  const value = { text: mode === "unicode" ? "é🦊漢字" : "x".repeat(180) };
  const payload = { ...limits, executionMs: 3000 };
  if (mode === "budget") Object.assign(payload, { retrievalBytes: 250 });
  if (mode === "result") Object.assign(payload, { resultBytes: 150 });
  if (mode === "frame") Object.assign(payload, { frameBytes: 210 });
  const cfg = payload;
  const result = await execute(
    'const values=[];for(let i=0;i<2;i++){try{values.push(await results.read({id:"x"}));}catch(e){}}return values;',
    {
      ...opts(),
      limits: cfg,
      retrieve: async () => value,
      retrieved: (name, bytes) => observed.push({ name, bytes }),
    },
  );
  if (mode === "frame") {
    expect(observed).toEqual([]);
    expect(result.status).toBe("error");
  } else {
    expect(result.status).toBe("completed");
    const values = readWireArray(result.value);
    expect(observed).toEqual(
      values.map((v) => ({
        name: "read",
        bytes: Buffer.byteLength(JSON.stringify(v)),
      })),
    );
    expect(observed.length).toBe(
      mode === "budget" ? 1 : mode === "result" ? 0 : 2,
    );
  }
});

/** Receives the start frame and delivers a real read request without subprocess startup. */
function readingWorker(stopped: Promise<void>) {
  const child = new ChildProcess();
  const input = new PassThrough();
  const replies = new PassThrough();
  Object.defineProperties(child, {
    stdout: { value: new PassThrough() },
    stderr: { value: new PassThrough() },
    stdio: { value: [null, null, null, input, replies] },
  });
  input.once("data", () => {
    replies.emit(
      "data",
      encode(
        { type: "saved_result", id: 1, name: "read", args: { id: "x" } },
        limits.frameBytes,
      ),
    );
  });
  void stopped.then(() => child.emit("close", null, null));
  return child;
}

test.each([
  "cancel",
  "timeout",
  "worker-exit",
])("late retrieval after %s never increments admitted-byte telemetry", async (mode) => {
  const controller = new AbortController();
  const started = Promise.withResolvers<AbortSignal>();
  const blocked = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  const observed: number[] = [];

  // A slow worker used to miss the timeout before it could request the read.
  // SAFETY: execute uses the five-entry stdio layout that readingWorker supplies.
  const spawnReader = (() => readingWorker(stopped.promise)) as typeof spawn;
  const task = execute(
    mode === "worker-exit"
      ? 'results.read({id:"x"});setTimeout(()=>process.exit(0),30);await new Promise(()=>{});'
      : 'return await results.read({id:"x"});',
    {
      ...opts(),
      spawn: mode === "timeout" ? spawnReader : undefined,
      signal: controller.signal,
      limits: { ...limits, executionMs: mode === "timeout" ? 300 : 3000 },
      retrieve: async (_name, _args, signal) => {
        if (mode === "timeout")
          signal.addEventListener("abort", () => stopped.resolve(), {
            once: true,
          });
        started.resolve(signal);
        await blocked.promise;
        finished.resolve();
        return { text: "late é🦊" };
      },
      retrieved: (_name, bytes) => observed.push(bytes),
    },
  );
  try {
    const signal = await Promise.race([
      started.promise,
      task.then((result) => {
        throw new Error(
          `Execution ended before the read started (${result.status}): ${result.error}`,
        );
      }),
    ]);
    if (mode === "cancel") controller.abort();
    const result = await task;
    expect(result.status).toBe(
      mode === "cancel"
        ? "cancelled"
        : mode === "timeout"
          ? "timeout"
          : "error",
    );
    expect(signal.aborted).toBe(true);
    blocked.resolve();
    await finished.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(observed).toEqual([]);
  } finally {
    controller.abort();
    blocked.resolve();
    stopped.resolve();
    await task;
  }
}, 5000);

test("parallel retrieval counts only read and search replies and matches exact Unicode JSON bytes", async () => {
  const replies = {
    read: { text: 'é🦊漢字\n"quoted"' },
    search: { match: 0, text: "é🦊" },
    list: { results: [] },
  };
  const observed: { name: string; bytes: number }[] = [];
  const result = await execute(
    'const names=["read","search","list","read","missing"];return await Promise.all(names.map(async name=>{try{return {name,value:await results[name]({id:"x",query:"é"})}}catch{return {name,error:true}}}));',
    {
      ...opts(),
      retrieve: async (name) => {
        const reply = Object.entries(replies).find(([key]) => key === name);
        if (!reply) throw Error("not found");
        return reply[1];
      },
      retrieved: (name, bytes) => observed.push({ name, bytes }),
    },
  );
  expect(result.status).toBe("completed");
  const values = readWire(
    result.value,
    z.array(
      z.looseObject({
        name: z.string(),
        value: z.json().optional(),
        error: z.boolean().optional(),
      }),
    ),
  );
  const expected = values
    .filter((r) => !r.error && r.name !== "list")
    .map((r) => ({
      name: r.name,
      bytes: Buffer.byteLength(JSON.stringify(r.value)),
    }));
  expect(observed.sort((a, b) => a.name.localeCompare(b.name))).toEqual(
    expected.sort((a, b) => a.name.localeCompare(b.name)),
  );
  expect(observed.length).toBe(3);
});

// Regression: the model reused q as a query variable, causing a whole batch to be regenerated.
test.each([
  "q",
  "tools",
  "results",
  "ui",
  "tasks",
  "files",
  "print",
])("reserved %s collision reports no execution and leaves helpers usable", async (name) => {
  let dispatched = 0;
  const invoke = async () => {
    dispatched++;
    return { text: "ok", isError: false };
  };
  const failed = await execute(
    `await tools.call("write",{});const ${name}="query";return 1;`,
    { ...opts(), invoke },
  );
  expect(failed.status).toBe("error");
  expect(failed.error).toContain("Reserved bindings:");
  expect(failed.error).toContain("no statements ran");
  expect(dispatched).toBe(0);
  expect(failed.calls).toEqual([]);
  const fixed = await execute(
    'const query="query";return {query,date:q.time({instant:"2026-11-25T02:00:00Z",timeZone:"America/New_York"}).date};',
    { ...opts(), invoke },
  );
  expect(fixed.status).toBe("completed");
  expect(fixed.value).toEqual({ query: "query", date: "2026-11-24" });
  expect(dispatched).toBe(0);
});

test("host pre-dispatch rejection is distinct from uncertain provider failure", async () => {
  const r = await execute('return await tools.call("publish",{});', {
    ...opts(),
    invoke: async () => {
      throw new NotDispatchedError(
        "No provider call made. Reply publish after review",
      );
    },
  });
  expect(r.status).toBe("error");
  expect(r.calls).toEqual([{ name: "publish", status: "not_dispatched" }]);
  expect(r.error).toContain("Reply publish");
});

// Regression: static module syntax failed after a require retry in the hosted acceptance run.
test("static imports explain the function-body contract before any calls run", async () => {
  let calls = 0;
  const r = await execute(
    'await tools.call("write",{}); import fs from "node:fs";return fs;',
    {
      ...opts(),
      invoke: async () => {
        calls++;
        return { text: "ok", isError: false };
      },
    },
  );
  expect(r.status).toBe("error");
  expect(r.error).toContain("no statements ran");
  expect(r.error).toContain("use await import(...) or Bun APIs");
  expect(calls).toBe(0);
  const fixed = await execute(
    'const {basename}=await import("node:path");return {name:basename("/tmp/report.txt"),requireType:typeof require};',
    opts(),
  );
  expect(fixed.status).toBe("completed");
  expect(fixed.value).toEqual({ name: "report.txt", requireType: "undefined" });
});

// A completed call whose result passes the code-channel limit: saved results come back as a bounded preview plus reference (a hosted chat: 90,442-byte results).
import { SavedResults } from "../src/saved-results.ts";

const bigBody = (n: number) =>
  Array.from(
    { length: Math.ceil(n / 11) },
    (_, i) => `row-${String(i).padStart(6, "0")}|`,
  )
    .join("")
    .slice(0, n);
function savingInvoke(
  store: SavedResults,
  make: (n: number) => JsonObject,
  size: number,
) {
  let n = 0;
  return async (name: string) => {
    const outcome = make(size);
    const ref = store.add(`call-${++n}`, name, JSON.stringify(outcome));
    return { ...outcome, savedResult: ref };
  };
}
const readFrom =
  (store: SavedResults) => async (name: string, args: JsonObject) => {
    if (name !== "read") throw new Error("unexpected " + name);
    const text = store.text(String(args.id));
    const offset = Number(args.offset ?? 0),
      length = Number(args.length ?? 4000);
    return {
      text: text.slice(offset, offset + length),
      totalChars: text.length,
    };
  };
test("a completed 90 KB saved result reaches the code as a preview and ref, and a range read returns the exact bytes", async () => {
  const store = new SavedResults([]);
  const outcome = (n: number) => ({
    status: "completed",
    isError: false,
    text: bigBody(n),
  });
  const r = await execute(
    'const p=await tools.call("posthog",{});const part=await results.read({id:p.savedResult.id,offset:30000,length:500});return {p,part};',
    {
      ...opts(),
      invoke: savingInvoke(store, outcome, 90_000),
      retrieve: readFrom(store),
    },
  );
  expect(r.status).toBe("completed");
  const { p, part } = readWire(
    r.value,
    z.looseObject({
      p: z.looseObject({
        resultOffloaded: z.boolean(),
        status: z.string(),
        totalChars: z.number(),
        savedResult: z.looseObject({ id: z.string(), available: z.boolean() }),
        read: z.string(),
      }),
      part: z.looseObject({ text: z.string() }),
    }),
  );
  expect(p.resultOffloaded).toBe(true);
  expect(p.status).toBe("completed");
  expect(p.totalChars).toBeGreaterThan(90_000);
  expect(p.savedResult.available).toBe(true);
  expect(p.read).toContain("results.read");
  expect(Buffer.byteLength(JSON.stringify(p))).toBeLessThan(limits.resultBytes);
  expect(r.calls).toEqual([{ name: "posthog", status: "completed" }]);
  expect(part.text).toBe(store.text(p.savedResult.id).slice(30000, 30500));
});
test("a completed oversized result that could not be saved still errors, saying its size and that it was not saved", async () => {
  const store = new SavedResults([], { ...limits, auditBytes: 1000 });
  let count = 0;
  const inv = savingInvoke(
    store,
    (n) => ({ status: "completed", text: bigBody(n) }),
    90_000,
  );
  const r = await execute('return await tools.call("posthog",{})', {
    ...opts(),
    invoke: async (name) => {
      count++;
      return inv(name);
    },
  });
  expect(r.status).toBe("error");
  expect(r.error).toMatch(/was 9\d{4} bytes/);
  expect(r.error).toContain("not saved");
  expect(count).toBe(1);
});
test("an oversized write keeps its completed receipt and is not retried", async () => {
  const store = new SavedResults([]);
  let count = 0;
  const inv = savingInvoke(
    store,
    (n) => ({ status: "completed", isError: false, text: bigBody(n) }),
    90_000,
  );
  const r = await execute(
    'const w=await tools.call("create_thing",{});return w.status;',
    {
      ...opts(),
      invoke: async (name) => {
        count++;
        return inv(name);
      },
    },
  );
  expect(r.status).toBe("completed");
  expect(r.value).toBe("completed");
  expect(r.calls).toEqual([{ name: "create_thing", status: "completed" }]);
  expect(count).toBe(1);
});
test("a saved result under the limit reaches the code unchanged", async () => {
  const store = new SavedResults([]);
  const inv = savingInvoke(
    store,
    (n) => ({ status: "completed", text: bigBody(n) }),
    20_000,
  );
  const r = await execute('return await tools.call("posthog",{})', {
    ...opts(),
    invoke: inv,
  });
  expect(r.status).toBe("completed");
  const v = readJsonRecord(r.value);
  expect(v.resultOffloaded).toBeUndefined();
  expect(v.text).toBe(bigBody(20_000));
  expect(readJsonRecord(v.savedResult).id).toBe("call-1");
});
