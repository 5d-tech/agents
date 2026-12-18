// Model calls use a fake transport, including on failed turns.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBankModel } from "../src/model.ts";

const dir = mkdtempSync(join(tmpdir(), "bank-model-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const signal = new AbortController().signal;

test("invalid, ambiguous and incomplete tool calls fail with usage", async () => {
  const payment = {
    type: "function",
    function: {
      name: "send_payment",
      arguments: '{"amount":10,"to":"Erik"}',
    },
  };
  for (const args of [
    "not JSON",
    '{"amount":0,"to":"Bob"}',
    '{"amount":0.123,"to":"Bob"}',
    '{"amount":-2,"to":"Bob"}',
    '{"amount":10,"to":""}',
    '{"amount":10,"to":"Bob","from":"Alice"}',
  ]) {
    await rejected([
      { ...payment, function: { ...payment.function, arguments: args } },
    ]);
  }
  await rejected([payment, payment]);
  await rejected([
    { ...payment, function: { ...payment.function, name: "unknown" } },
  ]);
  await rejected([payment], "length");

  /** A broken tool call may also carry text that claims success. */
  async function rejected(tool_calls: unknown[], finish_reason = "tool_calls") {
    const ask = createBankModel("fake", ":memory:", async () =>
      Response.json({
        choices: [{ finish_reason, message: { tool_calls, content: "Sent!" } }],
        usage: { prompt_tokens: 80, completion_tokens: 19 },
      }),
    );
    await expect(ask("bob", "pay", signal)).rejects.toMatchObject({
      usage: { inputTokens: 80, outputTokens: 19 },
    });
  }
});

test("concurrent turns share a durable limit per subject", async () => {
  const file = join(dir, "limits.sqlite");
  const gate = Promise.withResolvers<void>();
  let calls = 0;
  /** Keeps both paid requests in flight until the third has been refused. */
  async function send() {
    calls++;
    await gate.promise;
    return Response.json({
      choices: [{ message: { content: "Answer" } }],
      usage: { prompt_tokens: 100, completion_tokens: 1 },
    });
  }
  const ask = createBankModel("fake", file, send);
  const first = ask("alice", "one", signal);
  const second = ask("alice", "two", signal);
  expect((await ask("alice", "three", signal)).text).toContain(
    "Demo limit reached",
  );
  gate.resolve();
  await Promise.all([first, second]);
  const restarted = createBankModel("fake", file, send);
  expect((await restarted("alice", "four", signal)).text).toContain(
    "Demo limit reached",
  );
  expect((await restarted("bob", "one", signal)).text).toBe("Answer");
  expect(calls).toBe(3);
});

test("failed attempts count, keep available usage and hide provider errors", async () => {
  let calls = 0;
  const ask = createBankModel("fake", ":memory:", async () => {
    calls++;
    if (calls === 1) return new Response("sensitive details", { status: 502 });
    return Response.json({
      choices: [],
      usage: { prompt_tokens: 90, completion_tokens: 0 },
    });
  });
  await expect(ask("alice", "one", signal)).rejects.toThrow(
    "model is unavailable",
  );
  await expect(ask("alice", "two", signal)).rejects.toMatchObject({
    usage: { inputTokens: 90, outputTokens: 0 },
  });
  expect((await ask("alice", "three", signal)).text).toContain(
    "Demo limit reached",
  );
  expect(calls).toBe(2);
});

test("new accounts cannot exceed the daily site limit", async () => {
  let calls = 0;
  const ask = createBankModel("fake", ":memory:", async () => {
    calls++;
    return Response.json({
      choices: [{ message: { content: "Answer" } }],
      usage: { prompt_tokens: 100, completion_tokens: 1 },
    });
  });
  for (let i = 0; i < 1000; i++) {
    await ask(String(i), "What is ACH?", signal);
  }
  expect((await ask("new", "What is ACH?", signal)).text).toContain(
    "Demo limit reached",
  );
  expect(calls).toBe(1000);
});
