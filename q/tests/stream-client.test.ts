import { expect, test } from "bun:test";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";
// The streaming model client, against a real local server that speaks server-sent events.
import { isString } from "../src/runtime-value.ts";
import { ModelUsage } from "../src/usage.ts";
import {
  firstChoice,
  type ModelAccess,
  pendingToolCalls,
  postChatCompletion,
  postChatCompletionStream,
  StreamParseError,
} from "../vendor/axe-kit/model.ts";
import { type FakeReply, fakeModel } from "./sse-fixture.ts";
import { readJsonRecord, readWire } from "./wire-fixture.ts";

const access = (url: string): ModelAccess => ({
  completionsUrl: url,
  bearer: "synthetic",
  model: "m",
  via: "direct",
  aliases: {},
});
const options = (extra = {}) => ({
  signal: new AbortController().signal,
  timeoutMs: 5000,
  ...extra,
});
const body = { messages: [{ role: "user", content: "hi" }] };

test("a streamed answer comes back as the same body the plain request returns, with usage", async () => {
  const reply: FakeReply = {
    pieces: ["Hel", "lo ", "wörld ✓"],
    finish: "stop",
    usage: { prompt_tokens: 11, completion_tokens: 5 },
  };
  const streamed = fakeModel([reply], true);
  const plain = fakeModel([reply], false);
  try {
    const seen: string[] = [];
    const progress: number[] = [];
    const a = JSON.parse(
      await postChatCompletionStream(
        access(streamed.url),
        body,
        options({
          onText: (d: string) => seen.push(d),
          onProgress: (p: { chars: number }) => progress.push(p.chars),
        }),
      ),
    );
    const b = JSON.parse(
      await postChatCompletion(access(plain.url), body, options()),
    );
    expect(seen).toEqual(["Hel", "lo ", "wörld ✓"]);
    expect(progress.at(-1)).toBe("Hello wörld ✓".length);
    expect(firstChoice(a)!.message.content).toBe(
      firstChoice(b)!.message.content,
    );
    expect(firstChoice(a)!.choice.finish_reason).toBe("stop");
    expect(a.usage).toEqual(b.usage);
    expect(streamed.requests[0]).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
      model: "m",
    });
    expect(plain.requests[0]!.stream).toBeUndefined();
  } finally {
    streamed.stop();
    plain.stop();
  }
});

test("tool-call fragments are assembled and text before them is still reported", async () => {
  const reply: FakeReply = {
    pieces: ["Checking."],
    finish: "tool_calls",
    calls: [
      { id: "c1", name: "search_tools", args: '{"query":"write something"}' },
      { id: "c2", name: "execute_code", args: '{"code":"return 1"}' },
    ],
    usage: { prompt_tokens: 3, completion_tokens: 4 },
  };
  const streamed = fakeModel([reply], true);
  const plain = fakeModel([reply], false);
  try {
    const seen: string[] = [];
    const a = JSON.parse(
      await postChatCompletionStream(
        access(streamed.url),
        body,
        options({ onText: (d: string) => seen.push(d) }),
      ),
    );
    const b = JSON.parse(
      await postChatCompletion(access(plain.url), body, options()),
    );
    expect(seen.join("")).toBe("Checking.");
    expect(pendingToolCalls(firstChoice(a)!.message)).toEqual(
      pendingToolCalls(firstChoice(b)!.message),
    );
    expect(
      pendingToolCalls(firstChoice(a)!.message).map((c) => c.name),
    ).toEqual(["search_tools", "execute_code"]);
    expect(firstChoice(a)!.message.tool_calls).toEqual(
      firstChoice(b)!.message.tool_calls,
    );
  } finally {
    streamed.stop();
    plain.stop();
  }
});

