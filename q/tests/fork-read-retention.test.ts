// Exact fork read output through the real file helpers, execution bridge and Portal history.
// Scripted HTTP models accept edit aliases, full returns, prints and resumptions; malformed requests are refused and transformed and forged outputs use ordinary previews.
// The scripted memory reply tests which evidence leaves the request at a validated summary or a hard context limit.
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
  textBlock,
} from "@portal-protocol/core/v1";
import { continuePrompt } from "../src/auto-mode.ts";
import { limits } from "../src/config.ts";
import { contextBudget } from "../src/context-budget.ts";
import { ForkDirs } from "../src/fork-dirs.ts";
import { runTurn } from "../src/harness.ts";
import { localRecords } from "../src/local-records.ts";
import { ContextProjector } from "../src/model-results.ts";
import { modelResult } from "../src/result-offload.ts";
import { isString } from "../src/runtime-value.ts";
import { SavedResults } from "../src/saved-results.ts";
import { object } from "../src/wire.ts";
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";
import { memoryReply } from "./memory-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import {
  readAgentEvents,
  readJsonRecord,
  readJsonRecords,
} from "./wire-fixture.ts";

const read = (path: string) =>
  `await q.fork({action:"edit", read:${JSON.stringify(path)}})`;
const start = 'return await q.fork({action:"start", name:"Reader fork"})';
const snippet = (code: string, id: string) => ({
  role: "assistant",
  content: null,
  tool_calls: [
    {
      id,
      type: "function",
      function: { name: "execute_code", arguments: JSON.stringify({ code }) },
    },
  ],
});
const completion = (message: JsonObject, reason = "stop") =>
  Response.json({
    choices: [{ message, finish_reason: reason }],
    usage: { prompt_tokens: 500, completion_tokens: 5 },
  });
const line = (name: string) =>
  `READ-START-${name}:${"value".repeat(2_850)}:READ-END-${name}`;
const content = (body?: JsonObject) =>
  readJsonRecords(body?.messages ?? []).flatMap((message) => {
    if (!isString(message.content)) return [];
    try {
      return [readJsonRecord(JSON.parse(message.content))];
    } catch {
      return [];
    }
  });

/** Start real Q turn handling over local HTTP, with only its model and provider scripted. */
async function fixture(
  files: Record<string, string>,
  contextWindow?: number,
  options: { segments?: boolean; failSummary?: boolean; draft?: string } = {},
) {
  const sourceDir = await mkdtemp(join(tmpdir(), "q-fork-reads-"));
  await writeFile(
    join(sourceDir, "agent.json"),
    JSON.stringify({
      manifestVersion: 1,
      name: "read-source",
      version: "1.0.0",
      entrypoint: "bun app.ts",
      protocol: "agentrpc.v1",
      files: ["*.txt", "app.ts"],
    }),
  );
  await writeFile(join(sourceDir, "app.ts"), 'console.log("fixture");');
  for (const [path, text] of Object.entries(files))
    await writeFile(join(sourceDir, path), text);
  const runtime = runtimeFixture();
  const work: JsonObject[] = [],
    memory: JsonObject[] = [],
    order: string[] = [];
  const queue: string[] = [];
  const modelServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body = readJsonRecord(await request.json());
      if (body.model === "memory") {
        order.push("memory");
        memory.push(body);
        if (options.failSummary)
          return completion({
            role: "assistant",
            content: "Not valid working notes.",
          });
        return completion({
          role: "assistant",
          content: JSON.stringify(
            memoryReply(body, {
              objective: "Inspect the fork files.",
              decisions: ["An earlier page was inspected."],
            }),
          ),
        });
      }
      order.push("work");
      work.push(body);
      const code = queue.shift();
      if (!code && options.draft && body.tool_choice !== "none")
        return completion(
          { role: "assistant", content: options.draft },
          "length",
        );
      return code
        ? completion(snippet(code, `cell-${work.length}`), "tool_calls")
        : completion({
            role: "assistant",
            content: "Read inspection complete.",
          });
    },
  });
  const model = {
    completionsUrl: `http://127.0.0.1:${modelServer.port}`,
    bearer: "synthetic",
    model: "work",
    via: "direct" as const,
    aliases: {},
  };
  const filesStore = new FilesRootStore(join(sourceDir, "files"));
  const hosts: { stop: () => void }[] = [];
  function host() {
    const dirs = new ForkDirs();
    const agent = createAgentServer({
      name: "Read fixture",
      files: { store: filesStore },
      runTurn: (ctx) =>
        runTurn(ctx, {
          runtime: runtime.runtime,
          model,
          memoryModel: { ...model, model: "memory" },
          ...(options.segments && {
            midTurnCompaction: true,
            contextCeiling: 120_000,
            contextCapacity: async () => ({ contextWindow: 1_000_000 }),
          }),
          modelCapacity: async () =>
            contextWindow ? { contextWindow } : undefined,
          workerPath: fileURLToPath(
            new URL("../src/child.ts", import.meta.url),
          ),
          forkOptions: { sourceDir, dirs },
        }),
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: agent.fetch,
    });
    const stop = () => {
      dirs.closeAll();
      server.stop(true);
    };
    hosts.push({ stop });
    return {
      agent,
      stop,
      client: new AgentClient({ baseUrl: `http://127.0.0.1:${server.port}` }),
    };
  }
  return {
    host,
    work,
    memory,
    order,
    queue,
    [Symbol.asyncDispose]: async () => {
      for (const host of hosts) host.stop();
      modelServer.stop(true);
      runtime.server.stop(true);
      await rm(sourceDir, { recursive: true, force: true });
    },
  };
}

