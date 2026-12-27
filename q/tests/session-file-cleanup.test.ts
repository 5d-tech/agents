// Standalone exact-version cleanup contract, never configured by Agency Q's server.
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  type AgentServer,
  createAgentServer,
  formatFileReference,
} from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { z } from "zod";
import { execute } from "../src/execute.ts";
import { SavedResults } from "../src/saved-results.ts";
import { Workspace } from "../src/workspace.ts";

const file = z.object({ path: z.string(), sha256: z.string() });
const row = file.extend({
  sequence: z.number(),
  disposition: z.string(),
  confirmation: z.string().optional(),
});
const preview = z.object({ mode: z.string(), rows: z.array(row) });

test("standalone exact cleanup needs a fresh approval, keeps linked outputs and leaves a changed file alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "q-cleanup-e2e-"));
  const store = new DiskFileStore(dir);
  let lastOutcome: Awaited<ReturnType<typeof execute>> | undefined;
  const writes = new Map<string, Promise<void>>();
  // The standalone server owns these output paths. Serialize the test host's
  // mutations as well as turn writes before comparing a version for removal.
  function write<T>(path: string, operation: () => Promise<T>): Promise<T> {
    const result = (writes.get(path) ?? Promise.resolve()).then(operation);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    writes.set(path, tail);
    void tail.then(() => {
      if (writes.get(path) === tail) writes.delete(path);
    });
    return result;
  }
  const chatAgent: AgentServer = createAgentServer({
    name: "standalone synthetic Q",
    files: { store },
    runTurn: async (ctx) => {
      const prompt = ctx.prompt[0];
      if (prompt?.type !== "text")
        throw Error("fixture expects one text prompt");
      const workspace = new Workspace(
        {
          ...ctx,
          publishFile: (path, bytes, mimeType) =>
            write(path, () => ctx.publishFile(path, bytes, mimeType)),
          removeFileVersion: (path, expected) =>
            write(path, async () => {
              ctx.signal.throwIfAborted();
              const latest = ctx.fileInfo(path);
              if (
                latest?.sha256 !== expected.sha256 ||
                latest.sequence !== expected.sequence
              )
                throw Error("The file changed. Preview cleanup again.");
              const removed = await chatAgent.removeFile(ctx.sessionId, path, {
                ifCurrent: expected.sha256,
              });
              if (!removed)
                throw Error("The file changed. Preview cleanup again.");
              return removed;
            }),
        },
        new SavedResults(ctx.history),
      );
      const snippet = prompt.text.startsWith("Remove scratch ")
        ? "return await files.remove(" +
          JSON.stringify(
            Object.fromEntries(
              prompt.text
                .split(" ")
                .slice(2)
                .map((part, i) => [
                  ["path", "sha256", "sequence"][i],
                  i === 2 ? Number(part) : part,
                ]),
            ),
          ) +
          ").catch(e=>e.message);"
        : prompt.text;
      const outcome = await execute(snippet, {
        signal: ctx.signal,
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        retrieve: (name, args) => workspace.call(name, args),
        invoke: async () => {
          throw Error("External calls forbidden in synthetic check");
        },
      });
      if (prompt.text.includes("ref-for-test")) {
        const { path, sha256 } = file.parse(outcome.value);
        ctx.message().text(`Use ${formatFileReference(path, sha256)}`);
      } else if (prompt.text.includes("previewCleanup")) {
        // The agent can show its dedicated confirmation line without
        // accidentally describing the scratch file as a download.
        for (const item of preview.parse(outcome.value).rows)
          if (item.confirmation) ctx.message().text(item.confirmation);
      }
      lastOutcome = outcome;
      ctx.message().text("Synthetic check completed.");
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: chatAgent.fetch,
  });
  try {
    const client = new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    });
    const chat = await client.createSession({ platform: "test" });
    const valueFrom = (
      outcome: Awaited<ReturnType<typeof execute>> | undefined,
    ) => {
      if (!outcome) throw Error("No worker outcome");
      return outcome.value;
    };
    async function run(text: string) {
      lastOutcome = undefined;
      await chat.promptAndWait(text);
      return valueFrom(lastOutcome);
    }
    const linked = file.parse(
      await run(
        'return await files.write({name:"ref-for-test.md",scratch:true,text:"keep this download"})',
      ),
    );
    const stale = file.parse(
      await run(
        'return await files.write({name:"stale.md",scratch:true,text:"superseded"})',
      ),
    );
    const revised = file.parse(
      await run(
        'return await files.write({name:"revised.md",scratch:true,text:"before"})',
      ),
    );
    const upload = await chat.uploadFile(
      new TextEncoder().encode("upload-owned"),
      { name: "original.txt" },
    );
    const before = preview.parse(
      await run("return await files.previewCleanup()"),
    );
    expect(before.mode).toBe("review");
    expect(
      before.rows.find((item) => item.path === linked.path)?.disposition,
    ).toBe("keep");
    const candidate = before.rows.find((item) => item.path === stale.path);
    const oldRevised = before.rows.find((item) => item.path === revised.path);
    if (!candidate?.confirmation || !oldRevised?.confirmation)
      throw Error(
        "The preview must give both scratch candidates a confirmation",
      );
    expect(candidate.disposition).toBe("candidate");
    expect(oldRevised.disposition).toBe("candidate");
    const unapproved = await run(
      `return await files.remove(${JSON.stringify(candidate)}).catch(e=>e.message)`,
    );
    expect(unapproved).toContain("exact confirmation");
    // Publish outside the turn to model a legitimate later Portal update.
    await write(revised.path, () =>
      chatAgent.publishFile(
        chat.id,
        revised.path,
        new TextEncoder().encode("after"),
        "text/markdown",
      ),
    );
    const staleApproval = await run(oldRevised.confirmation);
    expect(staleApproval).toContain("changed");
    expect(await (await chat.readFile(revised.path)).text()).toBe("after");
    expect(
      await (
        await chat.readFile(revised.path, { sha256: revised.sha256 })
      ).text(),
    ).toBe("before");
    const removed = await run(candidate.confirmation);
    expect(removed).toMatchObject({
      path: stale.path,
      sha256: stale.sha256,
      removed: true,
    });
    await expect(
      chat.readFile(stale.path, { sha256: stale.sha256 }),
    ).rejects.toThrow();
    expect(
      await (
        await chat.readFile(linked.path, { sha256: linked.sha256 })
      ).text(),
    ).toBe("keep this download");
    expect(await (await chat.readFile(upload.file.path)).text()).toBe(
      "upload-owned",
    );
    const editedUpload = await run(
      `return await files.edit(${JSON.stringify({ path: upload.file.path, expectedSha256: upload.file.sha256, expectedSequence: 1, text: "overwrite" })}).catch(e=>e.message)`,
    );
    expect(editedUpload).toContain("Uploads are read-only");
    expect(await (await chat.readFile(upload.file.path)).text()).toBe(
      "upload-owned",
    );
    await chat.close();
  } finally {
    server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
