// Nested fork host (src/fork-test.ts) against real local servers: a fake upstream broker and a real built fork.
// The fork is a temp copy of this bundle plus a test-only startup hook (writes the child's own environment and starts a
// grandchild process), so the environment boundary and the group kill are checked from inside the child, not from the code under test.
// The pid-tracking stop tests are in fork-test-stop.test.ts (split from this file to run in parallel; same fixture).

import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  ALIAS_MODELS,
  costOf,
  FORK_TEST_ENV_KEYS,
  MODEL_PRICES,
  Retention,
  runForkTest,
  startEmptyRuntime,
  startModelProxy,
} from "../src/fork-test.ts";
import { createForkFixture } from "./fork-test-fixture.ts";
import { readJsonRecord, readWire } from "./wire-fixture.ts";

setDefaultTimeout(90_000);

const {
  BROKER_TOKEN,
  OPENROUTER_SENTINEL,
  root,
  forkDir,
  crashDir,
  harness,
  fakeBroker,
  alive,
  gone,
  prompt,
  run,
  readEnv,
  readGrandchild,
  noSurvivors,
} = await createForkFixture();

test("a real fork starts, answers through the proxy, shows its scene, and leaves no process behind", async () => {
  const { result } = await run({ usage: true });
  expect(result.error).toBeUndefined();
  expect(result.outcome).toBe("passed");
  expect(result.prompts[0]!.status).toBe("completed");
  expect(result.prompts[0]!.answer).toContain("Nice to meet you.");
  expect(result.prompts[0]!.judgement).toBeUndefined();
  expect(result.scenes.length).toBeGreaterThan(0);
  expect(result.scenes[0]!.html).toContain("<");
  expect(result.events.some((e) => e.payload.type === "turnEnd")).toBe(true);
  expect(result.totals.requests).toBeGreaterThan(0);
  expect(result.totals.costSource).toBe("estimated");
  expect(result.totals.costComplete).toBe(true);
  await noSurvivors(result);
});

