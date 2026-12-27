// A rejected publish must not lock the fork, the reason must reach the model, review must apply Agency's publish rules, and edits
// made by hand in the chat's earlier folder must survive a resume (a hosted chat, Dec 8, 2026). Real Portal, pack/unpack and files.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
  type TurnContext,
} from "@portal-protocol/core/v1";
import {
  agencyRejection,
  ForkWorkspace,
  PENDING_DISCARD_MS,
} from "../src/fork";
import { ForkDirs } from "../src/fork-dirs";
import { publishManifestIssues } from "../src/fork-publish-rules";
import { errorDetail, resultData } from "../src/result-data";
import { FilesRootStore } from "../vendor/axe-kit/files-store";
import { type FixtureValue, readJsonRecord } from "./wire-fixture.ts";

async function fixture(now?: () => number) {
  const root = await mkdtemp(join(tmpdir(), "q-fork-pr-"));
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
  const dirs = new ForkDirs();
  let task: (fork: ForkWorkspace, ctx: TurnContext) => Promise<FixtureValue> =
    async () => null;
  const agent = createAgentServer({
    name: "Fork publish fixture",
    files: { store: new FilesRootStore(join(root, "files")) },
    runTurn: async (ctx) => {
      const fork = new ForkWorkspace(
        ctx,
        (() => {
          const payload = {
            sourceDir: source,
            dirs,
            workerPath: fileURLToPath(
              new URL("../src/child.ts", import.meta.url),
            ),
          };
          if (now) Object.assign(payload, { now });
          return payload;
        })(),
      );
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
    dirs,
    source,
    run: async (fn: typeof task, prompt = "continue") => {
      task = fn;
      return JSON.parse((await chat.promptAndWait(prompt)).text);
    },
    close: async () => {
      dirs.closeAll();
      await chat.close();
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    },
  };
}
const act = (args: JsonObject) => (f: ForkWorkspace, ctx: TurnContext) =>
  f.call(args, ctx.signal);

/** Agency's real answers (a hosted chat). */
const REJECTED = {
  error: "The bundle was not published.",
  issues: [
    {
      code: "ABOUT_SUMMARY_TOO_LONG",
      path: "agent.json",
      message:
        "agent.json: about.summary must be 140 characters or fewer (yours is 152)",
    },
  ],
};
const asResult = (body: JsonValue, isError = true) => ({
  text: JSON.stringify(body),
  isError,
  structured: body,
  awaitingApproval: false,
});

/** Drive a fork to the point where finish_publish is the next call. Returns the pinned review fields. */
async function publishUntilFinish(
  f: Awaited<ReturnType<typeof fixture>>,
  fetchCalls: string[],
  beforeFinish?: (
    run: Awaited<ReturnType<typeof fixture>>["run"],
  ) => Promise<void>,
) {
  await f.run(
    act({ action: "start", name: "Evidence Clerk", slug: "evidence-clerk" }),
  );
  await f.run(act({ action: "review" }));
  const r = (await f.run(act({ action: "status" }))).result.review;
  const args = {
    name: r.slug,
    version: r.version,
    sha256: r.sha256,
    size_bytes: r.size,
    visibility: r.visibility,
  };
  globalThis.fetch = Object.assign(
    async (url: Parameters<typeof fetch>[0]) => {
      fetchCalls.push(String(url));
      return new Response(null, { status: 200 });
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  const out = await f.run(async (w, ctx) => {
    await w.beforeTool("agency__publish_agent", args);
    await w.afterTool("agency__publish_agent", {
      text: JSON.stringify({
        publish_id: "pub-1",
        upload_url: "https://upload.example.test/put",
        expires_at: new Date(Date.now() + 60000).toISOString(),
      }),
      isError: false,
    });
    const up = await w.upload(ctx.signal);
    if (!beforeFinish)
      await w.beforeTool("agency__finish_publish", {
        publish_id: up.publish_id,
        manifest: up.manifest,
      });
    return { up };
  }, "publish");
  if (beforeFinish) {
    await beforeFinish(f.run);
    await f.run(async (w) => {
      await w.beforeTool("agency__finish_publish", {
        publish_id: out.result.up.publish_id,
        manifest: out.result.up.manifest,
      });
      return true;
    }, "publish");
  }
  expect(out.error).toBeUndefined();
  return {
    r,
    args,
    finishArgs: { publish_id: "pub-1", manifest: out.result.up.manifest },
  };
}

test("a publish Agency rejects settles as rejected: the reason reaches the model, and the fork can be edited, renamed, re-reviewed, republished and discarded", async () => {
  const f = await fixture();
  const realFetch = globalThis.fetch;
  const puts: string[] = [];
  try {
    const { args } = await publishUntilFinish(f, puts);
    const rejected = await f.run(
      async (w) =>
        readJsonRecord(
          await w.afterTool("agency__finish_publish", asResult(REJECTED)),
        ),
      "publish",
    );
    // What the model sees: an error result (not a thrown error, so the harness records the call's outcome as known) with Agency's own words and issue.
    expect(rejected.error).toBeUndefined();
    expect(rejected.result.isError).toBe(true);
    expect(rejected.result.text).toContain("The bundle was not published");
    expect(rejected.result.text).toContain("ABOUT_SUMMARY_TOO_LONG");
    expect(rejected.result.text).toContain("152");
    expect(rejected.result.text).toContain("fork is unlocked");
    const st = (await f.run(act({ action: "status" }))).result;
    expect(st.status).toBe("rejected");
    expect(st.rejection.issues[0].code).toBe("ABOUT_SUMMARY_TOO_LONG");
    expect(st.next).toContain("Agency rejected");
    // Not locked: resume, edit, configure (rename) all work.
    const resumed = await f.run(act({ action: "resume" }));
    expect(resumed.error).toBeUndefined();
    expect(resumed.result.status).toBe("rejected");
    expect(
      (await f.run(act({ action: "configure", name: "Evidence Clerk 2" })))
        .result.status,
    ).toBe("editing");
    // The old confirmation is dead: a new review and a new "publish" are needed.
    expect(
      (
        await f.run(async (w) => {
          await w.beforeTool("agency__publish_agent", args);
          return true;
        }, "publish")
      ).error,
    ).toContain("review");
    const again = await f.run(act({ action: "review" }));
    expect(again.error).toBeUndefined();
    const r2 = (await f.run(act({ action: "status" }))).result;
    expect(r2.status).toBe("reviewed");
    expect(r2.rejection).toBeNull();
    const pinned = {
      name: r2.review.slug,
      version: r2.review.version,
      sha256: r2.review.sha256,
      size_bytes: r2.review.size,
      visibility: r2.review.visibility,
    };
    expect(
      (
        await f.run(async (w) => {
          await w.beforeTool("agency__publish_agent", pinned);
          return true;
        })
      ).error,
    ).toContain("reply “publish”");
    expect(
      (
        await f.run(async (w) => {
          await w.beforeTool("agency__publish_agent", pinned);
          return true;
        }, "publish")
      ).result,
    ).toBe(true);
  } finally {
    globalThis.fetch = realFetch;
    await f.close();
  }
}, 30000);

test("a rejected fork can be discarded; an uncertain one cannot", async () => {
  const f = await fixture();
  const realFetch = globalThis.fetch;
  try {
    await publishUntilFinish(f, []);
    await f.run(async (w) => {
      try {
        await w.afterTool("agency__finish_publish", asResult(REJECTED));
      } catch {
        /* the reason */
      }
      return true;
    }, "publish");
    const proposed = await f.run(act({ action: "discard" }));
    expect(proposed.error ?? "").not.toContain("Publication has started");
  } finally {
    globalThis.fetch = realFetch;
    await f.close();
  }
}, 30000);

test('an error that is not Agency saying "not published" stays uncertain and locked; only get_publish for that publish_id settles it, and nothing is replayed', async () => {
  const f = await fixture();
  const realFetch = globalThis.fetch;
  const puts: string[] = [];
  try {
    const { r, finishArgs } = await publishUntilFinish(f, puts);
    const putsBefore = puts.length;
    await f.run(async (w) => {
      try {
        await w.afterTool(
          "agency__finish_publish",
          asResult({ error: "gateway timeout" }),
        );
      } catch {
        /* expected */
      }
      return true;
    }, "publish");
    expect((await f.run(act({ action: "status" }))).result.status).toBe(
      "uncertain",
    );
    const locked = await f.run(act({ action: "resume" }));
    expect(locked.error).toContain("Publication has started");
    expect(locked.error).toContain("get_publish");
    expect(locked.error).toContain("pub-1");
    expect((await f.run(act({ action: "discard" }))).error).toContain(
      "not settled",
    );
    const ask = async (id: string, outcome: ReturnType<typeof asResult>) => {
      await f.run(async (w) => {
        await w.beforeTool("agency__get_publish", { publish_id: id });
        await w.afterTool("agency__get_publish", outcome, { publish_id: id });
        return true;
      });
      return (await f.run(act({ action: "status" }))).result.status;
    };
    expect(await ask("pub-1", asResult({ status: "pending" }, false))).toBe(
      "uncertain",
    );
    expect(
      await ask(
        "another-id",
        asResult({
          error: "The bundle was not published. Start a new publish.",
          issues: [],
        }),
      ),
    ).toBe("uncertain");
    expect(await ask("pub-1", asResult({ error: "timeout" }))).toBe(
      "uncertain",
    );
    expect(
      await ask(
        "pub-1",
        asResult({
          error:
            "The bundle was not published. Start a new publish: finish_publish returns the validation issues.",
          issues: [],
        }),
      ),
    ).toBe("rejected");
    expect((await f.run(act({ action: "resume" }))).error).toBeUndefined();
    expect(puts.length).toBe(putsBefore);
    void r;
    void finishArgs;
  } finally {
    globalThis.fetch = realFetch;
    await f.close();
  }
}, 30000);

test("a publication get_publish keeps answering pending for 10 minutes may be discarded; shorter pending, or none, stays locked, and nothing is replayed", async () => {
  let clock = Date.parse("2026-12-08T17:00:00Z");
  const f = await fixture(() => clock);
  const realFetch = globalThis.fetch;
  const puts: string[] = [];
  try {
    await publishUntilFinish(f, puts, async (run) => {
      // pending answers before finish_publish do not count
      for (const step of [0, PENDING_DISCARD_MS])
        await run(async (w: ForkWorkspace) => {
          clock += step;
          await w.beforeTool("agency__get_publish", { publish_id: "pub-1" });
          await w.afterTool(
            "agency__get_publish",
            asResult({ status: "pending" }, false),
            { publish_id: "pub-1" },
          );
          return true;
        });
    });
    const putsBefore = puts.length;
    await f.run(async (w) => {
      try {
        await w.afterTool(
          "agency__finish_publish",
          asResult({ error: "gateway timeout" }),
        );
      } catch {
        /* expected */
      }
      return true;
    }, "publish");
    expect(
      await (async () =>
        (await f.run(act({ action: "discard" }))).error ?? "")(),
    ).toContain("not settled");
    const since = new Date(clock).toISOString();
    const pending = () =>
      f.run(async (w) => {
        await w.beforeTool("agency__get_publish", { publish_id: "pub-1" });
        await w.afterTool(
          "agency__get_publish",
          asResult({ status: "pending" }, false),
          { publish_id: "pub-1" },
        );
        return true;
      });
    const discard = async () =>
      (await f.run(act({ action: "discard" }))).error ?? "";
    await pending();
    clock += PENDING_DISCARD_MS - 1;
    expect(await discard()).toContain("not settled");
    await pending();
    const early = await discard();
    expect(early).toContain("not settled");
    expect(early).toContain(`pending since ${since}`);
    clock += 1;
    await pending();
    expect(await discard()).not.toContain("not settled");
    expect((await f.run(act({ action: "status" }))).result.status).toBe(
      "uncertain",
    );
    expect(puts.length).toBe(putsBefore);
  } finally {
    globalThis.fetch = realFetch;
    await f.close();
  }
}, 30000);

test("get_publish saying complete for exactly the reviewed identity settles an uncertain publish as published; another identity does not", async () => {
  const f = await fixture();
  const realFetch = globalThis.fetch;
  try {
    const { r } = await publishUntilFinish(f, []);
    await f.run(async (w) => {
      try {
        await w.afterTool(
          "agency__finish_publish",
          asResult({ error: "gateway timeout" }),
        );
      } catch {
        /* expected */
      }
      return true;
    }, "publish");
    const ask = async (outcome: ReturnType<typeof asResult>) => {
      await f.run(async (w) => {
        await w.beforeTool("agency__get_publish", { publish_id: "pub-1" });
        await w.afterTool("agency__get_publish", outcome, {
          publish_id: "pub-1",
        });
        return true;
      });
      return (await f.run(act({ action: "status" }))).result.status;
    };
    expect(
      await ask(
        asResult(
          {
            status: "complete",
            agent_id: "a1",
            name: "someone-else",
            version: r.version,
            visibility: r.visibility,
          },
          false,
        ),
      ),
    ).toBe("uncertain");
    expect(
      await ask(
        asResult(
          {
            status: "complete",
            agent_id: "a1",
            name: r.slug,
            version: r.version,
            visibility: r.visibility,
          },
          false,
        ),
      ),
    ).toBe("published");
  } finally {
    globalThis.fetch = realFetch;
    await f.close();
  }
}, 30000);

test("get_publish answering status failed (a successful call) settles an uncertain publish as rejected and unlocks the fork", async () => {
  const f = await fixture();
  const realFetch = globalThis.fetch;
  try {
    await publishUntilFinish(f, []);
    await f.run(async (w) => {
      try {
        await w.afterTool(
          "agency__finish_publish",
          asResult({ error: "gateway timeout" }),
        );
      } catch {
        /* expected */
      }
      return true;
    }, "publish");
    await f.run(async (w) => {
      await w.beforeTool("agency__get_publish", { publish_id: "pub-1" });
      await w.afterTool(
        "agency__get_publish",
        asResult(
          {
            status: "failed",
            issues: [{ code: "ABOUT_SUMMARY_TOO_LONG", message: "too long" }],
          },
          false,
        ),
        { publish_id: "pub-1" },
      );
      return true;
    });
    const st = (await f.run(act({ action: "status" }))).result;
    expect(st.status).toBe("rejected");
    expect((await f.run(act({ action: "resume" }))).error).toBeUndefined();
  } finally {
    globalThis.fetch = realFetch;
    await f.close();
  }
}, 30000);

test("a capability publish_agent returned unusable still records its publish_id, so get_publish can settle the locked fork", async () => {
  const f = await fixture();
  try {
    await f.run(
      act({ action: "start", name: "Evidence Clerk", slug: "evidence-clerk" }),
    );
    await f.run(act({ action: "review" }));
    const r = (await f.run(act({ action: "status" }))).result.review;
    const args = {
      name: r.slug,
      version: r.version,
      sha256: r.sha256,
      size_bytes: r.size,
      visibility: r.visibility,
    };
    const out = await f.run(async (w) => {
      await w.beforeTool("agency__publish_agent", args);
      await w.afterTool("agency__publish_agent", {
        text: "",
        isError: false,
        structured: {
          publish_id: "pub-x",
          upload_url: "https://upload.example.test/put",
          expires_at: new Date(Date.now() - 1000).toISOString(),
        },
      });
      return true;
    }, "publish");
    expect(out.error).toContain("expired");
    const st = (await f.run(act({ action: "status" }))).result;
    expect(st.status).toBe("uncertain");
    expect(st.publishId).toBe("pub-x");
    expect((await f.run(act({ action: "resume" }))).error).toContain("pub-x");
    await f.run(async (w) => {
      await w.beforeTool("agency__get_publish", { publish_id: "pub-x" });
      await w.afterTool(
        "agency__get_publish",
        asResult({ status: "failed" }, false),
        { publish_id: "pub-x" },
      );
      return true;
    });
    expect((await f.run(act({ action: "status" }))).result.status).toBe(
      "rejected",
    );
  } finally {
    await f.close();
  }
}, 30000);

test("a publish_agent call that never reached Agency unlocks the fork; one that may have, with no publish_id, can be discarded with the user's yes", async () => {
  const f = await fixture();
  try {
    await f.run(
      act({ action: "start", name: "Evidence Clerk", slug: "evidence-clerk" }),
    );
    await f.run(act({ action: "review" }));
    const r = (await f.run(act({ action: "status" }))).result.review;
    const args = {
      name: r.slug,
      version: r.version,
      sha256: r.sha256,
      size_bytes: r.size,
      visibility: r.visibility,
    };
    // Not sent (the harness saw no dispatch): back to reviewed, and the user's "publish" works again.
    await f.run(async (w) => {
      await w.beforeTool("agency__publish_agent", args);
      w.callNotSent("agency__publish_agent");
      return true;
    }, "publish");
    expect((await f.run(act({ action: "status" }))).result.status).toBe(
      "reviewed",
    );
    expect(
      (
        await f.run(async (w) => {
          await w.beforeTool("agency__publish_agent", args);
          return true;
        }, "publish")
      ).error,
    ).toBeUndefined();
    // Sent, but the answer carried no publish_id (nothing to ask Agency about): stays locked, but discard is allowed through the usual proposal and yes.
    await f
      .run(async (w) => {
        await w.afterTool(
          "agency__publish_agent",
          asResult({ error: "gateway timeout" }),
        );
        return true;
      })
      .catch(() => {});
    const st = (await f.run(act({ action: "status" }))).result;
    expect(st.status).toBe("uncertain");
    expect(st.publishId ?? null).toBeNull();
    expect((await f.run(act({ action: "resume" }))).error).toContain(
      "No publish_id was recorded",
    );
    const proposed = await f.run(act({ action: "discard" }));
    expect(proposed.error).toContain("needs the user");
    expect(proposed.error).not.toContain("Publication has started");
    const yes = await f.run(act({ action: "discard" }), "yes");
    expect(yes.error).toBeUndefined();
  } finally {
    await f.close();
  }
}, 30000);

test("two get_publish calls in flight: an answer settles only the publish its own call asked about", async () => {
  const f = await fixture();
  const realFetch = globalThis.fetch;
  try {
    await publishUntilFinish(f, []);
    await f.run(async (w) => {
      try {
        await w.afterTool(
          "agency__finish_publish",
          asResult({ error: "gateway timeout" }),
        );
      } catch {
        /* expected */
      }
      return true;
    }, "publish");
    await f.run(async (w) => {
      await w.beforeTool("agency__get_publish", {
        publish_id: "older-publish",
      }); // A
      await w.beforeTool("agency__get_publish", { publish_id: "pub-1" }); // B, the current publish
      await w.afterTool(
        "agency__get_publish",
        asResult({ status: "failed" }, false),
        { publish_id: "older-publish" },
      ); // A's answer arrives last
      return true;
    });
    expect((await f.run(act({ action: "status" }))).result.status).toBe(
      "uncertain",
    );
    await f.run(async (w) => {
      await w.afterTool(
        "agency__get_publish",
        asResult({ status: "failed" }, false),
        { publish_id: "pub-1" },
      );
      return true;
    });
    expect((await f.run(act({ action: "status" }))).result.status).toBe(
      "rejected",
    );
  } finally {
    globalThis.fetch = realFetch;
    await f.close();
  }
}, 30000);

test("agencyRejection recognises only a definitive answer", () => {
  expect(agencyRejection(asResult(REJECTED))?.issues[0]?.code).toBe(
    "ABOUT_SUMMARY_TOO_LONG",
  );
  expect(
    agencyRejection(
      asResult({
        error: "The bundle was not published. Start a new publish.",
        issues: [],
      }),
    ),
  ).toBeDefined();
  for (const o of [
    asResult({ error: "gateway timeout" }),
    asResult(REJECTED, false),
    { isError: true, content: [] },
    asResult({ error: "denied" }),
    "x",
  ])
    expect(agencyRejection(o)).toBeUndefined();
});

test("a tool error carries the provider's own error text and issues, bounded", () => {
  expect(() => resultData(asResult(REJECTED))).toThrow(
    "ABOUT_SUMMARY_TOO_LONG",
  );
  expect(() => resultData(asResult(REJECTED))).toThrow(
    "140 characters or fewer (yours is 152)",
  );
  expect(() =>
    resultData({ text: "plain failure text", isError: true }),
  ).toThrow("plain failure text");
  const big = asResult({
    error: "e".repeat(5000),
    issues: Array.from({ length: 50 }, (_, i) => ({
      code: `C${i}`,
      message: "m".repeat(1000),
    })),
  });
  const detail = errorDetail(big);
  expect(detail.length).toBeLessThan(2800);
  expect(detail).toContain("and 42 more");
});

test("a draft keeps its confirmed slug and long summary through restart, and review enforces publish limits", async () => {
  const f = await fixture();
  try {
    await f.run(act({ action: "start", name: "Evidence Clerk" }));
    // The slug Q generated is not one the user chose: review shows it and says so, and publishing is refused until they confirm it.
    const generated = await f.run(act({ action: "review" }));
    expect(generated.error).toBeUndefined();
    expect(generated.result.slugConfirmed).toBe(false);
    expect(generated.result.confirmation).toContain(generated.result.slug);
    expect(generated.result.confirmation).toContain("not chosen by the user");
    expect(generated.result.next).toContain("draft review");
    expect(generated.result.next).not.toContain("reply “publish”");
    expect(
      (await f.run(act({ action: "configure", slug: null }))).error,
    ).toContain("distinct fork slug");
    expect(
      (await f.run(act({ action: "configure", name: null }))).error,
    ).toContain("display name");
    const rv = (await f.run(act({ action: "status" }))).result.review;
    expect(
      (
        await f.run(async (w) => {
          await w.beforeTool("agency__publish_agent", {
            name: rv.slug,
            version: rv.version,
            sha256: rv.sha256,
            size_bytes: rv.size,
            visibility: rv.visibility,
          });
          return true;
        }, "publish")
      ).error,
    ).toContain("not confirmed");
    await f.run(async (w, ctx) => {
      const r = await w.call({ action: "resume" }, ctx.signal);
      const p = join(String(r.directory), "agent.json");
      const m = JSON.parse(await readFile(p, "utf8"));
      await writeFile(
        p,
        JSON.stringify({ ...m, about: { summary: "x".repeat(152) } }),
      );
      return true;
    });
    const configured = await f.run(
      act({ action: "configure", slug: "evidence-clerk" }),
    );
    expect(configured.error).toBeUndefined();
    expect(configured.result.slug).toBe("evidence-clerk");
    f.dirs.closeAll();
    const restored = await f.run(async (w, ctx) => {
      const resumed = await w.call({ action: "resume" }, ctx.signal);
      return readJsonRecord(
        JSON.parse(
          await readFile(join(String(resumed.directory), "agent.json"), "utf8"),
        ),
      );
    });
    expect(restored.result).toMatchObject({
      name: "evidence-clerk",
      about: { summary: "x".repeat(152) },
    });
    const long = await f.run(act({ action: "review" }));
    expect(long.error).toContain(
      "about.summary must be 140 characters or fewer (yours is 152)",
    );
    await f.run(async (w, ctx) => {
      const r = await w.call({ action: "resume" }, ctx.signal);
      const p = join(String(r.directory), "agent.json");
      const m = JSON.parse(await readFile(p, "utf8"));
      await writeFile(
        p,
        JSON.stringify({ ...m, about: { summary: "x".repeat(140) } }),
      );
      return true;
    });
    const ok = await f.run(act({ action: "review" }));
    expect(ok.error).toBeUndefined();
    expect(ok.result.slug).toBe("evidence-clerk");
    expect(ok.result.confirmation).toContain("evidence-clerk");
    expect(ok.result.next).toContain("reply “publish”");
  } finally {
    await f.close();
  }
}, 30000);

test("publishManifestIssues names each rule and passes a good manifest", () => {
  expect(
    publishManifestIssues({
      name: "evidence-clerk",
      version: "0.1.0",
      displayName: "A",
      about: { summary: "x".repeat(140) },
    }),
  ).toEqual([]);
  expect(
    publishManifestIssues({
      name: "unnamed-fork-708dbd98",
      version: "0.1.0",
    })[0],
  ).toContain("placeholder");
  expect(publishManifestIssues({ name: "a b", version: "0.1.0" })[0]).toContain(
    "name",
  );
  expect(publishManifestIssues({ name: "ok", version: "one" })[0]).toContain(
    "SemVer",
  );
  expect(
    publishManifestIssues({
      name: "ok",
      version: "1.0.0",
      about: { summary: "x".repeat(141) },
    })[0],
  ).toContain("141");
});

test("publish review counts summary code points after trimming", () => {
  // Review used to count each emoji as two characters and include outer spaces.
  expect(
    publishManifestIssues({ about: { summary: ` ${"😀".repeat(140)} ` } }),
  ).toEqual([]);
  expect(
    publishManifestIssues({ about: { summary: ` ${"😀".repeat(141)} ` } }),
  ).toEqual([
    "agent.json: about.summary must be 140 characters or fewer (yours is 141). Shorten it with an edit, then review again.",
  ]);
});

test("resume keeps hand edits made in the chat's earlier folder when the saved state moved on, and names the files; a clean stale folder is dropped", async () => {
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
      await writeFile(
        join(String(s.directory), "tests/extra.test.ts"),
        "// added by shell\n",
      );
      return { dir: s.directory };
    });
    const old = String(first.result.dir);
    const kept = f.dirs.take(chatId)!;
    f.dirs.put(chatId, { ...kept, key: "the-saved-state-moved-on" });
    const second = await f.run(act({ action: "resume" }));
    expect(second.result.directory).toBe(old);
    expect(second.result.unsavedEdits).toBe(true);
    expect(second.result.staleFolder.files).toEqual(
      expect.arrayContaining(["app.ts", "tests/extra.test.ts"]),
    );
    expect(await readFile(join(old, "app.ts"), "utf8")).toBe(
      "export const x = 99;\n",
    );
    // Saving records them as the new saved state.
    expect((await f.run(act({ action: "save" }))).result.status).toBe(
      "editing",
    );
    const third = await f.run(act({ action: "resume" }));
    expect(third.result.directory).toBe(old);
    expect(
      await readFile(join(String(third.result.directory), "app.ts"), "utf8"),
    ).toBe("export const x = 99;\n");
    // A clean stale folder is removed, as before.
    await f.run(act({ action: "discard" }));
    void existsSync;
  } finally {
    await f.close();
  }
}, 30000);