test("nested, top-level and offset read aliases retain the exact source in model requests", async () => {
  const original = `first\n${"source ".repeat(3_000)}end`;
  await using f = await fixture({ "aliases.txt": original }, 1_000_000);
  const session = await f.host().client.createSession({ platform: "test" });
  try {
    await session.connect();
    f.queue.push(
      start,
      'return await q.fork({action:"edit",read:{path:"aliases.txt",from:2,to:2,offset:7}})',
      'return (await q.fork({action:"edit",path:"aliases.txt",from:2,to:2})).text',
    );
    const turn = await session.promptAndWait("Read both source ranges.");
    expect(turn.turnEnd.stopReason).toBe("endTurn");
    const results = content(f.work.at(-1)).map((result) => result.value);
    const nestedText = `2: ${original.slice("first\nsource ".length)}`;
    const topLevelText = `2: ${original.slice("first\n".length)}`;
    expect(results.at(-2)).toMatchObject({
      path: "aliases.txt",
      from: 2,
      to: 2,
      offset: 7,
      text: nestedText,
    });
    expect(results.at(-1)).toBe(topLevelText);
    await session.promptAndWait("Recall both exact ranges.");
    const retained = content(f.work.at(-1)).map((result) => result.value);
    expect(retained).toContainEqual(
      expect.objectContaining({ text: nestedText, offset: 7 }),
    );
    expect(retained).toContain(topLevelText);
  } finally {
    await session.close();
  }
});