test("the child gets exactly the allowed environment keys and none of Q's secrets", async () => {
  const saved = {
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    AGRT_AUTH_TOKEN: process.env.AGRT_AUTH_TOKEN,
    TOKENS_URL: process.env.TOKENS_URL,
    SECRET_EXTRA: process.env.SECRET_EXTRA,
  };
  process.env.OPENROUTER_API_KEY = OPENROUTER_SENTINEL;
  process.env.AGRT_AUTH_TOKEN = BROKER_TOKEN;
  process.env.TOKENS_URL = "http://127.0.0.1:1/parent";
  process.env.SECRET_EXTRA = "extra-secret";
  try {
    const { result, broker } = await run({ usage: true });
    expect(result.outcome).toBe("passed");
    const env = await readEnv();
    const keys = Object.keys(env).filter((k) => !k.startsWith("BUN_"));
    expect(keys.sort()).toEqual([...FORK_TEST_ENV_KEYS].sort());
    const values = Object.values(env).join("\n");
    expect(values).not.toContain(OPENROUTER_SENTINEL);
    expect(values).not.toContain(BROKER_TOKEN);
    expect(values).not.toContain("extra-secret");
    expect(env.TOKENS_URL).not.toBe("http://127.0.0.1:1/parent");
    expect(env.HOST).toBe("127.0.0.1");
    // The child's own token is the fresh per-test one; the upstream saw Q's broker token instead.
    expect(env.AGRT_AUTH_TOKEN).not.toBe(BROKER_TOKEN);
    expect(broker.seen.length).toBeGreaterThan(0);
    expect(broker.seen.every((r) => r.auth === `Bearer ${BROKER_TOKEN}`)).toBe(
      true,
    );
    expect(broker.seen.every((r) => r.path === "/v1/chat/completions")).toBe(
      true,
    );
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("the proxy rejects a wrong token and forwards nothing", async () => {
  const broker = fakeBroker({ usage: true });
  const proxy = startModelProxy({
    token: "right",
    upstreamUrl: broker.url,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: () => {},
  });
  try {
    const url = `http://127.0.0.1:${proxy.port}/chat/completions`;
    const body = JSON.stringify({ model: "default", messages: [] });
    for (const authorization of ["Bearer wrong", BROKER_TOKEN, "right", ""]) {
      const r = await fetch(url, {
        method: "POST",
        headers: { authorization, "content-type": "application/json" },
        body,
      });
      expect(r.status).toBe(401);
    }
    expect((await fetch(url, { method: "POST", body })).status).toBe(401);
    expect(broker.seen).toEqual([]);
  } finally {
    proxy.close();
    broker.stop();
  }
});

test("the proxy sends Q's broker token upstream, keeps the alias for default and memory, and streams the body unchanged", async () => {
  const broker = fakeBroker({ usage: true });
  const proxy = startModelProxy({
    token: "right",
    upstreamUrl: broker.url,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: { default: "claude-sonnet-5-5", memory: "claude-haiku-5-5" },
    halt: () => {},
  });
  try {
    const direct = await fetch(broker.url, {
      method: "POST",
      body: JSON.stringify({ model: "default" }),
    }).then((r) => r.text());
    for (const alias of ["default", "memory"]) {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
        method: "POST",
        headers: {
          authorization: "Bearer right",
          "content-type": "application/json",
        },
        body: JSON.stringify({ model: alias, stream: true }),
      });
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toContain("text/event-stream");
      const text = await r.text();
      if (alias === "default") expect(text).toBe(direct);
      expect(text).toContain("Nice to meet you.");
    }
    const forwarded = broker.seen.slice(1);
    expect(forwarded.map((r) => r.model)).toEqual(["default", "memory"]);
    expect(forwarded.every((r) => r.auth === `Bearer ${BROKER_TOKEN}`)).toBe(
      true,
    );
    const stats = proxy.snapshot();
    expect(stats.records.map((r) => r.alias)).toEqual(["default", "memory"]);
    expect(
      stats.records.every(
        (r) => r.result === "ok" && r.costSource === "estimated",
      ),
    ).toBe(true);
  } finally {
    proxy.close();
    broker.stop();
  }
});

test("the budget stops forwarding before a request that might not fit: the first is counted, the next is refused unforwarded and nothing overshoots", async () => {
  // Changed from "the request that reaches the cap is counted, the next one is refused": the second request is refused when what is left
  // ($0.008 of $0.068 after $0.06 settled) cannot cover even the floor of 1,024 output tokens ($0.0102 on the default model); with more left it is clamped, not refused.
  const broker = fakeBroker({ usage: true, cost: 0.06 });
  const halts: string[] = [];
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl: broker.url,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 0.068,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: (r) => halts.push(r),
  });
  try {
    const call = () =>
      fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
        method: "POST",
        headers: { authorization: "Bearer t" },
        body: JSON.stringify({ model: "default" }),
      });
    expect((await (await call()).text()).length).toBeGreaterThan(0);
    expect(halts).toEqual([]);
    const refused = await call();
    expect(refused.status).toBe(402);
    expect(JSON.stringify(await refused.json())).toContain("budget");
    expect(halts).toEqual(["budget"]);
    expect(broker.seen.length).toBe(1);
    const stats = proxy.snapshot();
    expect(stats.costUsd).toBeCloseTo(0.06, 10);
    expect(stats.refused).toBe(1);
  } finally {
    proxy.close();
    broker.stop();
  }
});

test("a provider cost above its reservation is still counted: the request that reaches the cap is settled, the next is refused, and the overshoot shows", async () => {
  const broker = fakeBroker({ usage: true, cost: 0.06 });
  const halts: string[] = [];
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl: broker.url,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 0.1,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: (r) => halts.push(r),
  });
  try {
    // max_tokens 100 reserves about $0.001, far below the $0.06 this fake provider reports, as a mispriced or misreported cost would.
    const call = () =>
      fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
        method: "POST",
        headers: { authorization: "Bearer t" },
        body: JSON.stringify({ model: "default", max_tokens: 100 }),
      });
    await (await call()).text();
    expect(halts).toEqual([]);
    await (await call()).text();
    expect(halts).toEqual(["budget"]);
    const refused = await call();
    expect(refused.status).toBe(402);
    expect(broker.seen.length).toBe(2);
    const stats = proxy.snapshot();
    expect(stats.costUsd).toBeCloseTo(0.12, 10);
    expect(stats.refused).toBe(1);
  } finally {
    proxy.close();
    broker.stop();
  }
});

test("a real fork whose request cannot fit the budget is refused before it reaches the model, and ends as stopped_at_budget at $0", async () => {
  const { result, broker } = await run(
    { usage: true, cost: 0.3 },
    { budgetUsd: 0.005 },
  );
  expect(result.outcome).toBe("stopped_at_budget");
  expect(broker.seen).toEqual([]);
  expect(result.totals.costUsd).toBe(0);
  expect(result.totals.overshootUsd).toBe(0);
  expect(result.totals.refused).toBeGreaterThan(0);
  await noSurvivors(result);
});