test("a stream with no usage chunk records usage as unknown, never zero", async () => {
  const server = fakeModel([{ pieces: ["ok"], finish: "stop" }], true);
  try {
    const raw = await postChatCompletionStream(
      access(server.url),
      body,
      options(),
    );
    expect(JSON.parse(raw).usage).toBeUndefined();
    const usage = new ModelUsage(() => {});
    await usage.request(() =>
      postChatCompletionStream(access(server.url), body, options()),
    );
    expect(usage.total()).toBeUndefined();
    expect(usage.latest()).toEqual({});
  } finally {
    server.stop();
  }
});

test("a provider that ignores stream:true and answers with JSON is accepted, text reported once", async () => {
  const server = fakeModel(
    [
      {
        pieces: ["whole ", "answer"],
        finish: "stop",
        usage: { prompt_tokens: 1, completion_tokens: 2 },
      },
    ],
    false,
  );
  try {
    const seen: string[] = [];
    const raw = JSON.parse(
      await postChatCompletionStream(
        access(server.url),
        body,
        options({ onText: (d: string) => seen.push(d) }),
      ),
    );
    expect(seen).toEqual(["whole answer"]);
    expect(raw.usage).toEqual({ prompt_tokens: 1, completion_tokens: 2 });
  } finally {
    server.stop();
  }
});

test("a stream cut off before a finish reason is an error, not a short answer", async () => {
  const server = fakeModel(
    [{ pieces: ["part", "ial"], finish: "stop", cutAfter: 1 }],
    true,
  );
  try {
    await expect(
      postChatCompletionStream(
        access(server.url),
        body,
        options({ onText: () => {} }),
      ),
    ).rejects.toThrow("ended before the answer was complete"); // a consumer saw the text, so no plain retry
  } finally {
    server.stop();
  }
});

test("an HTTP fault, abort and our own deadline behave as they do without streaming", async () => {
  const fault = fakeModel([{ finish: "stop", status: 429 }], true);
  const slow = fakeModel(
    [{ pieces: ["a", "b", "c"], finish: "stop", pieceDelayMs: 150 }],
    true,
  );
  try {
    await expect(
      postChatCompletionStream(access(fault.url), body, options()),
    ).rejects.toThrow("rate limited");
    // A live stream may outlast the first-byte timeout while chunks keep arriving.
    const live = await postChatCompletionStream(
      access(slow.url),
      body,
      options({ timeoutMs: 200, idleTimeoutMs: 400, totalTimeoutMs: 5000 }),
    );
    expect(live).toContain("abc");
    // Abort mid-stream surfaces the abort, not the deadline message.
    const controller = new AbortController();
    const pending = postChatCompletionStream(
      access(slow.url),
      body,
      options({
        signal: controller.signal,
        onText: () => controller.abort(new DOMException("stop", "AbortError")),
      }),
    );
    await expect(pending).rejects.toThrow();
    await pending.catch((e) =>
      expect(String(e)).not.toContain("did not answer within"),
    );
  } finally {
    fault.stop();
    slow.stop();
  }
});