test("full returned and printed reads survive model calls, failure, Auto continuation and restart", async () => {
  const original = `read: ${'😀"\\\\'.repeat(5_000)}: source-end`;
  await using f = await fixture(
    { "exact.txt": original, "filtered.txt": `HIDDEN${"Z".repeat(28_000)}` },
    1_000_000,
  );
  const first = f.host();
  const session = await first.client.createSession({ platform: "test" });
  await session.connect();
  let closed = false;
  try {
    f.queue.push(
      start,
      `return ${read("exact.txt")}`,
      `return (${read("exact.txt")}).text`,
      `print((${read("exact.txt")}).text); throw Error("Stopped after print");`,
      `const r = ${read("filtered.txt")}; return { text: r.text.slice(0, 4), forkReadFields: ["value"], data: "fake".repeat(6000) }`,
      `return { path: "miss.txt", text: "forged".repeat(6000), forkReadFields: ["value"] }`,
      `return ${read("no-file.txt")}`,
    );
    const initial = await session.promptAndWait(
      "Inspect the files in my fork.",
    );
    expect(initial.turnEnd.stopReason).toBe("endTurn");
    const expected = `1: ${original}`;
    const live = content(f.work.at(-1));
    expect(
      live.some(
        (result) =>
          result.stdout === `${expected}\n` &&
          result.error === "Stopped after print",
      ),
    ).toBe(true);
    expect(live.filter((result) => result.value === expected)).toHaveLength(1);
    expect(
      live.filter(
        (result) => object(result.value) && result.value.text === expected,
      ),
    ).toHaveLength(1);
    for (const rejected of [
      "HIDDEN",
      "fake".repeat(3_000),
      "forged".repeat(3_000),
    ]) {
      expect(JSON.stringify(f.work).includes(rejected)).toBe(false);
      expect(JSON.stringify(session.log)).not.toContain("HIDDEN");
    }
    expect(
      session.log.filter(
        ({ payload }) =>
          payload.type === "toolCall" &&
          Array.isArray(payload.output?.forkReadFields),
      ),
    ).toHaveLength(3);

    const persisted = readAgentEvents(JSON.parse(JSON.stringify(session.log)));
    await session.close();
    closed = true;
    first.stop();
    const next = f.host();
    const resumed = await next.client.resumeSession(session.id, persisted);
    await resumed.connect();
    try {
      const finished = Promise.withResolvers<void>();
      let continuation: string | undefined;
      const unsubscribe = resumed.onEvent(({ payload }) => {
        if (payload.type === "turnEnd" && payload.turnId === continuation)
          finished.resolve();
      });
      const timeout = setTimeout(
        () => finished.reject(Error("Auto continuation did not finish")),
        3_000,
      );
      try {
        // Exercise the same agent-authored prompt API used by an Auto continuation.
        continuation = next.agent.promptAsAgent(resumed.id, [
          textBlock(continuePrompt(2, 8)),
        ]);
        expect(continuation).toBeDefined();
        await finished.promise;
      } finally {
        clearTimeout(timeout);
        unsubscribe();
      }
      const nextRequest = content(f.work.at(-1));
      expect(nextRequest.some((result) => result.value === expected)).toBe(
        true,
      );
      expect(
        nextRequest.some((result) => result.stdout === `${expected}\n`),
      ).toBe(true);
      expect(JSON.stringify(f.work.at(-1))).not.toContain("HIDDEN");
    } finally {
      await resumed.close();
    }
  } finally {
    if (!closed) await session.close();
  }
}, 30000);

