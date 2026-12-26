import { expect, setDefaultTimeout, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
// Scene commands for a live fork test session, over a real Portal session routed like server.ts routes them: forwarded to the fork with no
// model call, relayed with the session id, refused when malformed or unknown, and left out of what Q's model sees on the next prompt.
import { z } from "zod";
import { turnOrder } from "../src/fork.ts";
import { FORK_INVITATION } from "../src/fork-invitation.ts";
import {
  MAX_SEND_CHARS,
  runForkSessionCommand,
} from "../src/fork-session-commands.ts";
import {
  forkSessionTurnIds,
  isForkSessionCommand,
  withoutForkSessionTurns,
} from "../src/fork-session-turns.ts";
import { history as modelInput, runTurn } from "../src/harness.ts";
import { localRecords, recordLocal } from "../src/local-records.ts";
import { SavedResults } from "../src/saved-results.ts";
import { indexTurns } from "../src/turn-memory.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonText, readWire } from "./wire-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();

async function setup(managerOptions: Parameters<typeof f.manager>[0] = {}) {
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
  const sessions = f.manager(managerOptions);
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
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) => runTurn(ctx, deps),
    runCustomTurn: async (ctx) => {
      if (isForkSessionCommand(ctx.input.name))
        return runForkSessionCommand(ctx, sessions);
      if (ctx.input.name === "test.record") {
        recordLocal(ctx, "fork session", readJsonRecord(ctx.input.data)); // puts a durable record in the chat's log, as an earlier Q process would have
        return { usage: { inputTokens: 0, outputTokens: 0 } };
      }
      throw new Error("Unknown scene request");
    },
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "integration-test" });
  await f.within("Q's invitation turn", chat.promptAndWait(FORK_INVITATION)); // installs Q's scene without a model call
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
    const customs = chat.log.flatMap((e) =>
      e.payload.type === "custom" && e.payload.turnId === turnId
        ? [{ name: e.payload.name, data: e.payload.data }]
        : [],
    );
    return { turnId, end, customs };
  };
  const close = async () => {
    await sessions.stopAll("shutdown");
    server.stop(true);
    qModel.stop(true);
    runtime.server.stop(true);
  };
  return { chat, sessions, qRequests, press, close };
}

