// Spend above $0.20 is always two steps: Q proposes (a refusal that records the proposal), and the user's yes in the very next turn confirms it.
// A message that names the figure is not approval. A yes in a host-scheduled turn (Portal sender `trigger`) is not the user's either.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import type { AgentEvent, JsonObject } from "@portal-protocol/core/v1";
import type { ForkWorkspace } from "../src/fork.ts";
import { promptIsFromUser } from "../src/fork.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";

setDefaultTimeout(120_000);

const echo = (turnId: string, sender?: AgentEvent["sender"]) =>
  (() => {
    const output = { sessionId: "s", createdAt: "", sequence: 1 };
    if (sender) Object.assign(output, { sender });
    const outputWithDetails = Object.assign(output, {
      payload: {
        type: "echoCommand" as const,
        command: {
          type: "prompt" as const,
          turnId,
          content: [{ type: "text" as const, text: "yes" }],
        },
      },
    });
    return outputWithDetails;
  })();

test("promptIsFromUser: the user, or an unstamped prompt (the Portal default), is a person; trigger, system and agent are not; an unknown turn is not", () => {
  expect(promptIsFromUser([echo("t1", { kind: "user" })], "t1")).toBe(true);
  expect(promptIsFromUser([echo("t1")], "t1")).toBe(true);
  for (const kind of ["trigger", "system", "agent", "scene"] as const)
    expect(promptIsFromUser([echo("t1", { kind })], "t1")).toBe(false);
  expect(promptIsFromUser([echo("t1", { kind: "user" })], "t2")).toBe(false);
  expect(promptIsFromUser([], "t1")).toBe(false);
});

const { fixture, named } = await createReviewHarness();
const sessions = new ForkSessionManager({
  isolation: async () => ({ isolation: "none", reason: "test" }),
  startupTimeoutMs: 15_000,
  graceMs: 500,
});
afterAll(() => sessions.stopAll("shutdown"));
const act = (args: JsonObject) => (w: ForkWorkspace, ctx: any) =>
  w.call(args, ctx.signal);

test("a $5 session is refused even when the message names $5, runs on a yes in the very next turn, and a scheduled yes does not count", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    for (const text of [
      "run it with $5",
      "use $6 for this",
      "please test it with a bigger budget",
    ]) {
      const refused = await f.run(
        act({ action: "sessionStart", budgetUsd: 5 }),
        text,
      );
      expect(refused.error).toContain("needs the user's confirmation");
      expect(refused.error).toContain("Nothing was run");
    }
    expect(sessions.liveView()).toBeUndefined();
    f.asTrigger(true);
    expect(
      (await f.run(act({ action: "sessionStart", budgetUsd: 5 }), "yes")).error,
    ).toContain("needs the user's confirmation");
    f.asTrigger(false);
    await f.run(act({ action: "sessionStart", budgetUsd: 5 }), "propose again");
    const ok = await f.run(
      act({ action: "sessionStart", budgetUsd: 5 }),
      "yes",
    );
    expect(ok.error).toBeUndefined();
    expect(ok.result).toMatchObject({ state: "ready", budgetUsd: 5 });
    await f.run(act({ action: "sessionStop", sessionId: ok.result.sessionId }));
  } finally {
    await f.close();
  }
});