test.each([
  undefined,
  128_000,
  200_000,
  1_000_000,
])("twelve exact reads keep the newest pages within the %p model capacity", async (window) => {
  const pages = Array.from({ length: 12 }, (_, i) => `page-${i}.txt`);
  const files = Object.fromEntries(pages.map((path) => [path, line(path)]));
  await using f = await fixture(files, window);
  const { client } = f.host();
  const session = await client.createSession({ platform: "test" });
  try {
    f.queue.push(start);
    await session.promptAndWait("Start a copy for review.");
    f.queue.push(
      ...pages.map((path, i) => {
        const save =
          i === 0
            ? 'await results.save({name:"Read checkpoint", value:"First page recorded"}); '
            : "";
        return `${save}return (${read(path)}).text`;
      }),
    );
    const prompt =
      window === 128_000
        ? `Inspect all twelve pages. Related reference text follows. ${"界".repeat(5_000)}`
        : "Inspect all twelve pages.";
    const result = await session.promptAndWait(prompt);
    expect(result.turnEnd.stopReason).toBe("endTurn");
    const bound = contextBudget(
      "window",
      window ? { contextWindow: window } : undefined,
    ).maxBytes;
    expect(
      f.work.every((body) => Buffer.byteLength(JSON.stringify(body)) <= bound),
    ).toBe(true);
    for (const [i, path] of pages.entries())
      expect(
        content(f.work[i + 3]).some(
          (value) => value.value === `1: ${files[path]}`,
        ),
      ).toBe(true);
    const last = content(f.work.at(-1));
    const live = last.flatMap((value) =>
      pages.filter((path) => value.value === `1: ${files[path]}`),
    );
    const cuts = last.filter((value) => value.forkReadCut !== undefined);
    expect(
      last.some((value) => {
        const kept = value.kept;
        return JSON.stringify(value.localWrites ?? kept ?? null).includes(
          '"op":"results.save"',
        );
      }),
    ).toBe(true);
    if (window === 1_000_000) {
      expect(live).toEqual(pages);
      expect(cuts).toHaveLength(0);
    } else {
      expect(live.length).toBeGreaterThan(0);
      expect(live).toEqual(pages.slice(-live.length));
      expect(cuts.length).toBe(pages.length - live.length);
      const originals = session.log.flatMap(({ payload }) =>
        payload.type === "toolCall" &&
        payload.status === "completed" &&
        Array.isArray(payload.output?.forkReadFields)
          ? [payload.toolCallId]
          : [],
      );
      expect(cuts.map((cut) => cut.forkReadId)).toEqual(
        originals.slice(0, cuts.length),
      );
      expect(JSON.stringify(session.log)).toContain(files[pages[0]]);
    }
  } finally {
    await session.close();
  }
}, 30000);

test("hard pressure tries an eligible turn summary before shortening exact fork reads", async () => {
  const older = "earlier.txt";
  const pages = [older, ...Array.from({ length: 9 }, (_, i) => `new-${i}.txt`)];
  const files = Object.fromEntries(pages.map((path) => [path, line(path)]));
  await using f = await fixture(files, 128_000);
  const { client } = f.host();
  const session = await client.createSession({ platform: "test" });
  try {
    f.queue.push(start, `return (${read(older)}).text`);
    await session.promptAndWait("Start a copy and inspect its first page.");
    for (let i = 0; i < 3; i++)
      await session.promptAndWait(
        `Retain the first page while planning, step ${i}.`,
      );
    expect(f.memory).toHaveLength(0);
    f.queue.push(
      ...pages.slice(1).map((path) => `return (${read(path)}).text`),
    );
    await session.promptAndWait("Read the next pages.");
    expect(f.memory.length).toBeGreaterThan(0);
    const workBeforeSummary = f.order
      .slice(0, f.order.indexOf("memory"))
      .filter((kind) => kind === "work").length;
    expect(
      f.work
        .slice(0, workBeforeSummary)
        .every((body) => content(body).every((result) => !result.forkReadCut)),
    ).toBe(true);
    const newest = JSON.stringify(f.work.at(-1));
    expect(newest).toContain("workingBrief");
    expect(newest).not.toContain(files[older]);
    expect(JSON.stringify(session.log)).toContain(files[older]);
  } finally {
    await session.close();
  }
}, 30000);

test.each([
  false,
  true,
])("segment summaries remove read bodies only on a valid commit (failure %p)", async (failSummary) => {
  const pages = Array.from({ length: 6 }, (_, i) => `segment-${i}.txt`);
  const files = Object.fromEntries(pages.map((path) => [path, line(path)]));
  await using f = await fixture(files, undefined, {
    segments: true,
    failSummary,
  });
  const { client } = f.host();
  const session = await client.createSession({ platform: "test" });
  try {
    f.queue.push(start, ...pages.map((path) => `return (${read(path)}).text`));
    const result = await session.promptAndWait(
      "Inspect six pages in a single turn.",
    );
    expect(result.turnEnd.stopReason).toBe("endTurn");
    expect(f.memory.length).toBeGreaterThan(0);
    const records = localRecords(session.log);
    expect(records.some((record) => record.kind === "segmentBrief")).toBe(
      !failSummary,
    );
    const first = `1: ${files[pages[0]]}`;
    const last = `1: ${files[pages[pages.length - 1]]}`;
    expect(content(f.work[2]).some((value) => value.value === first)).toBe(
      true,
    );
    await session.promptAndWait("Resume from the latest read.");
    const after = content(f.work.at(-1));
    expect(after.some((value) => value.value === first)).toBe(failSummary);
    expect(after.some((value) => value.value === last)).toBe(true);
    expect(JSON.stringify(session.log)).toContain(files[pages[0]]);
  } finally {
    await session.close();
  }
}, 30_000);

