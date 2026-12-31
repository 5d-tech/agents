// The real harness and projector run against a scripted HTTP model and a fake runtime.
// Word-budget revisions and length continuations preserve the draft's evidence when extending or rebuilding a request.
// A follow-up that cannot fit is withheld and the draft is kept. See the request projection rules in docs/ARCHITECTURE.md.

import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import system from "../prompts/system.md" with { type: "text" };
import { limits } from "../src/config.ts";
import { runTurn } from "../src/harness.ts";
import { localRecords } from "../src/local-records";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

// The fixed-fill fixtures below were tuned against a 27,833-character system prompt. Across five tool results,
// the shift compensates for changes in the prompt's length.
const PROMPT_BASE = 27833;
const SHIFT = Math.round((system.length - PROMPT_BASE) / 5);

// Keep results inline during each sweep so it exercises the projector. Other tests
// rely on the normal offload threshold.
let previousResultInlineChars: number;
beforeEach(() => {
  previousResultInlineChars = limits.resultInlineChars;
  limits.resultInlineChars = 1e9;
});
afterEach(() => {
  limits.resultInlineChars = previousResultInlineChars;
});

const EVIDENCE = "ONLY-EVIDENCE-publish-receipt-sha256-9f2c";
type Mode = "revision" | "continuation";
async function run(
  mode: Mode,
  rounds: number,
  fill: number,
  draftChars = 0,
  unit = "word ",
  argPad = 0,
  extraDeps: Partial<Parameters<typeof runTurn>[1]> = {},
  via: "direct" | "broker" = "direct",
  evidenceArgPad = argPad,
) {
  fill -= SHIFT;
  const EPAD = fill;
  const f = runtimeFixture();
  const requests: JsonObject[] = [];
  const call = (id: string, code: string) => ({
    finish_reason: "tool_calls",
    message: {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id,
          type: "function",
          function: {
            name: "execute_code",
            arguments: JSON.stringify({ code }),
          },
        },
      ],
    },
  });
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      const n = requests.length;
      if (n <= rounds)
        return Response.json({
          choices: [
            call(
              `fill-${n}`,
              `/*${"a".repeat(argPad)}*/ return {pad:"${String(n)}".repeat(${fill})}`,
            ),
          ],
        });
      if (n === rounds + 1)
        return Response.json({
          choices: [
            call(
              "evidence",
              `/*${"a".repeat(evidenceArgPad)}*/ const a="${EVIDENCE.slice(0, 5)}",b="${EVIDENCE.slice(5)}"; return {note:a+b,pad:"e".repeat(${EPAD})}`,
            ),
          ],
        });
      if (n === rounds + 2)
        return Response.json({
          choices: [
            {
              finish_reason: mode === "continuation" ? "length" : "stop",
              message: {
                role: "assistant",
                content: draftChars
                  ? unit.repeat(draftChars / unit.length)
                  : mode === "continuation"
                    ? "The receipt says "
                    : "One two three four five six seven eight nine ten eleven twelve.",
              },
            },
          ],
        });
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content:
                mode === "continuation"
                  ? "the file is published."
                  : "Published; receipt seen.",
            },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: f.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via,
          aliases: {},
        },
        ...extraDeps,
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
    const out = await session.promptAndWait(
      mode === "revision"
        ? "Look at the file and answer in at most 5 words."
        : "Look at the file and answer.",
    );
    return { requests, out };
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    f.server.stop(true);
  }
}
const wire = (r: JsonObject) => readJsonRecords(r.messages);
// The evidence exists only in the tool RESULT: the code that produced it is built from two halves, so the literal never sits in a call's arguments.

const evidenceIn = (r: JsonObject) =>
  JSON.stringify(wire(r)).includes(EVIDENCE);

