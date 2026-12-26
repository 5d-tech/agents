// Real Portal HTTP, harness execute_code branch and Bun worker. A synthetic model runs one snippet per prompt.
// Accept: completed and failed executions both list local writes that already succeeded; read-only calls are not listed.

import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness.ts";
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

async function withChat(code: string, failPublishedPutAfter = Infinity) {
  const fixture = runtimeFixture();
  const dir = await mkdtemp(join(tmpdir(), "q-receipts-"));
  let request = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (++request % 2 === 0) {
        const tool = readJsonRecords(body.messages).findLast(
          (m) => m.role === "tool",
        );
        return Response.json({
          choices: [
            { message: { role: "assistant", content: String(tool?.content) } },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            message: {
              role: "assistant",
              tool_calls: [
                {
                  id: "c1",
                  type: "function",
                  function: {
                    name: "execute_code",
                    arguments: JSON.stringify({ code }),
                  },
                },
              ],
            },
          },
        ],
      });
    },
  });
  // Fake store that satisfies the real one; after N published files it refuses the next, like a full or unavailable session store.
  class FlakyStore extends FilesRootStore {
    puts = 0;
    override async put(...args: Parameters<FilesRootStore["put"]>) {
      if (args[2] !== undefined && ++this.puts > failPublishedPutAfter)
        throw new Error("session file store unavailable");
      return super.put(...args);
    }
  }
  const agent = createAgentServer({
    name: "Test",
    files: { store: new FlakyStore(dir) },
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  try {
    const chat = await new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    }).createSession({ platform: "test" });
    const reply = await chat.promptAndWait("go");
    await chat.close();
    return reply.text;
  } finally {
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}
const json = (text: string) => JSON.parse(text.slice(text.indexOf("{")));

test("a failed execution still reports the file it published and explains the bad sources", async () => {
  const answer = await withChat(
    'await files.write({name:"contract-audit.md",text:"# Audit"});await tasks.save({name:"audit",revision:0,objective:"Audit",sources:["free text"]});',
  );
  const r = json(answer);
  expect(r.status).toBe("error");
  expect(r.localWrites).toHaveLength(1);
  expect(r.localWrites[0]).toMatchObject({
    op: "files.write",
    size: 7,
    mimeType: "text/markdown",
  });
  expect(r.localWrites[0].path).toContain("contract-audit.md");
  expect(r.localWrites[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(r.localWritesNote).toContain("Do not redo");
  expect(r.error).toContain('"free text"');
  expect(r.error).toContain("saved-result ids");
  expect(r.error.length).toBeLessThan(300);
});

test("a completed execution lists its writes and omits read-only calls", async () => {
  const answer = await withChat(
    'const s=await results.save({name:"facts",value:{a:1}});await tasks.save({name:"t",revision:0,objective:"x",sources:[s.id]});await files.write({name:"a.txt",text:"hi"});await tasks.list();await files.list();return "ok";',
  );
  const r = json(answer);
  expect(r.status).toBe("completed");
  expect(r.localWrites.map((w: JsonObject) => w.op)).toEqual([
    "results.save",
    "tasks.save",
    "files.write",
  ]);
  expect(r.localWrites[0].id).toBeString();
  expect(r.localWrites[1]).toMatchObject({ name: "t", revision: 1 });
  expect(r.localWritesNote).toBeUndefined();
});

test("fork start and upload-class actions list receipts; read-only fork actions do not", async () => {
  const r = json(
    await withChat(
      'const a=await q.fork({action:"status"});const s=await q.fork({action:"start",name:"Receipt fork"});const b=await q.fork({action:"resume"});const sv=await q.fork({action:"save",snapshot:true});const c=await q.fork({action:"decline"});return "ok";',
    ),
  );
  expect(r.status).toBe("completed");
  expect(r.localWrites.map((w: JsonObject) => w.op)).toEqual([
    "fork.base",
    "fork.save",
    "fork.decline",
  ]);
  // start publishes the untouched base; a plain save is local, and save({snapshot:true}) publishes the working copy: both files are listed.
  const [base, save, decline] = r.localWrites;
  for (const w of [base, save]) {
    expect(w.path).toMatch(
      /^forks\/[0-9a-f-]{36}\/snapshots\/[0-9a-f-]{36}\.axe$/,
    ); // one folder per fork (Dec 4, 2026)
    expect(w.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(w.size).toBeGreaterThan(0);
    expect(w.mimeType).toBe("application/octet-stream");
  }
  expect(base.path).not.toBe(save.path);
  expect(decline).toMatchObject({
    op: "fork.decline",
    confirmation: "declined",
  });
  expect(decline.slug).toStartWith("receipt-fork-");
});

test("a failed execution after a fork start still reports the fork receipt", async () => {
  const r = json(
    await withChat(
      'await q.fork({action:"start",name:"Receipt fork"});throw Error("later failure");',
    ),
  );
  expect(r.status).toBe("error");
  expect(r.localWrites.map((w: JsonObject) => w.op)).toEqual(["fork.base"]);
  expect(r.localWritesNote).toContain("Do not redo");
});

test("a fork action that fails after publishing its first snapshot still reports that snapshot", async () => {
  // start publishes the base snapshot, records it, then save({snapshot:true}) publishes the edited copy; the second publication is refused.
  const r = json(
    await withChat(
      'await q.fork({action:"start",name:"Receipt fork"});await q.fork({action:"save",snapshot:true});return "unreachable";',
      1,
    ),
  );
  expect(r.status).toBe("error");
  expect(r.error).toContain("session file store unavailable");
  expect(r.localWrites).toHaveLength(1);
  expect(r.localWrites[0]).toMatchObject({
    op: "fork.base",
    mimeType: "application/octet-stream",
  });
  expect(r.localWrites[0].path).toMatch(
    /^forks\/[0-9a-f-]{36}\/snapshots\/[0-9a-f-]{36}\.axe$/,
  );
  expect(r.localWrites[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(r.localWritesNote).toContain("Do not redo");
});
