import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { packDirectory } from "@axe-protocol/core";
import type { JsonObject, TurnContext } from "@portal-protocol/core/v1";
import { currentFiles } from "@portal-protocol/core/v1";
import { z } from "zod";
import type { ForkWorkspace } from "../src/fork.ts";
import { ForkDirs } from "../src/fork-dirs.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { recordLocal } from "../src/local-records.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";
// Discarding a chat's fork so a new one can start in the same chat: the fork is deleted, its folder and every snapshot file it published, with nothing kept; unpublished edits need Q to ask and the user's yes in the very next turn (their own words alone never count),
// a live session and a running test of the chat are stopped first, and a pending proposal never counts as the yes (it is cleared).
import {
  readJsonRecords,
  readJsonText,
  readJsonTexts,
  readWire,
  readWireArray,
} from "./wire-fixture.ts";

setDefaultTimeout(120_000);
const { fixture } = await createReviewHarness();
const fx = await createTargetFixture();
const sandbox = await fx.sandbox();
const sessions = new ForkSessionManager({
  isolation: async () => ({ isolation: "none", reason: "test" }),
  targetIsolation: sandbox.plan,
  startupTimeoutMs: 15_000,
  graceMs: 500,
});
afterAll(async () => {
  await sessions.stopAll("shutdown");
  Bun.spawnSync(["chmod", "-R", "u+w", fx.root]);
  await fx.cleanup();
});
const act = (args: JsonObject) => (w: ForkWorkspace, ctx: TurnContext) =>
  w.call(args, ctx.signal);
const ALLOW = ["agent.json", "dist/**", "package.json"];
type F = Awaited<ReturnType<typeof fixture>>;
const open = (dirs?: ForkDirs) =>
  fixture(
    {
      sessions,
      dirs,
      checkTimeoutMs: 20_000,
      test: {
        targetIsolation: sandbox.plan,
        deadlineMs: 60_000,
        startupTimeoutMs: 8000,
      },
    },
    undefined,
    { history: false },
  );

async function attach(f: F, name: string) {
  const packed = await packDirectory(
    await fx.bundle(name, {
      name,
      allowlist: ALLOW,
      files: { "dist/note.txt": "original" },
    }),
  );
  await f.run(
    async (_w, ctx) => (
      await ctx.publishFile(
        `${name}.axe`,
        packed.bytes,
        "application/octet-stream",
      ),
      null
    ),
  );
  return `${name}.axe`;
}
/** Start a fork of `bundle`, change a file, save it (edits that survive the turn). */
async function forkWithEdit(f: F, bundle: string, name: string) {
  return f.run(async (w, ctx) => {
    const s = await w.call({ action: "start", bundle, name }, ctx.signal);
    const dir =
      s.directory ?? (await w.call({ action: "resume" }, ctx.signal)).directory;
    await writeFile(join(readJsonText(dir), "dist/edited.txt"), "my edit");
    await w.call({ action: "save" }, ctx.signal);
    return null;
  });
}
/** The fork's files that are current in the chat: its folder (`forks/<id>/`, Dec 4, 2026) and loose snapshots from before folders (`fork-<id>.axe`), read from the closure (a file name nested in a reply text is rewritten by the transport). */
const forkFiles = (f: F) =>
  f.run(async (_w, ctx) =>
    currentFiles(ctx.history, ctx.fileBase)
      .map((x) => x.path)
      .filter((p) => /^fork-.*\.axe$/.test(p) || p.startsWith("forks/")),
  );

/** Q asks (the refusal records the proposal), then the user's yes arrives in the next turn. */
const ask = (f: F) => f.run(act({ action: "discard" }), "fork something else");

