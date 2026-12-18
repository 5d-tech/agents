// Exercise tool discovery, calls and migration across actual SBCL and Portal restarts.
import { expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import {
  AgentClient,
  isJsonObject,
  type JsonObject,
  type JsonValue,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";

/** Make a broker tool call with the same argument encoding as the real broker. */
function call(name: string, args: JsonObject) {
  return {
    id: crypto.randomUUID(),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}

/** Collect object entries from one optional wire array. */
function objects(value: JsonValue | undefined) {
  return Array.isArray(value) ? value.filter(isJsonObject) : [];
}

/** Start the example against the scripted broker and wait for its listener. */
async function boot(root: string, tokens: string) {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "local.ts")], {
    env: {
      PATH: process.env.PATH,
      SBCL: process.env.SBCL,
      SBCL_HOME: process.env.SBCL_HOME,
      STATE_ROOT: root,
      TOKENS_URL: tokens,
      AGRT_AUTH_TOKEN: "test",
      HOST: "127.0.0.1",
      PORT: "0",
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const lines = createInterface({ input: Readable.from(p.stdout) });
  try {
    for await (const line of lines) {
      const url = line.match(/listening at (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (url) return { client: new AgentClient({ baseUrl: url }), proc: p };
    }
    throw new Error("Portal server exited before listening");
  } finally {
    lines.close();
  }
}

/** Wait for the disk commit following turnEnd before killing the server. */
async function committed(path: string, previous = 0) {
  for (let n = 0; n < 200; n++) {
    const ino = (await stat(path).catch(() => undefined))?.ino;
    if (ino && ino !== previous) return ino;
    await Bun.sleep(25);
  }
  throw new Error("Lisp image was not committed");
}

test.skipIf(!process.env.SBCL && !Bun.which("sbcl"))(
  "the model can add and call a persistent tool, including after a handler revision",
  async () => {
    const requests: JsonObject[] = [];
    const tool = {
      name: "shout",
      description: "Uppercase the supplied text",
      source: "(lambda (input) (string-upcase input))",
      test_input: "tea",
      expected: "TEA",
    };
    const responses = [
      {
        tool_calls: [
          call("add_tool", { ...tool, name: "add_tool" }),
          call("add_tool", tool),
        ],
      },
      {
        tool_calls: [
          call("shout", { input: "orchid" }),
          call("revise_handler", {
            source:
              '(lambda (input) (if (equal input "shortcut") (call-local-tool "shout" "seed") (model-reply input)))',
            test_input: "shortcut",
            expected: "SEED",
          }),
        ],
      },
      { content: "Done" },
      {
        tool_calls: [
          call("add_tool", { ...tool, source: "(lambda (input) input)" }),
        ],
      },
      {
        tool_calls: [
          call("shout", { input: "violet" }),
          call("run_handler", { input: "shortcut" }),
        ],
      },
      { content: "Recovered" },
    ];
    const broker = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const body = parseJsonObjectText(await req.text());
        if (!body) return new Response("bad body", { status: 400 });
        const message = responses[requests.length];
        requests.push(body);
        return Response.json({
          choices: [{ message }],
          usage: { prompt_tokens: 2, completion_tokens: 1 },
        });
      },
    });
    const dir = await mkdtemp(join(tmpdir(), "lisp-tool-test-"));
    let live: Awaited<ReturnType<typeof boot>> | undefined;
    try {
      live = await boot(dir, broker.url.origin);
      const session = await live.client.createSession();
      const id = session.id;
      try {
        expect((await session.promptAndWait("Learn a text tool")).text).toBe(
          "Done",
        );
      } finally {
        session.dispose();
      }
      const path = join(dir, `${id}.core`);
      const first = await committed(path);
      live.proc.kill();
      await live.proc.exited;
      live = await boot(dir, broker.url.origin);
      const resumed = await live.client.resumeSession(id);
      try {
        expect((await resumed.promptAndWait("shortcut")).text).toBe("SEED");
        const second = await committed(path, first);
        expect((await resumed.promptAndWait("Use your tools")).text).toBe(
          "Recovered",
        );
        const third = await committed(path, second);
        const snapshot = (await resumed.promptAndWait("!source")).text;
        expect(snapshot).toContain('(call-local-tool "shout" "seed")');
        expect(snapshot).toContain(tool.source);
        expect(snapshot).toContain(tool.description);
        expect(snapshot).toContain('(call-local-tool "shout" input)');
        for (const builtin of [
          "add_tool",
          "run_handler",
          "revise_handler",
          "show_scene",
        ])
          expect(snapshot).toContain(`${builtin}(`);
        expect(snapshot).toContain("!source runtime");
        const snapshotCommit = await committed(path, third);
        const focused = (await resumed.promptAndWait("!source tool shout"))
          .text;
        expect(focused).toContain(tool.source);
        expect(focused).not.toContain("Active chat handler");
        const focusedCommit = await committed(path, snapshotCommit);
        const runtime = (await resumed.promptAndWait("!source runtime")).text;
        expect(runtime).toContain("(defun service-tool (operation)");
        expect(runtime).toContain(
          'await toolRequest(ctx, lisp, "CALL", [call.name, input])',
        );
        await committed(path, focusedCommit);
      } finally {
        resumed.dispose();
      }
      expect(requests.length).toBe(6);
      for (const [i, req] of requests.entries()) {
        const names = objects(req.tools).flatMap((t) =>
          t.function && isJsonObject(t.function) ? [t.function.name] : [],
        );
        expect(names.filter((n) => n === "add_tool")).toHaveLength(1);
        expect(names.includes("shout")).toBe(i > 0);
      }
      const results = (index: number) =>
        objects(requests[index]?.messages)
          .filter((m) => m.role === "tool")
          .map((m) => m.content);
      expect(results(1)).toContain(
        "Supply a valid, non-reserved tool name and a description",
      );
      expect(results(2)).toContain("ORCHID");
      expect(results(2)).toContain("Test passed. Staged for the next turn.");
      expect(results(4)).toContain('Expected "TEA", got "tea"');
      expect(results(5)).toContain("VIOLET");
      expect(results(5)).toContain("SEED");
    } finally {
      live?.proc.kill();
      await live?.proc.exited;
      await broker.stop(true);
      await rm(dir, { recursive: true, force: true });
    }
  },
  30000,
);