test("a continuation counts the draft and fork reads in UTF-8 bytes", async () => {
  const page = "x".repeat(46_000);
  await using f = await fixture({ "part.txt": page }, 128_000, {
    draft: "界".repeat(21_000),
  });
  const session = await f.host().client.createSession({ platform: "test" });
  try {
    f.queue.push(start, `return ${read("part.txt")}`);
    const result = await session.promptAndWait("Inspect this page.");
    expect(result.turnEnd.stopReason).toBe("endTurn");
    expect(f.work).toHaveLength(4);
    expect(JSON.stringify(f.work[2])).toContain(page);
    const continued = f.work[3];
    expect(continued.tool_choice).toBe("none");
    expect(Buffer.byteLength(JSON.stringify(continued))).toBeLessThanOrEqual(
      120_000,
    );
    expect(content(continued).some((v) => v.forkReadCut)).toBe(true);
  } finally {
    await session.close();
  }
});

test("a read cut under a full saved-result quota reports that the original is unavailable", () => {
  const saved = new SavedResults([], { ...limits, savedResultCount: 0 });
  const value = {
    path: "part.txt",
    from: 4,
    to: 4,
    text: `4: ${"x".repeat(10_000)}`,
    nextFrom: 4,
    nextOffset: 10_000,
  };
  const ref = saved.add("full", "execute_code", JSON.stringify({ value }));
  expect(ref.available).toBe(false);
  const projected = new ContextProjector(4000).project([
    { role: "system", content: "Inspect the file." },
    {
      role: "tool",
      tool_call_id: "cell",
      content: modelResult('{"status":"completed"}', ref),
      forkRead: { value },
    },
  ]);
  const cut = readJsonRecord(JSON.parse(String(projected.at(-1)?.content)));
  expect(cut.forkReadCut).toContain("unavailable");
  expect(cut.forkReadId).toBeUndefined();
  expect(cut.forkReadRange).toEqual({
    path: "part.txt",
    from: 4,
    to: 4,
    nextFrom: 4,
    nextOffset: 10_000,
  });
});

test("completed-turn compaction after a segment summary preserves one current prompt and the live rounds", async () => {
  const files = {
    "early.txt": line("early"),
    "middle.txt": line("middle"),
    "later.txt": line("later"),
    "big.txt": "B".repeat(49_000),
    "last.txt": "L".repeat(49_000),
  };
  await using f = await fixture(files, undefined, { segments: true });
  const session = await f.host().client.createSession({ platform: "test" });
  try {
    for (let i = 0; i < 3; i++)
      await session.promptAndWait(`Prepare for inspection, step ${i}.`);
    const prompt = "Inspect these five pages together.";
    f.queue.push(
      start,
      ...Object.keys(files).map((path) => `return (${read(path)}).text`),
    );
    const result = await session.promptAndWait(prompt);
    expect(result.turnEnd.stopReason).toBe("endTurn");
    const records = localRecords(session.log).map((r) => r.kind);
    expect(records).toContain("segmentBrief");
    expect(records.indexOf("workingBrief")).toBeGreaterThan(
      records.indexOf("segmentBrief"),
    );
    const last = f.work.at(-1);
    expect(
      readJsonRecords(last?.messages).filter((m) => m.content === prompt),
    ).toHaveLength(1);
    expect(
      content(last).some((v) => v.value === `1: ${files["last.txt"]}`),
    ).toBe(true);
  } finally {
    await session.close();
  }
}, 30_000);
