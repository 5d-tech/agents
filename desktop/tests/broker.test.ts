// Checks that the implementation worker receives a latency-focused broker request.
import { expect, test } from "bun:test";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";
import { brokerCompletion } from "../src/builder.ts";

test("designer keeps reasoning while the fast worker disables it", async () => {
  const requests: JsonValue[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = parseJsonText(await request.text());
      if (body === undefined) throw new Error("Invalid broker request");
      requests.push(body);
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: "answer" } }],
      });
    },
  });
  try {
    const complete = brokerCompletion({
      completionsUrl: server.url.toString(),
      bearer: "test",
      model: "default",
      via: "broker",
      aliases: {},
    });
    const signal = new AbortController().signal;
    expect(await complete("default", "design", "request", signal)).toBe(
      "answer",
    );
    expect(await complete("fast", "implement", "plan", signal)).toBe("answer");
    expect(requests[0]).toMatchObject({
      model: "default",
      reasoning_effort: "low",
    });
    expect(requests[1]).toMatchObject({
      model: "fast",
      reasoning: { enabled: false },
    });
    expect(requests[1]).not.toHaveProperty("reasoning_effort");
  } finally {
    server.stop(true);
  }
});

/** Hosts a controllable broker stream for transport tests. */
function streamBroker(chunks: string[], delay = 0) {
  return Bun.serve({
    port: 0,
    fetch() {
      let index = 0;
      return new Response(
        new ReadableStream({
          async pull(controller) {
            if (delay) await Bun.sleep(delay);
            const chunk = chunks[index++];
            if (chunk === undefined) controller.close();
            else controller.enqueue(new TextEncoder().encode(chunk));
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
}

/** Points a completion client at a disposable test broker. */
function client(url: string, idleTimeoutMs = 1000, callTimeoutMs = 2000) {
  return brokerCompletion(
    {
      completionsUrl: url,
      bearer: "test",
      model: "default",
      via: "broker",
      aliases: {},
    },
    { idleTimeoutMs, callTimeoutMs },
  );
}

test("streaming handles split CRLF events and reasoning keeps a long response active", async () => {
  const server = streamBroker(
    [
      'data: {"choices":[{"delta":{"reasoning":"thinking"}}]}\r\n\r',
      '\ndata: {"choices":[{"delta":{"content":"hel',
      'lo"}}]}\n\ndata: {"choices":[{"delta":{"content":" world"},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ],
    30,
  );
  try {
    expect(
      await client(server.url.toString(), 90)(
        "fast",
        "implement",
        "plan",
        new AbortController().signal,
      ),
    ).toBe("hello world");
  } finally {
    server.stop(true);
  }
});

test("a stalled stream fails without losing the caller's cancellation distinction", async () => {
  const server = streamBroker(['data: {"choices":[]}\n\n'], 100);
  try {
    await expect(
      client(server.url.toString(), 25)(
        "fast",
        "",
        "",
        new AbortController().signal,
      ),
    ).rejects.toThrow("stalled");
    const abort = new AbortController();
    const result = client(server.url.toString())("fast", "", "", abort.signal);
    setTimeout(() => abort.abort(new Error("user cancelled")), 10);
    await expect(result).rejects.toThrow("user cancelled");
  } finally {
    server.stop(true);
  }
});

test("active streams still obey the total call budget", async () => {
  const server = streamBroker(
    Array.from({ length: 30 }, () => ": keepalive\n\n"),
    10,
  );
  try {
    await expect(
      client(server.url.toString(), 100, 45)(
        "fast",
        "",
        "",
        new AbortController().signal,
      ),
    ).rejects.toThrow("work limit");
  } finally {
    server.stop(true);
  }
});

test("truncated responses and midstream provider errors never become app code", async () => {
  for (const chunks of [
    [
      'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}\n\n',
    ],
    ['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'],
    ['data: {"error":{"message":"provider failed"}}\n\n'],
  ]) {
    const server = streamBroker(chunks);
    try {
      await expect(
        client(server.url.toString())(
          "fast",
          "",
          "",
          new AbortController().signal,
        ),
      ).rejects.toThrow();
    } finally {
      server.stop(true);
    }
  }
});

test("HTTP model errors retain useful status explanations", async () => {
  const server = Bun.serve({
    port: 0,
    fetch: () => new Response("upstream", { status: 429 }),
  });
  try {
    await expect(
      client(server.url.toString())(
        "fast",
        "",
        "",
        new AbortController().signal,
      ),
    ).rejects.toThrow("rate limited");
  } finally {
    server.stop(true);
  }
});

test("stream envelopes may exceed 200 KB while accumulated app content stays small", async () => {
  const metadata = "m".repeat(1000);
  const chunks = Array.from(
    { length: 300 },
    () =>
      `data: ${JSON.stringify({ id: metadata, choices: [{ delta: { content: "a" } }] })}\n\n`,
  );
  chunks.push(
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
  );
  const server = streamBroker(chunks);
  try {
    expect(
      await client(server.url.toString())(
        "fast",
        "",
        "",
        new AbortController().signal,
      ),
    ).toBe("a".repeat(300));
  } finally {
    server.stop(true);
  }
});

test("stream app content and individual frames retain independent bounds", async () => {
  for (const [chunks, error] of [
    [
      Array.from(
        { length: 3 },
        () =>
          `data: ${JSON.stringify({ choices: [{ delta: { content: "a".repeat(80_000) } }] })}\n\n`,
      ),
      "content exceeded",
    ],
    [[`data: {"metadata":"${"a".repeat(270_000)}`], "stream event exceeded"],
  ] satisfies [string[], string][]) {
    const server = streamBroker(chunks);
    try {
      await expect(
        client(server.url.toString())(
          "fast",
          "",
          "",
          new AbortController().signal,
        ),
      ).rejects.toThrow(error);
    } finally {
      server.stop(true);
    }
  }
});