// Responses built by hand, so the bytes on the wire are exactly what each test says.
const sse =
  (chunks: (string | Uint8Array)[], keepOpen?: { cancelled: boolean }) =>
  async (_url: string, init: RequestInit) => {
    const encoder = new TextEncoder();
    let i = 0;
    return new Response(
      new ReadableStream<Uint8Array>({
        // Like a real fetch body, the stream errors when the request is aborted (our deadline).
        start(controller) {
          init.signal?.addEventListener("abort", () => {
            try {
              controller.error(init.signal!.reason);
            } catch {}
          });
        },
        async pull(controller) {
          if (i < chunks.length) {
            const c = chunks[i++]!;
            controller.enqueue(isString(c) ? encoder.encode(c) : c);
            return;
          }
          if (!keepOpen) return controller.close();
          await new Promise(() => {}); // hold the body open forever
        },
        cancel() {
          if (keepOpen) keepOpen.cancelled = true;
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  };
const data = <T>(o: T) => `data: ${JSON.stringify(o)}\n\n`;
const choice = (delta: JsonObject, finish?: string) => ({
  choices: [
    (() => {
      const output = { index: 0, delta };
      if (finish) Object.assign(output, { finish_reason: finish });
      return output;
    })(),
  ],
});

test("a read that ends inside a multi-byte character still decodes it", async () => {
  const bytes = new TextEncoder().encode(
    data(choice({ content: "wörld ✓" })) +
      data(choice({}, "stop")) +
      "data: [DONE]\n\n",
  );
  const at = bytes.indexOf(0x9c); // inside the three bytes of ✓ (E2 9C 93)
  expect(at).toBeGreaterThan(0);
  const seen: string[] = [];
  const raw = JSON.parse(
    await postChatCompletionStream(
      access("http://x"),
      body,
      options({
        fetcher: sse([bytes.slice(0, at), bytes.slice(at)]),
        onText: (d: string) => seen.push(d),
      }),
    ),
  );
  expect(seen.join("")).toBe("wörld ✓");
  expect(firstChoice(raw)!.message.content).toBe("wörld ✓");
});

test("CRLF-framed events parse", async () => {
  const crlf = <T>(o: T) => `data: ${JSON.stringify(o)}\r\n\r\n`;
  const seen: string[] = [];
  const raw = JSON.parse(
    await postChatCompletionStream(
      access("http://x"),
      body,
      options({
        fetcher: sse([
          crlf(choice({ content: "a" })),
          crlf(choice({ content: "b" })),
          crlf(choice({}, "stop")),
          "data: [DONE]\r\n\r\n",
        ]),
        onText: (d: string) => seen.push(d),
      }),
    ),
  );
  expect(seen).toEqual(["a", "b"]);
  expect(firstChoice(raw)!.choice.finish_reason).toBe("stop");
});

test("an error chunk in the middle of a stream fails the request with fixed text and at most a validated code, never the provider's message", async () => {
  const fail = (error: JsonValue) =>
    postChatCompletionStream(
      access("http://x"),
      body,
      options({
        fetcher: sse([data(choice({ content: "par" })), data({ error })]),
      }),
    ).then(
      () => "",
      (e: Error) => e.message,
    );
  const secret = "SECRET-PROVIDER-TEXT user@example.com";
  expect(await fail({ message: secret })).toBe(
    "the model service reported an error while streaming",
  );
  expect(await fail({ message: secret, code: "rate_limit_exceeded" })).toBe(
    "the model service reported an error while streaming (rate_limit_exceeded)",
  );
  expect(await fail({ message: secret, code: 429 })).toBe(
    "the model service reported an error while streaming (429)",
  );
  expect(await fail({ message: secret, type: "overloaded_error" })).toBe(
    "the model service reported an error while streaming (overloaded_error)",
  );
  // A code that is not a plain token (free text, too long, wrong characters, wrong type) is dropped, never echoed.
  for (const code of [
    secret,
    "x".repeat(41),
    "Has Space",
    "a/b",
    "",
    { nested: secret },
    1.5,
    ["a"],
  ])
    expect(await fail({ message: secret, code })).toBe(
      "the model service reported an error while streaming",
    );
  expect(await fail(secret)).toBe(
    "the model service reported an error while streaming",
  );
});

test("tool-call fragments with no index open a new call when a new id appears", async () => {
  const frag = (
    id: string | undefined,
    name: string | undefined,
    args: string,
  ) =>
    data(
      choice({
        tool_calls: [
          (() => {
            const output = {};
            if (id) Object.assign(output, { id, type: "function" });
            const fn = {};
            if (name) Object.assign(fn, { name });
            const outputWithDetails = Object.assign(output, {
              function: Object.assign(fn, { arguments: args }),
            });
            return outputWithDetails;
          })(),
        ],
      }),
    );
  const raw = JSON.parse(
    await postChatCompletionStream(
      access("http://x"),
      body,
      options({
        fetcher: sse([
          frag("a", "f", ""),
          frag(undefined, undefined, "{}"),
          frag("b", "g", ""),
          frag(undefined, undefined, '{"x":1}'),
          data(choice({}, "tool_calls")),
          "data: [DONE]\n\n",
        ]),
      }),
    ),
  );
  expect(pendingToolCalls(firstChoice(raw)!.message)).toEqual([
    { callId: "a", name: "f", args: {} },
    { callId: "b", name: "g", args: { x: 1 } },
  ]);
});

test("[DONE] ends the answer even when the server keeps the body open, and the reader is cancelled", async () => {
  const state = { cancelled: false };
  const started = Date.now();
  const raw = JSON.parse(
    await postChatCompletionStream(
      access("http://x"),
      body,
      options({
        timeoutMs: 3000,
        fetcher: sse(
          [
            data(choice({ content: "done" })),
            data(choice({}, "stop")),
            "data: [DONE]\n\n",
          ],
          state,
        ),
      }),
    ),
  );
  expect(firstChoice(raw)!.message.content).toBe("done");
  expect(Date.now() - started).toBeLessThan(1500);
  await Bun.sleep(20);
  expect(state.cancelled).toBe(true);
});

test("the reader is cancelled when a chunk fails the stream", async () => {
  const state = { cancelled: false };
  await expect(
    postChatCompletionStream(
      access("http://x"),
      body,
      options({ fetcher: sse([data({ error: { message: "boom" } })], state) }),
    ),
  ).rejects.toThrow("reported an error while streaming");
  await Bun.sleep(20);
  expect(state.cancelled).toBe(true);
});

test("a 400 that names stream is retried once without streaming; other 400s are not", async () => {
  const requests: JsonObject[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      requests.push(b);
      if (b.stream)
        return new Response(
          '{"error":{"message":"stream_options is not supported"}}',
          { status: 400 },
        );
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "plain answer" },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 2 },
      });
    },
  });
  try {
    const seen: string[] = [];
    const raw = JSON.parse(
      await postChatCompletionStream(
        access(`http://127.0.0.1:${server.port}`),
        body,
        options({ onText: (d: string) => seen.push(d) }),
      ),
    );
    expect(
      requests.map((r) => (Object.hasOwn(r, "stream") ? r.stream : undefined)),
    ).toEqual([true, undefined]);
    expect(requests[1]!.stream_options).toBeUndefined();
    expect(seen).toEqual(["plain answer"]);
    expect(raw.usage).toEqual({ prompt_tokens: 1, completion_tokens: 2 });
  } finally {
    server.stop(true);
  }
  const other = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response('{"error":{"message":"reasoning not allowed"}}', {
        status: 400,
      }),
  });
  try {
    await expect(
      postChatCompletionStream(
        access(`http://127.0.0.1:${other.port}`),
        body,
        options(),
      ),
    ).rejects.toThrow("HTTP 400");
  } finally {
    other.stop(true);
  }
});