test("discard then start in the same chat: the old fork is deleted with its folder and every snapshot file, nothing is kept, and the new one works", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-a"),
      b = await attach(f, "disc-b");
    await forkWithEdit(f, a, "Studio Beats");
    const before = readJsonTexts((await forkFiles(f)).result);
    expect(before.length).toBeGreaterThanOrEqual(1); // at least the base (a save may stay local)
    const asked = (await ask(f)).error;
    expect(asked).toContain("needs the user's confirmation"); // the user's own words are never enough: Q asks first
    expect(asked).toContain("nothing is kept");
    let folder = "";
    const d = await f.run(async (w, ctx) => {
      folder = String(
        (await w.call({ action: "resume" }, ctx.signal)).directory,
      );
      const out = await w.call({ action: "discard" }, ctx.signal);
      const started = await w.call(
        { action: "start", bundle: b, name: "Porter Copy" },
        ctx.signal,
      );
      return {
        out,
        started,
        next: await w.call({ action: "status" }, ctx.signal),
      };
    }, "yes");
    expect(d.error).toBeUndefined();
    expect(d.result.out).toMatchObject({
      discarded: true,
      name: "Studio Beats",
      unpublishedEdits: true,
      deleted: { folder: true },
    });
    expect([...d.result.out.deleted.files].sort()).toEqual([...before].sort());
    expect(d.result.out.kept).toBeUndefined();
    expect(d.result.out.restore).toBeUndefined();
    expect(d.result.out.changedFiles).toContain("dist/edited.txt");
    expect(d.result.out.next).toContain("start the new fork");
    expect(
      await stat(folder).then(
        () => true,
        () => false,
      ),
    ).toBe(false); // the working folder and all its contents are gone
    expect(d.result.started.name ?? d.result.started.directory).toBeTruthy();
    expect(d.result.next.name).toBe("Porter Copy");
    // None of the old fork's snapshots is current any more; the user's attached bundles stay.
    const after = readJsonTexts((await forkFiles(f)).result);
    for (const p of before) expect(after).not.toContain(p);
    const all = readJsonTexts(
      (
        await f.run(async (_w, ctx) =>
          currentFiles(ctx.history, ctx.fileBase).map((x) => x.path),
        )
      ).result,
    );
    expect(all).toContain(a);
    expect(all).toContain(b);
    // A later turn sees the new fork, not the old one.
    const later = await f.run(act({ action: "status" }));
    expect(later.result.name).toBe("Porter Copy");
  } finally {
    await f.close();
  }
});

test("discard saves a same-size, same-time edit while Q asks, before a later yes deletes it", async () => {
  const dirs = new ForkDirs();
  const f = await open(dirs);
  try {
    const a = await attach(f, "disc-unsaved");
    const asked = await f.run(async (w, ctx) => {
      const s = await w.call(
        { action: "start", bundle: a, name: "Unsaved" },
        ctx.signal,
      );
      const path = join(readJsonText(s.directory), "dist/note.txt");
      const timestamp = new Date("2024-01-01T00:00:00Z");
      await utimes(path, timestamp, timestamp);
      await w.call({ action: "save" }, ctx.signal);
      await writeFile(path, "modified");
      await utimes(path, timestamp, timestamp);
      expect((await stat(path)).mtime).toEqual(timestamp);
      return w.call({ action: "discard" }, ctx.signal);
    }, "discard it");
    expect(asked.error).toContain("needs the user's confirmation");
    expect(asked.error).toContain("dist/note.txt");
    dirs.closeAll();
    const kept = await f.run(async (w, ctx) => {
      const dir = String(
        (await w.call({ action: "resume" }, ctx.signal)).directory,
      );
      return readFile(join(dir, "dist/note.txt"), "utf8");
    }, "hmm, let me think");
    expect(kept.result).toBe("modified");
    expect((await ask(f)).error).toContain("dist/note.txt");
    const d = await f.run(act({ action: "discard" }), "yes");
    expect(d.error).toBeUndefined();
    expect(d.result).toMatchObject({
      discarded: true,
      unpublishedEdits: true,
      changedFiles: expect.arrayContaining(["dist/note.txt"]),
      deleted: { folder: true },
    });
    expect((await forkFiles(f)).result).toEqual([]);
  } finally {
    dirs.closeAll();
    await f.close();
  }
});