test("a real fork that hits the budget ends as stopped_at_budget with the overshoot recorded", async () => {
  // The reservation fits $0.5, the provider then reports $0.6: the overshoot is the safety net, not the normal case.
  const { result, broker } = await run(
    { usage: true, cost: 0.6 },
    { budgetUsd: 0.5 },
  );
  expect(result.outcome).toBe("stopped_at_budget");
  expect(result.totals.costUsd).toBeCloseTo(
    0.6 * result.requests.filter((r) => r.result === "ok").length,
    10,
  );
  expect(result.totals.overshootUsd).toBeCloseTo(
    result.totals.costUsd - 0.5,
    10,
  );
  expect(result.totals.overshootUsd).toBeGreaterThan(0);
  expect(result.totals.costSource).toBe("reported");
  expect(broker.seen.length).toBe(
    result.requests.filter((r) => r.result === "ok").length,
  );
  expect(result.prompts[0]!.status).not.toBe("completed");
  await noSurvivors(result);
});

test("a response without usage is unknown, never zero, and stops the test", async () => {
  const { result, broker } = await run({ usage: false });
  expect(result.outcome).toBe("stopped_unknown_usage");
  expect(result.totals.missingUsage).toBe(1);
  expect(result.totals.costComplete).toBe(false);
  expect(result.totals.costSource).toBe("none");
  expect(result.requests[0]!.result).toBe("unknown_usage");
  expect(result.requests[0]!.costUsd).toBeUndefined();
  expect(broker.seen.length).toBe(1); // nothing further was forwarded
  await noSurvivors(result);
});

test("a model without a price cannot be bounded, so the proxy refuses it and the broker is never called", async () => {
  // Changed from "unknown cost stops the test": an unpriced model used to be forwarded and costed as unknown afterwards; it now has no reservation, so it is not forwarded.
  const { result, broker } = await run(
    { usage: true, model: "some/unpriced-model" },
    { prices: {}, aliasModels: { default: "some/unpriced-model" } },
  );
  expect(result.outcome).toBe("failed");
  expect(broker.seen).toEqual([]);
  expect(result.totals.refused).toBeGreaterThan(0);
  expect(result.totals.costUsd).toBe(0);
});

test("a provider-reported cost is used instead of the token estimate", async () => {
  expect(
    costOf(
      { prompt_tokens: 1000, completion_tokens: 500, cost: 0.5 },
      "claude-sonnet-5-5",
    ),
  ).toEqual({ usd: 0.5, source: "reported" });
  const estimated = costOf(
    { prompt_tokens: 1000, completion_tokens: 500 },
    "anthropic/claude-sonnet-5.5",
  );
  expect(estimated?.source).toBe("estimated");
  expect(estimated?.usd).toBeCloseTo((1000 * 2 + 500 * 10) / 1e6, 12);
  expect(
    costOf({ prompt_tokens: 1000, completion_tokens: 500 }, "mystery-model"),
  ).toBeUndefined();
  expect(costOf({ completion_tokens: 5 }, "claude-sonnet-5-5")).toBeUndefined();
  expect(costOf(undefined, "claude-sonnet-5-5")).toBeUndefined();
  // Cached tokens use the cache-read price; Haiku's long-prompt tier applies above 100K prompt tokens.
  const cached = costOf(
    {
      prompt_tokens: 1000,
      completion_tokens: 0,
      prompt_tokens_details: { cached_tokens: 800 },
    },
    "claude-sonnet-5-5",
  );
  expect(cached?.usd).toBeCloseTo((200 * 2 + 800 * 0.1) / 1e6, 12);
  expect(
    costOf(
      { prompt_tokens: 200_000, completion_tokens: 1000 },
      "claude-haiku-5-5",
    )?.usd,
  ).toBeCloseTo((200_000 * 0.5 + 1000 * 2.5) / 1e6, 12);
  const { result } = await run({ usage: true, cost: 0.0123 });
  expect(result.totals.costSource).toBe("reported");
  expect(result.totals.costUsd).toBeCloseTo(
    0.0123 * result.totals.requests,
    12,
  );
  // The same tokens without a cost are an estimate, and a different number.
  const second = await run({ usage: true });
  expect(second.result.totals.costSource).toBe("estimated");
  expect(second.result.totals.costUsd).not.toBeCloseTo(
    0.0123 * second.result.totals.requests,
    6,
  );
});

