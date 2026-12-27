// The build phase of q.fork sessionStart is announced to the scene (`q.forkSessionBoot`) before the manager's own `starting` event, so the
// live window can say what is happening. A cached build announces nothing; a failed build announces `failed` and still throws.

import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonObject, TurnContext } from "@portal-protocol/core/v1";
import { z } from "zod";
import type { ForkWorkspace } from "../src/fork.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";
import { readWire } from "./wire-fixture.ts";

setDefaultTimeout(180_000);
const { fixture, named } = await createReviewHarness();
const sessions = new ForkSessionManager({
  isolation: async () => ({ isolation: "none", reason: "test" }),
  startupTimeoutMs: 15_000,
  graceMs: 500,
});
afterAll(() => sessions.stopAll("shutdown"));
const act = (args: JsonObject) => (w: ForkWorkspace, ctx: TurnContext) =>
  w.call(args, ctx.signal);
const names = (f: { customs: { name: string; data: unknown }[] }) =>
  f.customs
    .map((c) => c.name)
    .filter((n) => n === "q.forkSessionBoot" || n === "q.forkSession");

test("a real build announces `building` before the session's `starting`; a cached build announces nothing", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    const start = await f.run(act({ action: "sessionStart" }));
    expect(start.error).toBeUndefined();
    expect(names(f)).toEqual([
      "q.forkSessionBoot",
      "q.forkSession",
      "q.forkSession",
    ]);
    expect(f.customs.find((c) => c.name === "q.forkSessionBoot")!.data).toEqual(
      { phase: "building" },
    );
    await f.run(
      act({ action: "sessionStop", sessionId: start.result.sessionId }),
    );
    // Within one turn the fork's directory is already built: starting again announces no build.
    const before = f.customs.length;
    await f
      .run(async (w, ctx) => {
        const a = readWire(
          await w.call({ action: "sessionStart" }, ctx.signal),
          z.looseObject({ sessionId: z.string() }),
        );
        await w.call(
          { action: "sessionStop", sessionId: a.sessionId },
          ctx.signal,
        );
        const mid = f.customs.length;
        const b = readWire(
          await w.call({ action: "sessionStart" }, ctx.signal),
          z.looseObject({ sessionId: z.string() }),
        );
        await w.call(
          { action: "sessionStop", sessionId: b.sessionId },
          ctx.signal,
        );
        return {
          mid: f.customs
            .slice(before, mid)
            .some((c) => c.name === "q.forkSessionBoot"),
          after: f.customs
            .slice(mid)
            .some((c) => c.name === "q.forkSessionBoot"),
        };
      })
      .then((r) => expect(r.result.after).toBe(false));
  } finally {
    await f.close();
  }
});

test("a build that fails announces `failed` with the reason, and the tool still errors", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    await f.run(async (w, ctx) => {
      const dir = readWire(
        await w.call({ action: "resume" }, ctx.signal),
        z.looseObject({ directory: z.string() }),
      ).directory;
      await writeFile(join(dir, "src/server.ts"), "export const = ;\n");
      return w.call({ action: "save" }, ctx.signal);
    });
    const start = await f.run(act({ action: "sessionStart" }));
    expect(String(start.error ?? JSON.stringify(start.result))).toContain(
      "Fork build failed",
    );
    const boots = f.customs
      .filter((c) => c.name === "q.forkSessionBoot")
      .map((c) =>
        readWire(
          c.data,
          z.looseObject({ phase: z.string(), reason: z.string().optional() }),
        ),
      );
    expect(boots.map((b) => b.phase)).toEqual(["building", "failed"]);
    expect(boots[1]!.reason).toContain("Fork build failed");
    expect(f.customs.some((c) => c.name === "q.forkSession")).toBe(false);
  } finally {
    await f.close();
  }
});
