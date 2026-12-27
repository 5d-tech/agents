// Real Portal HTTP sessions. Synthetic old scenes exercise upgrade, idempotence,
// theme carry-forward and explicit removal/rejection; no model or connector calls.
import { expect, test } from "bun:test";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { ensureTerminal, terminalHtml } from "../src/scene.ts";
import { readJsonRecord, readJsonText } from "./wire-fixture.ts";

const paper = {
  background: "#f5efe0",
  surface: "#ebe3cf",
  text: "#1f1a12",
  muted: "#4a4132",
  accent: "#8a3b12",
  font: "mono",
};
test.each([
  "upgrade",
  "removed",
  "declined",
])("scene migration respects %s and retains the selected palette", async (mode) => {
  let turn = 0;
  const selected: (string | undefined)[] = [];
  const agent = createAgentServer({
    name: "Scene upgrade",
    async runTurn(ctx) {
      if (turn++ === 0) {
        const sceneId = ctx.newSceneId();
        ctx.setScene({
          sceneId,
          title: "Q terminal",
          html: "<p>old scene without theme support</p>",
        });
        ctx.custom(sceneId, "q.theme", paper);
        if (mode === "removed") ctx.removeScene(sceneId);
      } else {
        const id = ensureTerminal(ctx);
        selected.push(id);
        const answer = ctx.message();
        answer.text("Scene migration checked.");
        answer.end();
      }
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const client = new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  const session = await client.createSession({ platform: "test" });
  try {
    await session.promptAndWait("seed");
    const original = session.log.find((e) => e.payload.type === "setScene")!;
    if (original.payload.type !== "setScene") throw Error("missing scene");
    if (mode === "declined")
      await session.rejectScene(original.payload.sceneId);
    await session.promptAndWait("resume");
    await session.promptAndWait("resume again");
    const installs = session.log.filter((e) => e.payload.type === "setScene");
    expect(installs.length).toBe(mode === "upgrade" ? 2 : 1);
    if (mode !== "upgrade") expect(selected).toEqual([undefined, undefined]);
    if (mode === "upgrade") {
      const latest = installs.at(-1)!;
      if (latest.payload.type !== "setScene") throw Error("missing upgrade");
      expect(latest.payload.sceneId).not.toBe(original.payload.sceneId);
      expect(latest.payload.html).toBe(terminalHtml);
      const theme = session.log
        .slice(session.log.indexOf(latest) + 1)
        .find(
          (e) => e.payload.type === "custom" && e.payload.name === "q.theme",
        );
      expect(theme?.payload.type === "custom" && theme.payload.sceneId).toBe(
        latest.payload.sceneId,
      );
      expect(theme?.payload.type === "custom" && theme.payload.data).toEqual(
        paper,
      );
      if (process.env.Q_SCENE_ARTIFACT)
        await Bun.write(
          process.env.Q_SCENE_ARTIFACT,
          JSON.stringify(session.log),
        );
    }
  } finally {
    await session.close();
    server.stop(true);
  }
});

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Dec 4, 2026: with session files Q's page reads the forks' folders (a fork's page in the test window loads what the fork made from `forks/<id>/files/`).
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";

test("with session files Q's page reads forks/, an older page without it is replaced once, and without files nothing is declared", async () => {
  const root = await mkdtemp(join(tmpdir(), "scene-files-"));
  const before = process.env.FILES_ROOT;
  let turn = 0;
  const agent = createAgentServer({
    name: "Scene files",
    files: { store: new FilesRootStore(root) },
    async runTurn(ctx) {
      if (turn++ === 0)
        ctx.setScene({
          sceneId: ctx.newSceneId(),
          title: "Q terminal",
          html: terminalHtml,
        }); // the same page, from before folders
      else ensureTerminal(ctx);
      const answer = ctx.message();
      answer.text("ok");
      answer.end();
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const client = new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  try {
    process.env.FILES_ROOT = root;
    const session = await client.createSession({ platform: "test" });
    await session.promptAndWait("seed");
    await session.promptAndWait("upgrade");
    await session.promptAndWait("again");
    const installs = session.log
      .filter((e) => e.payload.type === "setScene")
      .map((e) =>
        e.payload.type === "setScene" ? (e.payload.fileAccess ?? null) : null,
      );
    expect(installs).toEqual([null, ["forks/"]]); // replaced once for the folder, then kept
    delete process.env.FILES_ROOT;
    turn = 0;
    const plain = await client.createSession({ platform: "test" });
    await plain.promptAndWait("seed");
    await plain.promptAndWait("again");
    expect(plain.log.filter((e) => e.payload.type === "setScene").length).toBe(
      1,
    ); // no files: the page from before stays, nothing declared
  } finally {
    if (before === undefined) delete process.env.FILES_ROOT;
    else process.env.FILES_ROOT = before;
    server.stop(true);
    await rm(root, { recursive: true, force: true });
  }
});

import {
  type AgentEvent,
  idTimestampMs,
  newSceneId,
} from "@portal-protocol/core/v1";
import { snapshotHistory } from "../scene/terminal.js";
// Q installed its page at event 3 of 6,059; Agency's newest history page reaches back at most
// 5,000 events for the current installation, so the chat showed no page and the test window with it. Q now reinstalls once it is 4,000 events behind.
import {
  reinstallOnLoad,
  SCENE_AGE_LIMIT,
  terminalOutput,
} from "../src/scene.ts";

/** A log whose Q page was installed at sequence 1, with two turns and `behind` events after the installation. */
function longLog(
  behind: number,
  { removed = false, declined = false } = {},
): AgentEvent[] {
  const scene = newSceneId(),
    at = (sequence: number, payload: AgentEvent["payload"]): AgentEvent => ({
      sessionId: "chat-1",
      sequence,
      createdAt: new Date(1_800_000_000_000 + sequence).toISOString(),
      sender: { kind: payload.type === "echoCommand" ? "user" : "agent" },
      payload,
    });
  const log = [
    at(1, {
      type: "setScene",
      sceneId: scene,
      title: "Q terminal",
      html: terminalHtml,
    }),
    at(2, {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "t1",
        content: [{ type: "text", text: "first question" }],
      },
    }),
    at(3, {
      type: "messageEnd",
      turnId: "t1",
      messageId: "m1",
      content: [{ type: "text", text: "first answer" }],
    }),
  ];
  if (removed) log.push(at(4, { type: "removeScene", sceneId: scene }));
  if (declined)
    log.push(
      at(4, {
        type: "echoCommand",
        command: {
          type: "sceneRejected",
          sceneId: scene,
          reason: "user-declined",
        },
      }),
    );
  for (let n = log.length + 1; n <= behind; n++)
    log.push(
      at(n, { type: "custom", sceneId: scene, name: "q.usage", data: { n } }),
    );
  log.push(
    at(behind + 1, {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "t2",
        content: [{ type: "text", text: "latest question" }],
      },
    }),
  );
  return log;
}
function fakeOutput(history: AgentEvent[]) {
  const scenes: any[] = [],
    customs: [string, string, any][] = [];
  return {
    scenes,
    customs,
    ctx: {
      history,
      newSceneId: () => newSceneId(),
      setScene: (s: any) => void scenes.push(s),
      custom: (id: string, name: string, data: any) =>
        void customs.push([id, name, data]),
    },
  };
}
test("a page 4,000 events behind its newest event is installed again with every turn rebuilt; 3,999 behind it stays", () => {
  const far = longLog(SCENE_AGE_LIMIT),
    o = fakeOutput(far);
  const id = ensureTerminal(o.ctx);
  expect(o.scenes).toHaveLength(1);
  expect(o.scenes[0]).toMatchObject({ sceneId: id, html: terminalHtml });
  const text = o.customs
    .filter(([sid, name]) => sid === id && name === "q.bootstrap")
    .map(([, , d]) => d.text)
    .join("");
  expect(text).toBe(snapshotHistory(far)); // the replacement is rebuilt from the whole history, so every turn is there
  expect(text).toContain("first question");
  expect(text).toContain("latest question");
  const near = fakeOutput(longLog(SCENE_AGE_LIMIT - 1));
  expect(ensureTerminal(near.ctx)).toBe(
    readJsonText(readJsonRecord(near.ctx.history[0].payload).sceneId),
  );
  expect(near.scenes).toHaveLength(0);
});
test("a removed or declined page is never installed again, however old", () => {
  for (const flags of [{ removed: true }, { declined: true }]) {
    const o = fakeOutput(longLog(SCENE_AGE_LIMIT + 10, flags));
    expect(ensureTerminal(o.ctx)).toBeUndefined();
    expect(o.scenes).toHaveLength(0);
  }
});
test("while a test window is open the reinstall waits, so the window does not vanish; the first turn after it closes installs", () => {
  const log = longLog(SCENE_AGE_LIMIT + 500);
  const open = fakeOutput(log);
  expect(ensureTerminal(open.ctx, { liveWindow: true })).toBe(
    readJsonText(readJsonRecord(log[0].payload).sceneId),
  );
  expect(open.scenes).toHaveLength(0);
  const closed = fakeOutput(log);
  ensureTerminal(closed.ctx, { liveWindow: false });
  expect(closed.scenes).toHaveLength(1);
});
test("outside a turn the reload hook installs a drifted page through the server, with a scene ID above every ID in the history; a fresh page or a chat without one is left alone", () => {
  const calls: any[] = [];
  const server = {
    setScene: (sid: string, s: any) => void calls.push(["setScene", sid, s]),
    custom: (sid: string, scene: string, name: string) =>
      void calls.push(["custom", sid, scene, name]),
  };
  const log = longLog(SCENE_AGE_LIMIT);
  const newest = Math.max(
    ...log.map(
      (e) =>
        idTimestampMs(String(readJsonRecord(e.payload).sceneId ?? "")) ?? 0,
    ),
  );
  const id = reinstallOnLoad(server, "chat-1", log)!;
  expect(calls[0]).toMatchObject([
    "setScene",
    "chat-1",
    { sceneId: id, html: terminalHtml },
  ]);
  expect(
    calls.filter((c) => c[0] === "custom" && c[3] === "q.bootstrap").length,
  ).toBeGreaterThan(0);
  expect(idTimestampMs(id)!).toBeGreaterThanOrEqual(newest);
  calls.length = 0;
  expect(reinstallOnLoad(server, "chat-1", longLog(10))).toBeDefined();
  expect(calls).toEqual([]);
  expect(
    reinstallOnLoad(server, "chat-1", longLog(10).slice(1)),
  ).toBeUndefined();
  expect(calls).toEqual([]);
  // A reload while the server still holds the chat can find a live test window: the reinstall waits, as it does in a turn.
  expect(reinstallOnLoad(server, "chat-1", log, { liveWindow: true })).toBe(
    readJsonText(readJsonRecord(log[0].payload).sceneId),
  );
  expect(calls).toEqual([]);
  // A history whose IDs are later than the clock still gets a scene ID above them.
  const ahead = newSceneId(Date.now() + 60_000);
  const out = terminalOutput(server, "chat-1", [
    {
      sessionId: "chat-1",
      sequence: 1,
      payload: { type: "setScene", sceneId: ahead, html: "x" },
    },
  ]);
  expect(idTimestampMs(out.newSceneId())!).toBeGreaterThan(
    idTimestampMs(ahead)!,
  );
});
// Guard (source text only, proves no behaviour): the wiring of the hooks tested above.
test("Q's server reinstalls on reload through the same hook, and each turn tells it whether a test window is open", async () => {
  const server = await Bun.file(
    new URL("../src/server.ts", import.meta.url),
  ).text();
  const harness = await Bun.file(
    new URL("../src/harness.ts", import.meta.url),
  ).text();
  expect(server).toMatch(
    /\bonSessionLoaded:\s*\(\s*sessionId\s*,\s*history\s*\)\s*=>\s*void\s+reinstallOnLoad\(\s*agent\s*,\s*sessionId\s*,\s*history\s*,\s*\{\s*liveWindow:\s*forkSessions\.liveView\(sessionId\)\s*!==\s*undefined\s*,?\s*\}\s*,?\s*\)/,
  );
  expect(harness).toMatch(
    /\bensureTerminal\(\s*ctx\s*,\s*\{\s*liveWindow:\s*deps\.forkSessions\?\.liveView\(ctx\.sessionId\)\s*!==\s*undefined\s*,?\s*\}\s*,?\s*\)/,
  );
});