test("the deadline kills the whole process group, grandchild included", async () => {
  const t0 = Date.now();
  const { result } = await run(
    { usage: true, hang: true },
    { deadlineMs: 1500 },
  );
  expect(result.outcome).toBe("stopped_at_deadline");
  expect(Date.now() - t0).toBeLessThan(20_000);
  expect(result.totals.missingUsage).toBeGreaterThan(0); // the request cut off by the kill is unknown
  expect(result.totals.costComplete).toBe(false);
  await noSurvivors(result);
});

test("an abort signal kills the whole process group", async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 2500);
  const { result } = await run(
    { usage: true, hang: true },
    { signal: controller.signal, deadlineMs: 60_000 },
  );
  expect(result.outcome).toBe("aborted");
  await noSurvivors(result);
  const already = new AbortController();
  already.abort();
  const second = await run({ usage: true }, { signal: already.signal });
  expect(second.result.outcome).toBe("aborted");
  expect(second.broker.seen).toEqual([]);
  if (second.result.child) expect(second.result.child.groupGone).toBe(true);
});

test("the empty runtime lists no tools, refuses calls, and checks the token", async () => {
  const runtime = startEmptyRuntime("tok");
  const post = <T>(body: T, token = "tok") =>
    fetch(`http://127.0.0.1:${runtime.port}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  try {
    const list = readWire(
      await (
        await post({ jsonrpc: "2.0", id: 7, method: "tools/list", params: {} })
      ).json(),
      z.looseObject({
        id: z.number(),
        result: z.looseObject({ tools: z.array(z.json()) }),
      }),
    );
    expect(list.id).toBe(7);
    expect(list.result.tools).toEqual([]);
    const call = readWire(
      await (
        await post({
          jsonrpc: "2.0",
          id: 8,
          method: "tools/call",
          params: { name: "linear_create_issue", arguments: {} },
        })
      ).json(),
      z.looseObject({
        result: z.looseObject({
          isError: z.boolean(),
          content: z.array(z.looseObject({ text: z.string() })),
        }),
      }),
    );
    expect(call.result.isError).toBe(true);
    expect(call.result.content[0]!.text).toContain("Refused");
    const info = readWire(
      await (
        await post({
          jsonrpc: "2.0",
          id: 9,
          method: "resources/read",
          params: { uri: "rt://info" },
        })
      ).json(),
      z.looseObject({
        result: z.looseObject({
          contents: z.array(z.looseObject({ text: z.string() })),
        }),
      }),
    );
    const parsed = JSON.parse(info.result.contents[0]!.text);
    expect(parsed.network.internet).toBe(false);
    expect(Object.keys(parsed.config.models).sort()).toEqual([
      "default",
      "memory",
    ]);
    expect(
      (await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "wrong"))
        .status,
    ).toBe(401);
    expect(runtime.log).toEqual({
      toolListCalls: 1,
      infoReads: 1,
      refusedToolCalls: ["linear_create_issue"],
      rejectedAuth: 1,
    });
  } finally {
    runtime.stop(true);
  }
});

test("a fork that crashes at startup gives an error with its stderr tail", async () => {
  const broker = fakeBroker({ usage: true });
  try {
    const result = await runForkTest({
      forkDir: crashDir,
      prompts: prompt,
      budgetUsd: 1,
      model: { completionsUrl: broker.url, bearer: BROKER_TOKEN },
    });
    expect(result.outcome).toBe("error");
    expect(result.error).toContain("exited with code 3");
    expect(result.childStderrTail).toContain("boom: Run through AEX");
    expect(result.prompts[0]!.status).toBe("not_run");
    expect(result.child?.groupGone).toBe(true);
    expect(broker.seen).toEqual([]);
  } finally {
    broker.stop();
  }
});

test("bad arguments are refused before anything starts", async () => {
  const model = { completionsUrl: "http://127.0.0.1:1/x", bearer: "b" };
  await expect(
    runForkTest({ forkDir, prompts: prompt, budgetUsd: Number.NaN, model }),
  ).rejects.toThrow("budgetUsd");
  await expect(
    runForkTest({ forkDir, prompts: [], budgetUsd: 1, model }),
  ).rejects.toThrow("prompt");
});

// ---- settle: a response is complete once its usage chunk and [DONE] were both seen ----
/** Upstream that streams content (and usage when asked) plus [DONE], then keeps the connection open without closing it. */
function holdOpenUpstream(options: {
  usage: boolean;
  done?: boolean;
  cost?: number;
}) {
  const enc = new TextEncoder();
  const sse = <T>(o: T) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const body = readWire(
        await req.json(),
        z.looseObject({ model: z.string().optional() }),
      );
      const base = {
        id: "c",
        object: "chat.completion.chunk",
        model: body.model,
      };
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              sse({
                ...base,
                choices: [
                  { index: 0, delta: { content: "hi" }, finish_reason: null },
                ],
              }),
            );
            c.enqueue(
              sse({
                ...base,
                choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              }),
            );
            if (options.usage)
              c.enqueue(
                sse({
                  ...base,
                  choices: [],
                  usage: (() => {
                    const message = {
                      prompt_tokens: 1000,
                      completion_tokens: 500,
                    };
                    if (options.cost !== undefined)
                      Object.assign(message, { cost: options.cost });
                    return message;
                  })(),
                }),
              );
            if (options.done !== false)
              c.enqueue(enc.encode("data: [DONE]\n\n"));
            // never closed: the upstream keeps the stream open
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1/chat/completions`,
    stop: () => server.stop(true),
  };
}
/** Read until `marker` is in the text, then cancel the body as an HTTP client that is done with the response would. */
async function readThenCancel(port: number, marker: string) {
  const r = await fetch(`http://127.0.0.1:${port}/chat/completions`, {
    method: "POST",
    headers: { authorization: "Bearer t" },
    body: JSON.stringify({ model: "default", stream: true }),
  });
  const reader = r.body!.getReader();
  let text = "";
  const dec = new TextDecoder();
  while (!text.includes(marker)) {
    const { done, value } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
  }
  await reader.cancel();
  await Bun.sleep(100);
  return text;
}

test("a response whose usage and [DONE] arrived is complete even if the client cancels while upstream stays open", async () => {
  const upstream = holdOpenUpstream({ usage: true, cost: 0.01 });
  const halts: string[] = [];
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl: upstream.url,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: (r) => halts.push(r),
  });
  try {
    await readThenCancel(proxy.port, "[DONE]");
    const stats = proxy.snapshot();
    expect(stats.records[0]!.result).toBe("ok");
    expect(stats.records[0]!.costUsd).toBeCloseTo(0.01, 12);
    expect(stats.missingUsage).toBe(0);
    expect(stats.unsettled).toBe(0);
    expect(stats.costUsd).toBeCloseTo(0.01, 12);
    expect(halts).toEqual([]);
  } finally {
    proxy.close();
    upstream.stop();
  }
});

