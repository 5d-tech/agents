// The LLM teacher end to end: the real agent over HTTP with the real SDK
// client, and a scripted tool-calling model in place of the LLM. It checks
// the two-lane design: commands stay instant while the teacher thinks, teach
// ops arrive as idle durable output, every op is checked, and the log alone
// rebuilds the teaching layer.

import { describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(30_000);

import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  createAgentServer,
} from "@portal-protocol/core/v1";
import { blackjackAgent } from "../../src/agent/brain.ts";
import type {
  CompleteTools,
  ToolChatMessage,
  ToolTurn,
} from "../../src/agent/model.ts";
import { loadPrompts } from "../../src/agent/prompts.ts";
import { inlineScene } from "../../src/agent/scene-files.ts";
import { createSession, foldEvent } from "../../src/agent/state.ts";
import {
  readTableView,
  readTeachEvent,
} from "../../src/games/blackjack/contract/read-view.ts";
import {
  EVENT_TEACH,
  TEACH_CMD,
  type TeachEvent,
  type TeachView,
} from "../../src/games/blackjack/contract/teach.ts";
import {
  CMD,
  EVENT_STATE,
  type TableView,
} from "../../src/games/blackjack/contract/view.ts";
import type { TeacherLane } from "../../src/games/blackjack/teacher/lane.ts";
import { teachView } from "../../src/games/blackjack/teacher/state.ts";
import type { JsonRecord } from "../../src/shared/json.ts";

const prompts = loadPrompts();
const scene = inlineScene({ "index.html": { text: "<p>table</p>" } });

async function waitFor(
  predicate: () => boolean,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

function currentScene(log: readonly AgentEvent[]): string | undefined {
  let current: string | undefined;
  for (const { payload } of log) {
    if (payload.type === "setScene") current = payload.sceneId;
    if (payload.type === "removeScene" && payload.sceneId === current)
      current = undefined;
  }
  return current;
}

function latestView(log: readonly AgentEvent[]): TableView {
  for (const event of [...log].reverse()) {
    const p = event.payload;
    if (p.type === "custom" && p.name === EVENT_STATE && !event.commandId) {
      const view = readTableView(p.data);
      if (!view) throw new Error("the agent sent a view the scene cannot read");
      return view;
    }
  }
  throw new Error("no table state in the log");
}

function teachEvents(log: readonly AgentEvent[]): TeachEvent[] {
  return log.flatMap((e) => {
    if (
      e.payload.type !== "custom" ||
      e.payload.name !== EVENT_TEACH ||
      e.commandId
    )
      return [];
    const event = readTeachEvent(e.payload.data);
    if (!event)
      throw new Error("the agent sent a teach event the scene cannot read");
    return [event];
  });
}

/** The teaching layer the scene would show: the newest of bj.state.teach
 * and bj.teach.view, by seq. */
function latestTeach(log: readonly AgentEvent[]): TeachView | null {
  let best: TeachView | null = latestView(log).teach;
  for (const t of teachEvents(log))
    if (!best || t.view.seq > best.seq) best = t.view;
  return best;
}

async function send(
  session: AgentSession,
  name: string,
  data: JsonRecord = {},
): Promise<TableView> {
  const sceneId = currentScene(session.log);
  if (!sceneId) throw new Error("no scene");
  const turnId = crypto.randomUUID();
  await session.custom(sceneId, name, data, { turnId });
  await waitFor(
    () =>
      session.log.some(
        (e) => e.payload.type === "turnEnd" && e.payload.turnId === turnId,
      ),
    `turn ${name}`,
  );
  return latestView(session.log);
}

/** A scripted model: each call gets the next step, which may wait. */
function scripted(
  steps: ((
    messages: ToolChatMessage[],
    signal?: AbortSignal,
  ) => Promise<ToolTurn> | ToolTurn)[],
) {
  const calls: ToolChatMessage[][] = [];
  const complete: CompleteTools = async (messages, _tools, options) => {
    calls.push(structuredClone(messages));
    const step = steps[calls.length - 1];
    if (!step) return { content: "", toolCalls: [] };
    return step(messages, options.signal);
  };
  return { complete, calls };
}

let callId = 0;
function tools(...calls: [string, JsonRecord][]): ToolTurn {
  return {
    content: "",
    toolCalls: calls.map(([name, args]) => ({
      id: `c${++callId}`,
      name,
      arguments: JSON.stringify(args),
    })),
  };
}
const done: ToolTurn = { content: "", toolCalls: [] };

/** Waits until the teacher's runs are over AND the client has seen it. */
async function settle(session: AgentSession, lane: TeacherLane): Promise<void> {
  await lane.idle(session.id);
  await waitFor(() => {
    const last = teachEvents(session.log).at(-1);
    return last?.op.type === "thinking" && last.op.on === false;
  }, "teacher run to finish on the client");
}

async function withTeacher(
  complete: CompleteTools,
  run: (h: {
    session: AgentSession;
    client: AgentClient;
    agent: ReturnType<typeof createAgentServer>;
    lane: TeacherLane;
  }) => Promise<void>,
): Promise<void> {
  let agent!: ReturnType<typeof createAgentServer>;
  let lane!: TeacherLane;
  agent = createAgentServer(
    blackjackAgent({
      prompts,
      scene,
      completeTools: complete,
      server: () => agent,
      onTeacher: (l) => {
        lane = l;
      },
      teacherOptions: { timeoutMs: 5000 },
      newSeed: () => "teacher-seed-0000",
    }),
  );
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const client = new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  });
  const session = await client.createSession();
  await session.connect();
  await waitFor(
    () => session.log.some((e) => e.payload.type === "turnEnd"),
    "opening turn",
  );
  try {
    await run({ session, client, agent, lane });
  } finally {
    session.dispose();
    await server.stop(true);
  }
}

