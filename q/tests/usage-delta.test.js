// q.usage emits one changed record per event (scene folds them), still reads old full-list events, hides totals on a mid-turn replay,
// and reports the known part of a partly unreported turn as incomplete, never as a total.
import { expect, test } from "bun:test";
import {
  foldUsage,
  incompleteTurnUsage,
  turnUsage,
} from "../scene/request-usage.js";
import {
  createTerminalState,
  incompleteLabel,
  reduceEvent,
} from "../scene/terminal.js";
import { ModelUsage } from "../src/usage.ts";
import { terminalState, withTerminal } from "./terminal-dom.js";

const reply = (i, usage = true) =>
  JSON.stringify(
    (() => {
      const output = {
        model: "work-model",
        provider: "Amazon Bedrock",
        choices: [
          {
            finish_reason: "tool_calls",
            message: { tool_calls: [{ id: `c${i}` }] },
          },
        ],
      };
      if (usage)
        Object.assign(output, {
          usage: { prompt_tokens: 1000 + i, completion_tokens: 50 + i },
        });
      return output;
    })(),
  );
async function turn(requests, missing = -1) {
  const events = [];
  const meter = new ModelUsage((s) => events.push(s));
  for (let i = 0; i < requests; i++)
    await meter.request(async () => reply(i, i !== missing));
  return { events, meter };
}
const ledgerTurn = (events, from = 0) => ({
  usage: events.slice(from).reduce((u, d) => foldUsage(u, d), undefined),
});

test("a 19-request turn emits one record per event, far smaller than the old full-list events, and folds to the same list", async () => {
  const { events, meter } = await turn(19);
  expect(events.length).toBe(38); // pending then received, per request
  for (const e of events)
    expect(Object.keys(e.record).length).toBeGreaterThan(0);
  expect(events.every((e) => !("records" in e))).toBe(true);
  // What the old format sent: every record so far on each event.
  let oldBytes = 0;
  const sofar = [];
  for (const e of events) {
    const i = sofar.findIndex((r) => r.request === e.record.request);
    if (i >= 0) sofar[i] = e.record;
    else sofar.push(e.record);
    oldBytes += JSON.stringify({
      version: 1,
      requests: e.requests,
      complete: e.complete,
      records: sofar,
      inputTokens: e.inputTokens,
      outputTokens: e.outputTokens,
    }).length;
  }
  const newBytes = events.reduce((n, e) => n + JSON.stringify(e).length, 0);
  expect(newBytes).toBeLessThan(oldBytes / 5);
  console.log(
    `q.usage 19 requests: ${events.length} events, new ${newBytes} bytes, old format ${oldBytes} bytes; last event new ${JSON.stringify(events.at(-1)).length} vs old ${JSON.stringify({ version: 1, records: sofar }).length}`,
  );
  const folded = ledgerTurn(events).usage;
  expect(folded.records.map((r) => r.request)).toEqual(
    Array.from({ length: 19 }, (_, i) => i + 1),
  );
  expect(
    folded.records.every(
      (r) => r.status === "received" && r.provider === "Amazon Bedrock",
    ),
  ).toBe(true);
  expect(turnUsage({ usage: folded })).toEqual(meter.total());
  expect(folded.inputTokens).toBe(meter.total().inputTokens);
});

