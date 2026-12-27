// Real ledger, retained results, Portal, HTTP and Bun. Synthetic model/runtime only.
// Pins eligibility exclusions, invalid references, durable retrieval and next-request guidance (HELPERS: q.actions).

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { actionLedger } from "../src/action-ledger.ts";
import { runTurn } from "../src/harness.ts";
import { SavedResults } from "../src/saved-results.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import {
  readJsonRecord,
  readJsonRecords,
  readJsonTexts,
} from "./wire-fixture.ts";

const candidate = {
  action: "Review release",
  owner: "user",
  status: "open",
  basis: "direct",
  resolution: "performed",
  verified: true,
  check:
    "Current record says user review is still required; no completion recorded.",
  sources: ["evidence"],
};
test("only evidenced verified open user actions enter recommendations", () => {
  const saved = new SavedResults([]);
  saved.add("evidence", "record", "Current review required");
  const variants = [
    candidate,
    { ...candidate, status: "completed" },
    { ...candidate, status: "cancelled" },
    { ...candidate, status: "waiting" },
    { ...candidate, status: "unresolved" },
    { ...candidate, owner: "other" },
    { ...candidate, owner: "unknown" },
    { ...candidate, verified: false },
    { ...candidate, sources: [] },
  ];
  const distinct = variants.map((v, i) => ({
    ...v,
    action: i === 0 ? v.action : `Candidate ${i}`,
  }));
  const ledger = actionLedger(
    { candidates: distinct.map((v) => v.action), items: distinct },
    saved,
  );
  expect(readJsonRecords(ledger.recommendations).map((i) => i.action)).toEqual([
    "Review release",
  ]);
  expect(readJsonRecords(ledger.excluded).length).toBe(8);
  for (const change of [
    { sources: ["missing"] },
    { sources: [42] },
    { status: "done" },
    { owner: "Alex" },
    { verified: "yes" },
    { check: "" },
  ])
    expect(() =>
      actionLedger({ items: [{ ...candidate, ...change }] }, saved),
    ).toThrow();
  expect(actionLedger({ items: [] }, saved).recommendations).toEqual([]);
  expect(() =>
    actionLedger({ items: Array(21).fill(candidate) }, saved),
  ).toThrow("at most 20");
});