describe("the learner is never left waiting", () => {
  test("narration written alongside tool calls is never shown; only the reply is", async () => {
    const model = scripted([
      () => ({
        content: "I'll greet the user and ask what they know.",
        toolCalls: [
          {
            id: "n1",
            name: "reply",
            arguments: JSON.stringify({
              text: "Hi! Do you already know how to play?",
            }),
          },
        ],
      }),
      () => done,
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      await send(session, CMD.enter, { coach: true });
      await settle(session, lane);
      const chat = latestTeach(session.log)?.chat ?? [];
      expect(chat.map((c) => c.text)).toEqual([
        "Hi! Do you already know how to play?",
      ]);
      expect(JSON.stringify(session.log)).not.toContain("I'll greet the user");
    });
  });

  test("a final answer in plain text (no tool) is shown as the reply", async () => {
    const model = scripted([
      () => tools(["pass", {}]),
      () => ({
        content: "A soft hand has an ace counted as eleven.",
        toolCalls: [],
      }),
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      await send(session, CMD.enter, { coach: true });
      await settle(session, lane);
      await send(session, TEACH_CMD.ask, { text: "what's a soft hand?" });
      await waitFor(() => model.calls.length >= 2, "second run");
      await settle(session, lane);
      expect(latestTeach(session.log)?.chat.at(-1)).toMatchObject({
        from: "teacher",
        via: "chat",
        text: "A soft hand has an ace counted as eleven.",
      });
    });
  });

  test("if the model says nothing to a waiting learner, it is nudged once; then an honest fallback appears", async () => {
    let failing = true;
    const model = scripted([
      () => tools(["pass", {}]), // activation run
      () => tools(["pass", {}]), // the learner's question: passes...
      () => done, // ...and after the nudge, still nothing
      async () => {
        if (failing) throw new Error("the model service answered HTTP 500");
        return done;
      },
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      await send(session, CMD.enter, { coach: true });
      await settle(session, lane);
      await send(session, TEACH_CMD.ask, { text: "why?" });
      await waitFor(() => model.calls.length >= 3, "nudged");
      await settle(session, lane);
      expect(model.calls[2]?.at(-1)?.content).toContain(
        "waiting for your answer",
      );
      expect(latestTeach(session.log)?.chat.at(-1)?.text).toContain(
        "Could you ask me that again?",
      );
      // A model fault ends the same way.
      await send(session, TEACH_CMD.ask, { text: "and now?" });
      await waitFor(() => model.calls.length >= 4, "faulted run");
      await settle(session, lane);
      const chat = latestTeach(session.log)?.chat ?? [];
      expect(chat.at(-1)?.text).toContain("Could you ask me that again?");
      expect(chat.at(-2)?.text).toBe("and now?");
      failing = false;
    });
  });

  test("a wrong answer shows the engine's working at once, and the teacher is asked for the why", async () => {
    const model = scripted([
      () =>
        tools(
          ["track", { items: ["running"] }],
          [
            "ask",
            {
              kind: "number",
              prompt: "Running count?",
              expect: "count.running",
            },
          ],
        ),
      () => done,
      () => tools(["reply", { text: "You missed the dealer's last card." }]),
      () => done,
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      await send(session, CMD.enter, { coach: true });
      await settle(session, lane);
      const ask = latestTeach(session.log)?.ask;
      const answered = await send(session, TEACH_CMD.answer, {
        id: ask?.id ?? null,
        answer: 9,
      });
      expect(answered.teach?.lastAnswer).toMatchObject({
        correct: false,
        expected: 0,
      });
      expect(answered.teach?.lastAnswer?.working).toBe(
        "0 before this round, 0 this round → 0",
      );
      await waitFor(() => model.calls.length >= 3, "woken");
      await settle(session, lane);
      expect(model.calls[2]?.[1]?.content).toContain(
        "already shows them the working",
      );
      expect(latestTeach(session.log)?.chat.at(-1)?.text).toBe(
        "You missed the dealer's last card.",
      );
    });
  });
});

