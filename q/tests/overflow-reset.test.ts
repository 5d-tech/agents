import { expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import {
  confirmedReset,
  confirmsReset,
  proposeReset,
  resetBrief,
} from "../src/context-reset.ts";
import { execute } from "../src/execute.ts";
import { history as buildHistory, runTurn } from "../src/harness.ts";
import { MODEL_CALL_TITLE } from "../src/history.ts";
import { LOCAL_TITLE, localRecords } from "../src/local-records.ts";
import {
  ContextProjector,
  FLOOR_OVERFLOW_MESSAGE,
  INPUT_LOOKBACK,
  type ProjectionMessage,
} from "../src/model-results.ts";
import { SavedResults } from "../src/saved-results.ts";
import type { WorkingBrief } from "../src/turn-memory.ts";
import {
  keepsConstraints,
  type MemorySources,
  prepareCompaction,
  validateBrief,
} from "../src/turn-memory.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { fixtureTurn } from "./turn-fixture.ts";
// A hosted chat review items 1, 3 and 9 (Dec 3, 2026): earlier turns' call arguments are archived before a request is refused, the refusal text
// no longer says to start a new chat, a user-confirmed context reset covers every earlier turn with no model call, and a payload misread as an
// envelope names its real type. Real Portal events and the real harness over HTTP; every model is a fake.
import { readJsonRecord, readWireArray } from "./wire-fixture.ts";

const size = <T>(m: T) => JSON.stringify(m).length;
const SYSTEM = "You are Q.";

// ---- item 1 (replaced Dec 3, 2026): calls of ended turns have no stub; their result carries the pointer to the saved arguments (tests/context-cuts.test.ts) ----
/** `n` ended turns, each one root `execute_code` call whose saved arguments are `code` characters, as the harness records them. */
function endedTurns(n: number, code: number, answer = 600): AgentEvent[] {
  const events: AgentEvent[] = [];
  const add = (
    payload: AgentEvent["payload"],
    kind: "user" | "agent" = "agent",
  ) =>
    events.push({
      sessionId: "s",
      sequence: events.length + 1,
      sender: { kind },
      payload,
    });
  for (let i = 0; i < n; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `t${i}`,
          content: [
            { type: "text", text: `PROMPT-${i} ` + "a".repeat(answer) },
          ],
        },
      },
      "user",
    );
    add({
      type: "toolCall",
      turnId: `t${i}`,
      toolCallId: `root-${i}`,
      toolName: "execute_code",
      title: MODEL_CALL_TITLE + "execute_code",
      status: "pending",
      input: { code: `//${i} ` + "x".repeat(code) },
    });
    add({
      type: "toolCall",
      turnId: `t${i}`,
      toolCallId: `root-${i}`,
      toolName: "execute_code",
      status: "completed",
      input: { code: `//${i} ` + "x".repeat(code) },
      content: [
        {
          type: "text",
          text: JSON.stringify({ status: "completed", stdout: "ok", value: i }),
        },
      ],
    });
    add({ type: "messageStart", turnId: `t${i}`, messageId: `m${i}` });
    add({
      type: "messageEnd",
      turnId: `t${i}`,
      messageId: `m${i}`,
      content: [{ type: "text", text: `answer ${i}` }],
    });
    add({ type: "turnEnd", turnId: `t${i}`, stopReason: "endTurn" });
  }
  return events;
}
/** The smallest budget a projector accepts these messages in. */
function floor(messages: ProjectionMessage[]): number {
  let lo = 1000,
    hi = 2_000_000;
  const fits = (n: number) => {
    try {
      new ContextProjector(n).project(messages);
      return true;
    } catch {
      return false;
    }
  };
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

test('the reset procedure is behind q.help({topic:"context"}) and the system prompt points at it', async () => {
  const { helpFor } = await import("../src/help-topics.ts");
  expect(helpFor("context").text).toContain('q.context({action:"reset"');
  expect(helpFor("context").text).toContain("very next message");
  expect(
    await Bun.file(new URL("../prompts/system.md", import.meta.url)).text(),
  ).toContain('q.help({topic:"context"})');
});

test("the refusal no longer tells the user to start a new chat", () => {
  expect(FLOOR_OVERFLOW_MESSAGE).not.toMatch(/new chat/i);
  expect(FLOOR_OVERFLOW_MESSAGE).toContain("reset the context");
  expect(FLOOR_OVERFLOW_MESSAGE).toContain("summarizes older turns");
  expect(FLOOR_OVERFLOW_MESSAGE).toContain("audit log");
});

// ---- item 3: a user-confirmed context reset ----
const localEvent = (
  turnId: string,
  record: JsonObject,
  sequence: number,
): AgentEvent[] => [
  {
    sessionId: "s",
    sequence,
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId,
      toolCallId: `rec-${sequence}`,
      toolName: "x",
      title: LOCAL_TITLE + "context reset proposal",
      status: "pending",
      input: {},
    },
  },
  {
    sessionId: "s",
    sequence: sequence + 1,
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId,
      toolCallId: `rec-${sequence}`,
      toolName: "x",
      status: "completed",
      output: { qLocal: record },
    },
  },
];
const PROPOSAL = {
  kind: "contextResetProposal",
  turn: "t1",
  plan: "plan.md",
  checkpoint: { name: "brief", revision: 1 },
};
/** Two ended turns, a proposal recorded in the second, then the user's next prompt as `sender` says. */
function proposed(
  prompt: string,
  sender: { kind: "user" } | { kind: "trigger"; handle?: string } | undefined,
  gap = false,
) {
  const events = endedTurns(2, 20);
  events.push(...localEvent("t1", PROPOSAL, 500));
  let n = 600;
  if (gap) {
    for (const e of endedTurns(1, 20)) {
      const payload = e.payload;
      if (payload.type === "echoCommand" && payload.command.type === "prompt") {
        events.push({
          ...e,
          sequence: n++,
          payload: {
            ...payload,
            command: { ...payload.command, turnId: "gap" },
          },
        });
      } else if ("turnId" in payload) {
        events.push({
          ...e,
          sequence: n++,
          payload: { ...payload, turnId: "gap" },
        });
      } else {
        throw Error("Expected a prompt or turn event in the synthetic gap");
      }
    }
  }
  events.push(
    (() => {
      const event = { sessionId: "s", sequence: 900 };
      if (sender) Object.assign(event, { sender });
      const eventWithDetails = Object.assign(event, {
        payload: {
          type: "echoCommand" as const,
          command: {
            type: "prompt" as const,
            turnId: "now",
            content: [{ type: "text" as const, text: prompt }],
          },
        },
      });
      return eventWithDetails;
    })(),
  );
  return {
    history: events,
    turnId: "now",
    prompt: [{ type: "text" as const, text: prompt }],
  };
}

