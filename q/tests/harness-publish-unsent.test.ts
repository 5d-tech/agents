// A publish call that never reaches Agency must not leave the fork locked: the harness tells the fork the call was not sent (`callNotSent`), so it is reviewed again.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { ForkDirs } from "../src/fork-dirs.ts";
import { runTurn } from "../src/harness.ts";
import { FilesRootStore } from "../vendor/axe-kit/files-store";
import { runtimeFixture } from "./runtime-fixture.ts";
import {
  readJsonRecord,
  readOptionalJsonRecord,
  readWire,
} from "./wire-fixture.ts";

const CODE = {
  prepare: `await q.fork({action:'start',name:'Evidence Clerk',slug:'evidence-clerk'});await q.fork({action:'review'});return (await q.fork({action:'status'})).status;`,
  publish: `const r=(await q.fork({action:'status'})).review;return await tools.call("agency_publish_agent",{name:r.slug,version:r.version,sha256:r.sha256,size_bytes:r.size,visibility:r.visibility});`,
  status: `return (await q.fork({action:'status'})).status;`,
};

test("a publish call that never reached Agency puts the fork back to reviewed, through the real harness", async () => {
  const root = await mkdtemp(join(tmpdir(), "q-unsent-"));
  const source = join(root, "source");
  await mkdir(join(source, "tests"), { recursive: true });
  await writeFile(
    join(source, "agent.json"),
    JSON.stringify({
      manifestVersion: 1,
      name: "original-q",
      version: "1.0.0",
      entrypoint: "bun app.ts",
      protocol: "agentrpc.v1",
      files: ["app.ts", "package.json", "bun.lock", "tests/**"],
    }),
  );
  await writeFile(join(source, "app.ts"), "export const x = 1;\n");
  await writeFile(
    join(source, "package.json"),
    JSON.stringify({
      name: "fixture",
      scripts: {
        typecheck: 'bun -e "process.exit(0)"',
        build: 'bun -e "process.exit(0)"',
      },
    }),
  );
  await writeFile(
    join(source, "tests/fixture.test.ts"),
    'import {test,expect} from "bun:test";test("x",()=>expect(1).toBe(1));',
  );
  expect(
    await Bun.spawn([process.execPath, "install", "--ignore-scripts"], {
      cwd: source,
      stdout: "ignore",
      stderr: "ignore",
    }).exited,
  ).toBe(0);
  const fixture = runtimeFixture();
  let nextStep: keyof typeof CODE = "prepare";
  const dirs = new ForkDirs();
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readWire(
        await req.json(),
        z.looseObject({
          messages: z.array(
            z.looseObject({ role: z.string(), content: z.json().optional() }),
          ),
        }),
      );
      const last = body.messages.at(-1)!;
      const step = nextStep; // set by the test before each turn: the publish turn's prompt must be exactly "publish"
      const message =
        last.role === "tool" || !CODE[step]
          ? { role: "assistant", content: "Done." }
          : {
              role: "assistant",
              tool_calls: [
                {
                  id: step,
                  type: "function",
                  function: {
                    name: "execute_code",
                    arguments: JSON.stringify({ code: CODE[step] }),
                  },
                },
              ],
            };
      return Response.json({
        choices: [{ message }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const agent = createAgentServer({
    name: "Unsent publish",
    files: { store: new FilesRootStore(join(root, "files")) },
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        forkOptions: { sourceDir: source, dirs },
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "integration-test" });
  const lastCode = () => {
    const calls = session.log
      .map((e) => e.payload)
      .filter(
        (p) =>
          p.type === "toolCall" &&
          p.toolName === "execute_code" &&
          (p.status === "completed" || p.status === "failed"),
      );
    const p = readOptionalJsonRecord(calls.at(-1));
    // A completed call carries its result in content; a failed one in output.text (as in tests/harness.test.ts).
    const first = Array.isArray(p?.content)
      ? readOptionalJsonRecord(p.content[0])
      : undefined;
    const text = first?.text ?? readOptionalJsonRecord(p?.output)?.text;
    return readJsonRecord(
      JSON.parse(text === undefined ? "{}" : readWire(text, z.string())),
    );
  };
  try {
    nextStep = "prepare";
    await session.promptAndWait("Prepare the fork");
    expect(lastCode().value).toBe("reviewed");
    fixture.state.attached = false; // Agency's runtime lists no publish tool: the call fails before it is sent
    nextStep = "publish";
    await session.promptAndWait("publish");
    const sent = lastCode();
    expect(JSON.stringify(sent)).toContain("not currently attached");
    expect(fixture.state.writes).toEqual([]);
    nextStep = "status";
    await session.promptAndWait("Status?");
    expect(lastCode().value).toBe("reviewed");
  } finally {
    dirs.closeAll();
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