describe("teacher lane", () => {
  test("switching teaching on hands the table to the teacher; the table stays playable while it thinks", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const model = scripted([
      async () => {
        await gate;
        return tools(
          ["aids", { tags: true }],
          [
            "say",
            {
              text: "Welcome. Little cards are plus one, big cards minus one.",
              emotion: "playful",
              gesture: "point",
            },
          ],
          [
            "board",
            {
              template: "concept",
              title: "Hi-Lo tags",
              body: "2 to 6: +1. 7 to 9: 0. 10s and aces: −1.",
            },
          ],
        );
      },
      () => done,
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      const entered = await send(session, CMD.enter, { coach: true });
      expect(entered.coach).toBeNull(); // the scripted coach stays out of it
      expect(entered.teach).not.toBeNull();
      // The teacher is still thinking (the model hasn't answered)...
      await waitFor(() => model.calls.length === 1, "teacher called");
      expect(latestTeach(session.log)?.thinking).toBe(true);
      // ...and the table still takes commands.
      const dealt = await send(session, CMD.deal, { bet: 10 });
      expect(dealt.refused).toBeUndefined();
      expect(dealt.round).toBe(1);
      release();
      await settle(session, lane);
      const ops = teachEvents(session.log).map((t) => t.op.type);
      // The first run, in order (a round that settles on the deal wakes the
      // teacher again, so more runs may follow).
      expect(ops.slice(0, 6)).toEqual([
        "activate",
        "thinking",
        "aids",
        "say",
        "board",
        "thinking",
      ]);
      const teach = latestTeach(session.log);
      expect(teach?.thinking).toBe(false);
      expect(teach?.board?.title).toBe("Hi-Lo tags");
      expect(teach?.chat.at(-1)).toMatchObject({
        from: "teacher",
        via: "said",
      });
      // Tags are on, so the next state shows them.
      const view =
        dealt.phase === "playerTurn"
          ? await send(session, CMD.action, { action: "stand" })
          : await send(session, CMD.deal, { bet: 10 });
      expect(JSON.stringify(view.hands)).toContain('"tag"');
      // The model was told what happened and saw this table's facts.
      const first = model.calls[0] ?? [];
      expect(first[0]?.content).toContain("This table's facts");
      expect(first[1]?.content).toContain("switched on");
    });
  });

  test("a typed count is bounced back to the model, which fixes it with a binding", async () => {
    const model = scripted([
      () => tools(["pass", {}]),
      () => tools(["say", { text: "The count is +17 already." }]),
      () => tools(["say", { text: "Now the count is {{count.running}}." }]),
      () => done,
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      await send(session, CMD.enter, { coach: true });
      await settle(session, lane);
      await send(session, TEACH_CMD.ask, { text: "what's the count?" });
      await waitFor(() => model.calls.length >= 3, "retry");
      await settle(session, lane);
      const third = model.calls[2] ?? [];
      const toolReply = third.findLast((m) => m.role === "tool");
      expect(toolReply?.content).toContain("NOT APPLIED");
      const says = teachEvents(session.log).filter((t) => t.op.type === "say");
      expect(says).toHaveLength(1);
      const chat = latestTeach(session.log)?.chat ?? [];
      expect(chat.at(-1)?.text).toMatch(/^Now the count is (0|[+−]\d+)\.$/);
      // The learner's own message is in the conversation too.
      expect(
        chat.some(
          (c) => c.from === "learner" && c.text === "what's the count?",
        ),
      ).toBe(true);
    });
  });

  test("ask, hold, answer: the engine grades it and the teacher hears the result", async () => {
    const model = scripted([
      () =>
        tools(
          ["pace", { mode: "hold", reason: "Quick question" }],
          [
            "ask",
            {
              kind: "choice",
              prompt: "A king is worth…",
              options: ["+1", "0", "−1"],
              expect: 2,
            },
          ],
        ),
      () => done,
      () =>
        tools(
          ["say", { text: "Exactly right." }],
          ["pace", { mode: "normal" }],
        ),
      () => done,
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      await send(session, CMD.enter, { coach: true });
      await settle(session, lane);
      const ask = latestTeach(session.log)?.ask;
      expect(ask?.options).toEqual(["+1", "0", "−1"]);
      expect(JSON.stringify(latestTeach(session.log))).not.toContain("expect");
      // Held: no deal until the learner answers or continues.
      expect((await send(session, CMD.deal, { bet: 10 })).refused?.reason).toBe(
        "teacher-hold",
      );
      const answered = await send(session, TEACH_CMD.answer, {
        id: ask?.id ?? null,
        answer: 2,
      });
      expect(answered.teach?.lastAnswer?.correct).toBe(true);
      await waitFor(() => model.calls.length >= 3, "teacher woken");
      await settle(session, lane);
      expect(model.calls[2]?.[1]?.content).toContain("which is RIGHT");
      expect(latestTeach(session.log)?.pace).toBe("normal");
      expect(
        (await send(session, CMD.deal, { bet: 10 })).refused,
      ).toBeUndefined();
    });
  });

  test("Stop ends a run that is still thinking", async () => {
    const model = scripted([
      (_m, signal) =>
        new Promise<ToolTurn>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      await send(session, CMD.enter, { coach: true });
      await waitFor(() => model.calls.length === 1, "teacher called");
      const stopped = await send(session, TEACH_CMD.stop);
      expect(stopped.teach?.thinking).toBe(false);
      await settle(session, lane);
      expect(latestTeach(session.log)?.thinking).toBe(false);
    });
  });

  test("the log alone rebuilds the teaching layer (resume)", async () => {
    const model = scripted([
      () =>
        tools(
          ["aids", { tags: true, running: true }],
          ["sheet", { unlock: ["running"], open: "running" }],
          ["focus", { text: "Tag every card" }],
          [
            "mark",
            { targets: ["dealer"], label: "Watch here", until: "dismissed" },
          ],
        ),
      () => done,
    ]);
    await withTeacher(model.complete, async ({ session, lane }) => {
      await send(session, CMD.enter, { coach: true });
      await settle(session, lane);
      let view = await send(session, CMD.deal, { bet: 10 });
      while (view.phase === "playerTurn" || view.phase === "insurance")
        view = await send(
          session,
          view.phase === "insurance" ? CMD.insurance : CMD.action,
          view.phase === "insurance" ? { take: false } : { action: "stand" },
        );
      await send(session, CMD.deal, { bet: 10 });
      const shown = latestTeach(session.log);
      const folded = createSession();
      for (const e of session.log)
        if (e.sequence !== undefined) foldEvent(folded, e);
      const rebuilt = teachView(folded.table.teach, folded.table.game);
      expect(rebuilt).toEqual(shown);
      expect(rebuilt?.focus).toBe("Tag every card");
      expect(rebuilt?.marks[0]?.label).toBe("Watch here");
      expect(rebuilt?.aids.running).toBe(true);
      expect(rebuilt?.counts?.running).toBeDefined();
      expect(rebuilt?.counts?.roundNet).toBeUndefined(); // only what's switched on
      // The round log survives too.
      expect(folded.table.history).toHaveLength(1);
      expect(latestView(session.log).history).toHaveLength(1);
      expect(latestView(session.log).history[0]?.count?.after).toBe(
        folded.table.history[0]?.count?.after,
      );
      expect(rebuilt?.sheets).toMatchObject({
        unlocked: ["basics", "tags", "running"],
        open: "running",
      });
    });
  });
});