test("send, scene input and stop commands reach the fork with no Q model call, relayed with the session id, and end with the fork's turn", async () => {
  const t = await setup();
  try {
    const c = f.collector();
    t.sessions.setSink(c.sink, t.chat.id);
    const { view } = await f.within(
      "the fork session to start",
      t.sessions.start({ ...f.params(), chatId: t.chat.id }),
      12_000,
    );
    t.sessions.clearSink(c.sink, t.chat.id);
    f.brokerConfig.requests = 0;

    const send = await t.press("q.forkSession.send", {
      sessionId: view.sessionId,
      text: "hello from the window",
    });
    expect(send.end.error?.message).toBeUndefined();
    expect(send.end.stopReason).toBe("endTurn");
    expect(
      send.customs.some(
        (x) =>
          x.name === "q.forkEvent" &&
          readJsonRecord(x.data).sessionId === view.sessionId &&
          JSON.stringify(readJsonRecord(x.data).event).includes(
            "echo: hello from the window",
          ),
      ),
    ).toBe(true);
    expect(
      send.customs
        .filter((x) => x.name === "q.forkSession")
        .map((x) => readJsonRecord(x.data).state),
    ).toEqual(["busy", "ready"]);
    const input = await t.press("q.forkSession.sceneInput", {
      sessionId: view.sessionId,
      name: "page.click",
      data: { id: 7 },
    });
    expect(JSON.stringify(input.customs)).toContain("scene input page.click");
    expect(f.brokerConfig.requests).toBe(2); // the fork's model requests, one per input
    expect(t.qRequests).toHaveLength(0); // Q's own model was never called

    // Refused: malformed, oversized, unknown. The session is untouched.
    for (const bad of [
      [
        "q.forkSession.send",
        { sessionId: view.sessionId, text: "x".repeat(MAX_SEND_CHARS + 1) },
      ],
      ["q.forkSession.send", { sessionId: view.sessionId, text: "" }],
      ["q.forkSession.send", { text: "no id" }],
      ["q.forkSession.send", { sessionId: "unknown", text: "hi" }],
      [
        "q.forkSession.sceneInput",
        {
          sessionId: view.sessionId,
          name: "n",
          data: { big: "x".repeat(60 * 1024) },
        },
      ],
      ["q.forkSession.sceneInput", { sessionId: view.sessionId, data: {} }],
      ["q.forkSession.stop", { sessionId: "unknown" }],
    ] as const) {
      const r = await t.press(bad[0], bad[1]);
      expect(r.end.stopReason).not.toBe("endTurn");
      expect(r.end.error).toBeDefined();
    }
    expect(t.sessions.liveView(t.chat.id)?.state).toBe("ready");
    expect(f.brokerConfig.requests).toBe(2);

    const stop = await t.press("q.forkSession.stop", {
      sessionId: view.sessionId,
    });
    expect(stop.end.stopReason).toBe("endTurn");
    const last = stop.customs
      .filter((x) => x.name === "q.forkSession")
      .at(-1)!.data;
    expect(last).toMatchObject({
      sessionId: view.sessionId,
      state: "stopped",
      stopReason: "user",
      cleanup: { processesLeft: 0, dirRemoved: true },
    });
    // The stop is a durable local record in the (excluded) turn, so a later turn can still read it.
    expect(
      localRecords(t.chat.log)
        .filter((r) => r.kind === "forkSession")
        .map((r) => r.phase),
    ).toEqual(["stopped"]);
    // Input to a stopped session is not an error turn: the scene is told the state, and nothing is sent.
    const late = await t.press("q.forkSession.send", {
      sessionId: view.sessionId,
      text: "too late",
    });
    expect(late.end.stopReason).toBe("endTurn");
    expect(late.customs.map((x) => readJsonRecord(x.data).state)).toEqual([
      "stopped",
    ]);
    expect(f.brokerConfig.requests).toBe(2);
    expect(t.qRequests).toHaveLength(0);
  } finally {
    await t.close();
  }
});

test("fork session turns are not model history, not eligible turns for compaction, and not turns in the confirmation order", async () => {
  const t = await setup();
  try {
    const c = f.collector();
    t.sessions.setSink(c.sink, t.chat.id);
    const { view } = await f.within(
      "the fork session to start",
      t.sessions.start({ ...f.params(), chatId: t.chat.id }),
      12_000,
    );
    t.sessions.clearSink(c.sink, t.chat.id);
    const before = await f.within(
      "Q's first answer",
      t.chat.promptAndWait("first question"),
    );
    expect(before.text).toBe("Q answer");
    const a = await t.press("q.forkSession.send", {
      sessionId: view.sessionId,
      text: "secret fork words",
    });
    const b = await t.press("q.forkSession.sceneInput", {
      sessionId: view.sessionId,
      name: "page.click",
      data: { id: 7 },
    });
    const stop = await t.press("q.forkSession.stop", {
      sessionId: view.sessionId,
    });
    const after = await f.within(
      "Q's second answer",
      t.chat.promptAndWait("second question"),
    );
    const log = t.chat.log;
    const sessionTurns = new Set([a.turnId, b.turnId, stop.turnId]);
    const promptTurns = [before.turnEnd.turnId, after.turnEnd.turnId];

    expect(forkSessionTurnIds(log)).toEqual(sessionTurns);
    // Confirmation order: only real turns, so "the very next turn" still means the user's next message.
    const order = turnOrder(log);
    for (const id of sessionTurns) expect(order).not.toContain(id);
    for (const id of promptTurns) expect(order).toContain(id);
    // Compaction: no session turn is indexed, so none can be summarized or counted as eligible.
    const indexed = [...indexTurns(log, new SavedResults(log)).keys()];
    for (const id of sessionTurns) expect(indexed).not.toContain(id);
    for (const id of promptTurns) expect(indexed).toContain(id);
    // Model history: nothing of the fork's turns, and the log itself is untouched.
    const projected = JSON.stringify(
      modelInput({ history: log, fileBase: [] }, new SavedResults(log)),
    );
    expect(projected).toContain("first question");
    expect(projected).toContain("second question");
    for (const leak of [
      "secret fork words",
      "echo: ",
      "page.click",
      "q.forkSession",
      view.sessionId,
    ])
      expect(projected).not.toContain(leak);
    expect(withoutForkSessionTurns(log).length).toBeLessThan(log.length);
    expect(
      log.some(
        (e) => e.payload.type === "turnEnd" && e.payload.turnId === a.turnId,
      ),
    ).toBe(true);
    // What Q's model was actually sent on the second question (the first one's request was before the session) has none of it either.
    expect(t.qRequests).toHaveLength(2);
    for (const body of t.qRequests)
      for (const leak of [
        "secret fork words",
        "echo: ",
        "page.click",
        view.sessionId,
      ])
        expect(body).not.toContain(leak);
  } finally {
    await t.close();
  }
});

