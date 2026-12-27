// Q's own model call: one resend when the service refuses the credentials before accepting anything (found twice in app drives: 70-98 ms, no tokens, an identical resend worked).
// Never a second retry, never after a success response, never after an abort, and a retried call is still one request in the usage record.
import { expect, test } from "bun:test";
import {
  CREDENTIALS_REFUSED,
  retryOnRefusedCredentials,
} from "../src/model-auth-retry.ts";
import { ModelUsage } from "../src/usage.ts";
import {
  type ModelAccess,
  postChatCompletionStream,
} from "../vendor/axe-kit/model.ts";

const access: ModelAccess = {
  completionsUrl: "http://model.test/v1/chat/completions",
  bearer: "t",
  model: "m",
  via: "direct",
  aliases: {},
};
const ok = () =>
  Response.json({
    choices: [
      { finish_reason: "stop", message: { role: "assistant", content: "hi" } },
    ],
    usage: { prompt_tokens: 7, completion_tokens: 2 },
  });
const scripted = (...statuses: (number | "ok" | "throw")[]) => {
  const calls: number[] = [];
  const fetcher = async () => {
    const s = statuses[Math.min(calls.length, statuses.length - 1)]!;
    calls.push(1);
    if (s === "throw")
      throw Object.assign(new Error("connection reset"), {
        code: "ECONNRESET",
      });
    return s === "ok" ? ok() : new Response("no", { status: s });
  };
  return { calls, fetcher };
};
const send = (signal: AbortSignal) => (fetcher: any) =>
  postChatCompletionStream(
    access,
    { messages: [] },
    { signal, timeoutMs: 5000, fetcher },
  );

test("a refused-credentials fault before any output is resent once, and the resend's answer is used", async () => {
  const s = scripted(401, "ok");
  let retried = 0;
  const out = await retryOnRefusedCredentials(
    send(new AbortController().signal),
    { fetcher: s.fetcher, delayMs: 1, onRetry: () => retried++ },
  );
  expect(JSON.parse(out).choices[0].message.content).toBe("hi");
  expect(s.calls.length).toBe(2);
  expect(retried).toBe(1);
  const f403 = scripted(403, "ok");
  await retryOnRefusedCredentials(send(new AbortController().signal), {
    fetcher: f403.fetcher,
    delayMs: 1,
  });
  expect(f403.calls.length).toBe(2);
});

test("exactly one retry: a second refusal reaches the caller", async () => {
  const s = scripted(401, 401, "ok");
  await expect(
    retryOnRefusedCredentials(send(new AbortController().signal), {
      fetcher: s.fetcher,
      delayMs: 1,
    }),
  ).rejects.toThrow(CREDENTIALS_REFUSED);
  expect(s.calls.length).toBe(2);
});

test("other faults are never retried: rate limit, credit, a server error, a dropped connection", async () => {
  for (const status of [429, 402, 500, "throw"] as const) {
    const s = scripted(status, "ok");
    await expect(
      retryOnRefusedCredentials(send(new AbortController().signal), {
        fetcher: s.fetcher,
        delayMs: 1,
      }),
    ).rejects.toThrow();
    expect(s.calls.length).toBe(1);
  }
});

test("never after the service accepted a request (it may have been billed), and never after an abort", async () => {
  const accepted = scripted("ok");
  let sends = 0;
  await expect(
    retryOnRefusedCredentials(
      async (fetcher) => {
        sends++;
        await fetcher("http://x", {}); // a success response came back ...
        throw new Error(CREDENTIALS_REFUSED); // ... and a later request of the same call was refused
      },
      { fetcher: accepted.fetcher, delayMs: 1 },
    ),
  ).rejects.toThrow(CREDENTIALS_REFUSED);
  expect(sends).toBe(1);
  const ac = new AbortController();
  const s = scripted(401, "ok");
  const run = retryOnRefusedCredentials(send(ac.signal), {
    signal: ac.signal,
    fetcher: s.fetcher,
    delayMs: 200,
  });
  setTimeout(() => ac.abort(), 20);
  await expect(run).rejects.toThrow();
  expect(s.calls.length).toBe(1);
  const gone = new AbortController();
  let aborted = 0;
  await expect(
    retryOnRefusedCredentials(
      async () => {
        aborted++;
        gone.abort();
        throw new Error(CREDENTIALS_REFUSED);
      },
      { signal: gone.signal, delayMs: 1 },
    ),
  ).rejects.toThrow(CREDENTIALS_REFUSED);
  expect(aborted).toBe(1); // refused and aborted together: nobody is waiting for a resend
  const already = new AbortController();
  already.abort();
  const t = scripted(401, "ok");
  await expect(
    retryOnRefusedCredentials(send(already.signal), {
      signal: already.signal,
      fetcher: t.fetcher,
      delayMs: 1,
    }),
  ).rejects.toThrow();
  expect(t.calls.length).toBeLessThanOrEqual(1);
});

test("a retried call is one request in Q's usage, with the resend's tokens", async () => {
  const usage = new ModelUsage(() => {});
  const s = scripted(401, "ok");
  const out = await usage.request(() =>
    retryOnRefusedCredentials(send(new AbortController().signal), {
      fetcher: s.fetcher,
      delayMs: 1,
    }),
  );
  expect(out.choices[0].message.content).toBe("hi");
  expect(usage.count).toBe(1);
  expect(usage.total()).toEqual({ inputTokens: 7, outputTokens: 2 });
});

test("both of Q's own model calls (the turn's and the memory summary's) go through the retry", async () => {
  const src = await Bun.file(
    new URL("../src/harness.ts", import.meta.url),
  ).text();
  expect(src).toMatch(
    /return\s+retryOnRefusedCredentials\(\s*\(?fetcher\)?\s*=>\s*postChatCompletionStream\(\s*access\s*,\s*wire\s*,\s*\{\s*\.\.\.options\s*,\s*fetcher\s*,?\s*\}\s*,?\s*\)/,
  );
  expect(src).toMatch(
    /await\s+retryOnRefusedCredentials\(\s*\(?fetcher\)?\s*=>\s*postChatCompletionStream\(\s*deps\.memoryModel\s*\?\?\s*deps\.model\s*,\s*body\s*,\s*\{[^}]*\bfetcher\s*,/,
  );
});
