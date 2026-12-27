import { expect, test } from "bun:test";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { limits } from "../src/config.ts";
import { history, runTurn } from "../src/harness.ts";
import { MODEL_CALL_TITLE } from "../src/history.ts";
import {
  ContextProjector,
  completedResult,
  FLOOR_OVERFLOW_MESSAGE,
  type ProjectionMessage,
} from "../src/model-results.ts";
import { modelResult } from "../src/result-offload.ts";
import {
  referencedResult,
  type SavedResult,
  SavedResults,
} from "../src/saved-results.ts";
import { stableDigest } from "../src/turn-memory.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
// Large tool results are saved when they arrive; the history keeps a bounded preview and the saved-result reference.
// Synthetic fixtures with the sizes of a hosted chat (PostHog MCP results up to 588k chars in one turn): no private content.
import { readJsonText, readWire } from "./wire-fixture.ts";

let seq = 0;
const ev = (
  payload: AgentEvent["payload"],
  kind: "agent" | "user" = "agent",
): AgentEvent => {
  const options = { sessionId: "synthetic" };
  if (payload.type === "echoCommand" && "turnId" in payload.command)
    Object.assign(options, { commandId: payload.command.turnId });
  const optionsWithDetails = Object.assign(options, {
    createdAt: "2026-01-01T00:00:00Z",
    sequence: ++seq,
    sender: { kind },
    payload,
  });
  return optionsWithDetails;
};
const prompt = (turnId: string, text: string) => [
  ev(
    {
      type: "echoCommand",
      command: { type: "prompt", turnId, content: [{ type: "text", text }] },
    },
    "user",
  ),
  ev({ type: "turnStart", turnId }),
];
const words = (n: number, w = "synthetic") =>
  `${w} `.repeat(Math.ceil(n / (w.length + 1))).slice(0, n);

/** An execute_code answer whose `value` carries `rows` rows of `rowChars` characters (a provider's list result). */
const answer = (rows: number, rowChars: number, extra: JsonObject = {}) =>
  JSON.stringify({
    status: "completed",
    stdout: "",
    stderr: "",
    truncated: false,
    calls: [{ name: "posthog_query", status: "completed" }],
    value: {
      results: Array.from({ length: rows }, (_, i) => ({
        id: i,
        body: words(rowChars, `R${i}`),
      })),
      next: null,
    },
    approvals: [{ name: "posthog_query", outcome: "completed" }],
    ...extra,
  });

function turnWith(
  turnId: string,
  results: string[],
  ended = false,
): AgentEvent[] {
  const out: AgentEvent[] = prompt(turnId, "Look at the events.");
  results.forEach((text, i) => {
    const id = `${turnId}-root-${i}`;
    out.push(
      ev({
        type: "toolCall",
        turnId,
        toolCallId: id,
        toolName: "execute_code",
        status: "pending",
        title: MODEL_CALL_TITLE + "execute_code",
        input: { code: `return await tools.call("posthog_query",{n:${i}})` },
      }),
    );
    out.push(
      ev({
        type: "toolCall",
        turnId,
        toolCallId: id,
        toolName: "execute_code",
        status: "completed",
        title: MODEL_CALL_TITLE + "execute_code",
        input: { code: `return await tools.call("posthog_query",{n:${i}})` },
        output: {},
        content: [{ type: "text", text }],
      }),
    );
  });
  if (ended)
    out.push(
      ev({
        type: "messageEnd",
        turnId,
        messageId: `m-${turnId}`,
        content: [{ type: "text", text: "Done." }],
      }),
      ev({
        type: "turnEnd",
        turnId,
        stopReason: "endTurn",
      }),
    );
  return out;
}
const messagesOf = (events: AgentEvent[]) =>
  history({ history: events, fileBase: [] }, new SavedResults(events));
const resultMessages = (events: AgentEvent[]) =>
  messagesOf(events).filter((m) => m.result === true);
const size = <T>(m: T) => JSON.stringify(m).length;

test("a 588k-char MCP result enters the history under the threshold, with the ref, size and shape", () => {
  const big = answer(1500, 380); // ~588k characters, the size PostHog returned in a hosted chat
  expect(big.length).toBeGreaterThan(580_000);
  const [message] = resultMessages(turnWith("t1", [big]));
  const content = message!.content!;
  expect(content.length).toBeLessThanOrEqual(limits.resultInlineChars);
  const shown = JSON.parse(content);
  expect(shown).toMatchObject({
    resultOffloaded: true,
    totalChars: big.length,
    status: "completed",
    untrusted: true,
  });
  expect(shown.savedResult).toMatchObject({ id: "t1-root-0", available: true });
  expect(shown["shape"].value).toBe("object{results,next}");
  expect(shown["shape"]["value contains"].results).toBe("array[1500]");
  expect(shown.read).toContain("results.read({id,offset,length:4000})");
  expect(shown.head).toBe(big.slice(0, shown.head.length));
  expect(shown.tail).toBe(big.slice(big.length - shown.tail.length));
  // the receipts that say what happened stay whole
  expect(shown.approvals).toEqual([
    { name: "posthog_query", outcome: "completed" },
  ]);
});