test("2: after a Q restart, a window command on an orphaned session closes it, answers with its stopped status and names the refused input", async () => {
  const t = await setup();
  const old = f.manager(); // "the Q process that died": its child keeps running
  try {
    const c = f.collector();
    old.setSink(c.sink, t.chat.id);
    const { view } = await old.start({ ...f.params(), chatId: t.chat.id });
    const p = await f.processesOf(c.records);
    await t.press(
      "test.record",
      c.records.find((r) => r.phase === "started"),
    );
    const send = await t.press("q.forkSession.send", {
      sessionId: view.sessionId,
      text: "hello",
      inputId: "w1",
    });
    expect(send.end.error?.message).toBeUndefined();
    expect(send.end.stopReason).toBe("endTurn");
    const statuses = send.customs
      .filter((x) => x.name === "q.forkSession")
      .map((x) => x.data);
    expect(statuses.at(-1)).toMatchObject({
      sessionId: view.sessionId,
      state: "stopped",
      stopReason: "q_restarted",
      costComplete: false,
      refusedInput: { inputId: "w1", kind: "send", reason: "stopped" },
    });
    await f.waitFor(
      "the orphan to be gone",
      () => !f.alive(p.pid) && !f.alive(p.grandchild) && !f.exists(p.dir),
    );
    // Stop from the same window no longer fails: it answers with the recorded view.
    const stop = await t.press("q.forkSession.stop", {
      sessionId: view.sessionId,
    });
    expect(stop.end.error?.message).toBeUndefined();
    expect(
      stop.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
    ).toMatchObject({ state: "stopped", stopReason: "q_restarted" });
    // Another chat's window is told nothing about it: the id is unknown there.
    expect(t.sessions.find(view.sessionId, "another-chat")).toBeUndefined();
  } finally {
    await old.stopAll("shutdown");
    await t.close();
  }
});

test("6: a send refused because the session stopped between turns is answered with a status that names the input", async () => {
  const t = await setup();
  try {
    const c = f.collector();
    t.sessions.setSink(c.sink, t.chat.id);
    const { view } = await t.sessions.start({
      ...f.params(),
      chatId: t.chat.id,
    });
    t.sessions.clearSink(c.sink, t.chat.id);
    await t.sessions.stop(view.sessionId, "idle", t.chat.id); // the idle timer, with no driving turn: the window never heard
    const late = await t.press("q.forkSession.send", {
      sessionId: view.sessionId,
      text: "typed after the stop",
      inputId: "w7",
    });
    expect(late.end.stopReason).toBe("endTurn");
    expect(
      late.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
    ).toMatchObject({
      state: "stopped",
      stopReason: "idle",
      refusedInput: { inputId: "w7", kind: "send", reason: "stopped" },
    });
    // Without an input id nothing is named.
    const plain = await t.press("q.forkSession.send", {
      sessionId: view.sessionId,
      text: "again",
    });
    expect(
      readJsonRecord(
        plain.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
      ).refusedInput,
    ).toBeUndefined();
  } finally {
    await t.close();
  }
});