test("without the user's request nothing is discarded: Q is told to state what would be lost and ask", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-ask");
    await forkWithEdit(f, a, "Keep Me");
    const refused = await f.run(
      act({ action: "discard" }),
      "fork something else",
    );
    expect(refused.error).toContain("Tell the user");
    expect(refused.error).toContain("dist/edited.txt");
    expect((await f.run(act({ action: "status" }))).result.name).toBe(
      "Keep Me",
    ); // still there
    // A scheduled (trigger) prompt is nobody answering, even with the words in it.
    // The user's own plain words ("discard the old fork") are not enough either: Q asks, and only a yes in the next turn counts.
    const words = await f.run(
      act({ action: "discard" }),
      "discard the old fork",
    );
    expect(words.error).toContain("needs the user's confirmation");
    expect((await f.run(act({ action: "status" }))).result.name).toBe(
      "Keep Me",
    );
    await ask(f);
    f.asTrigger(true);
    const scheduled = await f.run(act({ action: "discard" }), "yes");
    f.asTrigger(false);
    expect(scheduled.error).toContain("Tell the user");
    expect((await f.run(act({ action: "status" }))).result.name).toBe(
      "Keep Me",
    );
    // Starting another fork says to offer a discard instead of a new chat.
    const again = await f.run(
      act({
        action: "start",
        bundle: await attach(f, "disc-ask2"),
        name: "Other",
      }),
    );
    expect(again.error).toContain("offer the user to discard it");
    expect(again.error).toContain("do not tell them to open a new chat");
  } finally {
    await f.close();
  }
});

test("the user's yes on the very next turn after Q asked counts, once; a yes later does not", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-yes");
    await forkWithEdit(f, a, "Yes Fork");
    expect(
      (await f.run(act({ action: "discard" }), "fork another")).error,
    ).toContain("ask");
    const late = await f.run(async () => null, "talk about something else");
    expect(late.error).toBeUndefined();
    expect((await f.run(act({ action: "discard" }), "yes")).error).toContain(
      "ask",
    ); // not the very next turn
    const ask = await f.run(act({ action: "discard" }), "fork another"); // asks again
    expect(ask.error).toBeDefined();
    const ok = await f.run(act({ action: "discard" }), "yes");
    expect(ok.result).toMatchObject({ discarded: true });
    expect((await f.run(act({ action: "status" }))).result.status).toBe("none");
  } finally {
    await f.close();
  }
});

test("a pending budget proposal is not a yes to a discard, and the discard clears it", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-prop");
    await forkWithEdit(f, a, "Prop Fork");
    const proposed = await f.run(
      act({
        action: "test",
        prompts: [{ text: "hi", expect: "x" }],
        budgetUsd: 0.5,
      }),
    );
    expect(proposed.error).toContain("confirmation");
    const no = await f.run(act({ action: "discard" }), "yes"); // a yes for the budget, not for a discard
    expect(no.error).toContain("Tell the user");
    const asked = await ask(f); // Q asks: sets the discard proposal
    expect(asked.result?.discarded).toBeUndefined();
    // A budget proposal made first, then Q asks about the discard and the user says yes: the budget proposal is gone.
    const again = await f.run(
      act({
        action: "test",
        prompts: [{ text: "hi", expect: "x" }],
        budgetUsd: 0.5,
      }),
    );
    expect(again.error).toContain("confirmation");
    await ask(f);
    const done = await f.run(act({ action: "discard" }), "yes");
    expect(done.result.discarded).toBe(true);
    const records = readJsonRecords(
      JSON.parse((await f.run(async () => null)).records),
    ); // read in the next turn: a turn's own records are not in its start history
    expect(
      records.findLast((r) => r.kind === "forkProposal")?.proposal,
    ).toBeNull();
    expect(records.findLast((r) => r.kind === "forkDiscarded")).toMatchObject({
      name: "Prop Fork",
    });
  } finally {
    await f.close();
  }
});

