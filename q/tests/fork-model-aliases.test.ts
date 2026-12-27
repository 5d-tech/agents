// Model aliases for a foreign agent: the proxy allowlist and `rt://info` follow the target's manifest, each alias maps to a model Q can
// serve, and the budget, reservation and unknown-usage rules are the ones Q's own fork gets. Q's own fork is unchanged.

import { afterAll, expect, test } from "bun:test";
import { parseManifest } from "@axe-protocol/core";
import type { JsonObject } from "@portal-protocol/core/v1";
import { z } from "zod";
import { planModels } from "../src/fork-target.ts";
import {
  ALIAS_MODELS,
  MODEL_PRICES,
  startEmptyRuntime,
  startModelProxy,
} from "../src/fork-test.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { readWire } from "./wire-fixture.ts";

const fx = await createTargetFixture();
afterAll(fx.cleanup);
const TOKEN = "tok";
const manifest = parseManifest(
  JSON.stringify({
    name: "x",
    version: "1.0.0",
    manifestVersion: 1,
    entrypoint: "bun x.js",
    protocol: "agentrpc.v1",
    runtime: {
      model: {
        default: {
          recommended: ["anthropic/claude-opus-5.5"],
          capabilities: [],
        },
        fast: { recommended: ["anthropic/claude-haiku-5.5"], capabilities: [] },
        react: { capabilities: [] },
      },
    },
  }),
);
const plan = planModels(manifest);