test("A: a sync command flushes the status a stop produced outside any turn, with no model call, and is kept out of model history", async () => {
  const t = await setup();
  try {
    const c = f.collector();
    t.sessions.setSink(c.sink, t.chat.id);
    const { view } = await t.sessions.start({
      ...f.params(),
      chatId: t.chat.id,
    });
    t.sessions.clearSink(c.sink, t.chat.id);
    await t.sessions.stop(view.sessionId, "budget", t.chat.id); // no driving turn: the stopped status waits in the buffer
    expect(t.sessions.buffered(t.chat.id).messages).toBeGreaterThan(0);
    const sync = await t.press("q.forkSession.sync", {
      sessionId: view.sessionId,
    });
    expect(sync.end.stopReason).toBe("endTurn");
    expect(
      sync.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
    ).toMatchObject({ state: "stopped", stopReason: "budget" });
    expect(t.qRequests).toHaveLength(0);
    expect(isForkSessionCommand("q.forkSession.sync")).toBe(true);
    expect(forkSessionTurnIds(t.chat.log).has(sync.turnId)).toBe(true);
    // An unknown session is refused like the other commands.
    expect(
      (await t.press("q.forkSession.sync", { sessionId: "unknown" })).end.error,
    ).toBeDefined();
  } finally {
    await t.close();
  }
});

test("A: a message whose answer is cut off by a stop is given back: the status names it as interrupted", async () => {
  const t = await setup();
  try {
    const c = f.collector();
    t.sessions.setSink(c.sink, t.chat.id);
    const { view } = await t.sessions.start({
      ...f.params(),
      chatId: t.chat.id,
    });
    t.sessions.clearSink(c.sink, t.chat.id);
    const turn = t.press("q.forkSession.send", {
      sessionId: view.sessionId,
      text: "slow",
      inputId: "w9",
    });
    await f.waitFor(
      "the fork to be answering",
      () => t.sessions.find(view.sessionId, t.chat.id)?.state === "busy",
    );
    await t.sessions.stop(view.sessionId, "budget", t.chat.id);
    const r = await turn;
    expect(
      r.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
    ).toMatchObject({
      refusedInput: { inputId: "w9", kind: "send", reason: "interrupted" },
    });
  } finally {
    await t.close();
  }
});