test("pilot-10 shape: keep-alive comments then an event stream under a JSON content type parses as a stream", async () => {
  const server = fakeModel(
    [
      {
        pieces: ["Hello ", "there"],
        finish: "stop",
        usage: { prompt_tokens: 13, completion_tokens: 6 },
      },
    ],
    true,
    { bufferedAsJson: true },
  );
  try {
    const seen: string[] = [];
    const raw = JSON.parse(
      await postChatCompletionStream(
        access(server.url),
        body,
        options({ onText: (d: string) => seen.push(d) }),
      ),
    );
    expect(seen.join("")).toBe("Hello there");
    expect(firstChoice(raw)!.message.content).toBe("Hello there");
    expect(raw.usage).toEqual({ prompt_tokens: 13, completion_tokens: 6 });
    expect(raw.qStreamFallback).toBeUndefined();
    expect(server.requests).toHaveLength(1);
  } finally {
    server.stop();
  }
});

test("a body that is neither JSON nor an event stream is repeated once without streaming, and marked", async () => {
  const server = fakeModel(
    [
      {
        pieces: ["Plain answer"],
        finish: "stop",
        usage: { prompt_tokens: 2, completion_tokens: 3 },
      },
    ],
    true,
    { garbageFirst: true },
  );
  try {
    const seen: string[] = [];
    const raw = JSON.parse(
      await postChatCompletionStream(
        access(server.url),
        body,
        options({ onText: (d: string) => seen.push(d) }),
      ),
    );
    expect(server.requests.map((r) => r.stream === true)).toEqual([
      true,
      false,
    ]);
    expect(seen).toEqual(["Plain answer"]);
    expect(raw.qStreamFallback.reason).toContain(
      "neither JSON nor an event stream",
    );
    expect(raw.usage).toEqual({ prompt_tokens: 2, completion_tokens: 3 });
  } finally {
    server.stop();
  }
});

