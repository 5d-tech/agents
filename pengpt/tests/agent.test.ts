// Drives the agent with the real SDK client over HTTP, with a scripted
// model and a scripted pen.

import { expect, test } from "bun:test";
import type { ChatMessage } from "@5d-tech/agent-core";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonValue,
} from "@portal-protocol/core/v1";
import { GREETING, penAgent, sceneState } from "../src/agent.ts";
import type { Complete, Reply } from "../src/model.ts";
import { CLEAR, inkOf, STROKE, WORD } from "../src/page.ts";
import type { PenGPT } from "../src/pen/engine.ts";

/** A pen that inks one line per word and two strokes per drawing. It
 * cannot write "zzz". */
function scriptedPen(): PenGPT & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    hands: ["sam", "bo"],
    async *write(text, options) {
      asked.push(`write ${options?.hand}: ${text}`);
      for (const word of text.split(" "))
        yield {
          word,
          width: 100 * word.length,
          strokes: word === "zzz" ? [] : [[0, 0, 100, -100]],
        };
    },
    async *draw(prompt) {
      asked.push(`draw: ${prompt}`);
      yield [0, 0, 10, 10];
      yield [5, 5, 6, 6];
    },
  };
}

/** A model that gives the scripted replies in order, and keeps what it
 * was sent. */
function scriptedModel(replies: Partial<Reply>[]): Complete & {
  seen: ChatMessage[][];
} {
  const seen: ChatMessage[][] = [];
  let n = 0;
  const complete: Complete = async (messages) => {
    seen.push(structuredClone(messages));
    const reply = replies[n++] ?? {};
    const calls = reply.calls ?? [];
    return {
      calls,
      echo: calls.length
        ? {
            role: "assistant",
            content: null,
            tool_calls: calls.map((call) => ({
              id: call.callId,
              type: "function",
              function: {
                name: call.name,
                arguments: JSON.stringify(call.args ?? {}),
              },
            })),
          }
        : undefined,
      text: reply.text ?? "",
      inputTokens: 10,
      outputTokens: 5,
    };
  };
  return Object.assign(complete, { seen });
}

/** Serves the agent and opens one session, past its opening turn. */
async function open(pen: PenGPT, complete?: Complete) {
  const agent = createAgentServer(
    penAgent({ pageHtml: "<p>page</p>", pen, complete, seed: () => 7 }),
  );
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const client = new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  });
  const session = await client.createSession();
  await session.connect();
  const deadline = Date.now() + 3000;
  while (
    !session.log.some((e) => e.payload.type === "turnEnd") &&
    Date.now() < deadline
  )
    await Bun.sleep(10);
  return {
    session,
    close: async () => {
      session.dispose();
      await server.stop(true);
    },
  };
}

/** The data of each `custom` event called `name`. */
function sent(log: readonly AgentEvent[], name: string): JsonValue[] {
  return log.flatMap((e) =>
    e.payload.type === "custom" && e.payload.name === name
      ? [e.payload.data]
      : [],
  );
}

test("a chat opens with the page and a handwritten greeting, and no model call", async () => {
  const pen = scriptedPen();
  const model = scriptedModel([]);
  const { session, close } = await open(pen, model);
  try {
    expect(sceneState(session.log).sceneId).toBeDefined();
    expect(pen.asked).toEqual([`write sam: ${GREETING}`]);
    expect(sent(session.log, WORD)).toHaveLength(GREETING.split(" ").length);
    expect(model.seen).toHaveLength(0);
    expect(session.log.some((e) => e.payload.type === "messageEnd")).toBe(
      false,
    );
  } finally {
    await close();
  }
});

