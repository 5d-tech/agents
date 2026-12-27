// A live drive's second session failed its first window message in 161 ms with "the model service refused my credentials" and worked on a retry.
// The upstream's 401/403 generated nothing and cost nothing, so the proxy sends the request once more before the refusal reaches the fork.
// The root cause (inferred, not proven): the model service did not yet accept the credential for the new session's first request.
import { afterAll, expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  ALIAS_MODELS,
  MODEL_PRICES,
  startModelProxy,
} from "../src/fork-test.ts";

/** An upstream that answers the first `refusals` requests with `status`, then streams one priced answer. Counts the bearers it saw. */
function upstream(refusals: number, status = 401) {
  const bearers: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      await req.text();
      bearers.push(req.headers.get("authorization") ?? "");
      if (bearers.length <= refusals)
        return new Response("refused", { status });
      const enc = new TextEncoder();
      const sse = <T>(o: T) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
      const base = {
        id: "c",
        object: "chat.completion.chunk",
        model: "claude-sonnet-5-5",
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
                usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.01 },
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
  afterAll(() => void server.stop(true));
  return {
    url: `http://127.0.0.1:${server.port}/v1/chat/completions`,
    bearers,
  };
}
const run = (up: ReturnType<typeof upstream>) => {
  const proxy = startModelProxy({
    token: "t",
    upstreamUrl: up.url,
    upstreamBearer: "broker-secret",
    budgetUsd: 1,
    prices: MODEL_PRICES,
    aliasModels: ALIAS_MODELS,
    halt: () => {},
    authRetryMs: 20,
  });
  const post = () =>
    fetch(`http://127.0.0.1:${proxy.port}/chat/completions`, {
      method: "POST",
      headers: { authorization: "Bearer t" },
      body: JSON.stringify({
        model: "default",
        max_tokens: 100,
        messages: [{ role: "user", content: "hello" }],
      }),
    });
  return { proxy, post };
};

test("a first upstream 401 is retried once with the same credential and the fork gets the answer, with the retry counted and the cost priced once", async () => {
  const up = upstream(1);
  const { proxy, post } = run(up);
  const r = await post();
  expect(r.status).toBe(200);
  expect(await r.text()).toContain("hi");
  expect(up.bearers).toEqual(["Bearer broker-secret", "Bearer broker-secret"]);
  await proxy.waitIdle(2000);
  const stats = proxy.close();
  expect(stats).toMatchObject({
    requests: 1,
    authRetries: 1,
    missingUsage: 0,
    unsettled: 0,
  });
  expect(stats.costUsd).toBeCloseTo(0.01, 6);
});

test("a refusal that repeats passes through after exactly one retry, and other upstream faults are not retried", async () => {
  const twice = upstream(5);
  const a = run(twice);
  expect((await a.post()).status).toBe(401);
  expect(twice.bearers).toHaveLength(2);
  expect(a.proxy.close()).toMatchObject({
    authRetries: 1,
    upstreamErrors: 1,
    costUsd: 0,
  });

  const limited = upstream(5, 429);
  const b = run(limited);
  expect((await b.post()).status).toBe(429);
  expect(limited.bearers).toHaveLength(1);
  expect(b.proxy.close().authRetries).toBe(0);
});