test("a read-back by range returns the exact bytes; paging the saved result reassembles the original", () => {
  const big = answer(1500, 380);
  const events = turnWith("t1", [big]);
  const saved = new SavedResults(events);
  const page = saved.call("read", {
    id: "t1-root-0",
    offset: 123_456,
    length: 4000,
  });
  expect(page.text).toBe(big.slice(123_456, 127_456));
  expect(page.totalChars).toBe(big.length);
  expect(saved.call("search", { id: "t1-root-0", query: "R1499 " }).match).toBe(
    big.indexOf("R1499 "),
  );
  let rebuilt = "";
  for (let offset: number | null = 0; offset !== null; ) {
    const part = saved.call("read", { id: "t1-root-0", offset, length: 4000 });
    rebuilt += readJsonText(part.text);
    offset = readWire(part.nextOffset, z.union([z.number(), z.null()]));
  }
  expect(rebuilt).toBe(big);
});

test("small results are unchanged, byte for byte", () => {
  const small = answer(3, 200);
  expect(small.length).toBeLessThan(limits.resultInlineChars);
  const [message] = resultMessages(turnWith("t1", [small]));
  const ref = new SavedResults(turnWith("t1", [small])).ref("t1-root-0");
  expect(message!.content!).toBe(referencedResult(small, ref));
  expect(JSON.parse(message!.content!).resultOffloaded).toBeUndefined();
  // exactly at the threshold is still inline; one over is offloaded
  const edge = words(limits.resultInlineChars, "e");
  expect(
    modelResult(edge, {
      id: "x",
      source: "s",
      chars: edge.length,
      bytes: edge.length,
      available: true,
      reason: null,
    }),
  ).toBe(
    referencedResult(edge, {
      id: "x",
      source: "s",
      chars: edge.length,
      bytes: edge.length,
      available: true,
      reason: null,
    }),
  );
  expect(
    JSON.parse(
      modelResult(edge + "e", {
        id: "x",
        source: "s",
        chars: 1,
        bytes: 1,
        available: true,
        reason: null,
      }),
    ).resultOffloaded,
  ).toBe(true);
});

test("receipts survive, and a result that was not retained is never replaced by a pointer", () => {
  const ref: SavedResult = {
    id: "r1",
    source: "execute_code",
    chars: 90_000,
    bytes: 90_000,
    available: true,
    reason: null,
  };
  const big = answer(300, 300, {
    localWrites: [{ tool: "files.write", path: "out.csv" }],
    localWritesNote: "Do not redo them.",
    warning: "partial source",
  });
  const shown = JSON.parse(modelResult(big, ref));
  expect(shown.localWrites).toEqual([{ tool: "files.write", path: "out.csv" }]);
  expect(shown.status).toBe("completed");
  expect(shown.warning).toBe("partial source"); // a short non-receipt field stays; only bulk is left to the saved copy
  const refused: SavedResult = {
    ...ref,
    available: false,
    reason: "Saved-result count limit reached",
  };
  expect(modelResult(big, refused)).toBe(referencedResult(big, refused));
  expect(modelResult(big, undefined)).toBe(referencedResult(big, undefined));
});

test("plain text results are offloaded too, with head and tail and no shape", () => {
  const ref: SavedResult = {
    id: "r2",
    source: "search",
    chars: 50_000,
    bytes: 50_000,
    available: true,
    reason: null,
  };
  const text = `START ${words(50_000)} END`;
  const shown = JSON.parse(modelResult(text, ref));
  expect(shown.resultOffloaded).toBe(true);
  expect(shown["shape"]).toBeUndefined();
  expect(shown.head.startsWith("START")).toBe(true);
  expect(shown.tail.endsWith("END")).toBe(true);
});