/** Measure the current prompt, tool schemas and framing before sizing all five inline results. */
async function fillForDraft(mode: Mode) {
  const probeFill = 6000;
  const { requests } = await run(mode, 4, probeFill);
  expect(requests).toHaveLength(7);
  const probe = requests[5];
  expect(JSON.stringify(wire(probe))).not.toContain("Context compaction");
  // At 81,000 chars the draft arrives below the 70% projector mark. The test's next request can cross it.
  return probeFill + Math.floor((81000 - JSON.stringify(probe).length) / 5);
}

const FILL_OFFSETS = [-200, -150, -100, -50, 0, 50, 100, 150, 200];
test.each([
  "revision",
  "continuation",
])("the %s request extends the exact request that produced the draft and keeps its evidence", async (mode) => {
  const center = await fillForDraft(mode);
  const draftText = "word ".repeat(1000);
  for (const offset of FILL_OFFSETS) {
    const fill = center + offset;
    const { requests, out } = await run(mode, 4, fill, draftText.length);
    expect(requests).toHaveLength(7);
    const draft = requests[5];
    const next = requests[6];
    expect(JSON.stringify(wire(draft)), `fill ${fill}`).not.toContain(
      "Context compaction",
    );
    expect(evidenceIn(draft), `fill ${fill}`).toBe(true);
    const base = wire(draft);
    expect(wire(next).slice(0, base.length), `fill ${fill}`).toEqual(base);
    expect(wire(next), `fill ${fill}`).toHaveLength(base.length + 2);
    // The follow-up crosses the projector's high mark and still fits the hard budget.
    const nextChars = JSON.stringify(next).length;
    expect(nextChars).toBeGreaterThan(limits.contextChars * 0.7);
    expect(nextChars).toBeLessThanOrEqual(limits.contextChars);
    expect(evidenceIn(next), `fill ${fill}`).toBe(true);
    expect(next.tools).toEqual(draft.tools);
    expect(next.tools).not.toEqual([]);
    expect(next.tool_choice).toBe("none");
    expect(out.turnEnd.stopReason).toBe("endTurn");
    expect(out.text).toBe(
      mode === "revision"
        ? "Published; receipt seen."
        : `${draftText}the file is published.`,
    );
  }
}, 20000);

test.each([
  "revision",
  "continuation",
])("a %s too large to append is rebuilt with the draft's last batch still protected", async (mode) => {
  const fill = await fillForDraft(mode);
  const draftChars = 45000;
  const { requests, out } = await run(mode, 4, fill, draftChars);
  expect(requests).toHaveLength(7);
  const draft = requests[5];
  const next = requests[6];
  expect(JSON.stringify(wire(draft))).not.toContain("Context compaction");
  expect(evidenceIn(draft)).toBe(true);
  expect(JSON.stringify(draft).length + draftChars).toBeGreaterThan(
    limits.contextChars,
  );
  expect(JSON.stringify(next).length).toBeLessThanOrEqual(limits.contextChars);
  expect(wire(next).at(-1)?.content).toContain(
    mode === "revision"
      ? "Revise the draft"
      : "Continue the interrupted answer",
  );
  expect(JSON.stringify(wire(next))).toContain("Context compaction");
  // The evidence the draft used is still there, whole, in the rebuilt request.
  expect(evidenceIn(next)).toBe(true);
  expect(out.turnEnd.stopReason).toBe("endTurn");
});

test.each([
  "revision",
  "continuation",
])("a %s that cannot fit even with the last batch protected is not sent, and the draft is kept", async (mode) => {
  const { requests, out } = await run(mode, 4, 10500, 125000);
  expect(requests).toHaveLength(6); // no follow-up request
  expect(out.turnEnd.stopReason).not.toBe("endTurn");
  expect(out.text).toContain("word ".repeat(10));
  expect(out.text).toContain(
    mode === "revision"
      ? "did not meet the requested word budget"
      : "did not fit the context budget",
  );
  // The note comes after the draft it speaks of ("above"), and says so; it must not claim the draft follows.
  if (mode === "revision") {
    expect(out.text.indexOf("word ".repeat(10))).toBeLessThan(
      out.text.indexOf("did not meet the requested word budget"),
    );
    expect(out.text).toContain("the original draft above is unchanged");
    expect(out.text).not.toContain("draft follows");
  }
});

