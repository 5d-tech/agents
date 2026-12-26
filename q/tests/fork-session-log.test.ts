import { expect, setDefaultTimeout, test } from "bun:test";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { z } from "zod";
import { FORK_INVITATION } from "../src/fork-invitation.ts";
import type { SessionView } from "../src/fork-session.ts";
import {
  runForkSessionCommand,
  turnSink,
} from "../src/fork-session-commands.ts";
import {
  FORK_LOG_CAP_CHARS,
  forkLogId,
  logFromRecords,
  SessionLog,
} from "../src/fork-session-log.ts";
import { isForkSessionCommand } from "../src/fork-session-turns.ts";
import { history as modelInput, runTurn } from "../src/harness.ts";
import { localRecords } from "../src/local-records.ts";
import { memoryInput } from "../src/memory-input.ts";
import { SavedResults } from "../src/saved-results.ts";
import { indexTurns } from "../src/turn-memory.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
// The session log: everything that passes through a live fork test session is kept as a saved result Q reads with results.read/search/select,
// stays out of Q's model input and compaction input, survives the stop and a Q restart, and says when it was cut at the cap.
import { readJsonRecord, readJsonText, readWire } from "./wire-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();

async function setup() {
  const runtime = runtimeFixture();
  const qRequests: string[] = [];
  const qModel = Bun.serve({
    port: 0,
    async fetch(req) {
      qRequests.push(await req.text());
      return Response.json({
        choices: [
          {
            message: { role: "assistant", content: "Q answer" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    },
  });
  const sessions = f.manager();
  const deps = {
    runtime: runtime.runtime,
    model: {
      completionsUrl: `http://127.0.0.1:${qModel.port}`,
      bearer: "synthetic",
      model: "test",
      via: "direct" as const,
      aliases: {},
    },
    forkSessions: sessions,
  };
  interface SessionRun {
    view?: SessionView;
    sent?: JsonObject;
    text?: string;
  }
  const out: SessionRun = {};
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) => runTurn(ctx, deps),
    runCustomTurn: async (ctx) => {
      if (isForkSessionCommand(ctx.input.name))
        return runForkSessionCommand(ctx, sessions);
      // Stand-ins for Q's own turn: start a session, or `sessionSend` into it, with the turn's sink so the log records land in the chat's history.
      const sink = turnSink(ctx, ctx.input.sceneId);
      sessions.setSink(sink, ctx.sessionId);
      try {
        const data = readWire(
          ctx.input.data,
          z.looseObject({
            sessionId: z.string().optional(),
            text: z.string().optional(),
          }),
        );
        if (ctx.input.name === "test.start")
          out.view = (
            await sessions.start({ ...f.params(), chatId: ctx.sessionId })
          ).view;
        else if (ctx.input.name === "test.qsend") {
          const sent = await sessions.send(
            data.sessionId!,
            out.text!,
            ctx.signal,
            ctx.sessionId,
            { from: "q" },
          );
          out.sent = readJsonRecord(JSON.parse(JSON.stringify(sent)));
        } else throw new Error("Unknown scene request");
      } finally {
        sessions.clearSink(sink, ctx.sessionId);
      }
      return { usage: { inputTokens: 0, outputTokens: 0 } };
    },
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "integration-test" });
  await f.within("Q's invitation turn", chat.promptAndWait(FORK_INVITATION));
  const scene = chat.log.find((e) => e.payload.type === "setScene")!.payload;
  if (scene.type !== "setScene") throw new Error("no scene");
  const press = async (name: string, data: JsonValue) => {
    const turnId = chat.newTurnId();
    await f.within(
      `the ${name} command to be accepted`,
      chat.custom(scene.sceneId, name, data, { turnId }),
    );
    await f.waitFor(`the end of the ${name} turn`, () =>
      chat.log.some(
        (e) => e.payload.type === "turnEnd" && e.payload.turnId === turnId,
      ),
    );
    const end = readWire(
      chat.log.find(
        (e) => e.payload.type === "turnEnd" && e.payload.turnId === turnId,
      )!.payload,
      z.looseObject({
        error: z.looseObject({ message: z.string() }).optional(),
        stopReason: z.string(),
      }),
    );
    if (end.error) throw new Error(`${name}: ${end.error.message}`);
    return { turnId };
  };
  const close = async () => {
    await sessions.stopAll("shutdown");
    server.stop(true);
    qModel.stop(true);
    runtime.server.stop(true);
  };
  return { chat, sessions, qRequests, press, out, close };
}

const filler = (tag: string, chars: number) =>
  tag +
  " ".concat("lorem ipsum ".repeat(Math.ceil(chars / 12))).slice(0, chars);

test("a long window conversation of large answers never reaches Q's model or compaction input, and Q reads it back by logId with read, search and select", async () => {
  const t = await setup();
  try {
    await t.press("test.start", {});
    const id = t.out.view!.sessionId;
    const logId = forkLogId(id);
    t.out.text = "Q-SENTINEL " + filler("q", 6000); // passed out of band: a custom command echoes its data into history, which this stand-in turn is not meant to test
    await t.press("test.qsend", { sessionId: id }); // Q's own turn: its log record is not a fork-session turn
    for (let i = 0; i < 8; i++)
      await t.press("q.forkSession.send", {
        sessionId: id,
        text: `WINDOW-${i}-` + filler("w", 7000),
      });
    await t.press("q.forkSession.sceneInput", {
      sessionId: id,
      name: "page.click",
      data: { id: 7, note: "PAGE-SENTINEL" },
    });
    await t.press("q.forkSession.send", {
      sessionId: id,
      text: "x".repeat(10),
    }); // a turn after the page input
    const answer = await f.within(
      "Q's next answer",
      t.chat.promptAndWait("a question for Q"),
    );
    expect(answer.text).toBe("Q answer");

    // The log is in the chat's durable records, in parts of bounded size.
    const log = t.chat.log;
    const records = localRecords(log).filter((r) => r.kind === "forkLog");
    expect(records.length).toBeGreaterThan(8);
    for (const r of records)
      expect(JSON.stringify(r).length).toBeLessThan(16 * 1024 + 2_000);
    const raw = JSON.stringify(records);
    expect(raw).toContain("WINDOW-7-");

    // (a) None of it reaches Q's model input, the projection of history, or what compaction would summarize.
    const leaks = [
      "WINDOW-",
      "Q-SENTINEL",
      "PAGE-SENTINEL",
      "page.click",
      "fork-log:",
      '"forkLog"',
    ];
    for (const body of t.qRequests)
      for (const leak of leaks) expect(body).not.toContain(leak);
    const saved = new SavedResults(log);
    const projected = JSON.stringify(
      modelInput({ history: log, fileBase: [] }, saved),
    );
    for (const leak of leaks) expect(projected).not.toContain(leak);
    const turnEvents = [...indexTurns(log, saved).values()].flat();
    // What compaction sends its summarizer: the rendered turns. (The raw turn events also hold relayed q.forkEvent customs, which the summarizer input never renders.)
    const turns = JSON.stringify(memoryInput(turnEvents));
    for (const leak of leaks) expect(turns).not.toContain(leak);

    // (b) Q reads it back through the existing saved-result machinery.
    const ref = saved.ref(logId)!;
    expect(ref).toMatchObject({
      id: logId,
      source: "fork session log",
      available: true,
      format: "json",
    });
    expect(ref.chars).toBeGreaterThan(60_000);
    const page = readJsonRecord(
      saved.call("read", { id: logId, length: 4000 }),
    );
    expect(page).toMatchObject({ id: logId, untrusted: true, offset: 0 });
    expect(readJsonText(page.text).length).toBe(4000);
    expect(page.nextOffset).toBe(4000);
    const found = saved.call("find", { query: "WINDOW-6-" });
    expect(JSON.stringify(found)).toContain(logId);
    const hit = saved.call("search", {
      id: logId,
      query: "PAGE-SENTINEL",
    });
    expect(hit.match).toBeGreaterThan(0);
    const kinds = readJsonRecord(
      saved.call("select", {
        id: logId,
        path: ["entries"],
        countBy: ["kind"],
        pick: ["n", "kind"],
        limit: 100,
      }),
    );
    expect(readJsonRecord(kinds.counts).kind).toMatchObject({
      started: 1,
      q: 1,
      user: 9,
      page: 1,
    });
    const pageRow = saved.call("select", {
      id: logId,
      path: ["entries"],
      where: { kind: "page" },
      pick: ["n", "text"],
    });
    expect(JSON.stringify(pageRow)).toContain("PAGE-SENTINEL");
    const first = saved.call("select", {
      id: logId,
      path: ["entries", 0, "kind"],
    });
    expect(JSON.stringify(first)).toContain("started");
    const body = JSON.parse(saved.text(logId));
    expect(body.truncated).toBe(false);
    const kindsSeen = new Set(body.entries.map((e: any) => e.kind));
    for (const k of ["started", "q", "user", "fork", "page", "turn"])
      expect(kindsSeen.has(k)).toBe(true);
    // The full answer, not a clip: a window message's echo is whole.
    const echo = body.entries.find(
      (e: any) => e.kind === "fork" && e.text.includes("WINDOW-3-"),
    );
    expect(echo.text.length).toBeGreaterThan(7000);
    // The manager's in-memory log and the durable records agree.
    expect(logFromRecords(localRecords(log), id)).toBe(
      t.sessions
        .logText(id, t.chat.id)!
        .replace(/"truncated":false/, '"truncated":false'),
    );
  } finally {
    await t.close();
  }
});

test("(c) the log survives the stop and a Q restart, and ends with the stop reason and the spend", async () => {
  const t = await setup();
  try {
    await t.press("test.start", {});
    const id = t.out.view!.sessionId;
    await t.press("q.forkSession.send", {
      sessionId: id,
      text: "remember RESTART-SENTINEL",
    });
    await t.press("q.forkSession.stop", { sessionId: id });
    // Another input to the stopped session is refused, and the log says so.
    await t.press("q.forkSession.send", { sessionId: id, text: "too late" });
    const log = t.chat.log;
    // A restarted Q has no manager memory and no session: only the chat's history. The log reads exactly the same.
    const restarted = new SavedResults(log);
    const body = JSON.parse(restarted.text(forkLogId(id)));
    const entries = readWire(
      body.entries,
      z.array(z.looseObject({ kind: z.string(), text: z.string() })),
    );
    expect(
      entries.some(
        (e) => e.kind === "user" && e.text.includes("RESTART-SENTINEL"),
      ),
    ).toBe(true);
    expect(
      entries.some(
        (e) =>
          e.kind === "fork" &&
          e.text.includes("echo: remember RESTART-SENTINEL"),
      ),
    ).toBe(true);
    expect(
      entries.some((e) => e.kind === "refused" && e.text.includes("stopped")),
    ).toBe(true);
    const stopped = entries.find((e) => e.kind === "stopped")!;
    expect(stopped.text).toContain("Stopped: user");
    expect(stopped.text).toContain("every request was priced");
    expect(stopped.text).toContain("0 processes left");
    // The stop is the last thing the fork did; a refusal can follow it.
    expect(entries.findIndex((e) => e.kind === "stopped")).toBeLessThan(
      entries.length,
    );
    expect(t.sessions.logText(id, t.chat.id)).toBe(
      restarted.text(forkLogId(id)),
    );
  } finally {
    await t.close();
  }
});

test("(d) a log past the cap keeps the first and the NEWEST entries, marks the gap, and says so in its summary", () => {
  const records: any[] = [];
  const log = new SessionLog("s1", (r) => void records.push(r));
  log.add("started", "start");
  log.add("fork", "a".repeat(40_000));
  log.add("fork", "b".repeat(40_000));
  log.add("fork", "c".repeat(40_000));
  log.add("fork", "d".repeat(40_000));
  log.add("fork", "e".repeat(40_000));
  log.add("fork", "f".repeat(40_000));
  log.add("fork", "g".repeat(40_000));
  log.add("fork", "the final brief: DONE-MARKER");
  log.add("stopped", "Stopped: user.", true);
  log.flush();
  const body = JSON.parse(log.body());
  expect(body.truncated).toBe(true);
  const kept = body.entries.filter((e: any) => e.kind !== "truncated");
  const texts = kept.map((e: any) => readJsonText(e.text)).join("");
  expect(texts.length).toBeLessThanOrEqual(FORK_LOG_CAP_CHARS + 2_500);
  // The newest entries survive: the final answer and the stop. The oldest of the middle did not.
  expect(kept.at(-2).text).toBe("the final brief: DONE-MARKER");
  expect(kept.at(-1).kind).toBe("stopped");
  expect(texts).not.toContain("bbbb");
  expect(kept[0].text).toBe("start");
  const marker = body.entries.find((e: any) => e.kind === "truncated");
  expect(marker.text).toMatch(/Entries 3 to \d+/);
  expect(marker.text).toContain("results.read with offset");
  const info = log.info({
    state: "stopped",
    spentUsd: 0.01,
    costComplete: false,
    missingUsage: 2,
  });
  expect(info.truncated).toBe(true);
  expect(info.summary).toContain("TRUNCATED");
  expect(info.summary).toContain("newest");
  expect(info.summary).toContain("or more (2 requests unpriced)");
  // The durable records rebuild the same log, entry fragments joined in order.
  expect(logFromRecords(records, "s1")).toBe(log.body());
  for (const r of records)
    expect(
      r.items.reduce((n: number, i: any) => n + i.text.length, 0),
    ).toBeLessThanOrEqual(12_000);
});

test("(d3) a fork's long final answer and the stop survive a log that overflowed many times over (a hosted chat: the cap hid the finished brief)", () => {
  const log = new SessionLog("s3", () => {});
  for (let i = 0; i < 40; i++)
    log.add("tool", `tool call ${i} ` + "x".repeat(20_000));
  log.add("fork", "z".repeat(60_000) + " FINAL-BRIEF-END"); // longer than one entry keeps: its end stays
  log.add("stopped", "Stopped: user.", true);
  const body = JSON.parse(log.body());
  const kept = body.entries.filter((e: any) => e.kind !== "truncated");
  expect(kept.at(-2).text.endsWith("FINAL-BRIEF-END")).toBe(true);
  expect(kept.at(-2).text).toContain("this is its end");
  expect(kept.at(-1).kind).toBe("stopped");
  expect(JSON.stringify(body).length).toBeLessThan(FORK_LOG_CAP_CHARS + 20_000);
});

test("(d2) when a log becomes truncated, entries before the gap stay at the same offsets: `truncated` follows `entries`", () => {
  const log = new SessionLog("s2", () => {});
  log.add("started", "start");
  log.add("fork", "a".repeat(40_000));
  const before = log.body();
  expect(JSON.parse(before).truncated).toBe(false);
  for (let i = 0; i < 8; i++) log.add("fork", "b".repeat(40_000)); // past the cap: the oldest after the head go
  const after = log.body();
  expect(JSON.parse(after).truncated).toBe(true);
  const cut = before.indexOf('],"truncated"'); // the end of `entries`
  expect(cut).toBeGreaterThan(0);
  // The head, up to the end of the earlier `entries`, is a prefix of the later render, so a read paged across the flip loses no character before the gap.
  expect(after.startsWith(before.slice(0, cut))).toBe(true);
});