test("only the user's yes in the very next turn confirms a proposed reset", () => {
  expect(confirmedReset(proposed("reset context", { kind: "user" }))).toEqual({
    plan: "plan.md",
    checkpoint: { name: "brief", revision: 1 },
    proposalTurn: "t1",
  });
  expect(confirmedReset(proposed("yes", undefined))).toBeDefined(); // the Portal default sender is the user
  expect(
    confirmedReset(proposed("tell me about the plan", { kind: "user" })),
  ).toBeUndefined();
  expect(
    confirmedReset(proposed("reset context", { kind: "trigger" })),
  ).toBeUndefined(); // a scheduled prompt is not a person answering
  expect(
    confirmedReset(proposed("reset context", { kind: "user" }, true)),
  ).toBeUndefined(); // not the very next turn
  expect(confirmsReset("Reset context.")).toBe(true);
  expect(confirmsReset("please reset context and also delete files")).toBe(
    false,
  );
});

test("a proposal needs a real plan file and a saved checkpoint, records only itself, and changes nothing", () => {
  const cards: [string, JsonObject][] = [];
  const ctx = fixtureTurn({
    turnId: "t9",
    toolCall: (name) => ({
      toolCallId: "reset-proposal",
      inProgress() {},
      complete: (output) => {
        if (!output) throw Error("Expected a proposal record");
        cards.push([name, output]);
      },
      fail() {
        throw Error("Unexpected failed reset record");
      },
      block() {
        throw Error("Unexpected blocked reset record");
      },
    }),
  });
  expect(() =>
    proposeReset(
      ctx,
      { files: ["a.md"], checkpoint: { name: "b", revision: 1 } },
      { action: "reset", plan: "missing.md" },
    ),
  ).toThrow("No session file named");
  expect(() =>
    proposeReset(ctx, { files: ["a.md"] }, { action: "reset", plan: "a.md" }),
  ).toThrow("tasks.save");
  expect(cards).toHaveLength(0);
  const out = proposeReset(
    ctx,
    { files: ["a.md"], checkpoint: { name: "b", revision: 2 } },
    { action: "reset", plan: "a.md" },
  );
  expect(out.status).toBe("proposed");
  expect(cards).toHaveLength(1);
  expect(readJsonRecord(cards[0]![1].qLocal).kind).toBe("contextResetProposal");
});