test("a response cancelled before its usage chunk stays unknown", async () => {
  const upstream = holdOpenUpstream({ usage: false, done: false });
  const halts: string[] = [];
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl: upstream.url,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: (r) => halts.push(r),
  });
  try {
    await readThenCancel(proxy.port, "stop");
    const stats = proxy.snapshot();
    expect(stats.records[0]!.result).toBe("unsettled");
    expect(stats.records[0]!.costUsd).toBeUndefined();
    expect(stats.missingUsage).toBe(1);
    expect(halts).toEqual(["unknown_usage"]);
  } finally {
    proxy.close();
    upstream.stop();
  }
});

test("usage without [DONE] is not complete: a cancel then leaves the response unknown", async () => {
  const upstream = holdOpenUpstream({ usage: true, done: false, cost: 0.01 });
  const halts: string[] = [];
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl: upstream.url,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: (r) => halts.push(r),
  });
  try {
    await readThenCancel(proxy.port, "prompt_tokens");
    const stats = proxy.snapshot();
    expect(stats.records[0]!.result).toBe("unsettled");
    expect(stats.missingUsage).toBe(1);
    expect(halts).toEqual(["unknown_usage"]);
  } finally {
    proxy.close();
    upstream.stop();
  }
});

test("a runaway fork cannot grow Q's memory: events and pages past the budget are refused, within it they are kept", () => {
  const r = new Retention({ events: 3, eventBytes: 100, sceneBytes: 1000 });
  expect([
    r.keepEvent(10),
    r.keepEvent(10),
    r.keepEvent(10),
    r.keepEvent(10),
  ]).toEqual([true, true, true, false]);
  const bytes = new Retention({
    events: 100,
    eventBytes: 100,
    sceneBytes: 1000,
  });
  expect([
    bytes.keepEvent(60),
    bytes.keepEvent(60),
    bytes.keepEvent(40),
  ]).toEqual([true, false, true]);
  expect([r.keepScene(600), r.keepScene(600), r.keepScene(400)]).toEqual([
    true,
    false,
    true,
  ]);
});