test("a stream that ends with nothing shown is repeated plain once; one that already showed text is an error", async () => {
  const empty = fakeModel(
    [{ pieces: ["x"], finish: "stop", cutAfter: 0 }],
    true,
  );
  try {
    // cutAfter 0 sends only the keep-alive and role frames; the retry (stream:false) is served as JSON.
    const raw = JSON.parse(
      await postChatCompletionStream(access(empty.url), body, options()),
    );
    expect(empty.requests).toHaveLength(2);
    expect(firstChoice(raw)!.message.content).toBe("x");
    expect(raw.qStreamFallback.reason).toContain(
      "ended before the answer was complete",
    );
  } finally {
    empty.stop();
  }
  const shown = fakeModel(
    [{ pieces: ["par", "tial"], finish: "stop", cutAfter: 1 }],
    true,
  );
  try {
    await expect(
      postChatCompletionStream(
        access(shown.url),
        body,
        options({ onText: () => {} }),
      ),
    ).rejects.toBeInstanceOf(StreamParseError);
    expect(shown.requests).toHaveLength(1);
  } finally {
    shown.stop();
  }
});

test("the no-streaming retry gets only the time the first attempt left, so one request stays within its deadline", async () => {
  // A clean stream that reasons for 700 ms then closes with no finish reason: a parse failure with nothing shown.
  const slow = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readWire(
        await req.json(),
        z.looseObject({ stream: z.boolean().optional() }),
      );
      if (b.stream)
        return new Response(
          new ReadableStream({
            async start(c) {
              await Bun.sleep(700);
              c.enqueue(new TextEncoder().encode(": thinking\n\n"));
              c.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      await Bun.sleep(5000); // the retry would take longer than anything left
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "late" },
          },
        ],
      });
    },
  });
  try {
    const started = Date.now();
    // 1500 ms in all: 700 ms spent, 800 ms left, and the retry needs 5 s: it must end at the deadline, not 1500 ms later.
    await expect(
      postChatCompletionStream(
        access(`http://127.0.0.1:${slow.port}`),
        body,
        options({ timeoutMs: 1500 }),
      ),
    ).rejects.toThrow("did not answer within");
    expect(Date.now() - started).toBeLessThan(1500 + 250);
    // Too little left to be worth a retry: it is skipped (one request only).
    const requests: boolean[] = [];
    const tight = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const b = readWire(
          await req.json(),
          z.looseObject({ stream: z.boolean().optional() }),
        );
        requests.push(!!b.stream);
        return new Response(
          new ReadableStream({
            async start(c) {
              await Bun.sleep(600);
              c.enqueue(new TextEncoder().encode(": x\n\n"));
              c.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    try {
      await expect(
        postChatCompletionStream(
          access(`http://127.0.0.1:${tight.port}`),
          body,
          options({ timeoutMs: 1300 }),
        ),
      ).rejects.toThrow("did not answer within 1.3 seconds");
      expect(requests).toEqual([true]);
    } finally {
      tight.stop(true);
    }
  } finally {
    slow.stop(true);
  }
});

test("a 400 about 'Upstream error' is not a refusal of streaming; one naming stream_options or stream is", async () => {
  const seen: boolean[] = [];
  const make = (message: string) =>
    Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const b = readWire(
          await req.json(),
          z.looseObject({ stream: z.boolean().optional() }),
        );
        seen.push(!!b.stream);
        if (b.stream)
          return new Response(JSON.stringify({ error: { message } }), {
            status: 400,
          });
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "plain" },
            },
          ],
        });
      },
    });
  const upstream = make("Upstream error: prompt is too long");
  try {
    await expect(
      postChatCompletionStream(
        access(`http://127.0.0.1:${upstream.port}`),
        body,
        options(),
      ),
    ).rejects.toThrow("HTTP 400");
    expect(seen).toEqual([true]);
  } finally {
    upstream.stop(true);
  }
  for (const message of [
    "stream_options is not supported",
    "Parameter 'stream' is not supported",
    "streaming is not supported",
  ]) {
    seen.length = 0;
    const refusing = make(message);
    try {
      const raw = JSON.parse(
        await postChatCompletionStream(
          access(`http://127.0.0.1:${refusing.port}`),
          body,
          options(),
        ),
      );
      expect(seen).toEqual([true, false]);
      expect(raw.qStreamFallback.kind).toBe("refused");
    } finally {
      refusing.stop(true);
    }
  }
});