test("the fit check counts UTF-8 bytes: a non-ASCII draft that fits in characters but not in bytes is not appended whole", async () => {
  // About 29.5k characters of "é" are 112k characters but 140k bytes on this request (30k sat on the edge of the 120k byte ceiling: a longer system prompt, such as the live-window lines of Dec 2, moved it).
  // (Bytes are checked only with a contextCeiling; without one a follow-up is held to characters, like the main request.)
  const { requests, out } = await run("revision", 4, 10500, 29500, "éééé ", 0, {
    contextCeiling: 120000 as const,
    contextCapacity: async () => ({
      contextWindow: 120000 + 28672,
      maxTokens: 8192,
    }),
  });
  expect(requests).toHaveLength(7);
  const next = requests[6]!;
  expect(
    JSON.stringify(wire(requests[5]!)).length + JSON.stringify(next).length,
  ).toBeGreaterThan(0);
  expect(Buffer.byteLength(JSON.stringify(next))).toBeLessThanOrEqual(
    limits.contextChars,
  );
  expect(evidenceIn(next)).toBe(true);
  expect(out.turnEnd.stopReason).toBe("endTurn");
  // every follow-up that was sent fits in bytes, not only in characters (the follow-up here is the rebuilt one: the draft did not fit whole)
  for (const r of requests.slice(5))
    expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThanOrEqual(
      limits.contextChars,
    );
});

test.each([
  ["revision", 20000],
  ["revision", 30000],
  ["revision", 40000],
  ["continuation", 30000],
] satisfies [
  Mode,
  number,
][])("with long call arguments a %s with a %i-char draft either keeps the last batch's evidence or is not sent", async (mode, draftChars) => {
  // 14k of generated code in every call stays in the prompt whole; only the results can be shortened.
  const { requests } = await run(mode, 4, 3000, draftChars, "word ", 14000);
  const sent = requests.length === 7;
  expect(requests.length).toBeGreaterThanOrEqual(6);
  expect(evidenceIn(requests[5]!)).toBe(true);
  if (sent) expect(evidenceIn(requests[6]!)).toBe(true);
});

// The serialized tools are part of every request. The checks below sit inside that margin: the messages fit, the messages plus the tools do not.
const wireSize = (r: JsonObject, toolChoice?: string) =>
  JSON.stringify(
    (() => {
      const payload = { messages: r.messages, tools: r.tools };
      if (toolChoice) Object.assign(payload, { tool_choice: toolChoice });
      const payloadWithDetails = Object.assign(payload, { max_tokens: 8192 });
      return payloadWithDetails;
    })(),
  ).length;

test("the follow-up fit check counts the tools: an extension that fits without them but not with them is refused", async () => {
  const D0 = 2000;
  const probe = await run("revision", 4, 10500, D0);
  const E1 = wireSize(probe.requests[6]!, "none");
  const toolsChars = JSON.stringify(probe.requests[6]!.tools).length;
  expect(toolsChars).toBeGreaterThan(500);
  const extendedFor = async (target: number) => {
    const draftChars = Math.round((D0 + target - E1) / 5) * 5;
    const { requests } = await run("revision", 4, 10500, draftChars);
    expect(requests).toHaveLength(7);
    const base = wire(requests[5]!),
      next = wire(requests[6]!);
    return {
      extended:
        JSON.stringify(next.slice(0, base.length)) === JSON.stringify(base),
      next,
      requests,
    };
  };
  // Control: it fits with margin, so the request is extended.
  expect((await extendedFor(120000 - 400)).extended).toBe(true);
  // The extended request is 300 chars over the limit with its tools and about 560 under it without them: refused, rebuilt.
  const over = await extendedFor(120000 + 300);
  expect(over.extended).toBe(false);
  expect(JSON.stringify(over.next)).toContain("Context compaction");
});