test("the scene rebuilds the list through reduceEvent, replaying an event twice changes nothing, and an old full-list event still reads", async () => {
  const { events } = await turn(3);
  const state = createTerminalState();
  let seq = 0;
  const send = (payload) => {
    const e = {
      sequence: ++seq,
      createdAt: new Date(seq * 1000).toISOString(),
      payload,
    };
    reduceEvent(state, e);
    reduceEvent(state, e);
  };
  send({
    type: "echoCommand",
    command: { type: "prompt", turnId: "t", content: [] },
  });
  for (const data of events)
    send({ type: "custom", turnId: "t", name: "q.usage", data });
  expect(state.metricsLedger.turns.get("t").usage.records.length).toBe(3);
  expect(turnUsage(state.metricsLedger.turns.get("t"))).toEqual({
    inputTokens: 3003,
    outputTokens: 153,
  });
  // A chat recorded before this change holds version-1 events with the whole list.
  const old = {
    version: 1,
    requests: 2,
    complete: true,
    inputTokens: 30,
    outputTokens: 4,
    records: [
      {
        request: 1,
        kind: "tools",
        status: "received",
        inputTokens: 10,
        outputTokens: 1,
      },
      {
        request: 2,
        kind: "answer",
        status: "received",
        inputTokens: 20,
        outputTokens: 3,
      },
    ],
  };
  send({
    type: "echoCommand",
    command: { type: "prompt", turnId: "old", content: [] },
  });
  send({ type: "custom", turnId: "old", name: "q.usage", data: old });
  expect(turnUsage(state.metricsLedger.turns.get("old"))).toEqual({
    inputTokens: 30,
    outputTokens: 4,
  });
});

test("a replay that starts mid-turn hides the total instead of understating it", async () => {
  const { events } = await turn(5);
  expect(turnUsage(ledgerTurn(events))).toEqual({
    inputTokens: 5010,
    outputTokens: 260,
  });
  const partial = ledgerTurn(events, 6); // joined after request 3
  expect(partial.usage.requests).toBe(5);
  expect(partial.usage.records.length).toBeLessThan(5);
  expect(turnUsage(partial)).toBeNull();
  expect(incompleteTurnUsage(partial)).toBeNull();
});

test("a turn with one unreported request reports the known part flagged incomplete, never a total", async () => {
  const { events, meter } = await turn(4, 2);
  expect(meter.total()).toBeUndefined();
  const last = events.at(-1);
  expect(last).toMatchObject({
    complete: false,
    incomplete: true,
    knownInputTokens: 3 * 1000 + 0 + 1 + 3,
    knownOutputTokens: 150 + 0 + 1 + 3,
    unknownRequests: 1,
  });
  expect("inputTokens" in last || "outputTokens" in last).toBe(false);
  const t = ledgerTurn(events);
  expect(turnUsage(t)).toBeNull();
  expect(incompleteTurnUsage(t)).toEqual({
    inputTokens: 3004,
    outputTokens: 154,
    unknownRequests: 1,
  });
  expect(incompleteLabel(incompleteTurnUsage(t))).toBe(
    "≥ 3,004 in · ≥ 154 out · incomplete",
  );
  // Not shown while a request is pending, nor when nothing is known, nor when everything is.
  expect(
    incompleteTurnUsage({
      usage: {
        records: [
          ...t.usage.records,
          { request: 5, kind: "tools", status: "pending" },
        ],
      },
    }),
  ).toBeNull();
  expect(
    incompleteTurnUsage({
      usage: { records: [{ request: 1, kind: "tools", status: "received" }] },
    }),
  ).toBeNull();
  expect(incompleteTurnUsage(ledgerTurn((await turn(2)).events))).toBeNull();
  const complete = events.at(-1);
  expect(complete.knownInputTokens).toBeDefined();
});

test("the receipt draws the incomplete label only where the exact total is absent", async () => {
  const labelsFor = async (missing) => {
    const { events } = await turn(3, missing);
    const scene = terminalState([
      {
        type: "echoCommand",
        command: { type: "prompt", turnId: "t", content: [] },
      },
      ...events.map((data) => ({
        type: "custom",
        turnId: "t",
        name: "q.usage",
        data,
      })),
      { type: "turnEnd", turnId: "t", stopReason: "endTurn" },
    ]);
    let labels = [];
    await withTerminal(scene, (root) => {
      labels = [...root.querySelector(".receipt").children].map(
        (node) => node.textContent,
      );
    });
    return labels.filter((label) => label.includes(" in · "));
  };

  expect(await labelsFor(-1)).toEqual(["3,003 in · 153 out"]);
  expect(await labelsFor(1)).toEqual(["≥ 2,002 in · ≥ 102 out · incomplete"]);
});
