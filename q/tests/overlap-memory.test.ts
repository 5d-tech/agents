// Real Portal + model HTTP boundaries, controlled model gates. No external provider.
// Pin overlap timing, immediate-follow-up exclusion, cancellation, failed summaries,
// conservative synchronous fallback, immutable snapshots and correct request usage.

import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import system from "../prompts/system.md" with { type: "text" };
import { foldUsage } from "../scene/request-usage.js";
import { runTurn } from "../src/harness";
import { localRecords } from "../src/local-records";
import { useCountTrigger } from "./count-trigger";
import { seed } from "./fixtures/overlap-history";
import { memoryReply } from "./memory-fixture";
import { runtimeFixture } from "./runtime-fixture";
import {
  readJsonRecord,
  readJsonRecords,
  readOptionalJsonRecord,
} from "./wire-fixture.ts";

useCountTrigger();
// These sizes were calibrated with a 24,897-byte system prompt. PROMPT_GAP is how much shorter the live prompt is (~16.4 KB since Dec 4, 2026), added back to the fixtures so the request sits at the same point against the overlap limit.
const PROMPT_GAP = Math.max(0, 24897 - Buffer.byteLength(system));
const notes = {
  objective: "Handoff",
  constraints: ["No external writes"],
  decisions: ["Jon replaces Mira"],
  openIssues: ["Label uncertain; send denied"],
  nextActions: ["Finish"],
};
/** Controlled HTTP gates establish causal ordering, without timing assertions. */
async function setup(
  mode: "overlap" | "synchronous" | "window",
  large: boolean | number = false,
  invalid: boolean | "length" | "refs" = false,
  long = false,
  rounds?: { count: number; argChars: number },
) {
  const memoryStarted = Promise.withResolvers<void>(),
    workStarted = Promise.withResolvers<void>(),
    releaseMemory = Promise.withResolvers<void>(),
    releaseWork = Promise.withResolvers<void>();
  const disconnected = Promise.withResolvers<void>();
  const order: string[] = [];
  let workCalls = 0;
  const memoryReturned = Promise.withResolvers<void>();
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      const memory = String(
        readJsonRecords(body.messages)[0]!.content,
      ).startsWith("Summarize completed");
      if (memory) {
        req.signal.addEventListener("abort", () => disconnected.resolve(), {
          once: true,
        });
        order.push("memory");
        memoryStarted.resolve();
        await releaseMemory.promise;
        memoryReturned.resolve();
        return Response.json({
          choices: [
            {
              finish_reason: invalid === "length" ? "length" : "stop",
              message: {
                role: "assistant",
                content:
                  invalid === true
                    ? "bad json"
                    : JSON.stringify(
                        invalid === "refs"
                          ? { ...memoryReply(body, notes), evidence: [] }
                          : memoryReply(body, notes),
                      ),
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        });
      }
      order.push("work");
      workStarted.resolve();
      await releaseWork.promise;
      if (rounds && workCalls++ < rounds.count)
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                tool_calls: [
                  {
                    id: `round-${workCalls}`,
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({
                        code: `return ${workCalls}; // ${"a".repeat(rounds.argChars)}`,
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        });
      if (long && workCalls++ < 3)
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                tool_calls: [
                  {
                    id: `large-computation-${workCalls}`,
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({
                        code: 'return "original-long-detail ".repeat(20000);',
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        });
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: "Handoff complete; no writes.",
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const fixture = runtimeFixture();
  const agent = createAgentServer({
    name: "Overlap",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
        compactionMode: mode,
        compactionGraceMs: 0,
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const events = seed().filter(
    (e) =>
      e.payload.type !== "toolCall" ||
      !e.payload.toolCallId.startsWith("distractor-"),
  );
  if (large) {
    const p = events[0]!.payload;
    if (p.type === "echoCommand" && p.command.type === "prompt")
      p.command.content = [
        {
          type: "text",
          text:
            "Long original constraint " +
            "x".repeat(large === true ? 130000 : large),
        },
      ];
  }
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("recovery-acceptance", events);
  return {
    chat,
    disconnected,
    order,
    memoryStarted,
    workStarted,
    releaseMemory,
    releaseWork,
    memoryReturned,
    cleanup: async () => {
      releaseMemory.resolve();
      releaseWork.resolve();
      await chat.close();
      server.stop(true);
      model.stop(true);
      fixture.server.stop(true);
    },
  };
}
test("overlap displays the answer before memory finishes but admits follow-ups only after commit", async () => {
  const f = await setup("overlap");
  try {
    const done = Promise.withResolvers<void>();
    const run = (async () => {
      for await (const e of f.chat.prompt("Finish"))
        if (e.payload.type === "messageEnd") done.resolve();
    })();
    await f.memoryStarted.promise;
    await f.workStarted.promise;
    f.releaseWork.resolve();
    await done.promise;
    expect(
      localRecords(f.chat.log).some((r) => r.kind === "workingBrief"),
    ).toBe(false);
    await expect(f.chat.promptAndWait("immediate")).rejects.toThrow(
      "a turn is already active",
    );
    f.releaseMemory.resolve();
    await run;
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(1);
    const end = f.chat.log.at(-1)!.payload;
    expect(end.type).toBe("turnEnd");
    if (end.type === "turnEnd")
      expect(end.usage).toEqual({ inputTokens: 110, outputTokens: 25 });
    expect((await f.chat.promptAndWait("next")).turnEnd.stopReason).toBe(
      "endTurn",
    );
  } finally {
    await f.cleanup();
  }
});
test("synchronous mode waits for memory before beginning work", async () => {
  const f = await setup("synchronous");
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    expect(f.order).toEqual(["memory"]);
    f.releaseMemory.resolve();
    await f.workStarted.promise;
    f.releaseWork.resolve();
    expect((await run).turnEnd.stopReason).toBe("endTurn");
  } finally {
    await f.cleanup();
  }
});
test("over-budget older history falls back to synchronous compaction", async () => {
  const f = await setup("overlap", true);
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    expect(f.order).toEqual(["memory"]);
    f.releaseMemory.resolve();
    await f.workStarted.promise;
    f.releaseWork.resolve();
    expect((await run).turnEnd.stopReason).toBe("endTurn");
  } finally {
    await f.cleanup();
  }
});
test("failed overlapping summaries retain originals and still finish the answer", async () => {
  const f = await setup("overlap", false, true);
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.workStarted.promise;
    f.releaseMemory.resolve();
    f.releaseWork.resolve();
    expect((await run).turnEnd.stopReason).toBe("endTurn");
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(0);
    expect(JSON.stringify(f.chat.log)).toContain("EAST-7227");
  } finally {
    await f.cleanup();
  }
});
test("cancellation discards unfinished memory and does not claim zero token usage", async () => {
  const f = await setup("overlap");
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.workStarted.promise;
    const prompt = f.chat.log.findLast(
      (e) =>
        e.payload.type === "echoCommand" && e.payload.command.type === "prompt",
    )!.payload;
    if (prompt.type !== "echoCommand" || prompt.command.type !== "prompt")
      throw Error("missing prompt");
    await f.chat.cancel(prompt.command.turnId!);
    const out = await run;
    expect(out.turnEnd.stopReason).toBe("cancelled");
    expect(out.turnEnd.usage).toBeUndefined();
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(0);
  } finally {
    await f.cleanup();
  }
});
test("memory can commit during a paused answer without ending the active turn", async () => {
  const f = await setup("overlap");
  try {
    const committed = Promise.withResolvers<void>();
    const run = (async () => {
      for await (const e of f.chat.prompt("Finish")) {
        if (
          e.payload.type === "toolCall" &&
          e.payload.status === "completed" &&
          readOptionalJsonRecord(e.payload.output?.qLocal)?.kind ===
            "workingBrief"
        )
          committed.resolve();
      }
    })();
    await f.workStarted.promise;
    f.releaseMemory.resolve();
    await committed.promise;
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(1);
    await expect(f.chat.promptAndWait("next")).rejects.toThrow(
      "a turn is already active",
    );
    f.releaseWork.resolve();
    await run;
  } finally {
    await f.cleanup();
  }
});

test("concurrent memory and work retain their own usage attribution", async () => {
  const { ModelUsage } = await import("../src/usage");
  const usage = new ModelUsage(() => {}),
    memory = Promise.withResolvers<string>();
  const pending = usage.request(() => memory.promise, { phase: "memory" });
  await usage.request(async () =>
    JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 5 } }),
  );
  expect(usage.at(2)).toEqual({ inputTokens: 10, outputTokens: 5 });
  expect(usage.total()).toBeUndefined();
  memory.resolve(
    JSON.stringify({ usage: { prompt_tokens: 100, completion_tokens: 20 } }),
  );
  await pending;
  expect(usage.at(2)).toEqual({ inputTokens: 10, outputTokens: 5 });
  expect(usage.at(1)).toEqual({ inputTokens: 100, outputTokens: 20 });
  expect(usage.total()).toEqual({ inputTokens: 110, outputTokens: 25 });
});

for (const mode of ["saved", "pending"])
  test(`new process restores originals and only atomic checkpoints after ${mode} compaction`, async () => {
    const path = decodeURIComponent(
      new URL("./fixtures/overlap-restart.ts", import.meta.url).pathname,
    );
    const first = Bun.spawn([process.execPath, path, mode], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const raw = await new Response(first.stdout).text();
    expect(await first.exited).toBe(0);
    const before = JSON.parse(raw);
    const second = Bun.spawn([process.execPath, path, "restore"], {
      stdin: new Blob([raw]),
      stdout: "pipe",
      stderr: "pipe",
    });
    const text = await new Response(second.stdout).text();
    expect(await second.exited).toBe(0);
    const after = JSON.parse(text);
    expect(after.pid).not.toBe(before.pid);
    expect(after.covered).toBe(mode === "saved" ? 5 : 0);
    expect(after.detail).toContain("EAST-7227");
    expect(JSON.stringify(after.receipts)).toContain("Permission denied");
    expect(JSON.stringify(after.receipts)).toContain("pending-label");
  });

test("a long multi-step computation preserves saved results while older history compacts", async () => {
  const f = await setup("overlap", false, false, true);
  try {
    const answer = Promise.withResolvers<void>();
    const run = (async () => {
      for await (const e of f.chat.prompt("Compute"))
        if (e.payload.type === "messageEnd") answer.resolve();
    })();
    await f.workStarted.promise;
    f.releaseWork.resolve();
    await answer.promise;
    expect(JSON.stringify(f.chat.log)).toContain("original-long-detail");
    expect(f.order.filter((step) => step === "work")).toHaveLength(4);
    expect(
      localRecords(f.chat.log).some((r) => r.kind === "workingBrief"),
    ).toBe(false);
    f.releaseMemory.resolve();
    await run;
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(1);
    expect(f.chat.log.at(-1)!.payload.type).toBe("turnEnd");
  } finally {
    await f.cleanup();
  }
});

// A large current prompt was excluded by the old history-only gate.
test("large current prompts beyond the overlap limit select synchronous fallback before work starts", async () => {
  const f = await setup("overlap");
  try {
    const run = f.chat.promptAndWait(
      "Keep this current constraint " + "z".repeat(80000 + PROMPT_GAP),
    );
    await f.memoryStarted.promise;
    expect(f.order).toEqual(["memory"]);
    f.releaseMemory.resolve();
    await f.workStarted.promise;
    f.releaseWork.resolve();
    await run;
    const mode = localRecords(f.chat.log).find(
      (r) => r.kind === "compactionMode",
    );
    expect(mode?.selected).toBe("synchronous");
    expect(Number(mode?.inputChars)).toBeGreaterThan(60000);
  } finally {
    await f.cleanup();
  }
});
for (const [failure, category] of [
  [true, "malformed_json"],
  ["length", "output_limit"],
  ["refs", "invalid_references"],
] as const) {
  test(`summary ${category} records its cause without committing a checkpoint`, async () => {
    const f = await setup("overlap", false, failure);
    try {
      const run = f.chat.promptAndWait("Finish");
      await f.workStarted.promise;
      f.releaseMemory.resolve();
      f.releaseWork.resolve();
      await run;
      const records = localRecords(f.chat.log);
      expect(records.filter((r) => r.kind === "workingBrief")).toHaveLength(0);
      expect(
        records.find((r) => r.kind === "compactionFailure")?.category,
      ).toBe(category);
      if (failure === "refs")
        expect(
          records.find((r) => r.kind === "compactionFailure")?.validation,
        ).toBe("missing_claim_provenance");
      expect(
        JSON.stringify(records.find((r) => r.kind === "compactionFailure")),
      ).not.toContain("EAST-7227");
    } finally {
      await f.cleanup();
    }
  });
}

test("request diagnostics retain finish reasons and safe reset codes with unknown usage", async () => {
  const { ModelUsage } = await import("../src/usage");
  let latest: JsonObject = {};
  const usage = new ModelUsage((s) => (latest = foldUsage(latest, s)));
  await usage.request(
    async () =>
      JSON.stringify({
        choices: [
          { finish_reason: "length", message: { content: "private content" } },
        ],
        usage: { prompt_tokens: 11, completion_tokens: 4000 },
      }),
    { phase: "memory" },
  );
  await expect(
    usage.request(
      async () => {
        throw Object.assign(new Error("private transport detail"), {
          code: "ECONNRESET",
        });
      },
      { phase: "memory" },
    ),
  ).rejects.toThrow();
  expect(usage.total()).toBeUndefined();
  const records = readJsonRecords(latest.records);
  expect(records[0]?.finishReason).toBe("length");
  expect(records[1]?.errorCode).toBe("ECONNRESET");
  expect(records[1]?.inputTokens).toBeUndefined();
  expect(JSON.stringify(latest)).not.toContain("private");
});

// A held HTTP response outlives the turn; it must not write a late checkpoint.
test("brief window ends a held summary and accepts exactly one immediate follow-up", async () => {
  const f = await setup("window");
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    await f.workStarted.promise;
    f.releaseWork.resolve();
    expect((await run).turnEnd.stopReason).toBe("endTurn");
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(0);
    expect(
      localRecords(f.chat.log).find((r) => r.kind === "compactionWindow")
        ?.outcome,
    ).toBe("timeout");
    const recovery = localRecords(f.chat.log).find(
      (r) => r.kind === "turnRecovery",
    );
    expect(recovery?.recordType).toBe("reference_manifest");
    expect(recovery?.version).toBe(2);
    expect(recovery?.reconstructFromOriginals).toBe(true);
    expect(recovery?.checkpoints).toEqual([]);
    expect(recovery?.original).toBe(`turn:${(await run).turnEnd.turnId}`);
    const ended = f.chat.log.length;
    f.releaseMemory.resolve();
    await f.memoryReturned.promise;
    expect(f.chat.log.length).toBe(ended);
    expect(
      (await f.chat.promptAndWait("Correction: Priya owns the handoff."))
        .turnEnd.stopReason,
    ).toBe("endTurn");
    expect(
      f.chat.log.filter(
        (e) =>
          e.payload.type === "echoCommand" &&
          e.payload.command.type === "prompt" &&
          JSON.stringify(e.payload.command.content).includes(
            "Correction: Priya",
          ),
      ),
    ).toHaveLength(1);
    expect(JSON.stringify(f.chat.log)).toContain("EAST-7227");
  } finally {
    await f.cleanup();
  }
});
test("cancelled transports cannot publish late usage or fabricate zero tokens", async () => {
  const { ModelUsage } = await import("../src/usage");
  const emissions: JsonObject[] = [];
  const usage = new ModelUsage((s) => emissions.push(s));
  const held = Promise.withResolvers<string>(),
    abort = new AbortController();
  const run = usage.request(() => held.promise, {
    phase: "memory",
    signal: abort.signal,
  });
  abort.abort(new DOMException("stop", "AbortError"));
  await expect(run).rejects.toThrow("stop");
  const count = emissions.length;
  held.resolve(
    JSON.stringify({ usage: { prompt_tokens: 99, completion_tokens: 77 } }),
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(emissions).toHaveLength(count);
  expect(usage.total()).toBeUndefined();
  expect(
    readJsonRecords(
      emissions.reduce<JsonObject>((u, d) => foldUsage(u, d), {}).records,
    )[0]!.failure,
  ).toBe("cancelled");
});

// Real fetch cancellation must reach the local HTTP boundary, not just stop usage accounting.
test("the brief window abort reaches the pending memory HTTP request", async () => {
  const f = await setup("window");
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    await f.workStarted.promise;
    f.releaseWork.resolve();
    await run;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        f.disconnected.promise,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error("Memory HTTP request stayed connected")),
            2000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(0);
  } finally {
    await f.cleanup();
  }
});

// Window/overlap decision: concurrency is chosen by whether the first request fits with a work batch to spare, not by the 60k trigger.
test("window mode compacts concurrently for an ~80k first request that fits the 120k ceiling", async () => {
  const f = await setup("window", 50000);
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    await f.workStarted.promise;
    // Work was sent while memory is still held: the first request did not await compaction.
    expect([...f.order].sort()).toEqual(["memory", "work"]);
    const mode = localRecords(f.chat.log).find(
      (r) => r.kind === "compactionMode",
    );
    expect(mode?.selected).toBe("window");
    expect(Number(mode?.inputChars)).toBeGreaterThan(60000);
    expect(Number(mode?.inputChars)).toBeLessThan(120000);
    f.releaseWork.resolve();
    expect((await run).turnEnd.stopReason).toBe("endTurn");
  } finally {
    await f.cleanup();
  }
});
test("window mode still awaits compaction when the first request does not fit", async () => {
  const f = await setup("window", true);
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    expect(f.order).toEqual(["memory"]);
    expect(
      localRecords(f.chat.log).find((r) => r.kind === "compactionMode")
        ?.selected,
    ).toBe("synchronous");
    f.releaseMemory.resolve();
    await f.workStarted.promise;
    f.releaseWork.resolve();
    expect((await run).turnEnd.stopReason).toBe("endTurn");
  } finally {
    await f.cleanup();
  }
});
test("synchronous mode awaits memory before work for the same ~80k request", async () => {
  const f = await setup("synchronous", 50000);
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    expect(f.order).toEqual(["memory"]);
    expect(
      localRecords(f.chat.log).find((r) => r.kind === "compactionMode")
        ?.selected,
    ).toBe("synchronous");
    f.releaseMemory.resolve();
    await f.workStarted.promise;
    f.releaseWork.resolve();
    expect((await run).turnEnd.stopReason).toBe("endTurn");
  } finally {
    await f.cleanup();
  }
});
test("an ~80k window summary still running at turn end is aborted at the grace with originals intact and unknown usage", async () => {
  const f = await setup("window", 50000);
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    await f.workStarted.promise;
    f.releaseWork.resolve();
    const out = await run;
    expect(out.turnEnd.stopReason).toBe("endTurn");
    expect(
      localRecords(f.chat.log).find((r) => r.kind === "compactionWindow")
        ?.outcome,
    ).toBe("timeout");
    await f.disconnected.promise;
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(0);
    expect(JSON.stringify(f.chat.log)).toContain("EAST-7227");
    // The cancelled memory request must not be counted as zero tokens: turn usage excludes it (unknown), never 0.
    expect(JSON.stringify(f.chat.log.at(-1)!.payload)).not.toContain(
      '"inputTokens":0',
    );
  } finally {
    await f.cleanup();
  }
});

