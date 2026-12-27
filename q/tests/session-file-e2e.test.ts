// Real built Q server + worker + Portal HTTP + host-shaped agrt subprocess.
// The model and host are loopback fixtures. No account or production changes.
import { expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { isString } from "../src/runtime-value.ts";
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";

const encode = <Value>(value: Value) => JSON.stringify(value);
const portOnLoopback = () =>
  new Promise<number>((resolve, reject) => {
    const listener = createServer();
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const address = listener.address();
      if (address && !isString(address))
        listener.close(() => resolve(address.port));
      else listener.close(() => reject(Error("No local port")));
    });
  });

test("built Q edits the current file on one path, preserves pinned downloads through reboot, and never path-deletes on Agency", async () => {
  const work = await mkdtemp(join(tmpdir(), "q-revision-e2e-"));
  const files = join(work, "files"),
    state = join(work, "state"),
    force = join(work, "bad-receipt"),
    cliLog = join(work, "agrt.calls");
  await Promise.all([mkdir(files), mkdir(state)]);
  let code: string | undefined;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (!new URL(request.url).pathname.endsWith("/chat/completions"))
        return Response.json({ result: {} });
      await request.json();
      if (code !== undefined) {
        const snippet = code;
        code = undefined;
        return Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                tool_calls: [
                  {
                    id: crypto.randomUUID(),
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: encode({ code: snippet }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            message: { role: "assistant", content: "Done checking." },
            finish_reason: "stop",
          },
        ],
      });
    },
  });
  const children = new Set<ReturnType<typeof Bun.spawn>>();
  try {
    const argv = `#!${process.execPath}
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
const args=process.argv.slice(2);
await appendFile(process.env.Q_TEST_LOG,args.join(" ")+"\\n");
const [, verb, path] = args;
if (verb !== "publish" || !path) process.exit(1);
const bytes=await Bun.file(join(process.env.FILES_ROOT,path)).arrayBuffer();
const sha256=new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
console.log(JSON.stringify(await Bun.file(process.env.Q_TEST_BAD).exists()
  ? {status:"disabled"}
  : {path,sha256,bytes:bytes.byteLength,mimeType:"text/markdown"}));
`;
    await writeFile(join(work, "agrt"), argv);
    await chmod(join(work, "agrt"), 0o700);
    const outdir = join(work, "dist");
    const build = await Bun.build({
      entrypoints: ["src/server.ts", "src/child.ts"],
      target: "bun",
      outdir,
    });
    expect(build.success).toBe(true);
    async function start() {
      const port = await portOnLoopback(),
        baseUrl = `http://127.0.0.1:${port}`;
      const child = Bun.spawn([process.execPath, join(outdir, "server.js")], {
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: String(port),
          AGRT_AUTH_TOKEN: "synthetic",
          RT_URL: `http://127.0.0.1:${model.port}`,
          TOKENS_URL: `http://127.0.0.1:${model.port}`,
          FILES_ROOT: files,
          STATE_ROOT: state,
          Q_TEST_LOG: cliLog,
          Q_TEST_BAD: force,
          PATH: `${work}:${process.env.PATH}`,
        },
        stdout: "ignore",
        stderr: "inherit",
      });
      children.add(child);
      for (let i = 0; i < 100; i++) {
        try {
          await fetch(`${baseUrl}/portal.v1/sessions/nonexistent`, {
            signal: AbortSignal.timeout(100),
          });
          return { child, client: new AgentClient({ baseUrl }) };
        } catch {
          if (child.exitCode !== null)
            throw Error(`Q failed to launch (${child.exitCode})`);
          await Bun.sleep(30);
        }
      }
      throw Error("Q did not listen on loopback");
    }
    let { child, client } = await start();
    let chat = await client.createSession({ platform: "test" });
    await chat.connect();
    async function run(snippet: string) {
      code = snippet;
      const since = chat.lastSequence;
      await chat.promptAndWait("Run the synthetic file check.");
      expect(code).toBeUndefined();
      const executed = chat.log.findLast(
        (event) =>
          event.sequence! > since &&
          event.payload.type === "toolCall" &&
          event.payload.toolName === "execute_code" &&
          event.payload.status === "completed",
      );
      const audit = executed?.payload;
      if (audit?.type !== "toolCall")
        throw Error(`Worker output not found: ${encode(chat.log.slice(-12))}`);
      const result = audit.content?.[0];
      if (result?.type !== "text")
        throw Error(`Worker value not found: ${encode(audit)}`);
      return JSON.parse(result.text);
    }
    const first = (
      await run('return await files.write({name:"report.md",text:"version 1"})')
    ).value;
    const edit = (row: typeof first, text: string) =>
      `files.edit(${encode({ path: row.path, expectedSha256: row.sha256, expectedSequence: row.sequence, text })})`;
    const contenders = (
      await run(
        `const rs=await Promise.allSettled([${edit(first, "version 2")},${edit(first, "other")}]); return {rs:rs.map(r=>r.status==="fulfilled"?r.value:{rejected:r.reason.message}),listed:await files.list()};`,
      )
    ).value;
    const second = contenders.rs.find(
      (row: { published?: boolean }) => row.published === true,
    );
    const refusal = contenders.rs.find(
      (row: { rejected?: string }) => row.rejected,
    );
    const winner = contenders.rs[0] === second ? "version 2" : "other";
    expect(second).toMatchObject({
      path: first.path,
      previousSha256: first.sha256,
      published: true,
    });
    expect(second.sha256).not.toBe(first.sha256);
    expect(refusal.rejected).toContain("file changed");
    expect(contenders.listed.files).toHaveLength(1);
    expect(contenders.listed.files[0]).toMatchObject({
      path: first.path,
      sha256: second.sha256,
      sequence: second.sequence,
    });
    expect(
      await (await chat.readFile(first.path, { sha256: first.sha256 })).text(),
    ).toBe("version 1");
    expect(await (await chat.readFile(first.path)).text()).toBe(winner);

    await writeFile(force, "stub receipt refused");
    const failed = await run(
      `try{await ${edit(second, "version 3")};return null}catch(e){return e.message}`,
    );
    expect(failed.value).toContain("matching version receipt");
    expect(failed.localWrites).toBeUndefined();
    expect(await readFile(join(files, first.path), "utf8")).toBe(winner);
    expect(await (await chat.readFile(first.path)).text()).toBe(winner);
    expect(
      chat.log.filter(
        (event) =>
          event.payload.type === "fileAdded" &&
          event.payload.path === first.path,
      ),
    ).toHaveLength(2);
    await rm(force);

    const saved = chat.log.slice(),
      id = chat.id;
    // Terminate without DELETE: test the same session/digest namespace after a guest restart.
    child.kill();
    await child.exited;
    children.delete(child);
    await chat.close().catch(() => undefined);
    ({ child, client } = await start());
    chat = await client.resumeSession(id, saved);
    expect(
      await (await chat.readFile(first.path, { sha256: first.sha256 })).text(),
    ).toBe("version 1");
    expect(await (await chat.readFile(first.path)).text()).toBe(winner);
    const retried = await run(
      `try{await ${edit(second, "version 3")};return null}catch(e){return e.message}`,
    );
    expect(retried.value).toContain("earlier edit outcome is unknown");
    expect((await readFile(cliLog, "utf8")).trim().split("\n")).toHaveLength(3);
    expect(
      (
        await run(
          `return await files.read({path:${encode(first.path)},sha256:${encode(first.sha256)}})`,
        )
      ).value.text,
    ).toBe("version 1");
    const scratch = (
      await run(
        'return await files.write({name:"scratch.md",text:"temporary",scratch:true})',
      )
    ).value;
    const result = (
      await run(
        `return {preview:await files.previewCleanup(),remove:await files.remove(${encode(scratch)}).catch(e=>e.message)}`,
      )
    ).value;
    expect(result.preview).toMatchObject({
      mode: "preview-only",
      otherFilesKept: 1,
      rows: [{ path: scratch.path, disposition: "candidate" }],
    });
    expect(result.remove).toContain("preview-only");
    expect(await (await chat.readFile(scratch.path)).text()).toBe("temporary");
    expect(await readFile(cliLog, "utf8")).not.toContain("files remove");
    expect(chat.log.some((event) => event.payload.type === "fileRemoved")).toBe(
      false,
    );
    await chat.close();
  } finally {
    for (const child of children) {
      child.kill();
      await child.exited;
    }
    model.stop(true);
    await rm(work, { recursive: true, force: true });
  }
}, 30_000);

