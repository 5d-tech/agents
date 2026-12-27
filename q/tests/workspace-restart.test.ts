// Real Portal HTTP, FilesRootStore, worker and process restart. No model or provider needed.
// Accept named evidence/checkpoints/file pages; reject foreign IDs, stale updates, oversized data and unsafe paths.

import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentClient, type AgentEvent } from "@portal-protocol/core/v1";
import { SavedResults } from "../src/saved-results.ts";
import { readAgentEvents } from "./wire-fixture.ts";

test("saved facts, progress and uploaded files survive multiple turns and a fresh process", async () => {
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
    const first = await start();
    const chat = await first.client.createSession({ platform: "test" });
    await chat.connect();
    const upload = await chat.uploadFile(
      new TextEncoder().encode("owner,deadline\nMira,Friday\n"),
      { name: "commitments.csv", mimeType: "text/csv" },
    );
    for (let n = 0; chat.lastSequence < upload.ack.sequence + 1 && n < 100; n++)
      await Bun.sleep(10);
    expect(
      chat.log.some(
        (e) =>
          e.payload.type === "fileAdded" && e.payload.path === upload.file.path,
      ),
    ).toBe(true);
    const invalidUploads = [];
    for (const [name, bytes] of [
      ["bad.txt", new Uint8Array([255])],
      ["binary.txt", new Uint8Array([0])],
      ["too-big.txt", new Uint8Array(256 * 1024 + 1)],
      ["document.pdf", new TextEncoder().encode("pdf")],
    ] as const) {
      const uploaded = await chat.uploadFile(bytes, { name });
      invalidUploads.push(uploaded.file.path);
    }
    const help = JSON.parse(
      (await chat.promptAndWait("return await q.help();")).text,
    );
    expect(help.status).toBe("completed");
    expect(help.calls).toEqual([]);
    expect(help.value.source).toBe("docs/FORKING.md");
    expect(help.value.text).not.toContain("## Fork from a Q chat");
    expect(help.value.text).not.toContain("publish_agent");
    const forkHelp = JSON.parse(
      (await chat.promptAndWait('return await q.help({topic:"fork"});')).text,
    );
    const guide = await readFile(
      new URL("../docs/FORKING.md", import.meta.url),
      "utf8",
    );
    expect(
      forkHelp.value.text.startsWith(
        guide
          .slice(
            guide.indexOf("## Fork from a Q chat"),
            guide.indexOf("### Test a fork"),
          )
          .trimEnd(),
      ),
    ).toBe(true); // the procedure only; testing is topic fork-testing
    expect(forkHelp.value.text).not.toContain("### Test a fork");
    expect(forkHelp.value.text).toContain("publish_agent");
    expect(forkHelp.value.text).toContain(
      "ask about any missing name and address in one message",
    );
    expect(forkHelp.value.text).toContain(
      "the review is only a draft and cannot be published",
    );
    expect(forkHelp.value.text).toContain("https://app.agency/mcp");
    expect(forkHelp.value.text).toContain("Verify it");
    expect(forkHelp.value.text).toContain("confirmation and Agency");
    expect(help.value.text).not.toContain("https://app.agency/mcp");
    const invalidHelp = JSON.parse(
      (await chat.promptAndWait('return await q.help({topic:"unknown"});'))
        .text,
    );
    expect(invalidHelp.status).not.toBe("completed");

    const initial = await chat.promptAndWait(
      `const saved=await results.save({name:"commitments",value:{facts:[{owner:"Mira",deadline:"Friday"}]},sources:[]});await tasks.save({name:"brief",revision:0,objective:"Finish brief",completed:["Read source record; deadline is Friday"],constraints:["Issue search is partial"],decisions:["Use Friday as the deadline"],uncertainties:["Delivery outcome unknown; reconcile before retry"],pending:["check issue status"],sources:[saved.id],cursor:{page:2}});return saved;`,
    );
    const ref = JSON.parse(initial.text).value;
    expect(ref.available).toBe(true);
    for (let i = 0; i < 3; i++) await chat.promptAndWait('return "unrelated";');
    const id = chat.id;
    await writeFile(join(dir, "audit.json"), JSON.stringify(chat.log));
    await chat.close();
    first.proc.kill();
    await first.proc.exited;
    const second = await start();
    const persisted = readAgentEvents(
      JSON.parse(await readFile(join(dir, "audit.json"), "utf8")),
    );
    const resumed = await second.client.resumeSession(id, persisted);
    const recovered = JSON.parse(
      (
        await resumed.promptAndWait(
          `return {summary:await tasks.list(),task:await tasks.load({name:"brief"}),hit:await results.find({query:"friday"}),facts:await results.select({id:${JSON.stringify(ref.id)},path:["value","facts"],limit:1}),file:await files.read({path:${JSON.stringify(upload.file.path)}})};`,
        )
      ).text,
    );
    if (recovered.status !== "completed")
      console.error("Recovery diagnostic:", JSON.stringify(recovered));
    expect(recovered.status).toBe("completed");
    expect(recovered.calls).toEqual([]);
    // Pilot error text: an oversize page must say what was passed and how to page.
    const oversize = JSON.parse(
      (
        await resumed.promptAndWait(
          `try{await files.read({path:${JSON.stringify(upload.file.path)},offset:0,length:8000});return "no error"}catch(e){return e.message}`,
        )
      ).text,
    );
    expect(oversize.value).toContain(
      "length must be an integer from 1 to 4000 (got 8000)",
    );
    expect(oversize.value).toContain("nextOffset");
    expect(recovered.value.task.checkpoint).toMatchObject({
      revision: 1,
      decisions: ["Use Friday as the deadline"],
      uncertainties: ["Delivery outcome unknown; reconcile before retry"],
      pending: ["check issue status"],
      cursor: { page: 2 },
      sources: [ref.id],
    });
    expect(recovered.value.summary.checkpoints[0]).toMatchObject({
      completed: ["Read source record; deadline is Friday"],
      pending: ["check issue status"],
      sources: [ref.id],
      untrusted: true,
      detailsOmitted: true,
    });
    expect(recovered.value.summary.savedResults).toEqual([
      { name: "commitments", id: ref.id, available: true },
    ]);
    expect(recovered.value.summary.savedResultsOmitted).toBe(0);
    expect(recovered.value.summary.checkpoints[0].objective).toBe(
      "Finish brief",
    );
    expect(recovered.value.task.checkpoint.constraints).toEqual([
      "Issue search is partial",
    ]);
    expect(recovered.value.hit.matches[0].text).toContain("Friday");
    expect(recovered.value.facts.value).toEqual([
      { owner: "Mira", deadline: "Friday" },
    ]);
    expect(recovered.value.file.text).toBe("owner,deadline\nMira,Friday\n");
    const invalidState = JSON.parse(
      (
        await resumed.promptAndWait(
          'try { await tasks.save({name:"brief",revision:1,objective:"Invalid",decisions:"not an array"}); } catch(e) { return e.message; }',
        )
      ).text,
    );
    expect(invalidState.value).toBe(
      "decisions must be an array of strings (got a string); pass [id1, id2], not a single value.",
    );
    const tooMany = JSON.parse(
      (
        await resumed.promptAndWait(
          'try { await tasks.save({name:"brief",revision:1,objective:"Invalid",sources:Array.from({length:51},(_,i)=>"id"+i)}); } catch(e) { return e.message; }',
        )
      ).text,
    );
    expect(tooMany.value).toBe(
      "sources has 51 entries and the limit is 50 short strings; keep the 50 that matter, or save the rest in a second call.",
    );
    const objectState = JSON.parse(
      (
        await resumed.promptAndWait(
          'try { await tasks.save({name:"brief",revision:1,objective:"Invalid",pending:{a:1}}); } catch(e) { return e.message; }',
        )
      ).text,
    );
    expect(objectState.value).toBe(
      "pending must be an array of strings (got an object); pass [id1, id2], not a single value.",
    );
    const orientation = JSON.parse(
      (
        await resumed.promptAndWait(
          `await tasks.save({name:"bounded notes",revision:0,objective:"Continue",completed:["first", "x".repeat(300), "latest"],pending:["y".repeat(300), "next", "later"]});return {summary:await tasks.list(),full:await tasks.load({name:"bounded notes"})};`,
        )
      ).text,
    ).value;
    const brief = orientation.summary.checkpoints.find(
      (c: { name: string }) => c.name === "bounded notes",
    );
    expect(brief.completed).toEqual(["x".repeat(160), "latest"]);
    expect(brief.pending).toEqual(["y".repeat(160), "next"]);
    expect(brief.detailsOmitted).toBe(true);
    expect(orientation.full.checkpoint.completed).toEqual([
      "first",
      "x".repeat(300),
      "latest",
    ]);
    expect(orientation.full.checkpoint.pending).toEqual([
      "y".repeat(300),
      "next",
      "later",
    ]);

    const wrote = JSON.parse(
      (
        await resumed.promptAndWait(
          'return await files.write({name:"brief.md",text:"# Brief\\nMira: Friday"});',
        )
      ).text,
    );
    expect(wrote.status).toBe("completed");
    expect(await readFile(join(dir, wrote.value.path), "utf8")).toBe(
      "# Brief\nMira: Friday",
    );
    expect(await (await resumed.readFile(wrote.value.path)).text()).toBe(
      "# Brief\nMira: Friday",
    );
    expect(
      resumed.log.some(
        (e) =>
          e.payload.type === "fileAdded" && e.payload.path === wrote.value.path,
      ),
    ).toBe(true);
    // Regression: arbitrary binary artifacts pass through real worker frames and Portal downloads.
    const binary = JSON.parse(
      (
        await resumed.promptAndWait(
          `const bytes=new Uint8Array(400000);for(let i=0;i<bytes.length;i++)bytes[i]=i%256;return await files.write({name:"artifact.bin",bytes,mimeType:"application/octet-stream"});`,
        )
      ).text,
    );
    expect(binary.status).toBe("completed");
    const downloaded = new Uint8Array(
      await (await resumed.readFile(binary.value.path)).arrayBuffer(),
    );
    expect(downloaded.length).toBe(400000);
    expect(downloaded.every((v, i) => v === i % 256)).toBe(true);
    const html = JSON.parse(
      (
        await resumed.promptAndWait(
          'return await files.write({name:"report.html",text:"<h1>Report</h1>",mimeType:"text/html"});',
        )
      ).text,
    );
    expect(html.status).toBe("completed");
    expect(await (await resumed.readFile(html.value.path)).text()).toBe(
      "<h1>Report</h1>",
    );
    const scratch = JSON.parse(
      (
        await resumed.promptAndWait(
          `const dir=await import("node:fs/promises").then(fs=>fs.mkdtemp("/tmp/q-output-"));try{await Bun.write(dir+"/data",new Uint8Array([0,255,7]));return await files.write({name:"custom.dat",path:dir+"/data"});}finally{await import("node:fs/promises").then(fs=>fs.rm(dir,{recursive:true}));}`,
        )
      ).text,
    );
    expect(scratch.status).toBe("completed");
    expect([
      ...new Uint8Array(
        await (await resumed.readFile(scratch.value.path)).arrayBuffer(),
      ),
    ]).toEqual([0, 255, 7]);
    const tooLarge = JSON.parse(
      (
        await resumed.promptAndWait(
          'return await files.write({name:"large.bin",bytes:new Uint8Array(8*1024*1024+1)});',
        )
      ).text,
    );
    expect(tooLarge.status).not.toBe("completed");
    expect(JSON.stringify(tooLarge)).toContain("8 MiB");
    const fileErrors = JSON.parse(
      (
        await resumed.promptAndWait(
          `const errors=[];for(const path of ${JSON.stringify(invalidUploads)}){try{await files.read({path})}catch(e){errors.push(e.message)}}try{await files.write({name:"huge.txt",text:"x".repeat(65537)})}catch(e){errors.push(e.message)}return errors;`,
        )
      ).text,
    );
    expect(fileErrors.status).toBe("completed");
    expect(fileErrors.value).toHaveLength(5);
    expect(fileErrors.value[1]).toContain("Binary");
    expect(fileErrors.value[2]).toContain("256 KiB");
    expect(fileErrors.value[3]).toContain("supported");
    expect(fileErrors.value[4]).toContain("64 KiB");
    const rejects = JSON.parse(
      (
        await resumed.promptAndWait(
          `const errors=[];for(const operation of [()=>tasks.save({name:"brief",revision:0,objective:"stale"}),()=>results.save({name:"bad",value:1,sources:["foreign"]}),()=>files.read({path:"../secret.txt"}),()=>files.write({name:"../bad.md",text:"bad"}),()=>files.write({name:"bad.json",text:"{"}),()=>results.save({name:"huge",value:"x".repeat(17000)})]){try{await operation()}catch(e){errors.push(e.message)}}return errors;`,
        )
      ).text,
    );
    expect(rejects.value).toHaveLength(6);
    expect(rejects.value[0]).toContain("revision changed");
    const other = await second.client.createSession({ platform: "other" });
    const isolated = JSON.parse(
      (
        await other.promptAndWait(
          `return {tasks:await tasks.list(),results:await results.list(),files:await files.list()};`,
        )
      ).text,
    );
    expect(isolated.value).toMatchObject({
      tasks: { checkpoints: [] },
      results: { results: [] },
      files: { files: [] },
    });
    const bounds = JSON.parse(
      (
        await resumed.promptAndWait(
          `const errors=[];for(let i=0;i<30;i++)await tasks.save({name:"task"+i,revision:0,objective:"bounded"});try{await tasks.save({name:"too many",revision:0,objective:"bounded"})}catch(e){errors.push(e.message)}for(let revision=1;revision<=95;revision++)await tasks.save({name:"brief",revision,objective:"bounded"});try{await tasks.save({name:"brief",revision:96,objective:"bounded"})}catch(e){errors.push(e.message)}return errors;`,
        )
      ).text,
    );
    expect(bounds.status).toBe("completed");
    expect(bounds.value).toEqual([
      "Checkpoint name limit reached (32)",
      "Local record limit reached (128 per chat)",
    ]);
    // Reconstruction uses durable records, not a live object or the UI's retained turns.
    expect(
      new SavedResults(resumed.log).call("select", {
        id: ref.id,
        path: ["value", "facts", 0, "deadline"],
      }).value,
    ).toBe("Friday");
    await other.close();
    await resumed.close();
    // Downloads remain available after another real process restart.
    const finalLog = structuredClone(resumed.log);
    await resumed.close();
    second.proc.kill();
    await second.proc.exited;
    const third = await start();
    const restored = await third.client.resumeSession(id, finalLog);
    expect(
      new Uint8Array(
        await (await restored.readFile(binary.value.path)).arrayBuffer(),
      ),
    ).toEqual(downloaded);
    await restored.close();
  } finally {
    for (const p of processes) {
      p.kill();
      await p.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);