test("the round measure counts the tools: with room for the messages but not messages plus tools, the projection is shortened so no request goes over the capacity", async () => {
  // Deliberate change (2026-12-03, bounded follow-ups): the projector budgets the whole wire body, so a capacity this tight no longer refuses the second
  // request after the fact; the history is shortened up front and every request fits. (The per-round check remains the guard for a floor that cannot fit.)
  const withCapacity = (chars: number) => ({
    contextCeiling: 120000 as const,
    contextCapacity: async () => ({
      contextWindow: 28672 + chars,
      maxTokens: 8192,
    }),
  });
  const roomy = await run(
    "revision",
    3,
    10000,
    0,
    "word ",
    0,
    withCapacity(40000),
  );
  const second = roomy.requests[1]!;
  const S = wireSize(second),
    M = JSON.stringify(second.messages).length;
  const ok = await run(
    "revision",
    3,
    10000,
    0,
    "word ",
    0,
    withCapacity(S + 300),
  );
  expect(ok.requests.length).toBeGreaterThan(1);
  expect(M + 700).toBeLessThan(S);
  const tight = await run(
    "revision",
    3,
    10000,
    0,
    "word ",
    0,
    withCapacity(M + 700),
  );
  expect(tight.requests.length).toBeGreaterThan(1);
  for (const r of tight.requests)
    expect(wireSize(r)).toBeLessThanOrEqual(M + 700);
  expect(JSON.stringify(tight.out.turnEnd.error ?? "")).not.toContain(
    "exceeds",
  ); // the scenario's own word-budget stop, not a capacity refusal
});

// Through the broker every size check must count the cache-marker wrappers the request really carries (about 120 chars). The
// margins below are 60 chars: inside the wrapper overhead, so a measure taken before the wrappers fits what the wire does not.
test("broker: the follow-up fit check counts the cache-marker wrappers", async () => {
  const D0 = 2000;
  const probe = await run("revision", 4, 10500, D0, "word ", 0, {}, "broker");
  const E1 = wireSize(probe.requests[6]!, "none");
  const extendedFor = async (target: number) => {
    const draftChars = Math.round((D0 + target - E1) / 5) * 5;
    const { requests } = await run(
      "revision",
      4,
      10500,
      draftChars,
      "word ",
      0,
      {},
      "broker",
    );
    expect(requests).toHaveLength(7);
    const base = wire(requests[5]!),
      next = wire(requests[6]!);
    // markers differ between the two requests (the tail marker moves), so compare with them stripped
    const strip = (m: JsonObject[]) =>
      JSON.parse(
        JSON.stringify(m).replaceAll(
          ',"cache_control":{"type":"ephemeral"}',
          "",
        ),
      );
    return {
      extended:
        JSON.stringify(strip(next).slice(0, base.length - 1)) ===
        JSON.stringify(strip(base).slice(0, base.length - 1)),
      size: wireSize(requests[6]!, "none"),
    };
  };
  expect((await extendedFor(120000 - 400)).extended).toBe(true);
  const over = await extendedFor(120000 + 60);
  expect(over.extended).toBe(false);
});
test("broker: the round measure counts the cache-marker wrappers: no request goes over a capacity that is 60 chars short of the roomy one", async () => {
  // Deliberate change (2026-12-03): see the direct-path test above; the projector now counts the wrappers, so the request is shortened, not refused.
  const withCapacity = (chars: number) => ({
    contextCeiling: 120000 as const,
    contextCapacity: async () => ({
      contextWindow: 28672 + chars,
      maxTokens: 8192,
    }),
  });
  const roomy = await run(
    "revision",
    3,
    10000,
    0,
    "word ",
    0,
    withCapacity(40000),
    "broker",
  );
  const S = wireSize(roomy.requests[1]!);
  const ok = await run(
    "revision",
    3,
    10000,
    0,
    "word ",
    0,
    withCapacity(S + 300),
    "broker",
  );
  expect(ok.requests.length).toBeGreaterThan(1);
  const tight = await run(
    "revision",
    3,
    10000,
    0,
    "word ",
    0,
    withCapacity(S - 60),
    "broker",
  );
  expect(tight.requests.length).toBeGreaterThan(1);
  for (const r of tight.requests)
    expect(wireSize(r)).toBeLessThanOrEqual(S - 60);
});
test("broker: the compaction-mode input size is the size of the wire body", async () => {
  const f = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Done." },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: f.runtime,
        compactionMode: "overlap",
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via: "broker",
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
    await session.promptAndWait("Hello.");
    const mode = localRecords(session.log).find(
      (r) => r.kind === "compactionMode",
    );
    expect(mode).toBeDefined();
    expect(mode!.inputChars).toBe(
      JSON.stringify({
        messages: requests[0]!.messages,
        tools: requests[0]!.tools,
        max_tokens: requests[0]!.max_tokens,
      }).length,
    );
    expect(JSON.stringify(requests[0]!.messages)).toContain("cache_control");
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    f.server.stop(true);
  }
});