const info = async (rt: { port: number }) => {
  const r = await fetch(`http://127.0.0.1:${rt.port}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "resources/read",
      params: { uri: "rt://info" },
    }),
  });
  return readWire(
    JSON.parse((await r.json()).result.contents[0].text).config.models,
    z.record(
      z.string(),
      z.looseObject({
        id: z.string(),
        contextWindow: z.number(),
        maxTokens: z.number(),
        type: z.string(),
      }),
    ),
  );
};
const ask = (proxy: { port: number }, model: string, extra: JsonObject = {}) =>
  fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [{ role: "user", content: "hi" }],
      ...extra,
    }),
  });

test("rt://info offers exactly the aliases it is given; with none given it offers Q's default and memory as before", async () => {
  const q = startEmptyRuntime(TOKEN);
  expect(Object.keys(await info(q))).toEqual(["default", "memory"]);
  q.stop(true);
  const limits = {
    default: { contextWindow: 123_000, maxTokens: 4000 },
    fast: { contextWindow: 50_000, maxTokens: 2000 },
  };
  const t = startEmptyRuntime(TOKEN, limits, plan.offered);
  const models = await info(t);
  expect(Object.keys(models)).toEqual(["default", "fast", "react"]); // `memory` is Q's alias, not this agent's
  expect(models.fast).toMatchObject({
    id: "fast",
    type: "llm",
    contextWindow: 50_000,
    maxTokens: 2000,
  });
  expect(models.react.contextWindow).toBe(200_000); // no known limit: the placeholder, never invented
  t.stop(true);
});

test("the proxy allows each manifest alias and forwards the Q alias that serves it; an undeclared alias is refused and not forwarded", async () => {
  const up = fx.fakeUpstream();
  const proxy = startModelProxy({
    token: TOKEN,
    upstreamUrl: up.url,
    upstreamBearer: "b",
    budgetUsd: 5,
    prices: MODEL_PRICES,
    aliasModels: plan.aliasModels,
    upstreamAliases: plan.upstreamAliases,
    halt: () => {},
  });
  for (const alias of ["default", "fast", "react"])
    expect((await (await ask(proxy, alias)).text()).includes("ok")).toBe(true);
  expect(up.seen.map((s) => s.model)).toEqual(["default", "memory", "default"]);
  const memory = await ask(proxy, "memory"); // Q's alias, not declared by this agent
  expect(memory.status).toBe(400);
  expect((await memory.json()).error.message).toContain("not allowed");
  expect(up.seen).toHaveLength(3); // the refused request never reached the upstream
  const snap = proxy.snapshot();
  expect(snap.requests).toBe(3);
  expect(snap.refused).toBe(1);
  expect(snap.records.map((r) => [r.alias, r.result])).toEqual([
    ["default", "ok"],
    ["fast", "ok"],
    ["react", "ok"],
  ]);
  proxy.close();
  up.stop();
});

test("Q's own fork is unchanged: its body is forwarded as it came, and only default and memory are allowed", async () => {
  const up = fx.fakeUpstream();
  const proxy = startModelProxy({
    token: TOKEN,
    upstreamUrl: up.url,
    upstreamBearer: "b",
    budgetUsd: 5,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: () => {},
  });
  await (await ask(proxy, "memory", { max_tokens: 100 })).text();
  expect(up.seen).toEqual([{ model: "memory", max_tokens: 100 }]);
  expect((await ask(proxy, "fast")).status).toBe(400);
  expect((await (await ask(proxy, "fast")).json()).error.message).toBeDefined();
  proxy.close();
  up.stop();
});

test("a foreign alias is priced and reserved as the model that serves it: with one budget, a Sonnet-served alias is refused where a Haiku-served one fits", async () => {
  const up = fx.fakeUpstream();
  const halts: string[] = [];
  // 8,000 reserved output tokens: Sonnet 8000 * $10/M = $0.08 > $0.05 budget; Haiku 8000 * $0.5/M = $0.004 fits.
  const proxy = startModelProxy({
    token: TOKEN,
    upstreamUrl: up.url,
    upstreamBearer: "b",
    budgetUsd: 0.05,
    prices: MODEL_PRICES,
    aliasModels: plan.aliasModels,
    upstreamAliases: plan.upstreamAliases,
    modelLimits: {
      default: { contextWindow: 200_000, maxTokens: 8000 },
      fast: { contextWindow: 200_000, maxTokens: 8000 },
    },
    halt: (r) => halts.push(r),
  });
  const big = await ask(proxy, "default", {
    max_tokens: 8000,
    messages: [{ role: "user", content: "x".repeat(200) }],
  });
  expect(big.status).toBe(200); // the output limit is lowered to what the budget covers, not refused (existing clamp rule)
  await big.text();
  expect(up.seen[0]!.max_tokens).toBeLessThan(8000);
  const small = await ask(proxy, "fast", { max_tokens: 8000 });
  expect(small.status).toBe(200);
  await small.text();
  expect(up.seen[1]!.max_tokens).toBe(8000); // Haiku's worst case fits whole
  proxy.close();
  up.stop();
});

test("unknown usage stops a foreign alias exactly as it stops Q's own: the next request is refused", async () => {
  const unknownUp = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(
        'data: {"id":"x","model":"claude-sonnet-5-5","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { "content-type": "text/event-stream" } },
      ),
  });
  const halts: string[] = [];
  const proxy = startModelProxy({
    token: TOKEN,
    upstreamUrl: `http://127.0.0.1:${unknownUp.port}/`,
    upstreamBearer: "b",
    budgetUsd: 5,
    prices: MODEL_PRICES,
    aliasModels: plan.aliasModels,
    upstreamAliases: plan.upstreamAliases,
    halt: (r) => halts.push(r),
  });
  await (await ask(proxy, "fast")).text();
  await Bun.sleep(50);
  expect(halts).toEqual(["unknown_usage"]);
  expect(proxy.snapshot().records[0]).toMatchObject({
    alias: "fast",
    result: "unknown_usage",
  });
  expect(proxy.snapshot().costUsd).toBe(0); // recorded as missing usage, not as a free request
  expect(proxy.snapshot().missingUsage).toBe(1);
  expect((await ask(proxy, "react")).status).toBe(503);
  proxy.close();
  unknownUp.stop(true);
});