test("a live session and a running test of the chat are stopped, with their cleanup, before the fork goes", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-live");
    await f.run(act({ action: "start", bundle: a, name: "Live Fork" }));
    let chat = "";
    const live = await f.run(async (w, ctx) => {
      chat = ctx.sessionId;
      return w.call({ action: "sessionStart", bundle: a }, ctx.signal);
    });
    expect(live.error).toBeUndefined();
    expect(sessions.liveView(chat)?.state).toBe("ready");
    let sawAbort = false;
    const started = await sessions.startTest({
      chatId: chat,
      builtDir: fx.root,
      budgetUsd: 0.1,
      deadlineMs: 60_000,
      promptCount: 1,
      run: async (env) => {
        await new Promise<void>((r) =>
          env.signal.addEventListener("abort", () => r()),
        );
        sawAbort = true;
        return { outcome: "cancelled" };
      },
    });
    expect("testId" in started).toBe(true);
    await ask(f);
    const d = await f.run(act({ action: "discard" }), "yes");
    expect(d.result.discarded).toBe(true);
    expect(d.result.stopped.session).toMatchObject({ state: "stopped" });
    expect(d.result.stopped.test).toBe(
      readWire(started, z.looseObject({ testId: z.string() })).testId,
    );
    expect(sawAbort).toBe(true);
    expect(sessions.liveView(chat)).toBeUndefined();
    expect(sessions.listTests(chat).every((t) => t.state === "finished")).toBe(
      true,
    );
  } finally {
    await f.close();
  }
});

test("Q's own fork path works with discard too: start, discard, start again", async () => {
  const f = await open();
  try {
    await f.run(act({ action: "start", name: "My Q" }));
    expect((await ask(f)).error).toContain("needs the user's confirmation");
    const d = await f.run(async (w, ctx) => {
      const out = await w.call({ action: "discard" }, ctx.signal);
      const again = await w.call(
        { action: "start", name: "My Q Two" },
        ctx.signal,
      );
      return { out, again };
    }, "yes");
    expect(d.error).toBeUndefined();
    expect(d.result.out).toMatchObject({
      discarded: true,
      name: "My Q",
      deleted: { folder: true },
    });
    expect(d.result.out.deleted.files.length).toBeGreaterThan(0);
    expect(d.result.again.name).toBe("My Q Two");
  } finally {
    await f.close();
  }
});

test("with no fork there is nothing to discard", async () => {
  const f = await open();
  try {
    expect(
      (await f.run(act({ action: "discard" }), "discard it")).error,
    ).toContain("no fork");
  } finally {
    await f.close();
  }
});

test("the prompt and the guide teach offering a discard instead of a new chat", async () => {
  const system = await Bun.file(
    new URL("../prompts/system.md", import.meta.url),
  ).text();
  for (const word of [
    'q.fork({action:"discard"})',
    "deletes it and its files",
    "never tell the user to open a new chat",
  ])
    expect(system).toContain(word);
  expect(system).not.toContain("a saved copy is kept");
  const guide = await Bun.file(
    new URL("../docs/FORK-TEST-RULES.md", import.meta.url),
  ).text();
  expect(guide).not.toContain("kept.file");
  for (const word of [
    "One fork per chat",
    "unpublished edits",
    "deleted.files",
    "Their own words alone",
    "their yes in the very next turn",
    "never a yes to a discard",
    "ask whether to discard it",
  ])
    expect(guide).toContain(word);
});

test("a fork whose publication has started is never discarded", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-pub");
    await forkWithEdit(f, a, "Publishing");
    const st = (await f.run(act({ action: "status" }))).result;
    await f.run(
      async (_w, ctx) => (
        recordLocal(ctx, "fork", {
          ...st,
          kind: "fork",
          status: "publishing",
          publishId: "pub-1",
        }),
        null
      ),
    ); // with no publish_id there is nothing to ask Agency about, so discard is allowed (fork-publish-recovery.test.ts)
    const d = await f.run(act({ action: "discard" }), "discard it");
    expect(d.error).toContain("Publication has started");
  } finally {
    await f.close();
  }
});