test("the threshold is the one in limits and is configurable", () => {
  expect(limits.resultInlineChars).toBe(8000);
  const ref: SavedResult = {
    id: "r3",
    source: "s",
    chars: 3000,
    bytes: 3000,
    available: true,
    reason: null,
  };
  const text = JSON.stringify({ status: "completed", value: words(3000) });
  expect(JSON.parse(modelResult(text, ref)).resultOffloaded).toBeUndefined();
  expect(JSON.parse(modelResult(text, ref, 2000)).resultOffloaded).toBe(true);
});

test("the brief digest does not depend on results, and a log written before this still reads", () => {
  const big = turnWith("t1", [answer(1500, 380)], true);
  const small = turnWith("t1", [answer(2, 10)], true);
  // stableDigest vouches for prompts, answers and call ids only (version 4 records stay valid)
  const strip = (events: AgentEvent[]) =>
    events.map((e) => ({ ...e, sequence: 0 }));
  expect(stableDigest(strip(big))).toBe(stableDigest(strip(small)));
  // the saved copy is rebuilt from the durable event text, not from anything this change adds
  expect(new SavedResults(big).text("t1-root-0")).toBe(answer(1500, 380));
});

test("an ended turn's offloaded result drops its preview but keeps receipts, size, shape and the ref", () => {
  const [message] = resultMessages(turnWith("t1", [answer(1500, 380)], true));
  const shown = JSON.parse(message!.content!);
  expect(shown.resultOffloaded).toBe(true);
  expect(shown.head).toBeUndefined();
  expect(shown.tail).toBeUndefined();
  expect(shown.completedTurnCompacted).toBe(true);
  expect(shown.savedResult.id).toBe("t1-root-0");
  expect(shown.totalChars).toBeGreaterThan(580_000);
  expect(message!.content!.length).toBeLessThan(3000);
  expect(completedResult(message!.content!)).toBe(message!.content!);
});

test("a long turn with several large results stays under the 120k budget with no floor overflow", () => {
  const results = Array.from({ length: 10 }, (_, i) => answer(200, 300 + i)); // ten ~60k results: 600k characters in one turn
  const events = turnWith("t1", results);
  const messages = messagesOf(events);
  expect(size(messages)).toBeLessThan(limits.contextChars);
  const projector = new ContextProjector(limits.contextChars);
  const wire = projector.project(messages);
  expect(size(wire)).toBeLessThanOrEqual(limits.contextChars);
  // every result still carries its reference and is not an emergency receipt
  const text = JSON.stringify(wire);
  for (let i = 0; i < 10; i++) expect(text).toContain(`t1-root-${i}`);
  expect(text).not.toContain("Emergency reduction");
  expect(() => projector.project(messages)).not.toThrow(FLOOR_OVERFLOW_MESSAGE);
});

test("end to end: a 588k-char MCP schema result reaches the next model request as a preview and ref, readable in full", async () => {
  const priorAudit = limits.auditBytes;
  limits.auditBytes = 1024 * 1024; // the store admits a result this large only under a raised durable limit
  const fixture = runtimeFixture();
  fixture.state.schemaDetail = words(588_000, "schema");
  const requests: {
    messages: { role: string; content?: unknown; tool_call_id?: string }[];
  }[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(
        readWire(
          await req.json(),
          z.looseObject({
            messages: z.array(
              z.looseObject({
                role: z.string(),
                content: z.json().optional(),
                tool_call_id: z.string().optional(),
              }),
            ),
          }),
        ),
      );
      if (requests.length === 1)
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "s1",
                    type: "function",
                    function: {
                      name: "search_tools",
                      arguments: '{"query":"fixture_write"}',
                    },
                  },
                ],
              },
            },
          ],
        });
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Read it." },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    },
  });
  const agent = createAgentServer({
    name: "offload",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  try {
    const out = await session.promptAndWait("Find the write tool.");
    expect(out.turnEnd.stopReason).toBe("endTurn");
    expect(requests).toHaveLength(2);
    const tool = requests[1]!.messages.find((m) => m.role === "tool")!;
    const shown = JSON.parse(String(tool.content));
    expect(String(tool.content).length).toBeLessThanOrEqual(
      limits.resultInlineChars,
    );
    expect(shown.resultOffloaded).toBe(true);
    expect(shown.totalChars).toBeGreaterThan(588_000);
    const saved = new SavedResults(session.log);
    const original = saved.text(shown.savedResult.id);
    expect(original.length).toBe(shown.totalChars);
    expect(
      saved.call("read", {
        id: shown.savedResult.id,
        offset: 300_000,
        length: 4000,
      }).text,
    ).toBe(original.slice(300_000, 304_000));
    expect(size(requests[1])).toBeLessThan(limits.contextChars);
  } finally {
    limits.auditBytes = priorAudit;
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 30000);