test("a prompt's tool calls and errors are seen even after the retention cap is full", async () => {
  // Events are kept only up to 1, so everything after the opening turn is dropped from memory. The second prompt still has to be judged on what it did.
  const enc = new TextEncoder();
  let n = 0;
  const sse = <T>(o: T) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readWire(
        await req.json(),
        z.looseObject({
          model: z.string().optional(),
          tools: z.array(z.json()).optional(),
          messages: z.array(z.json()).optional(),
        }),
      );
      n++;
      const base = {
        id: "c",
        object: "chat.completion.chunk",
        model: body.model,
      };
      const lastMessage = body.messages?.at(-1);
      const lastRole = lastMessage
        ? readJsonRecord(lastMessage).role
        : undefined;
      const wantsTool =
        lastRole === "user" &&
        JSON.stringify(body.messages?.at(-1)).includes("use the tool");
      const delta = wantsTool
        ? {
            tool_calls: [
              {
                index: 0,
                id: "call_1",
                type: "function",
                function: {
                  name: "execute_code",
                  arguments: JSON.stringify({ code: "return 1" }),
                },
              },
            ],
          }
        : { content: "done" };
      const chunks = [
        { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
        {
          ...base,
          choices: [
            {
              index: 0,
              delta: {},
              finish_reason: wantsTool ? "tool_calls" : "stop",
            },
          ],
        },
        {
          ...base,
          choices: [],
          usage: { prompt_tokens: 100, completion_tokens: 10, cost: 0.001 },
        },
      ];
      return new Response(
        new ReadableStream({
          start(c) {
            for (const k of chunks) c.enqueue(sse(k));
            c.enqueue(enc.encode("data: [DONE]\n\n"));
            c.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  try {
    const { result } = await run(
      { usage: true },
      {
        prompts: [
          { text: "Say hi.", expect: "greeting" },
          { text: "Please use the tool now.", expect: "a tool call" },
        ],
        retain: {
          events: 1,
          eventBytes: 32 * 1024 * 1024,
          sceneBytes: 1_000_000,
        },
        model: {
          completionsUrl: `http://127.0.0.1:${server.port}/v1/chat/completions`,
          bearer: BROKER_TOKEN,
        },
      },
    );
    expect(result.eventsDropped).toBeGreaterThan(0);
    expect(result.events.length).toBe(1);
    expect(result.prompts[1]!.toolCalls.length).toBeGreaterThan(0);
  } finally {
    server.stop(true);
  }
});

test("a response body that fails while being read still settles the request", async () => {
  // Raw socket: promises 100 bytes, sends 7, then closes, so reading the body rejects.
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket) {
        socket.write(
          "HTTP/1.1 500 Internal Server Error\r\ncontent-type: text/plain\r\ncontent-length: 100\r\n\r\npartial",
        );
        setTimeout(() => socket.end(), 20);
      },
    },
  });
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl: `http://127.0.0.1:${server.port}/`,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: () => {},
  });
  try {
    await fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: "Bearer t",
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: "default" }),
    })
      .then((r) => r.text())
      .catch(() => {});
    await proxy.waitIdle(1000);
    const stats = proxy.snapshot();
    expect(stats.unsettled).toBe(0);
    expect(stats.records[0]!.result).toBe("upstream_error");
  } finally {
    proxy.close();
    server.stop(true);
  }
});

test("a request body over the limit is refused by the server before it is read into memory", async () => {
  const broker = fakeBroker({ usage: true });
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl: broker.url,
    upstreamBearer: BROKER_TOKEN,
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: () => {},
  });
  try {
    const big = new Uint8Array(17 * 1024 * 1024).fill(97);
    const r = await fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: "Bearer t",
        "content-type": "application/json",
      },
      body: big,
    }).catch(() => undefined);
    if (r) expect(r.status).toBe(413);
    expect(broker.seen).toEqual([]);
    // The handler's own check counts a refusal; the server-level limit never reaches the handler.
    expect(proxy.snapshot().refused).toBe(0);
  } finally {
    proxy.close();
    broker.stop();
  }
});
