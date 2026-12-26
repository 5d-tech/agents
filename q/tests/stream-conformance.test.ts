// The portal-protocol conformance runner, run locally against Q with a scripted SSE model. It covers the delta/messageEnd
// assembly rule, transience, mid-turn catch-up, cancel and steer. Prompts that need capabilities Q does not offer are skipped.

import { expect, test } from "bun:test";
import { createAgentServer, runConformance } from "@portal-protocol/core/v1";
import { z } from "zod";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { type FakeReply, sseText } from "./sse-fixture.ts";
import { readWire } from "./wire-fixture.ts";

test("Q passes the portal conformance checks for streamed text", async () => {
  const fixture = runtimeFixture();
  const encoder = new TextEncoder();
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readWire(
        await req.json(),
        z.looseObject({
          messages: z.array(
            z.looseObject({ role: z.string(), content: z.json() }),
          ),
        }),
      );
      const last = String(body.messages.at(-1)!.content);
      const slow = last.includes("slow");
      const reply: FakeReply = {
        pieces: slow
          ? Array.from({ length: 12 }, (_v, i) => `slow ${i} `)
          : ["one ", "two ", "three"],
        finish: "stop",
        usage: { prompt_tokens: 5, completion_tokens: 5 },
      };
      const frames = sseText(reply);
      let i = 0;
      return new Response(
        new ReadableStream<Uint8Array>({
          async pull(controller) {
            if (i >= frames.length) return controller.close();
            if (slow) await Bun.sleep(60);
            controller.enqueue(encoder.encode(frames[i++]!));
          },
          cancel() {
            i = frames.length;
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  const access = {
    completionsUrl: `http://127.0.0.1:${model.port}`,
    bearer: "synthetic",
    model: "test",
    via: "direct" as const,
    aliases: {},
  };
  const hints = {
    streamPrompt: "echo conformance",
    longPrompt: "slow",
    toolPrompt: undefined,
    elicitPrompt: undefined,
    declinePrompt: undefined,
    artifactPrompt: undefined,
    thinkingPrompt: undefined,
    scenePrompt: undefined,
  };
  const serve = (opening: boolean) => {
    const options: Parameters<typeof createAgentServer>[0] = {
      name: "Q",
      capabilities: ["scene.v1"],
      runTurn: (ctx) =>
        ctx.turnId === "opening"
          ? Promise.resolve({ usage: { inputTokens: 0, outputTokens: 0 } })
          : runTurn(ctx, { runtime: fixture.runtime, model: access }),
    };
    if (opening) options.openingPrompt = "Initialize the read-only terminal.";
    const agent = createAgentServer(options);
    return Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: agent.fetch });
  };
  const withOpening = serve(true),
    without = serve(false);
  try {
    // Q as shipped installs its scene in an opening turn, so a "fresh session has lastSequence 0" check cannot hold for it;
    // that is the one expected failure, and the rest (delta assembly, transience, catch-up, cancel, steer) must pass.
    const shipped = await runConformance({
      baseUrl: `http://127.0.0.1:${withOpening.port}`,
      ...hints,
    });
    expect(
      shipped.results.filter((r) => r.status === "fail").map((r) => r.name),
    ).toEqual(["session: create returns 201 with lastSequence 0"]);
    // The same harness without the opening turn passes every check that runs.
    const plain = await runConformance({
      baseUrl: `http://127.0.0.1:${without.port}`,
      ...hints,
    });
    expect(plain.results.filter((r) => r.status === "fail")).toEqual([]);
    expect(
      plain.results
        .filter((r) => r.status === "pass")
        .some((r) => /delta|stream/i.test(r.name)),
    ).toBe(true);
  } finally {
    withOpening.stop(true);
    without.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 120000);