test("a queued edit refuses an intervening same-digest publication", async () => {
  const dir = await mkdtemp(join(tmpdir(), "q-queued-revision-"));
  const stored = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const encode = (text: string) => new TextEncoder().encode(text);
  let publications = 0;
  const store = new FilesRootStore(join(dir, "files"), {
    versionRoot: join(dir, "versions"),
    publish: async () => {
      if (++publications === 2) {
        stored.resolve();
        await release.promise;
      }
    },
  });
  const path = "report.md";
  const agent = createAgentServer({
    name: "Revision test",
    files: { store },
    runTurn: async (ctx) => {
      const first = await ctx.publishFile(path, encode("same"));
      const expected = ctx.fileInfo(path);
      const edit = store.versionPublisher(ctx);
      if (!expected || !edit)
        throw Error("The test needs a revision publisher");

      const same = ctx.publishFile(path, encode("same"));
      await stored.promise;
      const queued = edit(path, encode("stale"), expected);
      release.resolve();
      const intervening = await same;
      expect(intervening.sequence).not.toBe(first.sequence);
      expect(ctx.fileInfo(path)?.sha256).toBe(expected.sha256);
      await expect(queued).rejects.toThrow("The file changed");
      ctx.message().text("The edit was refused.");
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  try {
    const client = new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    });
    const chat = await client.createSession({ platform: "test" });
    await chat.connect();
    await chat.promptAndWait("Check overlapping file updates.");
    expect(
      chat.log.filter((event) => event.payload.type === "fileAdded"),
    ).toHaveLength(2);
    expect(await (await chat.readFile(path)).text()).toBe("same");
    expect(publications).toBe(2);
    await chat.close();
  } finally {
    release.resolve();
    server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 10_000);
