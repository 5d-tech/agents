// Checkpoint contract (audit rows 6 and 15). Real Portal HTTP and Bun worker via the workspace fixture; no model.
// Accept: a missing name returns {found:false}. Save with the revision `tasks.load` reports under `checkpoint.revision`, and with the one `tasks.save` returned.
// Reject: a missing/undefined or stale revision, with an error that NAMES the current revision. Revision checking is not loosened.
// Also pins that the model-facing prompt and HELPERS.md describe the `{checkpoint:{revision}}` load shape.
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentClient } from "@portal-protocol/core/v1";
import system from "../prompts/system.md" with { type: "text" };

test("a missing checkpoint returns found:false, while invalid names and revisions still throw", async () => {
  const dir = await mkdtemp(join(tmpdir(), "q-checkpoint-"));
  const proc = Bun.spawn(
    [
      process.execPath,
      fileURLToPath(new URL("./fixtures/workspace-server.ts", import.meta.url)),
      dir,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  try {
    const reader = proc.stdout.getReader();
    const chunk = await reader.read();
    reader.releaseLock();
    const chat = await new AgentClient({
      baseUrl: `http://127.0.0.1:${Number(new TextDecoder().decode(chunk.value).trim())}`,
    }).createSession({ platform: "test" });
    const run = async (code: string) =>
      JSON.parse((await chat.promptAndWait(code)).text).value;
    const out = await run(`
   const r={missing:await tasks.load({name:"audit"})};
   try{await tasks.load({name:" "});r.invalid="accepted"}catch(e){r.invalid=e.message}
   r.first=await tasks.save({name:"audit",revision:0,objective:"Audit",pending:["a"]});
   const loaded=await tasks.load({name:"audit"});
   r.shape={top:Object.keys(loaded).sort(),topRevision:loaded.revision??null,nested:loaded.checkpoint.revision};
   r.second=await tasks.save({name:"audit",revision:loaded.checkpoint.revision,objective:"Audit",completed:["a"],status:"complete"});
   for(const [k,rev] of [["undefined",loaded.revision],["stale",loaded.checkpoint.revision],["zero",0]]){try{await tasks.save({name:"audit",revision:rev,objective:"x"});r[k]="accepted"}catch(e){r[k]=e.message}}
   r.third=await tasks.save({name:"audit",revision:r.second.revision,objective:"Audit",status:"complete"});
   return r;`);
    expect(out.missing).toEqual({ found: false });
    expect(out.invalid).toContain("name must contain 1–120 characters");
    expect(out.first).toEqual({ name: "audit", revision: 1, status: "active" });
    expect(out["shape"]).toEqual({
      top: ["checkpoint", "untrusted", "warning"],
      topRevision: null,
      nested: 1,
    });
    expect(out.second.revision).toBe(2);
    for (const k of ["undefined", "stale", "zero"]) {
      expect(out[k]).toContain("Checkpoint revision changed");
      expect(out[k]).toContain("current revision is 2");
    }
    expect(out.undefined).toContain("you passed undefined");
    expect(out.third.revision).toBe(3);
    await chat.close();
  } finally {
    proc.kill();
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);

// Instruction DELIVERY only: proves the text is shipped, not that a model follows it.
// Dec 4, 2026: the revision details moved behind q.help({topic:"tasks"}); the prompt keeps the pointer and the save-error rule.
test("the prompt and helper docs state the tasks.load shape and the revision rule", async () => {
  const { helpFor } = await import("../src/help-topics.ts");
  const tasks = helpFor("tasks").text;
  expect(tasks).toContain(
    '`tasks.load({name:"brief"})` returns `{checkpoint:{revision,...},untrusted,warning}`',
  );
  expect(tasks).toContain("read `loaded.checkpoint.revision`");
  expect(system).toContain('`await q.help({topic:"tasks"})`');
  expect(system).toContain("Never catch and ignore a save error");
  const docs = await readFile(
    new URL("../docs/HELPERS.md", import.meta.url),
    "utf8",
  );
  expect(docs).toContain("loaded.checkpoint.revision");
  expect(docs).toContain("Checkpoint revision changed: current revision is N");
});