// Every discard deletes for good, so a published fork needs the yes too (it was discarded at once before).
test("a published fork has nothing unpublished to lose, but its deletion still needs the user's yes; the published agent is named as untouched", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-plain");
    await forkWithEdit(f, a, "Already Out");
    const st = (await f.run(act({ action: "status" }))).result;
    await f.run(
      async (_w, ctx) => (
        recordLocal(ctx, "fork", { ...st, kind: "fork", status: "published" }),
        null
      ),
    );
    const asked = await f.run(act({ action: "discard" }), "fork another");
    expect(asked.error).toContain(
      "needs the user's confirmation: it deletes the fork for good, its folder and its saved copies",
    );
    expect(asked.error).toContain(
      "the agent published on Agency is not affected",
    );
    expect(asked.error).not.toContain("unpublished edits");
    expect((await f.run(act({ action: "status" }))).result.name).toBe(
      "Already Out",
    );
    await ask(f);
    const d = await f.run(act({ action: "discard" }), "yes");
    expect(d.error).toBeUndefined();
    expect(d.result).toMatchObject({
      discarded: true,
      unpublishedEdits: false,
    });
    expect((await f.run(act({ action: "status" }))).result.status).toBe("none");
  } finally {
    await f.close();
  }
});

test("the gate is the proposal, not the words: the yes counts only with Q's earlier ask recorded for the previous turn", async () => {
  const src = await Bun.file(new URL("../src/fork.ts", import.meta.url)).text();
  expect(src).not.toContain("asksToDiscardFork");
  expect(src).toMatch(
    /\bconst\s+yes\s*=\s*proposal\?\.discard\s*===\s*true\s*&&\s*previous\s*!==\s*undefined\s*&&\s*proposal\.turn\s*===\s*previous\s*&&\s*confirmsForkTest\(\s*this\.promptText\(\s*\)\s*\)\s*;/,
  );
  expect(src).toMatch(
    /\bif\s*\(\s*!\s*\(\s*this\.promptFromUser\(\s*\)\s*&&\s*yes\s*\)\s*\)\s*\{/,
  );
});

// Last-pass review, Dec 4, 2026: a fork file from before this fork (a 0.2.46 discard kept one and promised it could be restored) is never deleted,
// even when the fork's own base file is already gone; then only the snapshots the fork's state names are its own.
test("discard deletes only this fork's snapshots: an older fork file survives, also when the fork's base file is gone", async () => {
  const f = await open();
  try {
    const older = `fork-${crypto.randomUUID()}.axe`;
    const a = await attach(f, "disc-older");
    const bytes = new TextEncoder().encode("an older fork kept by 0.2.46");
    await f.run(
      async (_w, ctx) => (
        await ctx.publishFile(older, bytes, "application/octet-stream"), null
      ),
    );
    await f.run(act({ action: "start", bundle: a, name: "Older Kept" }));
    const base = readWire(
      (
        await f.run(
          async (w, ctx) =>
            readWire(
              (
                await w.call({ action: "status" }, ctx.signal)
              ).base,
              z.looseObject({ path: z.string() }),
            ).path,
        )
      ).result,
      z.union([z.string(), z.null()]),
    );
    // The base file goes missing (an earlier discard that failed partway).
    const mine = readJsonTexts((await forkFiles(f)).result).filter(
      (p) => p !== older,
    );
    await f.run(async (_w, ctx) => {
      for (const p of mine)
        if (p === base || base === null) await ctx.removeFile(p);
      return null;
    });
    await ask(f);
    const d = await f.run(act({ action: "discard" }), "yes");
    expect(d.error).toBeUndefined();
    expect(d.result.discarded).toBe(true);
    expect((await forkFiles(f)).result).toContain(older);
  } finally {
    await f.close();
  }
});

test("a snapshot that cannot be deleted never leaves the chat stuck: the fork is ended, the failure is reported, and a new fork starts", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-fail"),
      b = await attach(f, "disc-fail-b");
    await f.run(act({ action: "start", bundle: a, name: "Fails" }));
    await ask(f); // the rename is an unpublished edit: Q asks first
    const d = await f.run(async (w, ctx) => {
      const real = ctx.removeFile.bind(ctx);
      let n = 0;
      ctx.removeFile = async (path: string) => {
        if (n++ === 0) throw Error("503 upstream unavailable");
        return real(path);
      };
      return w.call({ action: "discard" }, ctx.signal);
    }, "yes");
    expect(d.error).toBeUndefined();
    expect(d.result.deleted.failed).toHaveLength(1);
    expect(d.result.message).toContain("could not be deleted");
    expect((await f.run(act({ action: "status" }))).result.status).toBe("none");
    const again = await f.run(
      act({ action: "start", bundle: b, name: "Next" }),
    );
    expect(again.error).toBeUndefined();
  } finally {
    await f.close();
  }
});

