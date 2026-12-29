// Targeted fault injection: each disabled harness protection must make its named integration test fail.
// Source is restored after every run, including failures. Run with no other build/test process editing src/.
// An unfiltered run stops at the first stale source pattern.
// From q/, select a mutation by name substring with `bun scripts/mutate.ts "execution deadline"`.
import { mkdir } from "node:fs/promises";

const mutations = [
  [
    "scope: connector identity",
    "src/runtime.ts",
    "tool.connector?.toLowerCase().includes(term)",
    "false",
    "discovery finds an account",
  ],
  [
    "scope: reserved discovery",
    "src/child.ts",
    'name === "search_tools" || name === "execute_code"',
    "false",
    "nested .* is rejected",
  ],
  [
    "scope: decoded payload",
    "src/result-data.ts",
    "return value.structured;",
    "return value;",
    "decoding structured",
  ],
  [
    "scope: error payload",
    "src/result-data.ts",
    "if (value.isError)",
    "if (false)",
    "unsuccessful or incomplete",
  ],
  [
    "scope: complete saved decoding",
    "src/child.ts",
    "data: async (args: { id: string }) =>\n          decoded(",
    "data: async (args: { id: string }) =>\n          (",
    "saved payload decoding",
  ],
  [
    "workspace: checkpoint replay",
    "src/workspace.ts",
    "this.records = localRecords(ctx.history).filter(",
    "this.records = [].filter(",
    "saved facts, progress",
  ],
  [
    "workspace: named result replay",
    "src/saved-results.ts",
    'record.kind === "saved"',
    'record.kind === "disabled"',
    "saved facts, progress",
  ],
  [
    "workspace: search folding",
    "src/result-query.ts",
    "/[A-Z]/g",
    "/[a-z]/g",
    "cross-result search",
  ],
  [
    "workspace: uncertain replay",
    "src/harness.ts",
    "if (uncertain.has(callKey(name, args)))",
    "if (false && uncertain.has(callKey(name, args)))",
    "Q blocks identical uncertain",
  ],
  [
    "workspace: provider accounting",
    "scene/metrics-ledger.js",
    'row.kind = row.root ? "code" : row.local ? "local" : "tool";',
    'row.kind = row.root ? "code" : "tool";',
    "local checkpoints and named saves",
  ],
  [
    "workspace: file size bound",
    "src/workspace.ts",
    "if (info.size > 256 * 1024)",
    "if (false && info.size > 256 * 1024)",
    "saved facts, progress",
  ],
  [
    "workspace: publish failure",
    "src/agency-files.ts",
    "if (status !== 0)",
    "if (status === -999)",
    "Agency publication calls agrt",
  ],
  [
    "improvement: continuation",
    "src/harness.ts",
    'if (reason === "length")',
    'if (reason === "disabled")',
    "a prose answer cut off by the limit still takes the continuation path",
  ],
  [
    "improvement: queue",
    "src/execute.ts",
    'const local = message.type === "saved_result";',
    'if (inflight >= cfg.concurrentCalls) throw new Error("old concurrency failure"); const local = message.type === "saved_result";',
    "excess concurrent",
  ],
  [
    "improvement: separate retrieval budget",
    "src/execute.ts",
    "externalCalls >= cfg.maxCalls",
    "calls.size >= cfg.maxCalls",
    "does not consume",
  ],
  [
    "improvement: retrieval bytes",
    "src/execute.ts",
    "retrievalBytes + bytes > cfg.retrievalBytes",
    "false",
    "does not consume",
  ],
  [
    "improvement: queue bytes",
    "src/execute.ts",
    "queuedBytes + bytes > cfg.queueBytes",
    "false",
    "queued argument",
  ],
  [
    "improvement: saved page",
    "src/saved-results.ts",
    "args.length ?? 4000",
    "args.length ?? 1000",
    "recover exact",
  ],
  [
    "improvement: answer display",
    "scene/terminal.js",
    "clip(textOf(p.content), 128000)",
    "clip(textOf(p.content), 20000)",
    "continued answers",
  ],
  [
    "terminal retains newest turns",
    "scene/terminal.js",
    "const old = state.turns.shift();",
    "const old = state.turns.pop();",
    "terminal retains",
  ],
  [
    "terminal result order",
    "scene/terminal.js",
    "upsert(`result:${p.toolCallId}`,",
    "upsert(p.toolCallId,",
    "terminal tracks approvals",
  ],
  [
    "terminal installation",
    "src/harness.ts",
    "const sceneId = ensureTerminal(ctx, {",
    "const sceneId = undefined && ensureTerminal(ctx, {",
    "the model discovers tools",
  ],
  [
    "chronological prompts",
    "scene/terminal.js",
    "state.turns.push(",
    "state.turns.unshift(",
    "new Agency prompts",
  ],
  [
    "approval history receipts",
    "src/harness.ts",
    "approvals: approvalRecords,",
    "approvals: [],",
    "the model discovers tools",
  ],
  [
    "return values",
    "src/child.ts",
    "value: result ?? null",
    "value: null",
    "Bun computes",
  ],
  [
    "drain issued calls",
    "src/child.ts",
    "while (active.size) await Promise.allSettled(active);",
    "// Disabled for mutation",
    "unawaited write",
  ],
  [
    "output bound",
    "src/execute.ts",
    "cfg.outputBytes - retained",
    "10000000",
    "output overflow",
  ],
  [
    "execution deadline",
    "src/execute.ts",
    "cfg.executionMs,",
    "cfg.executionMs * 100,",
    "CPU loop",
  ],
  [
    "cancellation",
    "src/execute.ts",
    'options.signal.addEventListener("abort", abort, { once: true });',
    "// Disabled for mutation",
    "cancellation aborts",
  ],
  [
    "request envelope",
    "src/execute.ts",
    "!object(args)",
    "false",
    "malformed control",
  ],
  [
    "frame bound",
    "src/wire.ts",
    "this.pending.length + part.length > this.max",
    "false",
    "oversized protocol",
  ],
  [
    "concurrency bound",
    "src/execute.ts",
    "inflight < cfg.concurrentCalls",
    "inflight < 100",
    "excess concurrent",
  ],
  [
    "result bound",
    "src/execute.ts",
    "Buffer.byteLength(encoded) > cfg.resultBytes",
    "false",
    "oversized results",
  ],
  [
    "argument snapshot",
    "src/runtime.ts",
    "JSON.parse(args)",
    "input",
    "original arguments",
  ],
  [
    "unknown tool gate",
    "src/runtime.ts",
    "let tool = catalog.find((tool) => tool.name === name);",
    "let tool = catalog.find((tool) => tool.name === name) ?? { name, inputSchema: {} };",
    "unknown tools",
  ],
  [
    "transcript hydration",
    "src/harness.ts",
    "withoutForkSessionTurns(ctx.history)",
    "withoutForkSessionTurns([])",
    "model discovers",
  ],
  [
    "audit/model separation",
    "src/harness.ts",
    "modelHistoryEvents(\n      stripAutoHistory(invitationHistory(withoutForkSessionTurns(ctx.history))),\n    ),",
    "ctx.history,",
    "later model turns",
  ],
  [
    "initial write uncertainty",
    "src/runtime.ts",
    "try {\n    signal.throwIfAborted();\n    observer?.dispatched?.();\n    outcome = await runtime.callTool(name, JSON.parse(args), signal);",
    "signal.throwIfAborted();\n  observer?.dispatched?.();\n  outcome = await runtime.callTool(name, JSON.parse(args), signal);\n  try {",
    "lost initial write",
  ],
  [
    "uncertain-write receipts",
    "src/execute.ts",
    "result.calls.push(receipt);",
    "// Disabled for mutation",
    "caught tool failures",
  ],
  [
    "compaction: fit headroom",
    "src/context-budget.ts",
    "? Math.min(limits.contextChars, maxChars - limits.contextChars / 2)",
    "? workReserve",
    "summarizes once a paste takes",
  ],
  [
    "process-group cleanup",
    "src/execute.ts",
    'process.kill(-child.pid, "SIGKILL");',
    'process.kill(child.pid, "SIGKILL");',
    "ordinary descendants",
  ],
] as const;
await mkdir("test-runs", { recursive: true });
const results = [];
for (const [name, path, from, to, pattern] of mutations.filter(
  (m) => !process.argv[2] || m[0].includes(process.argv[2]),
)) {
  const original = await Bun.file(path).text();
  if (!original.includes(from))
    throw new Error(`Mutation no longer matches: ${name}`);
  try {
    await Bun.write(path, original.replaceAll(from, to));
    const child = Bun.spawn(
      [process.execPath, "test", "tests", "--test-name-pattern", pattern],
      { stdout: "pipe", stderr: "pipe", timeout: 15000, killSignal: "SIGKILL" },
    );
    const output = await new Response(child.stderr).text();
    await child.exited;
    const detected = child.exitCode !== 0 && output.includes("(fail)");
    results.push({ name, detected });
    console.log(name, detected ? "detected" : "MISSED");
    await Bun.write(`test-runs/mutation-${results.length}.txt`, output);
  } finally {
    await Bun.write(path, original);
  }
}
await Bun.write("test-runs/mutations.json", JSON.stringify(results, null, 2));
if (results.some((r) => !r.detected)) process.exit(1);