test("the model speaks only through its two tools; its own text is dropped", async () => {
  const pen = scriptedPen();
  const model = scriptedModel([
    {
      text: "Here is a cat for you!",
      calls: [
        { callId: "c1", name: "clear", args: {} },
        { callId: "c2", name: "pengpt", args: { mode: "draw", text: "a cat" } },
        {
          callId: "c3",
          name: "pengpt",
          args: { mode: "write", text: "A cat zzz", hand: 1 },
        },
      ],
    },
    { text: "Done, I drew a cat." },
    {
      calls: [
        { callId: "c4", name: "pengpt", args: { mode: "write", text: "Yes" } },
      ],
    },
    {},
  ]);
  const { session, close } = await open(pen, model);
  try {
    const outcome = await session.promptAndWait("draw me a cat");
    expect(outcome.turnEnd.usage).toMatchObject({
      inputTokens: 20,
      outputTokens: 10,
    });
    expect(pen.asked.slice(1)).toEqual(["draw: a cat", "write bo: A cat zzz"]);
    expect(sent(session.log, CLEAR)).toHaveLength(1);
    const strokes = sent(session.log, STROKE);
    expect(strokes).toHaveLength(2);
    expect(strokes[0]).toMatchObject({ points: [0, 0, 10, 10] });
    // Two words reached the page in bo's ink; the pen could not write the third.
    const words = sent(session.log, WORD).slice(GREETING.split(" ").length);
    expect(words).toHaveLength(2);
    expect(words[0]).toMatchObject({ ink: inkOf("bo"), width: 100 });
    // Nothing the model said is in the chat.
    expect(session.log.some((e) => e.payload.type === "messageEnd")).toBe(
      false,
    );
    expect(outcome.text).toBe("");
    // The model was told which word failed.
    const results = model.seen[1]?.filter((m) => m.role === "tool") ?? [];
    expect(results).toHaveLength(3);
    expect(results[2]?.content).toContain("could not write: zzz");
    // The page was installed once.
    expect(
      session.log.filter((e) => e.payload.type === "setScene"),
    ).toHaveLength(1);

    // The next turn's model sees the first turn's calls, rebuilt from the log.
    await session.promptAndWait("is it a cat?");
    const next = model.seen[2] ?? [];
    expect(next.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "tool",
      "tool",
      "user",
    ]);
    expect(JSON.stringify(next[2])).toContain("a cat");
    expect(next[5]?.content).toContain("could not write: zzz");
  } finally {
    await close();
  }
});

test("a model that only talks has its words written by the pen", async () => {
  const pen = scriptedPen();
  const { session, close } = await open(
    pen,
    scriptedModel([{ text: "It is 4." }]),
  );
  try {
    await session.promptAndWait("2 + 2?");
    expect(pen.asked.at(-1)).toBe("write sam: It is 4.");
    expect(session.log.some((e) => e.payload.type === "messageEnd")).toBe(
      false,
    );
  } finally {
    await close();
  }
});

test("with the page declined, the pen's work goes to the chat as pictures", async () => {
  const pen = scriptedPen();
  const model = scriptedModel([
    {
      calls: [
        { callId: "c1", name: "pengpt", args: { mode: "draw", text: "a cat" } },
      ],
    },
    {},
  ]);
  const { session, close } = await open(pen, model);
  try {
    const sceneId = sceneState(session.log).sceneId ?? "";
    await session.rejectScene(sceneId);
    await session.promptAndWait("draw me a cat");
    expect(sceneState(session.log)).toEqual({
      sceneId: undefined,
      refused: true,
    });
    expect(
      session.log.filter((e) => e.payload.type === "setScene"),
    ).toHaveLength(1);
    expect(sent(session.log, STROKE)).toHaveLength(0);
    const cards = session.log.flatMap((e) =>
      e.payload.type === "messageEnd" ? e.payload.content : [],
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ type: "html" });
    expect(JSON.stringify(cards[0])).toContain("<svg");
  } finally {
    await close();
  }
});

test("with no model, the pen says so", async () => {
  const pen = scriptedPen();
  const { session, close } = await open(pen);
  try {
    await session.promptAndWait("hello?");
    expect(pen.asked.at(-1)).toContain("no model");
  } finally {
    await close();
  }
});