test("optional ledger records classifications and retains exclusions after restart", async () => {
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      if (
        String(
          readJsonRecords(requests.at(-1)!.messages)[0]?.content,
        ).startsWith("Review the answer for proposed next actions.")
      )
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: '{"actions":[],"claims":[]}',
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        });
      const code = `const converted=q.time({instant:"2026-11-25T02:58:47Z",timeZone:"America/New_York"});if(converted.date!=="2026-11-24"||converted.time!=="9:58:47 PM")throw Error("Wrong local date/time");const source=await results.save({name:"Current record",value:{status:"done"}});await q.actions({candidates:["Repeat completed work","Answer requests","Unnecessary reply","Unclassified commitment"],items:[]});return await q.actions({items:[{action:"Repeat completed work",owner:"user",status:"completed",basis:"direct",resolution:"performed",verified:true,check:"Current record says done",sources:[source.id]},{action:"Answer requests",owner:"user",status:"completed",basis:"absence",verified:true,check:"Partial search returned no matches",sources:[source.id]},{action:"Unnecessary reply",owner:"user",status:"completed",resolution:"not_required",basis:"direct",verified:true,check:"No reply is requested",sources:[source.id]}]});`;
      return Response.json({
        choices: [
          {
            finish_reason: requests.length === 1 ? "tool_calls" : "stop",
            message:
              requests.length === 1
                ? {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "ledger",
                        type: "function",
                        function: {
                          name: "execute_code",
                          arguments: JSON.stringify({ code }),
                        },
                      },
                    ],
                  }
                : { role: "assistant", content: "No verified actions remain." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const agent = createAgentServer({
    name: "Ledger test",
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
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "ledger-test" });
  try {
    const out = await session.promptAndWait("Which actions remain?");
    expect(out.turnEnd.stopReason).toBe("endTurn");
    expect(requests).toHaveLength(2);
    const replay = new SavedResults(session.log);
    const refs = readJsonRecords(
      replay.call("list", { query: "Action verification ledger" }).results,
    );
    expect(refs).toHaveLength(2);
    const retained = refs
      .map((r) => JSON.parse(replay.text(String(r.id))).value)
      .find((v) => v.items.length === 3);
    expect(retained.coverage).toMatchObject({
      complete: false,
      missing: ["Unclassified commitment"],
    });
    expect(retained.items[2].status).toBe("not_needed");
    expect(JSON.stringify(requests[1].messages)).toContain(
      "Unclassified commitment",
    );
    expect(retained.recommendations).toEqual([]);
    expect(retained.excluded[0].status).toBe("completed");
    expect(retained.excluded[1]).toMatchObject({
      status: "unresolved",
      requestedStatus: "completed",
      basis: "absence",
      eligible: false,
    });
    expect(fixture.state.writes).toEqual([]);
    for (const r of requests.slice(0, 2))
      expect(
        readJsonRecords(r.tools).map((t) => readJsonRecord(t.function).name),
      ).toEqual(["search_tools", "execute_code"]);
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

test("search absence cannot become completed work even when the model marks it verified", () => {
  const saved = new SavedResults([]);
  saved.add(
    "evidence",
    "partial search",
    JSON.stringify({ items: [], hasMore: true }),
  );
  for (const coverage of ["partial", "complete", "unknown"])
    for (const verified of [true, false]) {
      const ledger = actionLedger(
        {
          items: [
            {
              ...candidate,
              status: "completed",
              basis: "absence",
              verified,
              check: `No matches found; coverage ${coverage}`,
            },
          ],
        },
        saved,
      );
      expect(ledger.recommendations).toEqual([]);
      expect(readJsonRecords(ledger.items)[0]).toMatchObject({
        status: "unresolved",
        requestedStatus: "completed",
        basis: "absence",
        verified: false,
        eligible: false,
      });
    }
  const { basis: _, ...withoutBasis } = candidate;
  for (const item of [
    { ...candidate, status: "completed", basis: "unknown" },
    { ...withoutBasis, status: "completed" },
  ])
    expect(
      readJsonRecords(actionLedger({ items: [item] }, saved).items)[0]!.status,
    ).toBe("unresolved");
  saved.add(
    "done",
    "current item",
    JSON.stringify({ id: "release", status: "completed" }),
  );
  const direct = actionLedger(
    {
      items: [
        {
          ...candidate,
          sources: ["done"],
          status: "completed",
          check: "Exact item marked done in a partially searched collection",
        },
      ],
    },
    saved,
  );
  expect(readJsonRecords(direct.items)[0]!.status).toBe("completed");
  expect(direct.recommendations).toEqual([]);
  expect(
    readJsonRecords(
      actionLedger(
        { items: [{ ...candidate, status: "completed", verified: false }] },
        saved,
      ).items,
    )[0]!.status,
  ).toBe("unresolved");
});

// Regression: an answered question is not proof the user sent a reply.
test("unnecessary actions remain distinct from performed actions after retained-result replay", () => {
  const saved = new SavedResults([]);
  saved.add(
    "evidence",
    "thread",
    "Question answered; no further reply requested",
  );
  const items = [
    {
      ...candidate,
      action: "Reply",
      status: "completed",
      resolution: "not_required",
    },
    {
      ...candidate,
      action: "Delivered",
      status: "completed",
      resolution: "performed",
    },
    {
      ...candidate,
      action: "Unproven",
      status: "completed",
      resolution: "unknown",
    },
  ];
  const ledger = actionLedger(
    { candidates: items.map((i) => i.action), items },
    saved,
  );
  expect(readJsonRecords(ledger.items).map((i) => i.status)).toEqual([
    "not_needed",
    "completed",
    "unresolved",
  ]);
  expect(ledger.recommendations).toEqual([]);
  saved.add("ledger", "Action verification ledger", JSON.stringify(ledger));
  expect(JSON.parse(saved.text("ledger")).items[0].status).toBe("not_needed");
  for (const basis of ["absence", "unknown"])
    expect(
      readJsonRecords(
        actionLedger(
          {
            items: [
              {
                ...candidate,
                status: "not_needed",
                resolution: "not_required",
                basis,
              },
            ],
          },
          saved,
        ).items,
      )[0]!.status,
    ).toBe("unresolved");
  expect(() =>
    actionLedger({ items: [{ ...candidate, resolution: "maybe" }] }, saved),
  ).toThrow("resolution");
});

test("coverage withholds recommendations until every registered candidate is classified", () => {
  const saved = new SavedResults([]);
  saved.add("evidence", "record", "review and rollout");
  const first = actionLedger(
    { candidates: ["Review release", "Rollout"], items: [candidate] },
    saved,
  );
  expect(first.coverage).toMatchObject({
    complete: false,
    missing: ["Rollout"],
    unregistered: [],
  });
  expect(first.recommendations).toEqual([]);
  const dropped = actionLedger(
    { candidates: ["Review release"], items: [candidate] },
    saved,
    readJsonTexts(first.candidates),
  );
  expect(dropped.coverage).toMatchObject({
    complete: false,
    missing: ["Rollout"],
  });
  expect(dropped.recommendations).toEqual([]);
  const complete = actionLedger(
    {
      items: [
        candidate,
        { ...candidate, action: "Rollout", status: "unresolved" },
      ],
    },
    saved,
    readJsonTexts(first.candidates),
  );
  expect(complete.coverage).toMatchObject({
    complete: true,
    missing: [],
    unregistered: [],
  });
  expect(
    readJsonRecords(complete.recommendations).map((x) => x.action),
  ).toEqual(["Review release"]);
  const legacy = actionLedger({ items: [candidate] }, saved);
  expect(legacy.coverage).toMatchObject({
    complete: false,
    unregistered: ["Review release"],
  });
  expect(legacy.recommendations).toEqual([]);
  expect(
    actionLedger({ candidates: [], items: [] }, saved).coverage,
  ).toMatchObject({ complete: true });
  for (const candidates of [
    ["A", "A"],
    [""],
    [42],
    Array.from({ length: 21 }, (_, i) => String(i)),
  ])
    expect(() => actionLedger({ candidates, items: [] }, saved)).toThrow(
      "candidates",
    );
  expect(() => actionLedger({ items: [candidate, candidate] }, saved)).toThrow(
    "once",
  );
});

// Full classifications persist; only redundant copies disappear from the model-facing projection.
test("compact ledger view retains classifications and sources once without changing eligibility", async () => {
  const { ledgerView } = await import("../src/action-ledger.ts");
  const saved = new SavedResults([]);
  saved.add("evidence", "record", "review required");
  const ledger = actionLedger(
    {
      candidates: ["Review release", "Wait"],
      items: [
        candidate,
        {
          ...candidate,
          action: "Wait",
          status: "unresolved",
          verified: false,
          check: "Owner unknown",
        },
      ],
    },
    saved,
  );
  const view = ledgerView(ledger);
  expect(view.items).toEqual(ledger.items);
  expect(view.coverage).toEqual(ledger.coverage);
  expect(view.recommend).toEqual(["Review release"]);
  expect(JSON.stringify(view).split("Owner unknown")).toHaveLength(2);
  expect(view.excluded).toBeUndefined();
  expect(view.recommendations).toBeUndefined();
  expect(JSON.stringify(view).length).toBeLessThan(
    JSON.stringify(ledger).length,
  );
});