/** A real chat: a plan file, `turns` earlier turns, then a scripted turn that proposes the reset. `model` answers work requests; every memory request is counted. */
async function chat(turns: number) {
  const works: { turn: string; chars: number; text: string }[] = [];
  let memory = 0,
    script: ((n: number) => object)[] = [],
    current = "";
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        memory++;
        return new Response("no memory model here", { status: 500 });
      }
      const text = JSON.stringify(body.messages);
      works.push({ turn: current, chars: text.length, text });
      const step = (
        script.shift() ??
        (() => ({
          finish_reason: "stop",
          message: { role: "assistant", content: "Done." },
        }))
      )(works.filter((w) => w.turn === current).length);
      return Response.json({
        choices: [step],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    },
  });
  const fixture = runtimeFixture();
  const url = `http://127.0.0.1:${model.port}`;
  const access = (name: string) => ({
    completionsUrl: url,
    bearer: "synthetic",
    model: name,
    via: "direct" as const,
    aliases: {},
  });
  const start = (id: string, log: AgentEvent[]) => {
    const agent = createAgentServer({
      name: "Reset",
      runTurn: (ctx) =>
        runTurn(ctx, {
          runtime: fixture.runtime,
          model: access("work-model"),
          memoryModel: access("memory-model"),
        }),
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: agent.fetch,
    });
    const client = new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    });
    return {
      server,
      open: async () => client.resumeSession(id, structuredClone(log ?? [])),
    };
  };
  const planFile: AgentEvent = {
    sessionId: "reset-1",
    sequence: 1,
    sender: { kind: "user" },
    payload: {
      type: "fileAdded",
      path: "plan.md",
      sha256: "0".repeat(64),
      size: 22,
      mimeType: "text/markdown",
    },
  };
  const first = start("reset-1", [planFile]);
  const session = await first.open();
  const prompt = async (
    text: string,
    name: string,
    steps: ((n: number) => object)[] = [],
  ) => {
    current = name;
    script = steps;
    await session.promptAndWait(text);
  };
  for (let i = 0; i < turns; i++)
    await prompt(`step ${i} ` + "p".repeat(3050), `early${i}`, [
      () => ({
        finish_reason: "stop",
        message: { role: "assistant", content: `answer ${i} ok` },
      }),
    ]);
  const code =
    'await tasks.save({name:"brief",revision:0,objective:"Build the thing",completed:["interview"],pending:["edit"]});return await q.context({action:"reset",plan:"plan.md"});';
  const propose = () =>
    prompt("Clear context and work from the plan.", "propose", [
      () => ({
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_1".padEnd(40, "0"),
              type: "function",
              function: {
                name: "execute_code",
                arguments: JSON.stringify({ code }),
              },
            },
          ],
        },
      }),
    ]);
  const records = (kind: string) =>
    localRecords(session.log).filter((r) => r.kind === kind);
  const close = async () => {
    await session.close();
    first.server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  };
  return {
    session,
    prompt,
    propose,
    records,
    works,
    memory: () => memory,
    close,
    restore: async () => {
      const again = start("reset-1", structuredClone(session.log));
      const s = await again.open();
      return {
        s,
        stop: async () => {
          await s.close();
          again.server.stop(true);
        },
      };
    },
    setCurrent: (n: string) => {
      current = n;
    },
  };
}

