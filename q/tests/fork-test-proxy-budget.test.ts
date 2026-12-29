import { expect, test } from "bun:test";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  ALIAS_MODELS,
  affordableOutputTokens,
  checkModelRequest,
  clampOutput,
  DEFAULT_MAX_OUTPUT_TOKENS,
  MIN_OUTPUT_TOKENS,
  MODEL_PRICES,
  type ModelProxyOptions,
  reservationUsd,
  startModelProxy,
} from "../src/fork-test.ts";
// The metering proxy's budget is enforced before a request is forwarded: a request reserves its worst-case cost, at most two
// run at once, and settled spend plus outstanding reservations never passes the budget. Real proxy, real local upstream.
import { isFunction } from "../src/runtime-value.ts";
import { readJsonRecord, readWire } from "./wire-fixture.ts";

const BROKER = "broker-secret";
/** An upstream that answers only when released, so a test decides which requests overlap. */
function gatedUpstream(
  cost:
    | number
    | undefined
    | ((body: {
        max_tokens?: number;
        max_completion_tokens?: number;
      }) => number),
  status = 200,
  /** The model the reply names; null names none. */
  model: string | null = "claude-sonnet-5-5",
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    prompt_tokens_details?: { cached_tokens: number };
  } = {
    prompt_tokens: 10,
    completion_tokens: 5,
  },
) {
  const seen: unknown[] = [];
  let open = 0;
  let peak = 0;
  let release: () => void = () => {};
  let gate = new Promise<void>((r) => (release = r));
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const got = readWire(
        await req.json(),
        z.looseObject({
          max_tokens: z.number().optional(),
          max_completion_tokens: z.number().optional(),
        }),
      );
      seen.push(got);
      open++;
      peak = Math.max(peak, open);
      await gate;
      open--;
      if (status !== 200) return new Response("boom", { status });
      const enc = new TextEncoder();
      const sse = <T>(o: T) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
      const base = {
        id: "c",
        object: "chat.completion.chunk",
        ...(model !== null && { model }),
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
                choices: [],
                usage: {
                  ...usage,
                  ...(cost !== undefined && {
                    cost: cost instanceof Function ? cost(got) : cost,
                  }),
                },
              }),
            );
            c.enqueue(enc.encode("data: [DONE]\n\n"));
            c.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1/chat/completions`,
    seen,
    peak: () => peak,
    open: () => open,
    /** Let everything waiting through, and everything later. */
    releaseAll: () => release(),
    /** Hold the next requests again. */
    hold: () => (gate = new Promise<void>((r) => (release = r))),
    stop: () => server.stop(true),
  };
}
/** The budget tests below were sized on Sonnet 5.5 prices ($2.50/M cache write, $10/M out), so they keep Sonnet as `default`. */
const SONNET_DEFAULT = { ...ALIAS_MODELS, default: "claude-sonnet-5-5" };
function proxyFor(upstreamUrl: string, over: Partial<ModelProxyOptions> = {}) {
  const halts: string[] = [];
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl,
    upstreamBearer: BROKER,
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: SONNET_DEFAULT,
    halt: (r) => halts.push(r),
    ...over,
  });
  const post = <T>(body: T) =>
    fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
      method: "POST",
      headers: { authorization: "Bearer t" },
      body: JSON.stringify(body),
    });
  return { proxy, halts, post };
}
const until = async (ok: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await Bun.sleep(10);
  expect(ok()).toBe(true);
};
/** A request that asks for 5000 output tokens ($0.05 at $10/M) on the default model, with a small body. */
const heavy = {
  model: "default",
  max_tokens: 5000,
  messages: [{ role: "user", content: "hello" }],
};

test("the reservation is input at the dearer of input and cache-write price plus the output limit at the output price", () => {
  const sonnet = MODEL_PRICES["claude-sonnet-5-5"]!;
  // 1000 characters are 500 input tokens at $2.50/M (the cache-write price, above $2 input), plus 100 output tokens at $10/M.
  expect(reservationUsd(sonnet, 1000, 100)).toBeCloseTo(
    (500 * 2.5 + 100 * 10) / 1e6,
    12,
  );
  const haiku = MODEL_PRICES["claude-haiku-5-5"]!;
  expect(reservationUsd(haiku, 1000, 100)).toBeCloseTo(
    (500 * 0.125 + 100 * 0.5) / 1e6,
    12,
  );
  // Above 100,000 estimated input tokens Haiku bills at its long-prompt rates, so the reservation does too.
  expect(reservationUsd(haiku, 300_000, 1000)).toBeCloseTo(
    (150_000 * 0.625 + 1000 * 2.5) / 1e6,
    12,
  );
  // An odd character count rounds the token estimate up.
  expect(reservationUsd(sonnet, 1001, 0)).toBeCloseTo((501 * 2.5) / 1e6, 12);
});

test("the output limit comes from max_tokens, then max_completion_tokens, then Q's real limit for the alias, then the documented default", () => {
  const ctx = { prices: MODEL_PRICES, aliasModels: SONNET_DEFAULT };
  const out = (body: JsonObject, limits?: ModelProxyOptions["modelLimits"]) =>
    readWire(
      checkModelRequest({ model: "default", ...body }, 0, {
        ...ctx,
        modelLimits: limits,
      }),
      z.looseObject({ reserveUsd: z.number() }),
    ).reserveUsd;
  expect(out({ max_tokens: 1000 })).toBeCloseTo(1000 * 10e-6, 12);
  expect(out({ max_completion_tokens: 2000 })).toBeCloseTo(2000 * 10e-6, 12);
  expect(out({ max_tokens: 1000, max_completion_tokens: 3000 })).toBeCloseTo(
    3000 * 10e-6,
    12,
  ); // the larger counts
  expect(
    out({}, { default: { contextWindow: 200_000, maxTokens: 64_000 } }),
  ).toBeCloseTo(64_000 * 10e-6, 12);
  expect(out({})).toBeCloseTo(8192 * 10e-6, 12);
  // Memory is Haiku: cheaper per token.
  expect(
    readWire(
      checkModelRequest({ model: "memory", max_tokens: 1000 }, 0, ctx),
      z.looseObject({ reserveUsd: z.number() }),
    ).reserveUsd,
  ).toBeCloseTo(1000 * 0.5e-6, 12);
  for (const bad of [0, -5, "9", NaN, null])
    expect(
      checkModelRequest({ model: "default", max_tokens: bad }, 0, ctx),
    ).toHaveProperty("refusal");
});

test("Q's default alias is Gemini 4 Neon: a request reserves at its prices, and a reply without a broker cost is estimated at them whether it names the model or not", async () => {
  const neon = MODEL_PRICES["gemini-4-neon"]!;
  expect(neon).toEqual({
    input: 3,
    output: 15,
    cacheRead: 0.15,
    cacheWrite: 3,
  });
  expect(ALIAS_MODELS.default).toBe("gemini-4-neon");
  const reserved = checkModelRequest(
    { model: "default", max_tokens: 1000 },
    0,
    {
      prices: MODEL_PRICES,
      aliasModels: ALIAS_MODELS,
    },
  );
  expect(
    readWire(reserved, z.looseObject({ reserveUsd: z.number() })).reserveUsd,
  ).toBeCloseTo(1000 * 15e-6, 12);
  // 1000 prompt tokens, 800 of them cached, and 500 out: 200 x $3 + 800 x $0.15 + 500 x $15, per million.
  const usage = {
    prompt_tokens: 1000,
    completion_tokens: 500,
    prompt_tokens_details: { cached_tokens: 800 },
  };
  const expected = (200 * 3 + 800 * 0.15 + 500 * 15) / 1e6;
  for (const model of ["google/gemini-4-neon", "gemini-4-neon", null]) {
    const up = gatedUpstream(undefined, 200, model, usage);
    up.releaseAll();
    const { proxy, post } = proxyFor(up.url, { aliasModels: ALIAS_MODELS });
    try {
      const r = await post({
        model: "default",
        max_tokens: 1000,
        messages: [],
      });
      expect(r.status).toBe(200);
      await r.text();
      await until(() => proxy.snapshot().records[0]?.result === "ok");
      const [record] = proxy.snapshot().records;
      expect(record!.costSource).toBe("estimated");
      expect(record!.costUsd).toBeCloseTo(expected, 12);
    } finally {
      proxy.close();
      up.stop();
    }
  }
});

test("only the pinned aliases and priced models are allowed, and a model must be named", async () => {
  const up = gatedUpstream(0.001);
  up.releaseAll();
  const { proxy, post } = proxyFor(up.url);
  try {
    for (const model of ["gpt-4o", "some/unpriced-model", "", undefined, 7]) {
      const r = await post({ model, messages: [] });
      expect(r.status).toBe(400);
      expect(JSON.stringify(await r.json())).toContain("fork_test_request");
    }
    expect(up.seen).toEqual([]);
    for (const model of [
      "default",
      "memory",
      "claude-sonnet-5-5",
      "anthropic/claude-sonnet-5.5",
      "google/gemini-4-neon",
    ])
      expect((await post({ model, max_tokens: 10, messages: [] })).status).toBe(
        200,
      );
    expect(up.seen.length).toBe(5);
    expect((await post("not an object")).status).toBe(400);
    const bad = await fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
      method: "POST",
      headers: { authorization: "Bearer t" },
      body: "{nope",
    });
    expect(bad.status).toBe(400);
    expect(up.seen.length).toBe(5);
  } finally {
    proxy.close();
    up.stop();
  }
});

test("n above 1 is refused, n of 1 is allowed", async () => {
  const up = gatedUpstream(0.001);
  up.releaseAll();
  const { proxy, post } = proxyFor(up.url);
  try {
    for (const n of [2, 5, 0, "2", 1.5])
      expect((await post({ ...heavy, max_tokens: 10, n })).status).toBe(400);
    expect(up.seen).toEqual([]);
    expect((await post({ ...heavy, max_tokens: 10, n: 1 })).status).toBe(200);
    expect(up.seen.length).toBe(1);
  } finally {
    proxy.close();
    up.stop();
  }
});

test("parallel requests cannot pass the budget: each waits for room, and one that cannot fit once the others settle is refused as over budget", async () => {
  // $0.02 holds one floor reservation (1024 output tokens, about $0.0104), not two; the first really costs $0.01.
  const up = gatedUpstream(0.01);
  const { proxy, halts, post } = proxyFor(up.url, { budgetUsd: 0.02 });
  try {
    const all = [post(heavy), post(heavy), post(heavy)];
    await until(() => up.seen.length === 1);
    await Bun.sleep(150);
    expect(up.seen.length).toBe(1); // the others hold back: their reservations do not fit beside the first
    expect(up.peak()).toBe(1);
    up.releaseAll();
    const answers = await Promise.all(all);
    await Promise.all(answers.map((r) => r.text()));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 402, 402]); // $0.01 is left, under the floor reservation
    expect(up.seen.length).toBe(1);
    const stats = proxy.snapshot();
    expect(stats.costUsd).toBeCloseTo(0.01, 10);
    expect(stats.costUsd).toBeLessThanOrEqual(0.02);
    expect(stats.refused).toBe(2);
    expect(halts).toContain("budget");
    expect(stats.records[0]!.reservedUsd).toBeGreaterThan(0.0102);
    expect(stats.records[0]!.reservedUsd).toBeLessThanOrEqual(0.02);
  } finally {
    proxy.close();
    up.stop();
  }
});

test("requests that fit beside each other run together, and a reservation is released when its request settles", async () => {
  const up = gatedUpstream(0.001);
  const { proxy, post } = proxyFor(up.url, { budgetUsd: 0.11 }); // two full $0.05 reservations fit together; the third finds under the floor left and waits
  try {
    const all = [post(heavy), post(heavy), post(heavy)];
    await until(() => up.seen.length === 2);
    await Bun.sleep(150);
    expect(up.seen.length).toBe(2);
    up.releaseAll();
    const answers = await Promise.all(all);
    await Promise.all(answers.map((r) => r.text()));
    expect(answers.every((r) => r.status === 200)).toBe(true); // the third got in after one settled and freed its reservation
    expect(up.seen.length).toBe(3);
    expect(proxy.snapshot().costUsd).toBeCloseTo(0.003, 10);
  } finally {
    proxy.close();
    up.stop();
  }
});

/** About 30,000 characters of input and no output limit: on the default model that reserved $0.119 before the clamp (15,000 input tokens at $2.50/M plus 8,192 output tokens at $10/M). */
const sonnetSized = {
  model: "default",
  messages: [{ role: "user", content: "x".repeat(30_000) }],
};

test("a Sonnet-size request alone keeps its whole output limit; a second beside it is clamped to what is left and runs together", async () => {
  const up = gatedUpstream(0.01);
  const { proxy, halts, post } = proxyFor(up.url, { budgetUsd: 0.2 });
  try {
    const chars = JSON.stringify(sonnetSized).length;
    const sonnet = MODEL_PRICES["claude-sonnet-5-5"]!;
    expect(reservationUsd(sonnet, chars, 8192)).toBeGreaterThan(0.1); // more than half the budget: an even share would have cut it
    const first = post(sonnetSized);
    await until(() => up.seen.length === 1);
    // Alone, nothing competes for the budget: the request is not cut short (a fork's long answer or tool call would fail, not the budget).
    expect(
      readWire(up.seen[0], z.looseObject({ max_tokens: z.number().optional() }))
        .max_tokens,
    ).toBe(DEFAULT_MAX_OUTPUT_TOKENS);
    const firstReserve = reservationUsd(
      sonnet,
      chars,
      DEFAULT_MAX_OUTPUT_TOKENS,
    );
    const second = post(sonnetSized);
    await until(() => up.seen.length === 2);
    expect(up.peak()).toBe(2);
    const expected = affordableOutputTokens(
      sonnet,
      chars,
      Math.min(0.2 - firstReserve, 0.1),
    );
    expect(expected).toBeGreaterThan(MIN_OUTPUT_TOKENS);
    expect(expected).toBeLessThan(DEFAULT_MAX_OUTPUT_TOKENS);
    const body = readJsonRecord(up.seen[1]);
    expect(body.max_tokens).toBe(expected);
    expect(body.model).toBe("default");
    expect(body.messages).toEqual(sonnetSized.messages);
    up.releaseAll();
    const answers = await Promise.all([first, second]);
    await Promise.all(answers.map((r) => r.text()));
    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    const stats = proxy.snapshot();
    expect(stats.records.map((r) => r.clampedMaxTokens)).toEqual([
      DEFAULT_MAX_OUTPUT_TOKENS,
      expected,
    ]);
    const reserved = stats.records.map((r) => r.reservedUsd!);
    expect(reserved[0]! + reserved[1]!).toBeLessThanOrEqual(0.2);
    expect(stats.costUsd).toBeCloseTo(0.02, 10);
    expect(halts).toEqual([]);
  } finally {
    proxy.close();
    up.stop();
  }
});

test("the clamp lowers the field the request used, adds max_tokens when it named none, and leaves a request that fits unchanged", async () => {
  const up = gatedUpstream(0.001);
  up.releaseAll();
  const { proxy, post } = proxyFor(up.url, { budgetUsd: 0.05 });
  try {
    const small = {
      model: "default",
      max_tokens: 100,
      temperature: 0.5,
      messages: [{ role: "user", content: "hi" }],
    };
    expect((await post(small)).status).toBe(200);
    expect(up.seen[0]).toEqual(small); // fits: forwarded as sent
    expect(
      (
        await post({
          ...small,
          max_tokens: undefined,
          max_completion_tokens: 60_000,
        })
      ).status,
    ).toBe(200);
    const lowered = readWire(
      up.seen[1],
      z.looseObject({
        max_tokens: z.number().optional(),
        max_completion_tokens: z.number().optional(),
      }),
    );
    expect(lowered.max_tokens).toBeUndefined();
    expect(lowered.max_completion_tokens).toBeLessThan(5000); // $0.025 (half of $0.05) at $10/M
    expect(lowered.max_completion_tokens).toBeGreaterThan(MIN_OUTPUT_TOKENS);
    expect((await post({ ...small, max_tokens: undefined })).status).toBe(200); // names no limit at all
    const added = readWire(
      up.seen[2],
      z.looseObject({
        max_tokens: z.number().optional(),
        max_completion_tokens: z.number().optional(),
      }),
    );
    expect(added.max_tokens).toBeGreaterThan(MIN_OUTPUT_TOKENS);
    expect(added.max_tokens).toBeLessThanOrEqual(8192);
    expect(added.max_completion_tokens).toBeUndefined();
    const records = proxy.snapshot().records;
    expect(records[0]!.clampedMaxTokens).toBeUndefined();
    expect(records[1]!.clampedMaxTokens).toBe(lowered.max_completion_tokens);
    expect(records[2]!.clampedMaxTokens).toBe(added.max_tokens);
  } finally {
    proxy.close();
    up.stop();
  }
});

test("clampOutput: an even share of the budget, the floor, and a request's own smaller limit", () => {
  const sonnet = MODEL_PRICES["claude-sonnet-5-5"]!;
  // Share of $0.1 at $10/M with no input: 10,000 tokens, so a 64,000-token ask is cut to it and a 500-token ask is not.
  expect(clampOutput(sonnet, 0, 64_000, 1, 0.2, 2)).toEqual({
    tokens: 10_000,
    fits: true,
  });
  expect(clampOutput(sonnet, 0, 500, 1, 0.2, 2)).toEqual({
    tokens: 500,
    fits: true,
  });
  // Less than the floor left: refused, whatever was asked, except a request that asked for less than the floor itself.
  expect(clampOutput(sonnet, 0, 8192, 0.005, 0.2, 2).fits).toBe(false);
  expect(clampOutput(sonnet, 0, 100, 0.005, 0.2, 2)).toEqual({
    tokens: 100,
    fits: true,
  });
  // A large input never lets the reservation pass what is left.
  const chars = 60_000;
  const left = 0.05;
  const { tokens } = clampOutput(sonnet, chars, 8192, left, 0.2, 2);
  expect(reservationUsd(sonnet, chars, tokens)).toBeLessThanOrEqual(left);
  expect(reservationUsd(sonnet, chars, tokens + 1)).toBeGreaterThan(
    Math.min(left, 0.1),
  );
});

test("a request below the floor is refused before it is forwarded, and halts the test", async () => {
  const up = gatedUpstream(0.001);
  up.releaseAll();
  const { proxy, halts, post } = proxyFor(up.url, { budgetUsd: 0.005 }); // under 1024 output tokens at $10/M
  try {
    const r = await post(heavy);
    expect(r.status).toBe(402);
    expect(JSON.stringify(await r.json())).toContain("fork_test_budget");
    expect(up.seen).toEqual([]);
    expect(halts).toEqual(["budget"]);
    expect(proxy.snapshot().costUsd).toBe(0);
    expect((await post({ ...heavy, max_tokens: 100 })).status).toBe(200); // a request that asks for less than the floor is not refused for it
  } finally {
    proxy.close();
    up.stop();
  }
});

test("settled cost never passes the budget even when every request spends all its forwarded limit", async () => {
  const budget = 0.06;
  const up = gatedUpstream((body) => (body.max_tokens ?? 0) * 10e-6); // the worst case: each response uses its whole output limit
  up.releaseAll();
  const { proxy, post } = proxyFor(up.url, { budgetUsd: budget });
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await post({
        model: "default",
        messages: [{ role: "user", content: "x".repeat(2000) }],
      });
      await r.text();
      statuses.push(r.status);
    }
    expect(statuses[0]).toBe(200);
    expect(statuses).toContain(402);
    expect(proxy.snapshot().costUsd).toBeLessThanOrEqual(budget);
  } finally {
    proxy.close();
    up.stop();
  }
});

test("at most two requests are in flight; the third waits for a slot, a request beyond the queue is refused with 429", async () => {
  const up = gatedUpstream(0.0001);
  const { proxy, post } = proxyFor(up.url, { budgetUsd: 100, maxQueued: 1 });
  const small = { model: "default", max_tokens: 10, messages: [] };
  try {
    const all = [post(small), post(small), post(small)];
    await until(() => up.seen.length === 2);
    await Bun.sleep(150);
    expect(up.seen.length).toBe(2);
    expect(up.open()).toBe(2);
    const rejected = await post(small); // the queue (one place) is taken by the third
    expect(rejected.status).toBe(429);
    expect(JSON.stringify(await rejected.json())).toContain("fork_test_busy");
    expect(proxy.snapshot().queueRefused).toBe(1); // counted apart from other refusals, so the panel can say "Queue full"
    expect(proxy.snapshot().refused).toBe(1);
    up.releaseAll();
    const answers = await Promise.all(all);
    await Promise.all(answers.map((r) => r.text()));
    expect(answers.every((r) => r.status === 200)).toBe(true);
    expect(up.peak()).toBe(2);
    expect(up.seen.length).toBe(3);
  } finally {
    proxy.close();
    up.stop();
  }
});

test("a failed upstream call settles the request and frees its reservation", async () => {
  const up = gatedUpstream(0.001, 500);
  const { proxy, post } = proxyFor(up.url, { budgetUsd: 0.12 });
  try {
    up.releaseAll();
    for (let i = 0; i < 5; i++) expect((await post(heavy)).status).toBe(500); // five reservations of $0.05 would not fit $0.12 if they leaked
    const stats = proxy.snapshot();
    expect(stats.upstreamErrors).toBe(5);
    expect(stats.unsettled).toBe(0);
    expect(stats.costUsd).toBe(0);
  } finally {
    proxy.close();
    up.stop();
  }
});

test("closing the proxy releases requests that were waiting", async () => {
  const up = gatedUpstream(0.001);
  const { proxy, post } = proxyFor(up.url, { budgetUsd: 0.015 }); // one floor reservation fits, a second must wait
  try {
    const first = post(heavy).catch(() => undefined);
    await until(() => up.seen.length === 1);
    const waiting = post(heavy);
    await Bun.sleep(100);
    proxy.close();
    // The server drops open connections on close, so the waiter ends with a 503 or a reset; what matters is that it ends and was never forwarded.
    const outcome = await Promise.race([
      waiting.then(
        (r) => r.status,
        () => "reset",
      ),
      Bun.sleep(3000).then(() => "hung"),
    ]);
    expect([503, "reset"]).toContain(outcome);
    expect(up.seen.length).toBe(1);
    await first;
  } finally {
    up.stop();
  }
});