test("file commands: pieces add a file to the session with no Q model call, the status names its path, a message can carry it, and malformed pieces are refused", async () => {
  const t = await setup();
  try {
    const c = f.collector();
    t.sessions.setSink(c.sink, t.chat.id);
    const { view } = await f.within(
      "the fork session to start",
      t.sessions.start({ ...f.params(), chatId: t.chat.id }),
      12_000,
    );
    t.sessions.clearSink(c.sink, t.chat.id);
    const b64 = Buffer.from("hello file").toString("base64");
    const piece = {
      sessionId: view.sessionId,
      uploadId: "w-1",
      name: "hello.txt",
      mimeType: "text/plain",
      size: 10,
      index: 0,
      count: 1,
      b64,
    };
    const added = await t.press("q.forkSession.file", piece);
    expect(added.end.stopReason).toBe("endTurn");
    const upload = readJsonRecord(
      readJsonRecord(
        added.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
      ).upload,
    );
    expect(upload).toMatchObject({
      uploadId: "w-1",
      size: 10,
      mimeType: "text/plain",
      name: "hello.txt",
    });
    expect(upload.path).toMatch(/^uploads\//);
    const send = await t.press("q.forkSession.send", {
      sessionId: view.sessionId,
      text: "see file",
      files: [readJsonText(upload.path)],
    });
    expect(JSON.stringify(send.customs)).toContain(`files:${upload.path}`);
    // A piece the session refuses is not an error turn: the status names the upload as failed.
    const dup = await t.press("q.forkSession.file", {
      ...piece,
      uploadId: "w-2",
      count: 5,
    });
    expect(dup.end.stopReason).toBe("endTurn");
    expect(
      readJsonRecord(
        dup.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
      ).upload,
    ).toMatchObject({
      uploadId: "w-2",
      failed: expect.stringContaining("piece count"),
    });
    // Malformed pieces are refused before anything is staged.
    for (const bad of [
      { ...piece, uploadId: "" },
      { ...piece, name: "" },
      { ...piece, b64: "not base64!" },
      { ...piece, b64: "A".repeat(48_004) },
      { ...piece, index: "0" },
    ]) {
      const r = await t.press("q.forkSession.file", bad);
      expect(r.end.error).toBeDefined();
    }
    // Removing a chip mid-upload names the upload: the session drops it, so its next piece is unknown.
    const big = {
      ...piece,
      uploadId: "w-3",
      size: 80_000,
      count: 3,
      b64: Buffer.alloc(36_000).toString("base64"),
    };
    await t.press("q.forkSession.file", big);
    const cancelled = await t.press("q.forkSession.removeFile", {
      sessionId: view.sessionId,
      uploadId: "w-3",
    });
    expect(cancelled.end.stopReason).toBe("endTurn");
    const next = await t.press("q.forkSession.file", { ...big, index: 1 });
    expect(
      readJsonRecord(
        next.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
      ).upload,
    ).toMatchObject({
      uploadId: "w-3",
      failed: expect.stringContaining("Unknown upload"),
    });
    const removed = await t.press("q.forkSession.removeFile", {
      sessionId: view.sessionId,
      path: upload.path,
    });
    expect(removed.end.stopReason).toBe("endTurn");
    expect(t.sessions.sessionFiles(view.sessionId, t.chat.id)).toEqual([]);
    expect(t.qRequests).toHaveLength(0);
  } finally {
    await t.close();
  }
});

test("the window's Add $1 raises a paused session's budget with no Q model call; a refused add is named in the status; a malformed one is refused", async () => {
  const t = await setup();
  f.brokerConfig.cost = 0.06;
  try {
    const c = f.collector();
    t.sessions.setSink(c.sink, t.chat.id);
    const { view } = await t.sessions.start({
      ...f.params(0.05),
      chatId: t.chat.id,
    });
    await t.sessions.send(view.sessionId, "spend", undefined, t.chat.id);
    await t.sessions
      .send(view.sessionId, "spend again", undefined, t.chat.id)
      .catch(() => undefined);
    await f.waitFor(
      "the pause",
      () =>
        t.sessions.liveView(t.chat.id) !== undefined &&
        c.customs.some(
          (x) =>
            x.name === "q.forkSession" &&
            readJsonRecord(x.data).outOfBudget === true,
        ),
    );
    t.sessions.clearSink(c.sink, t.chat.id);
    const add = await t.press("q.forkSession.addBudget", {
      sessionId: view.sessionId,
      usd: 1,
    });
    expect(add.end.stopReason).toBe("endTurn");
    const status = add.customs
      .filter((x) => x.name === "q.forkSession")
      .at(-1)!.data;
    expect(readJsonRecord(status).budgetUsd).toBeCloseTo(1.05, 6);
    expect(readJsonRecord(status).outOfBudget).toBeUndefined();
    const tooMuch = await t.press("q.forkSession.addBudget", {
      sessionId: view.sessionId,
      usd: 5,
    });
    expect(
      readJsonRecord(
        tooMuch.customs.filter((x) => x.name === "q.forkSession").at(-1)!.data,
      ).budgetRefused,
    ).toContain("at a time");
    expect(
      (
        await t.press("q.forkSession.addBudget", {
          sessionId: view.sessionId,
          usd: "1",
        })
      ).end.error,
    ).toBeDefined();
    expect(t.qRequests).toHaveLength(0);
    expect(forkSessionTurnIds(t.chat.log).has(add.turnId)).toBe(true);
  } finally {
    f.brokerConfig.cost = 0.01;
    await t.close();
  }
});

test("there is no scene command that answers for a borrowed tool: Agency's own approval decides, so q.forkSession.toolAnswer is refused as unknown", async () => {
  const t = await setup();
  try {
    const out = await t.press("q.forkSession.toolAnswer", {
      sessionId: "any",
      key: "web:search",
      allow: true,
    });
    expect(out.end.error).toBeDefined();
    expect(t.qRequests).toHaveLength(0);
  } finally {
    await t.close();
  }
});