test("a confirmed reset covers every earlier turn with no model call, the next request is small, and it survives a restart", async () => {
  const c = await chat(8);
  try {
    await c.propose();
    expect(c.records("contextResetProposal")).toHaveLength(1);
    expect(c.records("workingBrief")).toHaveLength(0); // proposing changes nothing
    const before = c.works.filter((w) => w.turn === "propose")[0]!.chars;
    const memoryBefore = c.memory();
    await c.prompt("reset context", "confirmed");
    expect(c.memory()).toBe(memoryBefore); // no model call, not even the memory model
    const reset = c.records("workingBrief");
    expect(reset).toHaveLength(1);
    expect(readWireArray(reset[0]!.turns).length).toBe(9); // all 8 earlier turns and the proposal turn, including the three most recent
    expect(reset[0]!.reset).toMatchObject({
      plan: "plan.md",
      checkpoint: { name: "brief", revision: 1 },
    });
    const first = c.works.filter((w) => w.turn === "confirmed")[0]!;
    expect(first.chars).toBeLessThan(before - 20_000);
    expect(first.text).toContain("plan.md");
    expect(first.text).toContain("safety:operations");
    expect(first.text).not.toContain("answer 3 ");
    await c.prompt("go on", "after");
    const after = c.works.filter((w) => w.turn === "after")[0]!;
    expect(after.chars).toBeLessThan(before - 20_000);
    expect(after.text).toContain("archivedTurns");
    // restart: a fresh server restores the same log; the next request is still small and still names the plan
    const restored = await c.restore();
    try {
      c.setCurrent("restored");
      await restored.s.promptAndWait("and now?");
      const again = c.works.filter((w) => w.turn === "restored")[0]!;
      expect(again.chars).toBeLessThan(before - 20_000);
      expect(again.text).toContain("plan.md");
      expect(again.text).not.toContain("answer 3 ");
    } finally {
      await restored.stop();
    }
  } finally {
    await c.close();
  }
}, 60_000);

test("an unconfirmed reset does nothing: another message keeps every earlier turn, and a late yes does not apply it", async () => {
  const c = await chat(8);
  try {
    await c.propose();
    const before = c.works.filter((w) => w.turn === "propose")[0]!.chars;
    await c.prompt("Actually, tell me about the plan first.", "other");
    expect(c.records("workingBrief")).toHaveLength(0);
    expect(c.works.filter((w) => w.turn === "other")[0]!.chars).toBeGreaterThan(
      before,
    );
    await c.prompt("yes", "late"); // the proposal is two turns old
    expect(c.records("workingBrief")).toHaveLength(0);
    expect(c.works.filter((w) => w.turn === "late")[0]!.text).toContain(
      "answer 3 ",
    );
  } finally {
    await c.close();
  }
}, 60_000);