// Without a contextCeiling a follow-up is held to characters, like the main request: a non-ASCII draft that fits in characters is sent (these drafts
// have 3x-or-less bytes per character, so they used to be refused on bytes alone; see follow-up-chars.test.ts for the review's case).
test.each([
  32000, 34000, 36000,
])("broker: a %i-char non-ASCII draft that fits in characters is sent", async (draftChars) => {
  const { requests, out } = await run(
    "revision",
    4,
    10500,
    draftChars,
    "éééé ",
    0,
    {},
    "broker",
  );
  expect(requests).toHaveLength(7);
  expect(JSON.stringify(requests[6]).length).toBeLessThanOrEqual(
    limits.contextChars,
  );
  expect(out.turnEnd.stopReason).toBe("endTurn");
});
// With a contextCeiling the byte limit still applies to the follow-up (the experimental complete-request check holds both). The draft is sized to the system prompt (34,000 characters until 3,600 bytes of rare detail moved behind q.help topics, then 36,000; the draft cannot grow past ~36,400 characters, the portal's 64 KiB text cap). With the system prompt shortened to ~16.4 KB (Dec 4, 2026) the follow-up would have fit in bytes (118,731 against 120,000), so the evidence call's arguments, which the rebuild keeps whole as the protected last batch, carry 30,000 characters of padding: the follow-up is about 129k bytes but under 100k characters.
test("with a contextCeiling a non-ASCII follow-up over the byte limit is not sent, and the draft is kept", async () => {
  const { requests, out } = await run(
    "revision",
    4,
    10500,
    36000,
    "éééé ",
    0,
    {
      contextCeiling: 120000 as const,
      contextCapacity: async () => ({
        contextWindow: 120000 + 28672,
        maxTokens: 8192,
      }),
    },
    "broker",
    30000,
  );
  for (const r of requests.slice(5))
    expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThanOrEqual(120000);
  expect(requests).toHaveLength(6);
  expect(out.text).toContain("did not meet the requested word budget");
});

// Opt-in capacity path: the host can report a smaller context mid-turn. The projector must follow the budget now in force; the one built
// at the start of the turn kept projecting to the old size, so every later request overflowed and the turn stopped.
test("a capacity that shrinks mid-turn re-projects to the new budget instead of stopping the turn", async () => {
  let calls = 0;
  const capacity = async () => ({
    contextWindow: (++calls <= 3 ? 120000 : 60000) + 28672,
    maxTokens: 8192,
  });
  const { requests, out } = await run("revision", 6, 10000, 0, "word ", 0, {
    contextCeiling: 120000 as const,
    contextCapacity: capacity,
  });
  expect(requests.length).toBeGreaterThan(6);
  const newMax = 60000;
  const late = requests.slice(4);
  expect(late.length).toBeGreaterThan(0);
  for (const r of late) expect(wireSize(r)).toBeLessThanOrEqual(newMax);
  expect(out.turnEnd.stopReason).toBe("endTurn");
});
