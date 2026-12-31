import type { JsonValue } from "@portal-protocol/core/v1";
import type { FixtureValue } from "./wire-fixture.ts";

// The fork edit workflow: the unpacked folder lives for the chat (not the turn), one `edit` call looks things up or patches, and a plain save
// publishes no .axe (only review, snapshot:true or a save above the audit limit do) yet stays restorable after a restart. Real Portal, pack/unpack and files.
// FORKING.md edit and inspection contracts: shorthand and nested lookups work; unsafe paths, conflicting modes and missing inspection targets fail.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unpackBundle } from "@axe-protocol/core";
import {
  AgentClient,
  createAgentServer,
  currentFiles,
  type JsonObject,
  type TurnContext,
} from "@portal-protocol/core/v1";
import { BundleCache } from "../src/bundle-cache";
import { ForkWorkspace } from "../src/fork";
import { ForkDirs } from "../src/fork-dirs";
import { FilesRootStore } from "../vendor/axe-kit/files-store";
import { readJsonRecord } from "./wire-fixture.ts";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "q-fork-wf-"));
  const source = join(root, "source");
  await mkdir(source);
  await writeFile(
    join(source, "agent.json"),
    JSON.stringify({
      manifestVersion: 1,
      name: "original-q",
      version: "1.0.0",
      entrypoint: "bun app.ts",
      protocol: "agentrpc.v1",
      files: ["app.ts", "prompts/**", "package.json", "bun.lock", "tests/**"],
    }),
  );
  await writeFile(
    join(source, "app.ts"),
    'export const x = 1;\nexport function hello(){ return "hi"; }\nexport class Box {}\n',
  );
  await mkdir(join(source, "prompts"));
  await writeFile(
    join(source, "prompts/system.md"),
    "# Role\nBe brief.\n## Rules\nNever guess.\nBe brief.\n",
  );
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
  await mkdir(join(source, "tests"));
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
  let dirs = new ForkDirs();
  const cache = new BundleCache();
  let task: (fork: ForkWorkspace, ctx: TurnContext) => Promise<FixtureValue> =
    async () => null;
  const agent = createAgentServer({
    name: "Fork workflow fixture",
    files: { store: new FilesRootStore(join(root, "files")) },
    runTurn: async (ctx) => {
      const fork = new ForkWorkspace(ctx, {
        sourceDir: source,
        dirs,
        cache,
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      });
      try {
        const result = await task(fork, ctx);
        ctx.message().text(JSON.stringify({ result }));
      } catch (e) {
        ctx.message().text(JSON.stringify({ error: String(e) }));
      } finally {
        await fork.close();
      }
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  await chat.connect();
  return {
    cache,
    get dirs() {
      return dirs;
    },
    /** A new Q process: the kept folders are gone, the chat's history stays. */
    restart() {
      dirs.closeAll();
      dirs = new ForkDirs();
    },
    run: async (fn: typeof task, prompt = "continue") => {
      task = fn;
      return JSON.parse((await chat.promptAndWait(prompt)).text);
    },
    close: async () => {
      dirs.closeAll();
      await chat.close();
      server.stop(true);
      cache.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
const act = (args: JsonObject) => (f: ForkWorkspace, ctx: TurnContext) =>
  f.call(args, ctx.signal);
const ops = (l: JsonObject[]) => l.map((w) => w.op);

test("the unpacked folder outlives the turn, resume reuses it with its unsaved edits, and it is removed when the chat session ends", async () => {
  const f = await fixture();
  try {
    let chatId = "";
    const first = await f.run(async (w, ctx) => {
      chatId = ctx.sessionId;
      const s = await w.call({ action: "start", name: "Keep" }, ctx.signal);
      await writeFile(
        join(String(s.directory), "app.ts"),
        "export const x = 99;\n",
      );
      return { dir: s.directory };
    });
    const dir = String(first.result.dir);
    // Turn end: today's code deletes the folder here.
    expect(existsSync(dir)).toBe(true);
    expect(f.dirs.dirOf(chatId)).toBe(dir);
    const second = await f.run(act({ action: "resume" }));
    expect(second.result.directory).toBe(dir);
    expect(second.result.reused).toBe(true);
    expect(second.result.unsavedEdits).toBe(true);
    expect(await readFile(join(dir, "app.ts"), "utf8")).toBe(
      "export const x = 99;\n",
    );
    // Session end: the registry removes it.
    await f.dirs.release(chatId);
    expect(existsSync(dir)).toBe(false);
    // Process exit removes every kept folder.
    const third = await f.run(act({ action: "resume" }));
    const dir3 = String(third.result.directory);
    expect(third.result.reused).toBe(false);
    expect(existsSync(dir3)).toBe(true);
    f.dirs.closeAll();
    expect(existsSync(dir3)).toBe(false);
  } finally {
    await f.close();
  }
}, 30000);

test("a kept folder built from another saved state is not reused: the snapshot digests must match", async () => {
  const f = await fixture();
  try {
    let chatId = "";
    const first = await f.run(async (w, ctx) => {
      chatId = ctx.sessionId;
      const s = await w.call({ action: "start", name: "Stale" }, ctx.signal);
      return { dir: s.directory };
    });
    const stale = String(first.result.dir);
    const kept = f.dirs.take(chatId)!;
    f.dirs.put(chatId, { ...kept, key: "some-other-state" });
    const second = await f.run(act({ action: "resume" }));
    expect(second.result.reused).toBe(false);
    expect(second.result.directory).not.toBe(stale);
    expect(existsSync(stale)).toBe(false);
    expect(
      await readFile(join(String(second.result.directory), "app.ts"), "utf8"),
    ).toContain("x = 1");
  } finally {
    await f.close();
  }
}, 30000);

test("edit: one call outlines, searches, reads a range and applies a patch, and the patch is saved and survives a restart", async () => {
  const f = await fixture();
  try {
    await f.run(act({ action: "start", name: "Edit" }));
    const outline = (await f.run(act({ action: "edit", outline: true })))
      .result;
    expect(outline.files.map((x: JsonObject) => x.path)).toEqual(
      expect.arrayContaining(["app.ts", "prompts/system.md"]),
    );
    expect(
      outline.files.some((x: JsonObject) =>
        String(x.path).startsWith("node_modules"),
      ),
    ).toBe(false);
    const md = (
      await f.run(act({ action: "edit", outline: "prompts/system.md" }))
    ).result;
    expect(md.outline).toEqual([
      { line: 1, text: "# Role" },
      { line: 3, text: "## Rules" },
    ]);
    const ts = (await f.run(act({ action: "edit", outline: "app.ts" }))).result;
    expect(ts.outline.map((e: JsonObject) => e.line)).toEqual([1, 2, 3]);
    const found = (await f.run(act({ action: "edit", search: "be brief" })))
      .result;
    expect(found.matches).toEqual([
      { path: "prompts/system.md", line: 2, text: "Be brief." },
      { path: "prompts/system.md", line: 5, text: "Be brief." },
    ]);
    const range = (
      await f.run(
        act({ action: "edit", read: "prompts/system.md", from: 2, to: 3 }),
      )
    ).result;
    expect(range.text).toBe("2: Be brief.\n3: ## Rules");
    expect(range.nextFrom).toBe(4);
    // The edit: one call, applied and saved.
    const patched = await f.run(
      act({
        action: "edit",
        patch: [
          { path: "app.ts", find: "x = 1", replace: "x = 2" },
          {
            path: "prompts/system.md",
            find: "Never guess.",
            replace: "Ask when unsure.",
          },
          { path: "prompts/notes.md", content: "# Notes\n" },
          { path: "scratch.txt", content: "x" },
          { path: "tests/fixture.test.ts", delete: true },
        ],
      }),
    );
    expect(patched.error).toBeUndefined();
    expect(patched.result.edits.map((e: JsonObject) => e.op)).toEqual([
      "edit",
      "edit",
      "create",
      "create",
      "delete",
    ]);
    expect(patched.result.saved).toContain("local");
    expect(patched.result.notPackaged).toEqual(["scratch.txt"]);
    // A new Q process: the folder is rebuilt from the published snapshot plus the saved local edits.
    f.restart();
    const back = await f.run(async (w, ctx) => {
      const r = await w.call({ action: "resume" }, ctx.signal);
      const d = String(r.directory);
      return {
        reused: r.reused,
        app: await readFile(join(d, "app.ts"), "utf8"),
        sys: await readFile(join(d, "prompts/system.md"), "utf8"),
        notes: await readFile(join(d, "prompts/notes.md"), "utf8"),
        gone: !existsSync(join(d, "tests/fixture.test.ts")),
      };
    });
    expect(back.result).toEqual({
      reused: false,
      app: 'export const x = 2;\nexport function hello(){ return "hi"; }\nexport class Box {}\n',
      sys: "# Role\nBe brief.\n## Rules\nAsk when unsure.\nBe brief.\n",
      notes: "# Notes\n",
      gone: true,
    });
  } finally {
    await f.close();
  }
}, 60000);

test("fork lookup aliases respect search options and reject ambiguous edits with bounded diagnostics", async () => {
  const f = await fixture();
  try {
    const inspect = await f.run(act({ action: "inspect" }));
    expect(inspect.error).toContain('q.fork({action:"inspect", agent:');
    expect(inspect.error).toContain('q.fork({action:"review"})');
    expect(
      (await f.run(act({ action: "edit", path: "app.ts" }))).error,
    ).toContain("Start a separate fork first");
    await f.run(act({ action: "start", name: "Aliases" }));
    const lookup = await f.run(
      act({
        action: "edit",
        search: { text: "Be brief", path: "prompts/", context: 1 },
        ignoreCase: false,
      }),
    );
    expect(lookup.result.matches).toEqual([
      {
        path: "prompts/system.md",
        line: 2,
        text: "Be brief.",
        before: ["# Role"],
        after: ["## Rules"],
      },
      {
        path: "prompts/system.md",
        line: 5,
        text: "Be brief.",
        before: ["Never guess."],
        after: [""],
      },
    ]);
    const pathOnly = await f.run(act({ action: "edit", path: "app.ts" }));
    expect(pathOnly.result.text).toContain("1: export const x = 1;");
    const outside = await f.run(
      act({ action: "edit", read: { path: "../other.txt" } }),
    );
    expect(outside.error).toContain("must stay inside the fork folder");
    const sensitive = "private text/".repeat(1_000);
    const malformed = await f.run(
      act({
        action: "edit",
        read: { path: "app.ts", from: "1", to: 2, typo: sensitive },
        to: 3,
        offset: false,
        replace: sensitive,
      }),
    );
    expect(malformed.error).toContain("read.from must be a number");
    expect(malformed.error).toContain("read.to conflicts with to");
    expect(malformed.error).toContain("read.typo");
    expect(malformed.error).toContain("offset must be a number");
    expect(malformed.error).toContain("replace");
    expect(malformed.error).toContain("supplied");
    expect(malformed.error).toContain("to: 3");
    expect(malformed.error).toContain('read:"file"');
    expect(malformed.error).not.toContain("app.ts");
    expect(malformed.error).not.toContain("private text");
    expect(malformed.error.length).toBeLessThan(1600);
    const invalid: JsonObject[] = [
      { path: "app.ts", from: 1, to: 1, replace: "unexpected write" },
      { path: "app.ts", content: "unexpected write" },
      { path: "app.ts", delete: true },
      {
        read: "app.ts",
        patch: { path: "app.ts", content: "unexpected write" },
      },
      { search: { text: "x", path: "app.ts" }, path: "prompts/" },
    ];
    for (const args of invalid) {
      const out = await f.run(act({ action: "edit", ...args }));
      expect(out.error).toContain('q.fork({action:"edit"');
    }
    const unchanged = await f.run(
      act({ action: "edit", read: "app.ts", from: 1, to: 1 }),
    );
    expect(unchanged.result.text).toBe("1: export const x = 1;");
  } finally {
    await f.close();
  }
}, 30_000);

test("invalid file paths and offsets explain the supplied fields while file failures stay distinct", async () => {
  const f = await fixture();
  try {
    await f.run(act({ action: "start", name: "Lookup errors" }));
    // Value checks used to lose the nested field name and the safe correction.
    const invalid: [JsonObject, string][] = [
      [{ read: { path: "" } }, "read.path must be a relative file path"],
      [{ path: "../private.txt" }, "path must stay inside the fork folder"],
      [
        { outline: ".git/private.txt" },
        "outline is under node_modules or .git",
      ],
      [{ read: { path: "app.ts", offset: -1 } }, "read.offset must be"],
      [{ read: "app.ts", offset: 999 }, "offset must be"],
    ];
    for (const [args, reason] of invalid) {
      const { error } = await f.run(act({ action: "edit", ...args }));
      expect(error).toContain(reason);
      expect(error).toContain("Arguments supplied:");
      expect(error).toContain('q.fork({action:"edit"');
      expect(error).not.toContain("private.txt");
      expect(error).not.toContain("app.ts");
    }
    const missing = await f.run(act({ action: "edit", path: "missing.ts" }));
    expect(missing.error).toContain("No file missing.ts in the fork");
    expect(missing.error).not.toContain("Arguments supplied:");
  } finally {
    await f.close();
  }
}, 30_000);

test("edit patches are atomic and refuse ambiguous matches and paths outside the folder", async () => {
  const f = await fixture();
  try {
    await f.run(act({ action: "start", name: "Guard" }));
    const ambiguous = await f.run(
      act({
        action: "edit",
        patch: [
          { path: "app.ts", find: "x = 1", replace: "x = 5" },
          { path: "prompts/system.md", find: "Be brief.", replace: "Short." },
        ],
      }),
    );
    expect(ambiguous.error).toContain("occurs 2 times");
    expect(ambiguous.error).toContain("lines 2, 5");
    // The first edit was valid but nothing was written.
    expect(
      (await f.run(act({ action: "edit", read: "app.ts", from: 1, to: 1 })))
        .result.text,
    ).toBe("1: export const x = 1;");
    expect(
      (
        await f.run(
          act({
            action: "edit",
            patch: [
              {
                path: "prompts/system.md",
                find: "Be brief.",
                replace: "Short.",
                all: true,
              },
            ],
          }),
        )
      ).result.edits[0].replacements,
    ).toBe(2);
    for (const path of [
      "../escape.txt",
      "/etc/passwd",
      "node_modules/x/index.js",
      "a/../../b",
    ])
      expect(
        (await f.run(act({ action: "edit", patch: [{ path, content: "x" }] })))
          .error,
      ).toMatch(/inside the fork folder|node_modules/);
    // A symlink inside the folder cannot lead a write out of it.
    const outside = await mkdtemp(join(tmpdir(), "q-fork-out-"));
    const dir = String(
      (await f.run(act({ action: "resume" }))).result.directory,
    );
    await symlink(outside, join(dir, "prompts/link"));
    expect(
      (
        await f.run(
          act({
            action: "edit",
            patch: [{ path: "prompts/link/pwn.txt", content: "x" }],
          }),
        )
      ).error,
    ).toContain("leaves the fork folder");
    expect(existsSync(join(outside, "pwn.txt"))).toBe(false);
    await rm(outside, { recursive: true, force: true });
    expect((await f.run(act({ action: "edit" }))).error).toContain(
      "exactly one of",
    );
  } finally {
    await f.close();
  }
}, 60000);

for (const action of ["save", "configure"] as const) {
  test(`${action} restores a hand edit that kept its size and modification time`, async () => {
    const f = await fixture();
    try {
      const edit = await f.run(async (w, ctx) => {
        const start = await w.call({ action: "start" }, ctx.signal);
        const path = join(String(start.directory), "app.ts");
        const timestamp = new Date("2024-01-01T00:00:00Z");
        await utimes(path, timestamp, timestamp);
        await w.call({ action: "save" }, ctx.signal);
        const before = await stat(path);
        const changed = (await readFile(path, "utf8")).replace(
          "x = 1",
          "x = 7",
        );
        await writeFile(path, changed);
        await utimes(path, before.atime, before.mtime);
        const after = await stat(path);
        const resumed = await w.call({ action: "resume" }, ctx.signal);
        return {
          changed,
          size: [before.size, after.size],
          mtime: [before.mtimeMs, after.mtimeMs],
          dirty: resumed.unsavedEdits,
        };
      });
      expect(edit.error).toBeUndefined();
      expect(edit.result.size[0]).toBe(edit.result.size[1]);
      expect(edit.result.mtime[0]).toBe(edit.result.mtime[1]);
      const saved = await f.run(
        act(action === "save" ? { action } : { action, name: "Renamed draft" }),
      );
      expect(saved.error).toBeUndefined();
      expect(saved.result.saved).toContain("local");
      f.restart();
      const restored = await f.run(async (w, ctx) => {
        const resumed = await w.call({ action: "resume" }, ctx.signal);
        return {
          reused: resumed.reused,
          name: resumed.name,
          app: await readFile(
            join(String(resumed.directory), "app.ts"),
            "utf8",
          ),
        };
      });
      expect(restored.result).toEqual({
        reused: false,
        name: saved.result.name,
        app: edit.result.changed,
      });
      expect(edit.result.dirty).toBe(true);
    } finally {
      await f.close();
    }
  });
}

test("a save reuses the warm pack for an unchanged working tree", async () => {
  const f = await fixture();
  try {
    const started = await f.run(act({ action: "start" }));
    expect(started.error).toBeUndefined();
    const hits = f.cache.stats.packHits;
    const saved = await f.run(act({ action: "save" }));
    expect(saved.error).toBeUndefined();
    expect(saved.result.saved).toContain("local");
    expect(f.cache.stats.packHits).toBe(hits + 1);
  } finally {
    await f.close();
  }
});

test("ordinary saves and naming publish no artifact; snapshot:true, review, and saves above the audit limit still publish", async () => {
  const f = await fixture();
  try {
    const started = await f.run(async (w, ctx) => {
      await w.call({ action: "start", name: "Saves" }, ctx.signal);
      return w.takePublications();
    });
    expect(ops(started.result)).toEqual(["fork.base"]);
    const saved = await f.run(async (w, ctx) => {
      const r = await w.call({ action: "resume" }, ctx.signal);
      await writeFile(
        join(String(r.directory), "app.ts"),
        "export const x = 3;\n",
      );
      const s = await w.call({ action: "save" }, ctx.signal);
      return { pubs: w.takePublications(), saved: s.saved };
    });
    expect(saved.result.pubs).toEqual([]);
    expect(saved.result.saved).toContain("local");
    const asked = await f.run(async (w, ctx) => {
      await w.call({ action: "save", snapshot: true }, ctx.signal);
      return w.takePublications();
    });
    expect(ops(asked.result)).toEqual(["fork.save"]);
    const big = await f.run(async (w, ctx) => {
      const r = await w.call({ action: "resume" }, ctx.signal);
      await writeFile(
        join(String(r.directory), "app.ts"),
        "// " + "y".repeat(400 * 1024) + "\n",
      );
      const s = await w.call({ action: "save" }, ctx.signal);
      return { pubs: w.takePublications(), saved: s.saved };
    });
    expect(ops(big.result.pubs)).toEqual(["fork.save"]);
    expect(big.result.saved).toContain("published");
    const configured = await f.run(async (w, ctx) => {
      const s = await w.call(
        { action: "configure", name: "Saves Fork", slug: "saves-fork" },
        ctx.signal,
      );
      return { saved: s.saved, pubs: w.takePublications() };
    });
    expect(configured.result).toEqual({
      saved: expect.stringContaining("local"),
      pubs: [],
    });
    f.restart();
    const reviewed = await f.run(async (w, ctx) => {
      const r = await w.call({ action: "resume" }, ctx.signal);
      await writeFile(
        join(String(r.directory), "app.ts"),
        "export const x = 4;\n",
      );
      await w.call({ action: "save" }, ctx.signal);
      const pubs = w.takePublications();
      await w.call({ action: "review", skipTest: true }, ctx.signal);
      return { before: pubs, pubs: w.takePublications() };
    });
    expect(reviewed.error).toBeUndefined();
    expect(reviewed.result.before).toEqual([]);
    expect(ops(reviewed.result.pubs)).toEqual(["fork.review"]);
  } finally {
    await f.close();
  }
}, 120000);

test("one naming save preserves prior edits across restart and binds the final version, identity and review to one downloadable bundle", async () => {
  const f = await fixture();
  try {
    const refused = await f.run(async (w, ctx) => {
      let error = "";
      try {
        await w.call(
          { action: "start", name: "Use source address", slug: "original-q" },
          ctx.signal,
        );
      } catch (e) {
        error = String(e);
      }
      return { error, pubs: w.takePublications() };
    });
    expect(refused.result).toEqual({
      error: expect.stringContaining("distinct fork slug"),
      pubs: [],
    });
    await f.run(act({ action: "start" }));
    await f.run(
      act({
        action: "edit",
        patch: [
          {
            path: "prompts/system.md",
            find: "Never guess.",
            replace: "Ask when unsure.",
          },
        ],
      }),
    );
    const configured = await f.run(async (w, ctx) => {
      const s = await w.call(
        { action: "configure", name: "Useful fork", slug: "useful-fork" },
        ctx.signal,
      );
      return { saved: s.saved, pubs: w.takePublications() };
    });
    expect(configured.result).toEqual({
      saved: expect.stringContaining("local"),
      pubs: [],
    });
    f.restart();
    const reviewed = await f.run(async (w, ctx) => {
      const r = await w.call({ action: "review", skipTest: true }, ctx.signal);
      return { review: r, pubs: w.takePublications() };
    });
    expect(reviewed.error).toBeUndefined();
    expect(ops(reviewed.result.pubs)).toEqual(["fork.review"]);
    expect(reviewed.result.review).toMatchObject({
      name: "Useful fork",
      slug: "useful-fork",
      slugConfirmed: true,
      version: "0.1.0",
      visibility: "private",
      sha256: reviewed.result.pubs[0].sha256,
    });
    const read = await f.run(async (w, ctx) => {
      const s = await w.call({ action: "status" }, ctx.signal);
      const ref = readJsonRecord(s.snapshot);
      const b = (await ctx.readFile(String(ref.path), String(ref.sha256)))!
        .bytes;
      const { files } = await unpackBundle(b);
      return {
        manifest: JSON.parse(new TextDecoder().decode(files.get("agent.json"))),
        instructions: new TextDecoder().decode(files.get("prompts/system.md")),
      };
    });
    expect(read.result.manifest).toMatchObject({
      name: "useful-fork",
      displayName: "Useful fork",
    });
    expect(read.result.instructions).toContain("Ask when unsure.");
  } finally {
    await f.close();
  }
}, 120000);

test("naming a changed working folder preserves an executable-bit-only edit through recovery and review", async () => {
  const f = await fixture();
  try {
    await f.run(act({ action: "start" }));
    const configured = await f.run(async (w, ctx) => {
      const { directory } = await w.call({ action: "resume" }, ctx.signal);
      await chmod(join(String(directory), "app.ts"), 0o755);
      return w.call(
        {
          action: "configure",
          name: "Executable draft",
          slug: "executable-draft",
        },
        ctx.signal,
      );
    });
    expect(configured.error).toBeUndefined();
    f.restart();
    const recovered = await f.run(async (w, ctx) => {
      const { directory } = await w.call({ action: "resume" }, ctx.signal);
      return (await stat(join(String(directory), "app.ts"))).mode & 0o777;
    });
    expect(recovered.result).toBe(0o755);
    const review = await f.run(act({ action: "review", skipTest: true }));
    expect(review.error).toBeUndefined();
    expect(review.result.changes).toContainEqual({
      path: "app.ts",
      generated: false,
    });
  } finally {
    await f.close();
  }
}, 120000);

test("discard deletes the fork after a local save too: its working folder and every snapshot file are gone", async () => {
  const f = await fixture();
  try {
    await f.run(act({ action: "start", name: "Discard" }));
    await f.run(
      act({
        action: "edit",
        patch: [{ path: "app.ts", find: "x = 1", replace: "x = 7" }],
      }),
    );
    f.restart();
    await f.run(act({ action: "discard" }), "fork something else");
    const out = await f.run(async (w, ctx) => {
      const r = await w.call({ action: "discard" }, ctx.signal);
      return {
        deleted: r.deleted,
        kept: r.kept ?? null,
        changed: r.changedFiles,
      };
    }, "yes");
    expect(out.error).toBeUndefined();
    expect(out.result.changed).toContain("app.ts");
    expect(out.result.kept).toBeNull();
    expect(out.result.deleted.files.length).toBeGreaterThan(0);
    // Read in the next turn: a turn's own file removals are not in its start history.
    const left = await f.run(
      async (_w, ctx) =>
        currentFiles(ctx.history, ctx.fileBase).filter(
          (x) => /^fork-.*\.axe$/.test(x.path) || x.path.startsWith("forks/"),
        ).length,
    );
    expect(left.result).toBe(0);
  } finally {
    await f.close();
  }
}, 60000);