// Review 5 B-1: a window turn that starts just under overlapChars must not overflow mid-turn where the awaited path would not.
const rounds = { count: 10, argChars: 3000 }; // ~30k of tool-call arguments the projector cannot trim
const finishOpen = async (
  f: Awaited<ReturnType<typeof setup>>,
  memory: boolean,
) => {
  if (memory) f.releaseMemory.resolve();
  f.releaseWork.resolve();
  return f.chat.promptAndWait("Finish");
};
// The large result was 69,000, then 66,200 when the system prompt grew by about 2,800 characters (live fork test sessions), then 69,800 when the prompt shrank by 3,600 (rare detail moved behind q.help topics), then 69,800 plus PROMPT_GAP when it was shortened to ~16.4 KB (Dec 4, 2026); it keeps the starting input near 100k.
test("a window turn starting near 100k whose rounds add ~30k of arguments finishes once pending compaction is awaited", async () => {
  const f = await setup("window", 69800 + PROMPT_GAP, false, false, rounds);
  try {
    const out = await finishOpen(f, true);
    const mode = localRecords(f.chat.log).find(
      (r) => r.kind === "compactionMode",
    );
    expect(mode?.selected).toBe("window");
    expect(Number(mode?.inputChars)).toBeGreaterThan(95000);
    expect(Number(mode?.inputChars)).toBeLessThan(103000);
    expect(out.turnEnd.stopReason).toBe("endTurn");
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(1);
    expect(JSON.stringify(f.chat.log)).toContain("EAST-7227");
  } finally {
    await f.cleanup();
  }
});
test("when the pending compaction fails the turn still surfaces the capacity error", async () => {
  const f = await setup("window", 66200, true, false, rounds);
  try {
    const out = await finishOpen(f, true).catch((e) => e);
    const text = JSON.stringify(
      out instanceof Error
        ? { message: out.message, log: f.chat.log.at(-1) }
        : { turnEnd: out.turnEnd, log: f.chat.log.at(-1) },
    );
    expect(text).toContain("exceed the context budget");
    expect(
      localRecords(f.chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(0);
    expect(JSON.stringify(f.chat.log)).toContain("EAST-7227");
  } finally {
    await f.cleanup();
  }
});
test("synchronous mode with the same long rounds is unchanged: memory first, then the turn finishes", async () => {
  const f = await setup("synchronous", 66200, false, false, rounds);
  try {
    const run = finishOpen(f, true);
    const out = await run;
    expect(f.order[0]).toBe("memory");
    expect(f.order.lastIndexOf("memory")).toBeLessThan(f.order.indexOf("work"));
    expect(out.turnEnd.stopReason).toBe("endTurn");
  } finally {
    await f.cleanup();
  }
});

// Build-08 pilot-3 regression: window mode took one pending turn per attempt, so its summary was larger than what it replaced
// (request_would_grow) and nothing ever committed. On the same history it must cover and shrink exactly like the awaited path.
const progress = (f: Awaited<ReturnType<typeof setup>>) =>
  localRecords(f.chat.log).filter((r) => r.kind === "compactionProgress");
test("window compaction covers the same turns and shrinks the request like the awaited path", async () => {
  const sync = await setup("synchronous", 9000);
  const win = await setup("window", 9000);
  try {
    sync.releaseMemory.resolve();
    sync.releaseWork.resolve();
    await sync.chat.promptAndWait("Finish");
    win.releaseMemory.resolve();
    win.releaseWork.resolve();
    await win.chat.promptAndWait("Finish");
    const s = progress(sync).find((r) => r.outcome === "committed"),
      w = progress(win).find((r) => r.outcome === "committed");
    expect(s?.coveredTurns).toBeGreaterThan(1);
    expect(w?.coveredTurns).toBe(s?.coveredTurns);
    expect(Number(w?.requestCharsAfter)).toBeLessThan(
      Number(w?.requestCharsBefore),
    );
    expect(JSON.stringify(win.chat.log)).toContain("EAST-7227");
  } finally {
    await sync.cleanup();
    await win.cleanup();
  }
});
// Guard: after a failed window attempt, a turn with fewer than three new pending turns or 16k new chars starts no memory request.
test("a window turn with nothing meaningful newly pending starts no memory request", async () => {
  const f = await setup("window", 9000, true);
  try {
    f.releaseMemory.resolve();
    f.releaseWork.resolve();
    await f.chat.promptAndWait("Finish");
    const first = f.order.filter((x) => x === "memory").length;
    expect(first).toBeGreaterThan(0);
    await f.chat.promptAndWait("One more small note.");
    expect(f.order.filter((x) => x === "memory").length).toBe(first);
  } finally {
    await f.cleanup();
  }
});
/** Scene projection of a real log: the label a user sees at this moment. */
async function sceneLabel(log: readonly AgentEvent[]) {
  const { createTerminalState, reduceEvent, turnPresentation } = await import(
    "../scene/terminal.js"
  );
  const s = createTerminalState();
  for (const e of log) reduceEvent(s, e);
  const turn = s.turns.at(-1);
  if (!turn) throw Error("Expected a visible turn");
  return { label: turnPresentation(turn).label, turn };
}
/** The client log trails the server by a stream hop; wait for the record, not a duration. */
async function waitPhases(
  log: readonly Parameters<typeof localRecords>[0][number][] | any,
  want: string[],
) {
  for (let i = 0; i < 200; i++) {
    const got = localRecords(log)
      .filter((r) => r.kind === "compactionWait")
      .map((r) => r.phase);
    if (got.length >= want.length) return got;
    await Bun.sleep(10);
  }
  return localRecords(log)
    .filter((r) => r.kind === "compactionWait")
    .map((r) => r.phase);
}
test('synchronous compaction shows "Summarizing earlier work" until the first work request, then restores the usual labels', async () => {
  const f = await setup("synchronous");
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    expect(f.order).toEqual(["memory"]);
    // The client log trails the server: wait for the started record (the label's cause) instead of racing the memory request.
    expect(await waitPhases(f.chat.log, ["started"])).toEqual(["started"]);
    expect((await sceneLabel(f.chat.log)).label).toBe(
      "Summarizing earlier work",
    );
    f.releaseMemory.resolve();
    await f.workStarted.promise;
    expect(await waitPhases(f.chat.log, ["started", "ended"])).toEqual([
      "started",
      "ended",
    ]);
    expect((await sceneLabel(f.chat.log)).label).not.toBe(
      "Summarizing earlier work",
    );
    f.releaseWork.resolve();
    await run;
    expect((await sceneLabel(f.chat.log)).turn.status).toBe("complete");
  } finally {
    await f.cleanup();
  }
});
test("a failed synchronous summary clears the summarizing label and the turn still finishes", async () => {
  const f = await setup("synchronous", false, true);
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    // The client log trails the server: wait for the started record (the label's cause) instead of racing the memory request.
    expect(await waitPhases(f.chat.log, ["started"])).toEqual(["started"]);
    expect((await sceneLabel(f.chat.log)).label).toBe(
      "Summarizing earlier work",
    );
    f.releaseMemory.resolve();
    await f.workStarted.promise;
    expect(await waitPhases(f.chat.log, ["started", "ended"])).toEqual([
      "started",
      "ended",
    ]);
    expect((await sceneLabel(f.chat.log)).label).not.toBe(
      "Summarizing earlier work",
    );
    f.releaseWork.resolve();
    expect((await run).turnEnd.stopReason).toBe("endTurn");
  } finally {
    await f.cleanup();
  }
});
test("window mode compaction running beside work never shows the summarizing label", async () => {
  const f = await setup("window");
  try {
    const run = f.chat.promptAndWait("Finish");
    await f.memoryStarted.promise;
    await f.workStarted.promise;
    expect(
      localRecords(f.chat.log).some((r) => r.kind === "compactionWait"),
    ).toBe(false);
    expect((await sceneLabel(f.chat.log)).label).not.toBe(
      "Summarizing earlier work",
    );
    f.releaseMemory.resolve();
    f.releaseWork.resolve();
    await run;
  } finally {
    await f.cleanup();
  }
});
