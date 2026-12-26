// Compaction must not commit a summary that makes the next request larger. Scene records (answer chunks, progress, usage) are not part of
// the request, so the measure must not count them: with ~40k chars of them on the covered turns, the numbers and the decision stay the same.
// The history is built by real turns through Portal (real scene, real custom records), then a real compactTurns pass measures it.

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { localRecords } from "../src/local-records.ts";
import { SavedResults } from "../src/saved-results.ts";
import { ensureTerminal } from "../src/scene.ts";
import { compactTurns, type MemorySources } from "../src/turn-memory.ts";
import { readJsonNumber } from "./wire-fixture.ts";

const base = {
  objective: "Finish report",
  constraints: ["Never send mail"],
  decisions: ["Use latest revision"],
  openIssues: ["Verify incomplete search"],
  nextActions: ["Retrieve omitted detail from turn:t0"],
};
const linked = (sources: MemorySources, pad: number) => {
  const notes = {
    ...base,
    openIssues: [
      ...base.openIssues,
      ...Array.from(
        { length: pad },
        (_v, i) => `Open question ${i}: ` + "detail ".repeat(20),
      ),
    ],
  };
  return {
    ...notes,
    evidence: Object.entries(notes).flatMap(([field, value]) =>
      (Array.isArray(value) ? value : [value]).map((_, index) => ({
        field,
        index,
        refs: [sources.turns[0]!.id],
        status: "current",
      })),
    ),
    archives: sources.turns.map((t) => ({
      id: t.id,
      label: "Report planning " + t.order,
      terms: ["handoff"],
    })),
  };
};

async function run(pad: number, withRecords: boolean) {
  const agent = createAgentServer({
    name: "Size",
    capabilities: ["scene.v1"],
    openingPrompt: "Initialize.",
    runTurn: async (ctx) => {
      // The scene is installed by the opening turn, as in Q, so its large bundle is not part of any turn being summarized.
      if (ctx.turnId === "opening") {
        ensureTerminal(ctx);
        return { usage: { inputTokens: 0, outputTokens: 0 } };
      }
      const text = ctx.prompt
        .map((b) => (b.type === "text" ? b.text : ""))
        .join("");
      const sceneId = ensureTerminal(ctx)!;
      if (text.startsWith("COMPACT")) {
        await compactTurns(
          ctx,
          new SavedResults(ctx.history),
          async (_p, _e, _s, sources) => JSON.stringify(linked(sources, pad)),
        );
        ctx.message().text("ok");
        return;
      }
      if (withRecords) {
        for (let i = 0; i < 4; i++)
          ctx.custom(sceneId, "q.answerProgress", {
            version: 1,
            messageId: "m" + text,
            seq: i,
            text: "x".repeat(2500),
            mode: "writing",
          });
        ctx.custom(sceneId, "q.usage", {
          version: 1,
          complete: true,
          inputTokens: 1,
          outputTokens: 1,
        });
      }
      const m = ctx.message();
      m.text("Answer to " + text);
      m.end();
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  try {
    for (let i = 0; i < 6; i++)
      await chat.promptAndWait("Question number " + i);
    await chat.promptAndWait("COMPACT now");
    // Sequence numbers (and so their digits) differ between the two histories; the saving is what the decision turns on.
    return localRecords(chat.log)
      .filter((r) => r.kind === "compactionProgress")
      .map((r) => ({
        outcome: r.outcome,
        reason: r.reason,
        saving:
          readJsonNumber(r.requestCharsBefore) -
          readJsonNumber(r.requestCharsAfter),
      }));
  } finally {
    await chat.close();
    server.stop(true);
  }
}
test("requestChars and the commit decision are identical with and without scene records", async () => {
  const without = await run(0, false);
  const withRecords = await run(0, true);
  expect(without.length).toBeGreaterThan(0);
  // Sequence numbers (and their digit counts) differ between the two histories by a few characters; chunk records would shift it by ~40k.
  expect(withRecords.map((r) => r.outcome)).toEqual(
    without.map((r) => r.outcome),
  );
  for (const [i, r] of withRecords.entries())
    expect(Math.abs(r.saving - without[i]!.saving)).toBeLessThan(50);
});
test("a brief that grows the request is rejected whether or not chunk records exist; they must not pay for the growth", async () => {
  // Grow the brief until it is larger than what it replaces. Without records the commit is then refused.
  const outcomes: { pad: number; plain: string }[] = [];
  let found: number | undefined;
  for (let pad = 0; pad <= 80 && found === undefined; pad++) {
    const r = await run(pad, false);
    outcomes.push({ pad, plain: String(r[0]?.outcome ?? "none") });
    if (r[0]?.outcome === "rejected" && r[0].reason === "request_would_grow")
      found = pad;
  }
  expect(found).toBeDefined();
  const grown = await run(found!, true);
  // ~40k chars of chunk records on the covered turns must not make that same brief look like a saving.
  expect(grown[0]!.outcome).toBe("rejected");
  expect(grown[0]!.reason).toBe("request_would_grow");
  // One step smaller it commits, with records too.
  expect((await run(found! - 1, false))[0]!.outcome).toBe("committed");
  expect((await run(found! - 1, true))[0]!.outcome).toBe("committed");
});