test("a reset chains after an earlier summary, keeps its constraints, drops the recent prompts from the view, and is rebuilt from the log", async () => {
  const history = endedTurns(5, 20);
  const turnId = "t5";
  history.push({
    sessionId: "s",
    sequence: 900,
    sender: { kind: "user" },
    payload: {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId,
        content: [{ type: "text", text: "now" }],
      },
    },
  });
  const ctx = fixtureTurn({
    sessionId: "s",
    history,
    turnId,
    signal: new AbortController().signal,
    toolCall: (name, _input, title) => {
      const id = `local-${history.length}`;
      const add = (payload: AgentEvent["payload"]) =>
        history.push({
          sessionId: "s",
          sequence: history.length + 1,
          sender: { kind: "agent" },
          payload,
        });
      return {
        toolCallId: id,
        fail() {
          throw Error("Unexpected failed reset record");
        },
        block() {
          throw Error("Unexpected blocked reset record");
        },
        inProgress: () =>
          add({
            type: "toolCall",
            turnId,
            toolCallId: id,
            toolName: name,
            title,
            status: "pending",
            input: {},
          }),
        complete: (output) =>
          add({
            type: "toolCall",
            turnId,
            toolCallId: id,
            toolName: name,
            status: "completed",
            output,
          }),
      };
    },
  });
  const plan = prepareCompaction(ctx, new SavedResults(history));
  const summarize = async (
    _prev: WorkingBrief | null,
    _events: readonly AgentEvent[],
    _source: string,
    sources: MemorySources,
  ) =>
    JSON.stringify({
      objective: "Build",
      constraints: ["Never publish without a yes"],
      decisions: [],
      openIssues: [],
      nextActions: [],
      evidence: [
        {
          field: "objective",
          index: 0,
          refs: [sources.turns[0]!.id],
          status: "current",
        },
        {
          field: "constraints",
          index: 0,
          refs: [sources.turns[0]!.id],
          status: "current",
        },
      ],
      archives: sources.turns.map((t) => ({
        id: t.id,
        label: `Turn ${t.id}`,
        terms: [],
      })),
    });
  const view = await plan.compact(summarize);
  expect(view.covered).toBe(3); // t0 to t2 are summarized; t3, t4 and the current t5 are the three most recent prompts and stay raw
  const before = view.events.some((e) =>
    JSON.stringify(e).includes("PROMPT-4"),
  );
  expect(before).toBe(true);
  expect(
    plan.commitReset({
      plan: "plan.md",
      checkpoint: { name: "brief", revision: 1 },
      proposalTurn: "t4",
    }),
  ).toEqual({ covered: 2 });
  const text = (events: AgentEvent[]) => JSON.stringify(events);
  expect(text(plan.current().events)).not.toContain("PROMPT-4");
  expect(plan.current().covered).toBe(5);
  expect(plan.current().brief!.constraints).toEqual([
    "Never publish without a yes",
  ]);
  expect(plan.current().brief!.nextActions[0]).toContain("plan.md");
  // rebuilt from the log alone (a restart): same coverage, same brief, the current prompt still shown
  const again = prepareCompaction(
    { ...ctx, history: structuredClone(history) },
    new SavedResults(history),
  ).view;
  expect(again.covered).toBe(5);
  expect(again.brief).toEqual(plan.current().brief);
  expect(text(again.events)).not.toContain("PROMPT-4");
  expect(text(again.events)).toContain('"now"');
  // a second reset has nothing left to cover
  expect(
    plan.commitReset({
      plan: "plan.md",
      checkpoint: { name: "brief", revision: 1 },
      proposalTurn: "t4",
    }),
  ).toEqual({ covered: 0 });
  // the pointer brief is valid on its own and never loses what the previous notes constrained
  const sources: MemorySources = {
    turns: [{ id: "turn:t1", order: 0, artifacts: [] }],
    refs: ["turn:t1", "turn:t0"],
  };
  const previous = {
    objective: "o",
    constraints: ["Never X"],
    decisions: ["d"],
    openIssues: [],
    nextActions: [],
    evidence: [
      {
        field: "constraints",
        index: 0,
        refs: ["turn:t0"],
        status: "current" as const,
      },
    ],
    archives: [],
  };
  const next = resetBrief(previous, sources.turns, {
    plan: "p.md",
    checkpoint: { name: "c", revision: 3 },
    proposalTurn: "t1",
  });
  validateBrief(next, sources);
  expect(keepsConstraints(previous, next)).toBe(true);
  expect(next.decisions).toEqual([]);
});

