// Stream timeouts: a live stream may outlast the first-byte timeout, silence retries once only before text is shown,
// and the total ceiling never retries.
import { expect, test } from "bun:test";
import type { JsonObject } from "@portal-protocol/core/v1";
import {
  type ModelAccess,
  postChatCompletionStream,
  StreamTimeoutError,
} from "../vendor/axe-kit/model.ts";

const access = (url: string): ModelAccess => ({
  completionsUrl: url,
  bearer: "synthetic",
  model: "m",
  via: "direct",
  aliases: {},
});

const frame = (delta: JsonObject, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: "cmpl-1",
    model: "fake",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

type Script = (
  attempt: number,
  write: (chunk: string) => void,
  close: () => void,
) => Promise<void> | void;

function serve(script: Script) {
  let attempts = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      attempts++;
      const attempt = attempts;
      const stream = new ReadableStream({
        async start(controller) {
          const enc = new TextEncoder();
          const write = (chunk: string) => {
            try {
              controller.enqueue(enc.encode(chunk));
            } catch {}
          };
          const close = () => {
            try {
              controller.close();
            } catch {}
          };
          await script(attempt, write, close);
        },
      });
      return new Response(stream, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1/chat/completions`,
    attempts: () => attempts,
    stop: () => server.stop(true),
  };
}

const sleep = (ms: number) => Bun.sleep(ms);

function finish(
  write: (chunk: string) => void,
  close: () => void,
  text = "done",
) {
  write(frame({ content: text }));
  write(frame({}, "stop"));
  write("data: [DONE]\n\n");
  close();
}

test("a live stream longer than timeoutMs completes while chunks keep arriving", async () => {
  const s = serve(async (_attempt, write, close) => {
    for (let i = 0; i < 7; i++) {
      write(frame({ content: `p${i} ` }));
      await sleep(25);
    }
    write(frame({}, "stop"));
    write("data: [DONE]\n\n");
    close();
  });
  try {
    const seen: string[] = [];
    const raw = await postChatCompletionStream(
      access(s.url),
      { messages: [] },
      {
        signal: new AbortController().signal,
        timeoutMs: 80,
        idleTimeoutMs: 60,
        totalTimeoutMs: 500,
        onText: (d) => seen.push(d),
      },
    );
    expect(seen.join("")).toContain("p6");
    expect(raw).toContain("p6");
    expect(s.attempts()).toBe(1);
  } finally {
    s.stop();
  }
});

test("a first-byte timeout with nothing shown retries once and succeeds", async () => {
  const s = serve(async (attempt, write, close) => {
    if (attempt === 1) {
      await sleep(400);
      close();
      return;
    }
    finish(write, close, "second");
  });
  try {
    const seen: string[] = [];
    const raw = await postChatCompletionStream(
      access(s.url),
      { messages: [] },
      {
        signal: new AbortController().signal,
        timeoutMs: 80,
        idleTimeoutMs: 200,
        totalTimeoutMs: 2000,
        onText: (d) => seen.push(d),
      },
    );
    expect(s.attempts()).toBe(2);
    expect(seen.join("")).toBe("second");
    expect(raw).toContain("second");
  } finally {
    s.stop();
  }
});

test("a first-byte timeout fails cleanly when the retry also times out", async () => {
  const s = serve(async (_attempt, _write, close) => {
    await sleep(400);
    close();
  });
  try {
    const error = await postChatCompletionStream(
      access(s.url),
      { messages: [] },
      {
        signal: new AbortController().signal,
        timeoutMs: 80,
        idleTimeoutMs: 200,
        totalTimeoutMs: 2000,
      },
    ).catch((e) => e);
    expect(s.attempts()).toBe(2);
    expect(error).toBeInstanceOf(StreamTimeoutError);
    expect(error.kind).toBe("first-byte");
  } finally {
    s.stop();
  }
});

test("an idle stall before visible text retries once", async () => {
  const s = serve(async (attempt, write, close) => {
    if (attempt === 1) {
      write(frame({ reasoning: "thinking" }));
      await sleep(400);
      close();
      return;
    }
    finish(write, close, "recovered");
  });
  try {
    const seen: string[] = [];
    const raw = await postChatCompletionStream(
      access(s.url),
      { messages: [] },
      {
        signal: new AbortController().signal,
        timeoutMs: 300,
        idleTimeoutMs: 70,
        totalTimeoutMs: 2000,
        onText: (d) => seen.push(d),
      },
    );
    expect(s.attempts()).toBe(2);
    expect(seen.join("")).toBe("recovered");
    expect(raw).toContain("recovered");
  } finally {
    s.stop();
  }
});

test("an idle stall after visible text does not retry", async () => {
  const s = serve(async (_attempt, write, close) => {
    write(frame({ content: "hello" }));
    await sleep(400);
    close();
  });
  try {
    const seen: string[] = [];
    const error = await postChatCompletionStream(
      access(s.url),
      { messages: [] },
      {
        signal: new AbortController().signal,
        timeoutMs: 300,
        idleTimeoutMs: 70,
        totalTimeoutMs: 2000,
        onText: (d) => seen.push(d),
      },
    ).catch((e) => e);
    expect(seen).toEqual(["hello"]);
    expect(s.attempts()).toBe(1);
    expect(error).toBeInstanceOf(StreamTimeoutError);
    expect(error.kind).toBe("idle");
    expect(String(error.message)).toContain("stopped streaming");
  } finally {
    s.stop();
  }
});

test("the total ceiling aborts without retry", async () => {
  const s = serve(async (_attempt, write, close) => {
    const started = Date.now();
    while (Date.now() - started < 800) {
      write(frame({ content: "tick " }));
      await sleep(20);
    }
    close();
  });
  try {
    const error = await postChatCompletionStream(
      access(s.url),
      { messages: [] },
      {
        signal: new AbortController().signal,
        timeoutMs: 200,
        idleTimeoutMs: 150,
        totalTimeoutMs: 180,
        onText: () => {},
      },
    ).catch((e) => e);
    expect(s.attempts()).toBe(1);
    expect(error).toBeInstanceOf(StreamTimeoutError);
    expect(error.kind).toBe("total");
  } finally {
    s.stop();
  }
});
