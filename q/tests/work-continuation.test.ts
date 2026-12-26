// Real Portal HTTP, durable file store and Bun workers; no model.
// Pins artifact orientation and guards unfinished -> complete -> active -> complete recovery.
// Accept named evidence/checkpoints/file pages; reject foreign IDs, stale updates, oversized data and unsafe paths.

import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentClient, type AgentEvent } from "@portal-protocol/core/v1";
import { readAgentEvents } from "./wire-fixture.ts";

test("unfinished work is completed and then improved across two process restarts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "q-workspace-"));
  const processes: ReturnType<typeof Bun.spawn>[] = [];
  async function start() {
    const proc = Bun.spawn(
      [
        process.execPath,
        fileURLToPath(
          new URL("./fixtures/workspace-server.ts", import.meta.url),
        ),
        dir,
      ],
      { stdout: "pipe", stderr: "inherit" },
    );
    processes.push(proc);
    const reader = proc.stdout.getReader();
    const chunk = await reader.read();
    reader.releaseLock();
    return {
      proc,
      client: new AgentClient({
        baseUrl: `http://127.0.0.1:${Number(new TextDecoder().decode(chunk.value).trim())}`,
      }),
    };
  }

  try {
    let server = await start();
    let chat = await server.client.createSession({ platform: "test" });
    await chat.connect();
    async function run(code: string) {
      const result = JSON.parse((await chat.promptAndWait(code)).text);
      expect(result.status).toBe("completed");
      expect(result.calls).toEqual([]);
      return result.value;
    }
    async function restart() {
      const id = chat.id;
      await writeFile(join(dir, "audit.json"), JSON.stringify(chat.log));
      await chat.close();
      server.proc.kill();
      await server.proc.exited;
      server = await start();
      chat = await server.client.resumeSession(
        id,
        readAgentEvents(
          JSON.parse(await readFile(join(dir, "audit.json"), "utf8")),
        ),
      );
    }
    const file = await run(
      'return await files.write({name:"draft.md",text:"Mira: Friday"});',
    );
    // Regression: files alone must be discoverable without an existing task or named result.
    const orientation = await run("return await tasks.list();");
    expect(orientation.files).toEqual([
      expect.objectContaining({ path: file.path }),
    ]);
    expect(orientation.filesOmitted).toBe(0);
    const ref = await run(
      `const r=await results.save({name:"evidence",value:{detail:"Launch review at 3 PM",owner:"Mira"},sources:[]});await tasks.save({name:"report",revision:0,objective:"Finish report",constraints:["Do not send externally"],completed:["Draft saved"],pending:["Add review time"],sources:[r.id],cursor:{path:${JSON.stringify(file.path)}}});return r;`,
    );
    await run('return "unrelated turn";');
    await restart();
    const completed = await run(
      `const t=(await tasks.load({name:"report"})).checkpoint;const f=await files.read({path:t.cursor.path});const evidence=await results.select({id:t.sources[0],path:["value","detail"]});const output=await files.write({name:"finished.md",text:f.text+"\\n"+evidence.value});await tasks.save({...t,revision:t.revision,status:"complete",completed:[...t.completed,"Added review time"],pending:[],cursor:{path:output.path}});return {output,evidence};`,
    );
    expect(completed.evidence.value).toBe("Launch review at 3 PM");
    await restart();
    const baseline = await run(
      'return (await tasks.load({name:"report"})).checkpoint;',
    );
    expect(baseline.status).toBe("complete");
    expect(baseline.revision).toBe(2);
    expect(baseline.sources).toEqual([ref.id]);
    await run(
      'const t=(await tasks.load({name:"report"})).checkpoint;return await tasks.save({...t,status:"active",pending:["Add owner heading"]});',
    );
    const improved = await run(
      'const t=(await tasks.load({name:"report"})).checkpoint;const f=await files.read({path:t.cursor.path});const output=await files.write({name:"improved.md",text:"# Mira\\n"+f.text});await tasks.save({...t,status:"complete",completed:[...t.completed,"Added owner heading"],pending:[],cursor:{path:output.path}});return {output,task:(await tasks.load({name:"report"})).checkpoint};',
    );
    expect(improved.task.revision).toBe(4);
    expect(improved.task.constraints).toEqual(["Do not send externally"]);
    expect(improved.task.sources).toEqual([ref.id]);
    const downloaded = await chat.readFile(improved.output.path);
    expect(await downloaded.text()).toBe(
      "# Mira\nMira: Friday\nLaunch review at 3 PM",
    );
    expect(
      (
        await run(
          `return await files.read({path:${JSON.stringify(file.path)}});`,
        )
      ).text,
    ).toBe("Mira: Friday");
    await chat.close();
  } finally {
    for (const proc of processes) {
      proc.kill();
      await proc.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
