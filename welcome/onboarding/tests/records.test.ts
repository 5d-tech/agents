// Where the onboarding is, in the log, kept out of the chat: the director's
// records go to the scene as `onboarding.progress` events (a chat draws no
// row for scene output). Records made while the scene still installs wait
// for its `setScene`; with no scene (the install failed), they are
// `onboarding` tool calls. Two stand-in parts on a real Portal
// server, in process.

import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  contentText,
  createAgentServer,
  OPENING_TURN_ID,
} from "@portal-protocol/core/v1";
import { Stage } from "../../engine/harness/src/stage.ts";
import {
  Director,
  PROGRESS_EVENT,
  progressFrom,
  RECORD_TOOL,
  recordFrom,
  sceneFrom,
} from "../director.ts";
import { EMPTY_HANDOFF } from "../handoff.ts";
import type { Part } from "../part.ts";

/** A chat part that waits at "how", then at "next" once they answer; and a
 * scene part, so the scene preloads. */
const PARTS: Part[] = [
  {
    id: "chat",
    title: "Part 1: the chat",
    where: "chat",
    enter: async (_io, handoff) => ({ handoff, done: false, beat: "how" }),
    prompt: async (_io, _text, handoff) => ({
      handoff,
      done: false,
      beat: "next",
    }),
    takesPrompt: () => true,
  },
  {
    id: "scene",
    title: "Part 2: the scene",
    where: "scene",
    enter: async (_io, handoff) => ({ handoff, done: false, beat: "s" }),
  },
];

/** Runs a director whose scene source takes `ms`, or fails when `fail`. */
async function withDirector(
  scene: { ms: number; fail?: boolean },
  run: (
    log: () => readonly AgentEvent[],
    prompt: (t: string) => Promise<void>,
  ) => Promise<void>,
): Promise<void> {
  const director = new Director({
    parts: PARTS,
    start: EMPTY_HANDOFF,
    stage: new Stage(),
    scene: {
      title: "Test",
      source: async () => {
        await Bun.sleep(scene.ms);
        if (scene.fail) throw new Error("upload failed");
        return {
          entry: "index.html",
          files: { "index.html": { text: "<p>scene</p>" } },
        };
      },
    },
    line: async () => undefined,
    ask: async () => undefined,
  });
  const agent = createAgentServer({
    name: "records",
    openingPrompt: "Open.",
    async runTurn(ctx) {
      if (ctx.turnId === OPENING_TURN_ID) await director.open(ctx);
      else
        await director.prompt(
          ctx,
          sceneFrom(ctx.history),
          contentText(ctx.prompt),
        );
      return undefined;
    },
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  try {
    const session = await new AgentClient({
      baseUrl: `http://localhost:${server.port}`,
    }).createSession();
    await session.connect();
    const deadline = Date.now() + 5000;
    while (!session.log.some((e) => e.payload.type === "turnEnd")) {
      if (Date.now() > deadline) throw new Error("no opening turn");
      await Bun.sleep(10);
    }
    await run(
      () => session.log,
      async (t) => {
        await session.promptAndWait(t);
      },
    );
    session.dispose();
  } finally {
    await server.stop(true);
  }
}

const types = (log: readonly AgentEvent[]) => log.map((e) => e.payload.type);
const toolCalls = (log: readonly AgentEvent[]) =>
  log.filter((e) => e.payload.type === "toolCall");

test("records go to the scene: the first waits for its install, and no tool call shows", async () => {
  await withDirector({ ms: 150 }, async (log, prompt) => {
    const t = types(log());
    const record = log().findIndex(
      (e) => e.payload.type === "custom" && e.payload.name === PROGRESS_EVENT,
    );
    // held while the scene uploaded, then sent right after its setScene
    expect(record).toBe(t.indexOf("setScene") + 1);
    const first = log()[record];
    expect(first && recordFrom(first)).toMatchObject({
      part: "chat",
      beat: "how",
      done: false,
    });
    expect(toolCalls(log())).toEqual([]);
    // the next turn reads it back, and records to the scene at once
    await prompt("good");
    expect(toolCalls(log())).toEqual([]);
    expect(progressFrom(log(), PARTS, EMPTY_HANDOFF)).toMatchObject({
      part: 0,
      beat: "next",
    });
  });
});

test("when the scene fails to install, records are tool calls", async () => {
  await withDirector({ ms: 50, fail: true }, async (log, prompt) => {
    expect(types(log())).not.toContain("setScene");
    const records = log().flatMap((e) => {
      const r = recordFrom(e);
      return r ? [r] : [];
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ part: "chat", beat: "how" });
    expect(
      toolCalls(log()).every(
        (e) =>
          e.payload.type === "toolCall" && e.payload.toolName === RECORD_TOOL,
      ),
    ).toBe(true);
    expect(progressFrom(log(), PARTS, EMPTY_HANDOFF).beat).toBe("how");
    // with no scene, the next turn's record is a tool call too, and is read
    await prompt("good");
    const last = toolCalls(log()).at(-1);
    expect(last?.payload.type === "toolCall" && last.payload.toolName).toBe(
      RECORD_TOOL,
    );
    expect(progressFrom(log(), PARTS, EMPTY_HANDOFF).beat).toBe("next");
  });
});
