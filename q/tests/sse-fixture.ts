import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
// A fake model service that speaks the chat-completions wire in both forms: server-sent events (stream:true) and one JSON body.
// The same scripted reply can be served either way, so tests compare the streaming path with the plain one.
import { isFunction } from "../src/runtime-value.ts";
import { readJsonRecord } from "./wire-fixture.ts";

export interface FakeReply {
  /** Answer text, one SSE chunk per piece (joined for the JSON form). */
  pieces?: string[];
  /** Tool calls; the SSE form splits arguments into fragments. */
  calls?: { id: string; name: string; args: string }[];
  finish: string;
  /** Provider usage; undefined means the provider reports none. */
  usage?: { prompt_tokens: number; completion_tokens: number };
  /** Wait before the first byte, milliseconds. */
  delayMs?: number;
  /** SSE only: wait between pieces, milliseconds. */
  pieceDelayMs?: number;
  /** SSE only: stop after this many pieces without a finish reason or [DONE]. */
  cutAfter?: number;
  /** The upstream provider a routing service names in its chunks and body. */
  provider?: string;
  /** Answer with this HTTP status instead. */
  status?: number;
}

const frame = <T>(data: T) => `data: ${JSON.stringify(data)}\n\n`;

/** The whole event stream of one reply, as text. */
export function sseText(reply: FakeReply): string[] {
  const frames: string[] = [": keep-alive comment\n\n"];
  const payload = { id: "cmpl-1", model: "fake-model" };
  if (reply.provider) Object.assign(payload, { provider: reply.provider });
  const base = payload;
  frames.push(
    frame({ ...base, choices: [{ index: 0, delta: { role: "assistant" } }] }),
  );
  for (const piece of reply.pieces ?? [])
    frames.push(
      frame({ ...base, choices: [{ index: 0, delta: { content: piece } }] }),
    );
  (reply.calls ?? []).forEach((call, index) => {
    const half = Math.ceil(call.args.length / 2);
    frames.push(
      frame({
        ...base,
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index,
                  id: call.id,
                  type: "function",
                  function: { name: call.name, arguments: "" },
                },
              ],
            },
          },
        ],
      }),
    );
    for (const part of [call.args.slice(0, half), call.args.slice(half)])
      frames.push(
        frame({
          ...base,
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index, function: { arguments: part } }] },
            },
          ],
        }),
      );
  });
  if (reply.cutAfter !== undefined) return frames.slice(0, 2 + reply.cutAfter);
  frames.push(
    frame({
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: reply.finish }],
    }),
  );
  if (reply.usage)
    frames.push(frame({ ...base, choices: [], usage: reply.usage }));
  frames.push("data: [DONE]\n\n");
  return frames;
}

/** The same reply as one non-streaming body. */
export function jsonBody(reply: FakeReply): JsonObject {
  const text = (reply.pieces ?? []).join("");
  const message: JsonObject = {
    role: "assistant",
    content: reply.calls?.length && !text ? null : text,
  };
  if (reply.calls?.length)
    message.tool_calls = reply.calls.map((c) => ({
      id: c.id,
      type: "function",
      function: { name: c.name, arguments: c.args },
    }));
  const payload = { id: "cmpl-1", model: "fake-model" };
  if (reply.provider) Object.assign(payload, { provider: reply.provider });
  Object.assign(payload, {
    choices: [
      {
        index: 0,
        finish_reason: reply.finish,
        message,
      },
    ],
  });
  if (reply.usage) Object.assign(payload, { usage: reply.usage });
  return payload;
}

/** Frames, re-cut at odd byte offsets so no event lines up with a read. */
function sseResponse(reply: FakeReply): Response {
  const encoder = new TextEncoder();
  const frames = sseText(reply);
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index === 0 && reply.delayMs) await Bun.sleep(reply.delayMs);
      if (index >= frames.length) {
        controller.close();
        return;
      }
      const piece = encoder.encode(frames[index++]!);
      // Two writes per frame, cut a third of the way in: that lands in the ASCII `data:` prefix, so events are split across reads
      // but never a multi-byte character (stream-client.test.ts splits inside a character at the byte level).
      const cut = Math.max(1, Math.floor(piece.length / 3));
      controller.enqueue(piece.slice(0, cut));
      if (reply.pieceDelayMs) await Bun.sleep(reply.pieceDelayMs);
      controller.enqueue(piece.slice(cut));
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
}

/** Odd wire behavior to reproduce. */
export interface ProxyResponseOptions {
  /** Event stream forwarded whole under a JSON content type, after keep-alive comments. */
  bufferedAsJson?: boolean;
  /** The first streamed request gets an HTML page with status 200. */
  garbageFirst?: boolean;
}

export interface FakeModel {
  url: string;
  requests: JsonObject[];
  stop(): void;
}

/** Serves `replies` in order (the last repeats). `stream` picks the wire form for every reply. */
export function fakeModel(
  replies: FakeReply[] | ((body: JsonObject, n: number) => FakeReply),
  stream: boolean,
  responseOptions: ProxyResponseOptions = {},
): FakeModel {
  const requests: JsonObject[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body = readJsonRecord(await request.json());
      requests.push(body);
      const n = requests.length - 1;
      const reply = !Array.isArray(replies)
        ? replies(body, n)
        : replies[Math.min(n, replies.length - 1)]!;
      if (reply.status) return new Response("fault", { status: reply.status });
      if (responseOptions.garbageFirst && body.stream === true && n === 0)
        return new Response("<html>gateway page</html>", {
          headers: { "content-type": "text/html" },
        });
      if (stream && body.stream === true && responseOptions.bufferedAsJson) {
        // The buffered response: a proxy that read the whole event stream and forwarded it labelled application/json.
        const text = await sseResponse(reply).text();
        return new Response(
          `: OPENROUTER PROCESSING\n\n:${" ".repeat(1024)}\n\n${text}`,
          { headers: { "content-type": "application/json" } },
        );
      }
      if (stream && body.stream === true) return sseResponse(reply);
      if (reply.delayMs) await Bun.sleep(reply.delayMs);
      return Response.json(jsonBody(reply));
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    stop: () => server.stop(true),
  };
}
