import { z } from "zod";
// A reply cut off by the output limit while writing a tool call: the partial call never runs, the model is told once, and the next round is ordinary.
// Real Portal and model HTTP over synthetic servers (the fake model is a real HTTP server, not a mock of the loop).

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { limits } from "../src/config.ts";
import { cutOffNote, runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import {
  readJsonRecord,
  readJsonRecords,
  readOptionalJsonRecord,
  readWire,
} from "./wire-fixture.ts";

// Valid JSON that would write if it ran: a cut-off call must never reach the runtime even when its text happens to parse.
const writeArgs = JSON.stringify({
  code: 'return await tools.call("fixture_write",{value:"bad"})',
});
const cut = (id: string, content: string | null = null) =>
  Response.json({
    usage: { prompt_tokens: 10, completion_tokens: 8 },
    choices: [
      {
        finish_reason: "length",
        message: {
          role: "assistant",
          content,
          tool_calls: [
            {
              id,
              type: "function",
              function: { name: "execute_code", arguments: writeArgs },
            },
          ],
        },
      },
    ],
  });
const search = (id: string) =>
  Response.json({
    usage: { prompt_tokens: 10, completion_tokens: 2 },
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id,
              type: "function",
              function: {
                name: "search_tools",
                arguments: '{"query":"write"}',
              },
            },
          ],
        },
      },
    ],
  });
const stop = (text: string) =>
  Response.json({
    usage: { prompt_tokens: 10, completion_tokens: 3 },
    choices: [
      { finish_reason: "stop", message: { role: "assistant", content: text } },
    ],
  });

async function run(reply: (n: number, body: JsonObject) => Response) {
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      requests.push(body);
      return reply(requests.length, body);
    },
  });
  const agent = createAgentServer({
    name: "Test",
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
    const out = await session
      .promptAndWait("Write the report.")
      .catch((error) => ({ error: String(error) }));
    const calls = session.log.filter((e) => e.payload.type === "toolCall");
    return {
      out,
      requests,
      calls,
      writes: fixture.state.writes,
      log: session.log,
    };
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}

test("a cut-off call never runs and leaves no card; the next round finishes the turn", async () => {
  const r = await run((n) =>
    n === 1 ? cut("big", "Writing the file now. ") : stop("Done in parts."),
  );
  expect(r.writes).toEqual([]);
  expect(r.calls).toHaveLength(0); // no card, so no receipt: the partial call was dropped before dispatch
  expect(r.requests).toHaveLength(2);
  const o = readWire(
    r.out,
    z.looseObject({
      text: z.string(),
      turnEnd: z.looseObject({
        stopReason: z.string(),
        usage: z.json().optional(),
        error: z.looseObject({ message: z.string() }).optional(),
      }),
    }),
  );
  expect(o.turnEnd.stopReason).toBe("endTurn");
  expect(o.text).toContain("Done in parts.");
  const history = JSON.stringify(r.requests[1]!.messages);
  expect(history).not.toContain("fixture_write"); // the partial arguments are not replayed to the model
  const last = readJsonRecords(r.requests[1]!.messages).at(-1)!;
  expect(last).toEqual({ role: "user", content: cutOffNote(writeArgs.length) });
  expect(String(last.content)).toBe(
    `Your last tool call was cut off at ${writeArgs.length} chars by the output limit and did not run. Split the work: write large content to a file in parts, then run a short call.`,
  );
  expect(o.turnEnd.usage).toEqual({ inputTokens: 20, outputTokens: 11 }); // the cut-off request's tokens still count
});

test("two cut-offs in a row end the turn with the existing message and run nothing", async () => {
  const r = await run((n) => cut(`big${n}`));
  expect(r.writes).toEqual([]);
  expect(r.calls).toHaveLength(0);
  expect(r.requests).toHaveLength(2); // one recovery, no loop
  const o = readWire(
    r.out,
    z.looseObject({
      text: z.string(),
      turnEnd: z.looseObject({
        stopReason: z.string(),
        usage: z.json().optional(),
        error: z.looseObject({ message: z.string() }).optional(),
      }),
    }),
  );
  expect(o.turnEnd.stopReason).not.toBe("endTurn");
  expect(o.text).toContain(
    "The model stopped during a tool request. That request was not executed; earlier calls may have completed.",
  );
});

test("the recovery allowance resets after a completed round: cut, tool round, cut, finish", async () => {
  const r = await run((n) =>
    n === 1 || n === 3
      ? cut(`big${n}`)
      : n === 2
        ? search("s1")
        : stop("Finished."),
  );
  expect(r.requests).toHaveLength(4);
  expect(
    r.calls.some(
      (e) =>
        e.payload.type === "toolCall" &&
        String(e.payload.title).includes("search_tools"),
    ),
  ).toBe(true); // the earlier completed call is unaffected
  expect(r.writes).toEqual([]);
  expect(readJsonRecord(readJsonRecord(r.out).turnEnd).stopReason).toBe(
    "endTurn",
  );
});

test("a prose answer cut off by the limit still takes the continuation path, not the cut-off note", async () => {
  const r = await run((n) =>
    n === 1
      ? Response.json({
          choices: [
            {
              finish_reason: "length",
              message: { role: "assistant", content: "The detail is " },
            },
          ],
        })
      : stop("retained."),
  );
  const o = readWire(
    r.out,
    z.looseObject({
      text: z.string(),
      turnEnd: z.looseObject({
        stopReason: z.string(),
        usage: z.json().optional(),
        error: z.looseObject({ message: z.string() }).optional(),
      }),
    }),
  );
  expect(o.text).toBe("The detail is retained.");
  expect(o.turnEnd.stopReason).toBe("endTurn");
  expect(JSON.stringify(r.requests[1]!.messages)).not.toContain("cut off at");
});

test("a cut-off round counts against the round cap", async () => {
  // Cut-off and ordinary tool rounds alternate for as long as the model is asked; a bounded fake stops it at 60 requests so a lost cap fails by count.
  const r = await run((n) =>
    n > 60 ? stop("late") : n % 2 === 1 ? cut(`big${n}`) : search(`s${n}`),
  );
  expect(r.writes).toEqual([]);
  expect(r.requests.length).toBeLessThanOrEqual(limits.modelRounds + 3); // rounds 0..modelRounds plus the answer-only retry without tools and the text-only recovery request
  expect(
    readOptionalJsonRecord(readJsonRecord(r.out).turnEnd)?.stopReason,
  ).toBe("endTurn"); // the model never writes text, so the turn ends with the explicit fallback answer instead of failing
});
