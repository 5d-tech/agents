// Real invitation routing, no fakes: exact informational request gets approved copy;
// editing/follow-ups do not. Pins the fork button's non-authorizing introduction.
import { expect, test } from "bun:test";
import {
  FORK_INTRO,
  FORK_INVITATION,
  FORK_INVITATION_COMMAND,
  forkInvitationReply,
} from "../src/fork-invitation";

test("the fork invitation requests the approved introduction without taking actions", () => {
  const instruction = forkInvitationReply(FORK_INVITATION);
  expect(instruction).toBe(FORK_INTRO);
  expect(FORK_INTRO).toContain("change *anything* about me");
  expect(FORK_INTRO).toContain(
    "if u prefer working locally, u can do that too",
  );
  expect(FORK_INTRO).toContain(
    'or any "open" agent on Agency, and publish it as your own agent right from this session',
  ); // Q forks open agents too, not only itself
  expect(FORK_INTRO).not.toContain("chat");
});
test("editing and follow-up questions keep normal instructions", () => {
  expect(
    forkInvitationReply("make my UI pink and publish a fork"),
  ).toBeUndefined();
  expect(forkInvitationReply("how do i download it?")).toBeUndefined();
});

// Real Portal session and harness; HTTP fixtures stand in for external model/runtime.
// Repeated invitations must never consult either service or load fork documentation.
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness";
import { runtimeFixture } from "./runtime-fixture";

test("button replies escalate through real Portal turns and a typed prompt resets them", async () => {
  const fixture = runtimeFixture();
  let modelCalls = 0;
  const model = Bun.serve({
    port: 0,
    fetch() {
      modelCalls++;
      return Response.json({
        choices: [
          {
            message: { role: "assistant", content: "Unexpected model answer" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    },
  });
  const deps = {
    runtime: fixture.runtime,
    model: {
      completionsUrl: `http://127.0.0.1:${model.port}`,
      bearer: "synthetic",
      model: "test",
      via: "direct" as const,
      aliases: {},
    },
  };
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) => runTurn(ctx, deps),
    runCustomTurn: (ctx) =>
      runTurn(
        { ...ctx, prompt: [{ type: "text", text: FORK_INVITATION }] },
        deps,
      ),
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "integration-test" });
  try {
    for (let i = 0; i < 2; i++) {
      const outcome = await session.promptAndWait(FORK_INVITATION);
      expect(outcome.text).toBe(FORK_INTRO);
      expect(outcome.turnEnd.stopReason).toBe("endTurn");
    }
    const scene = session.log.find(
      (e) => e.payload.type === "setScene",
    )!.payload;
    if (scene.type !== "setScene") throw Error("Missing scene");
    const sceneId = scene.sceneId;
    async function press(expected: string) {
      const turnId = session.newTurnId();
      await session.custom(sceneId, FORK_INVITATION_COMMAND, {}, { turnId });
      const deadline = Date.now() + 3000;
      while (
        !session.log.some(
          (e) => e.payload.type === "turnEnd" && e.payload.turnId === turnId,
        )
      ) {
        if (Date.now() > deadline) throw Error("Button turn did not finish");
        await Bun.sleep(10);
      }
      const messages = session.log.flatMap((e) =>
        e.payload.type === "messageEnd" && e.payload.turnId === turnId
          ? e.payload.content
          : [],
      );
      expect(messages).toEqual([{ type: "text", text: expected }]);
    }
    for (const expected of [
      FORK_INTRO,
      "ya i know the animation is cool",
      "ermmm... do u really want me to explain what i just said?",
      "bruh. relax. this is getting annoying",
      "...",
      "...",
    ])
      await press(expected);
    await session.promptAndWait(FORK_INVITATION);
    await press(FORK_INTRO);
    await press("ya i know the animation is cool");
    expect(modelCalls).toBe(0);
    expect(
      session.log.filter((e) => e.payload.type === "toolCall"),
    ).toHaveLength(0);
  } finally {
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

// Durable input history is real data, not a counter: assistant events do not reset it.
import type { AgentEvent } from "@portal-protocol/core/v1";

/** Build an accepted button input for a unique turn. */
function click(turnId: string): AgentEvent {
  return {
    sessionId: "test",
    payload: {
      type: "echoCommand",
      command: {
        type: "custom",
        turnId,
        sceneId: "terminal",
        name: FORK_INVITATION_COMMAND,
        data: {},
      },
    },
  };
}
test("consecutive clicks escalate, cap at ellipsis and recover their count from replay", () => {
  const history: AgentEvent[] = [];
  const expected = [
    FORK_INTRO,
    "ya i know the animation is cool",
    "ermmm... do u really want me to explain what i just said?",
    "bruh. relax. this is getting annoying",
    "...",
    "...",
    "...",
  ];
  for (let i = 0; i < expected.length; i++) {
    history.push(click(String(i)));
    expect(
      forkInvitationReply(FORK_INVITATION, structuredClone(history), String(i)),
    ).toBe(expected[i]);
    history.push({
      sessionId: "test",
      payload: { type: "turnEnd", turnId: String(i), stopReason: "endTurn" },
    });
  }
});
test("any ordinary prompt resets clicks including a typed invitation and attachments", () => {
  for (const content of [
    [{ type: "text" as const, text: "hello" }],
    [{ type: "text" as const, text: FORK_INVITATION }],
    [],
  ]) {
    const history: AgentEvent[] = [
      click("a"),
      click("b"),
      {
        sessionId: "test",
        payload: {
          type: "echoCommand",
          command: { type: "prompt", turnId: "typed", content },
        },
      },
      click("c"),
    ];
    expect(forkInvitationReply(FORK_INVITATION, history, "c")).toBe(FORK_INTRO);
    history.push(click("d"));
    expect(forkInvitationReply(FORK_INVITATION, history, "d")).toBe(
      "ya i know the animation is cool",
    );
  }
});

test("the intro and the Agency summary say Q forks itself or any open agent", async () => {
  const scene = await Bun.file(
    new URL("../scene/terminal.js", import.meta.url),
  ).text();
  expect(scene).toMatch(
    /p\.s\. u can fork me or any \\?"open\\?" agent on Agency right from this session \(click on the fork in the top right/,
  );
  const manifest = await Bun.file(
    new URL("../agent.json", import.meta.url),
  ).json();
  expect(manifest.about.summary).toBe(
    "A hackable Bun harness for experimenting with code mode. Forks itself or any open Agency agent, right from the session.",
  );
});