test("a data payload that is not JSON fails the stream instead of being skipped (no silently short answer)", async () => {
  const seen: string[] = [];
  await expect(
    postChatCompletionStream(
      access("http://x"),
      body,
      options({
        onText: (d: string) => seen.push(d),
        fetcher: sse([
          data(choice({ content: "par" })),
          "data: {not json\n\n",
          data(choice({ content: "tial" })),
          data(choice({}, "stop")),
          "data: [DONE]\n\n",
        ]),
      }),
    ),
  ).rejects.toBeInstanceOf(StreamParseError);
});

test("a stream that never completes an event is cut at the size cap (then repeated plain), without waiting for the deadline", async () => {
  const state = { cancelled: false };
  const started = Date.now();
  const chunk = "data: " + "x".repeat(250_000);
  const stream = sse([chunk, chunk, chunk, chunk, chunk], state);
  const plain = {
    id: "p",
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: { role: "assistant", content: "plain answer" },
      },
    ],
  };
  const fetcher = async (url: string, init: RequestInit) =>
    JSON.parse(String(init.body)).stream === true
      ? stream(url, init)
      : Response.json(plain);
  const raw = JSON.parse(
    await postChatCompletionStream(
      access("http://x"),
      body,
      options({ timeoutMs: 4000, fetcher }),
    ),
  );
  expect(raw.qStreamFallback.reason).toContain("larger than the allowed size");
  expect(firstChoice(raw)!.message.content).toBe("plain answer");
  expect(Date.now() - started).toBeLessThan(2000);
  await Bun.sleep(20);
  expect(state.cancelled).toBe(true);
});

test("a stream that breaks after text, with nobody receiving the text (a memory request), is still repeated plain", async () => {
  const server = fakeModel(
    [{ pieces: ["par", "tial"], finish: "stop", cutAfter: 1 }],
    true,
  );
  try {
    const raw = JSON.parse(
      await postChatCompletionStream(access(server.url), body, options()),
    ); // no onText
    expect(server.requests.map((r) => r.stream === true)).toEqual([
      true,
      false,
    ]);
    expect(firstChoice(raw)!.message.content).toBe("partial");
    expect(raw.qStreamFallback.reason).toContain(
      "ended before the answer was complete",
    );
  } finally {
    server.stop();
  }
});

test("an event cut off at the end of the body after the finish chunk does not fail the answer", async () => {
  const requests: number[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    requests.push(1);
    return sse([
      data(choice({ content: "whole answer" })),
      data(choice({}, "stop")),
      'data: {"usage":',
    ])(url, init);
  };
  const raw = JSON.parse(
    await postChatCompletionStream(
      access("http://x"),
      body,
      options({ onText: () => {}, fetcher }),
    ),
  );
  expect(firstChoice(raw)!.message.content).toBe("whole answer");
  expect(requests).toHaveLength(1); // no retry: the cut event is dropped, the finish reason was already seen
  expect(raw.qStreamFallback).toBeUndefined();
});