// Dec 4, 2026, the user: one folder per fork holds everything for it. Its saved copies go to forks/<id>/snapshots/, what it creates while tested to forks/<id>/files/,
// and discard deletes the folder; a loose `fork-<id>.axe` from a fork saved before folders is still deleted when it is this fork's.
test("a fork keeps its saved copies in its own folder, and discard deletes the folder with what the fork created; the user's files and loose old copies are handled", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-folder");
    await f.run(act({ action: "start", bundle: a, name: "Folder Fork" }));
    const base = readJsonText(
      (
        await f.run(
          async (w, ctx) =>
            readWire(
              (
                await w.call({ action: "status" }, ctx.signal)
              ).base,
              z.looseObject({ path: z.string() }),
            ).path,
        )
      ).result,
    );
    const id = base.split("/")[1];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const files = readJsonTexts((await forkFiles(f)).result);
    expect(files.length).toBeGreaterThanOrEqual(1);
    for (const p of files)
      expect(p).toMatch(
        new RegExp(`^forks/${id}/snapshots/[0-9a-f-]{36}\\.axe$`),
      );
    const made = `forks/${id}/files/samples/kit-0.wav`,
      loose = `fork-${crypto.randomUUID()}.axe`,
      mine = "notes/user.txt";
    await f.run(async (_w, ctx) => {
      for (const p of [made, loose, mine])
        await ctx.publishFile(
          p,
          new TextEncoder().encode(p),
          "application/octet-stream",
        );
      return null;
    });
    await ask(f);
    const d = await f.run(act({ action: "discard" }), "yes");
    expect(d.error).toBeUndefined();
    expect([...d.result.deleted.files].sort()).toEqual(
      [...files, made, loose].sort(),
    );
    const left = readJsonTexts(
      (
        await f.run(async (_w, ctx) =>
          currentFiles(ctx.history, ctx.fileBase).map((x) => x.path),
        )
      ).result,
    );
    expect(
      left.filter((p) => p.startsWith("forks/") || /^fork-/.test(p)),
    ).toEqual([]);
    expect(left).toContain(mine);
    expect(left).toContain(a);
  } finally {
    await f.close();
  }
});

// Dec 4, 2026, the user: each test session starts like a fresh chat, so the files a fork made in an earlier session go when a new one starts; its saved copies stay.
test("starting a test session empties the fork's files folder and keeps its saved copies", async () => {
  const f = await open();
  try {
    const a = await attach(f, "disc-fresh");
    await f.run(act({ action: "start", bundle: a, name: "Fresh Files" }));
    const base = readJsonText(
      (
        await f.run(
          async (w, ctx) =>
            readWire(
              (
                await w.call({ action: "status" }, ctx.signal)
              ).base,
              z.looseObject({ path: z.string() }),
            ).path,
        )
      ).result,
    );
    const id = base.split("/")[1];
    const old = `forks/${id}/files/samples/old.wav`;
    await f.run(
      async (_w, ctx) => (
        await ctx.publishFile(
          old,
          new TextEncoder().encode("from the last session"),
          "audio/wav",
        ),
        null
      ),
    );
    let chat = "";
    const live = await f.run(async (w, ctx) => {
      chat = ctx.sessionId;
      return w.call({ action: "sessionStart", bundle: a }, ctx.signal);
    });
    expect(live.error).toBeUndefined();
    const left = readJsonTexts(
      (
        await f.run(async (_w, ctx) =>
          currentFiles(ctx.history, ctx.fileBase).map((x) => x.path),
        )
      ).result,
    );
    expect(left).not.toContain(old);
    expect(left).toContain(base);
    await sessions.stop(sessions.liveView(chat)!.sessionId, "user", chat);
  } finally {
    await f.close();
  }
});