// ---- item 9 leftover: results.data misread as an envelope ----
test("reading a decoded payload as an envelope names its real type and the fix in one line", async () => {
  const workerPath = new URL("../src/child.ts", import.meta.url).pathname;
  const saved = new SavedResults([]);
  saved.add(
    "obj",
    "read_work",
    JSON.stringify({
      text: JSON.stringify({ editing: { a: 1 } }),
      isError: false,
      awaitingApproval: false,
    }),
  );
  const run = (code: string) =>
    execute(code, {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => ({
        text: "{}",
        isError: false,
        awaitingApproval: false,
      }),
      retrieve: async (op, args) => saved.call(op, args),
    });
  const wrongObject = await run(
    'const d=await results.data({id:"obj"});return d.value.editing;',
  );
  expect(wrongObject.status).toBe("error");
  expect(wrongObject.error).toContain(
    "results.data already returns the decoded payload, here an object",
  );
  expect(wrongObject.error).toContain("no .text, no .value, no JSON.parse");
  expect(
    String(wrongObject.error)
      .split("\n")
      .filter((l) => l.includes("already returns")),
  ).toHaveLength(1);
  const wrongArray = await run(
    'const d=tools.data({text:"[1,2]",isError:false});return d.items.length;',
  );
  expect(wrongArray.error).toContain("here an array");
  // no payload was read, or the failure is not a misread: untouched
  expect((await run("const d={};return d.value.editing;")).error).not.toContain(
    "already returns",
  );
  expect(
    (await run('await results.data({id:"obj"});throw Error("boom");')).error,
  ).not.toContain("already returns");
});

test("a pointer-only fallback keeps exact read outputs with archived arguments until a confirmed reset", () => {
  // Dropping turn ends during fallback once treated these completed reads as live calls and replayed their full arguments.
  const codeLength = 52_000;
  const history = endedTurns(5, codeLength);
  const reads = ["Exact page body A", "Exact page body B"] as const;
  const writes = [{ op: "files.write", path: "note.md", size: 1 }];
  for (const [i, value] of reads.entries()) {
    const original = history.find(
      ({ payload }) =>
        payload.type === "toolCall" &&
        payload.toolCallId === `root-${i}` &&
        payload.status === "completed",
    );
    if (original?.payload.type !== "toolCall")
      throw Error("No read outcome in the fixture");
    original.payload.output = { forkReadFields: ["value"] };
    original.payload.content = [
      {
        type: "text",
        text: JSON.stringify({
          status: "completed",
          value,
          localWrites: writes,
        }),
      },
    ];
  }
  const ctx = fixtureTurn({
    history,
    toolCall: (name) => ({
      toolCallId: `record-${history.length}`,
      inProgress() {},
      complete(output) {
        if (name === "compact completed turn")
          history.push(
            ...localEvent(
              "fixture-turn",
              readJsonRecord(output?.qLocal),
              history.length + 1,
            ),
          );
      },
      fail() {
        throw Error("Unexpected record failure");
      },
      block() {
        throw Error("Unexpected record block");
      },
    }),
  });
  const resume = () => prepareCompaction(ctx, new SavedResults(history));
  const project = (events: AgentEvent[]) =>
    new ContextProjector(32_000).project(
      buildHistory(
        { history: events, fileBase: [] },
        new SavedResults(history),
      ),
      false,
    );
  const plan = resume();
  expect(JSON.stringify(project(plan.view.events))).toContain(reads[0]);
  expect(plan.commitFallback(false)).toEqual({ covered: 2 });
  for (const view of [plan.current(), resume().view]) {
    const messages = project(view.events);
    const request = JSON.stringify(messages);
    expect(request).not.toContain("[Earlier tool call");
    expect(request).not.toMatch(/PROMPT-[01]|answer [01]/);
    const saved = new SavedResults(history);
    for (const [i, value] of reads.entries()) {
      const results = messages.filter((m) => m.content?.includes(value));
      expect(results).toHaveLength(1);
      expect(JSON.parse(results[0]?.content ?? "null")).toMatchObject({
        tool: "execute_code",
        value,
        input: INPUT_LOOKBACK,
        localWrites: writes,
        savedResult: { id: `root-${i}`, available: true },
      });
      expect(saved.text(`root-${i}`, "input")).toBe(
        JSON.stringify({ code: `//${i} ${"x".repeat(codeLength)}` }),
      );
    }
  }
  expect(
    plan.commitReset({
      plan: "plan.md",
      checkpoint: { name: "brief", revision: 1 },
      proposalTurn: "t4",
    }),
  ).toEqual({ covered: 3 });
  expect(plan.canSummarize()).toBe(false);
  for (const view of [plan.current(), resume().view]) {
    const request = JSON.stringify(project(view.events));
    for (const value of reads) expect(request).not.toContain(value);
  }
  expect(new SavedResults(history).text("root-0")).toContain(reads[0]);
});
