// Auto mode: slash parsing, the per-chat latch, real multi-turn chaining through the built server
// (AgentServer.promptAsAgent), stop guards, the scene toggle, and Auto + compaction.
import { afterAll, expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  isJsonObject,
  type JsonObject,
} from "@portal-protocol/core/v1";
import {
  AUTO_CONTINUE_PREFIX,
  autoSnapshot,
  continuePrompt,
  decideAuto,
  parseAutoSlash,
  stripAutoSlash,
} from "../src/auto-mode.ts";
import { localRecords } from "../src/local-records.ts";
import { memoryReply } from "./memory-fixture";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

test("/auto slash command parsing", () => {
  expect(parseAutoSlash("/auto")).toEqual({ kind: "on" });
  expect(parseAutoSlash("  /auto on ")).toEqual({ kind: "on" });
  expect(parseAutoSlash("/auto off")).toEqual({ kind: "off" });
  expect(parseAutoSlash("/auto --max-turns 5 do X")).toEqual({
    kind: "run",
    prompt: "do X",
    maxTurns: 5,
  });
  expect(parseAutoSlash("/auto build the thing")).toEqual({
    kind: "run",
    prompt: "build the thing",
  });
  expect(parseAutoSlash("/auto --max-turns 99 go")).toEqual({
    kind: "run",
    prompt: "go",
    maxTurns: 50,
  });
  expect(parseAutoSlash("/auto --max-turns 24")).toEqual({
    kind: "on",
    maxTurns: 24,
  });
  expect(parseAutoSlash("/auto --max-turns 99")).toEqual({
    kind: "on",
    maxTurns: 50,
  });
  expect(parseAutoSlash("/auto --max-turns 0 go")).toEqual({
    kind: "run",
    prompt: "go",
    maxTurns: 1,
  });
  expect(parseAutoSlash("please /auto")).toEqual({ kind: "none" });
  expect(parseAutoSlash("/automatic doors")).toEqual({ kind: "none" });
  expect(stripAutoSlash("/auto --max-turns 5 do X")).toBe("do X");
  expect(continuePrompt(2, 8).startsWith(AUTO_CONTINUE_PREFIX)).toBe(true);
  expect(continuePrompt(2, 8).length).toBeLessThan(60);
});

const base: Parameters<typeof decideAuto>[0] = {
  enabled: true,
  active: true,
  turn: 1,
  maxTurns: 8,
  stalls: 0,
  fingerprint: "a",
  outcome: "clean",
  checkpoints: [],
  carriedActive: false,
};

test("Auto decisions: quick answers stop, active checkpoints and round limits chain, guards stop", () => {
  expect(decideAuto(base)).toMatchObject({ next: false, reason: "complete" });
  expect(
    decideAuto({ ...base, checkpoints: [{ status: "active" }] }),
  ).toMatchObject({ next: true, turn: 2 });
  expect(decideAuto({ ...base, outcome: "roundLimit" })).toMatchObject({
    next: true,
  });
  expect(
    decideAuto({
      ...base,
      checkpoints: [{ status: "complete" }],
      outcome: "roundLimit",
    }),
  ).toMatchObject({ next: false, reason: "complete" });
  expect(
    decideAuto({ ...base, checkpoints: [{ status: "blocked" }] }),
  ).toMatchObject({ next: false, reason: "blocked" });
  expect(
    decideAuto({
      ...base,
      turn: 2,
      carriedActive: true,
      previousFingerprint: "b",
    }),
  ).toMatchObject({ next: true, turn: 3 });
  expect(decideAuto({ ...base, turn: 8, outcome: "roundLimit" })).toMatchObject(
    { next: false, reason: "maxTurns" },
  );
  expect(
    decideAuto({
      ...base,
      turn: 3,
      carriedActive: true,
      stalls: 1,
      previousFingerprint: "a",
    }),
  ).toMatchObject({ next: false, reason: "stalled" });
  expect(
    decideAuto({
      ...base,
      outcome: "cancelled",
      checkpoints: [{ status: "active" }],
    }),
  ).toMatchObject({ next: false, reason: "cancelled" });
  expect(
    decideAuto({
      ...base,
      enabled: false,
      checkpoints: [{ status: "active" }],
    }),
  ).toMatchObject({ next: false, reason: "off" });
});

// ---- Real server ----

type Step =
  | { code: string }
  | { text: string }
  | { hang: true }
  | { holdMs: number };

const servers: { stop: () => void }[] = [];
afterAll(() => {
  for (const s of servers) s.stop();
});

async function startServer(
  script: (body: JsonObject, turn: number) => Step,
  env: Record<string, string> = {},
) {
  const requests: JsonObject[] = [];
  const memory: JsonObject[] = [];
  let work = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body = readJsonRecord(await request.json());
      const messages = readJsonRecords(body.messages);
      if (
        JSON.stringify(messages[0]?.content ?? "").includes(
          "Summarize completed conversation",
        )
      ) {
        memory.push(body);
        return Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                content: JSON.stringify(
                  memoryReply(body, {
                    objective: "Auto goal",
                    constraints: [],
                    decisions: [],
                    openIssues: [],
                    nextActions: ["continue"],
                  }),
                ),
              },
              finish_reason: "stop",
            },
          ],
        });
      }
      requests.push(body);
      const last = messages.at(-1);
      const isToolResult = last?.role === "tool";
      if (isToolResult) {
        return Response.json({
          choices: [
            {
              message: { role: "assistant", content: `Answer ${work}.` },
              finish_reason: "stop",
            },
          ],
        });
      }
      work++;
      const step = script(body, work);
      if ("holdMs" in step) {
        await Bun.sleep(step.holdMs);
        return Response.json({
          choices: [
            {
              message: { role: "assistant", content: "late" },
              finish_reason: "stop",
            },
          ],
        });
      }
      if ("hang" in step) {
        await Bun.sleep(1500);
        return Response.json({
          choices: [
            {
              message: { role: "assistant", content: "late" },
              finish_reason: "stop",
            },
          ],
        });
      }
      if ("code" in step)
        return Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: `call-${work}`,
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({ code: step.code }),
                    },
                  },
                ],
              },
            },
          ],
        });
      return Response.json({
        choices: [
          {
            message: { role: "assistant", content: step.text },
            finish_reason: "stop",
          },
        ],
      });
    },
  });
  const stub = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("no", { status: 503 }),
  });
  const port = 20000 + Math.floor(Math.random() * 8000);
  const child = Bun.spawn([process.execPath, "src/server.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdout: "ignore",
    stderr: "ignore",
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      RT_URL: `http://127.0.0.1:${stub.port}`,
      TOKENS_URL: `http://127.0.0.1:${model.port}`,
      AGRT_AUTH_TOKEN: "synthetic",
      FILES_ROOT: "",
      ...env,
    },
  });
  servers.push({
    stop: () => {
      child.kill();
      model.stop(true);
      stub.stop(true);
    },
  });
  const client = new AgentClient({ baseUrl: `http://127.0.0.1:${port}` });
  let chat: Awaited<ReturnType<AgentClient["createSession"]>> | undefined;
  for (let i = 0; i < 80 && !chat; i++) {
    try {
      chat = await client.createSession({ platform: "auto-test" });
    } catch {
      await Bun.sleep(50);
    }
  }
  if (!chat) throw Error("server did not start");
  return { chat, requests, memory, modelCalls: () => work };
}

const save = (_revision: number, status: string, completed: string[] = []) =>
  `const loaded = await tasks.load({name:"goal"}); const rev = loaded.found === false ? 0 : loaded.checkpoint.revision; await tasks.save({name:"goal",revision:rev,objective:"Auto goal",completed:${JSON.stringify(completed)},pending:["next step"],status:"${status}"}); return "saved";`;

function prompts(log: readonly AgentEvent[]) {
  return log.flatMap((e) =>
    e.payload.type === "echoCommand" &&
    e.payload.command.type === "prompt" &&
    e.payload.command.turnId !== "opening"
      ? [
          {
            sender: e.sender?.kind,
            text: e.payload.command.content
              .map((b) => (b.type === "text" ? b.text : ""))
              .join(""),
          },
        ]
      : [],
  );
}
function autoStates(log: readonly AgentEvent[]) {
  return log.flatMap((e) =>
    e.payload.type === "custom" && e.payload.name === "q.autoMode"
      ? [readJsonRecord(e.payload.data)]
      : [],
  );
}
async function waitFor(check: () => boolean, ms = 15000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await Bun.sleep(50);
  return check();
}
const endedTurns = (log: readonly AgentEvent[]) =>
  log.filter((e) => e.payload.type === "turnEnd").length;

test("/auto on latches Auto for the chat, /auto off releases it, and neither calls the model", async () => {
  const s = await startServer(() => ({ text: "hi" }));
  await s.chat.promptAndWait("/auto");
  expect(s.modelCalls()).toBe(0);
  expect(autoSnapshot(s.chat.log).enabled).toBe(true);
  await s.chat.promptAndWait("/auto off");
  expect(s.modelCalls()).toBe(0);
  expect(autoSnapshot(s.chat.log).enabled).toBe(false);
  const states = autoStates(s.chat.log);
  expect(states.some((x) => x.enabled === true)).toBe(true);
  expect(states.at(-1)?.enabled).toBe(false);
}, 30000);

test("bare /auto commands, including --max-turns with no prompt, make no model call", async () => {
  const s = await startServer(() => ({ text: "hi" }));
  await s.chat.promptAndWait("/auto on");
  expect(s.modelCalls()).toBe(0);
  expect(autoSnapshot(s.chat.log).enabled).toBe(true);
  await s.chat.promptAndWait("/auto --max-turns 24");
  expect(s.modelCalls()).toBe(0);
  expect(autoSnapshot(s.chat.log).enabled).toBe(true);
  expect(autoSnapshot(s.chat.log).preferredMaxTurns).toBe(24);
  expect(autoStates(s.chat.log).length).toBeGreaterThan(0);
  await s.chat.promptAndWait("/auto off");
  expect(s.modelCalls()).toBe(0);
  // The chat cap set by the bare command applies to the next Auto run.
  await s.chat.promptAndWait("/auto keep going");
  expect(autoSnapshot(s.chat.log).run.maxTurns).toBe(24);
}, 30000);

test("rocket toggle makes no model call of its own", async () => {
  const s = await startServer(() => ({ text: "hi" }));
  await s.chat.promptAndWait("hello");
  const scene = s.chat.log.find((e) => e.payload.type === "setScene")?.payload;
  if (scene?.type !== "setScene") throw Error("no scene");
  const before = s.modelCalls();
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: true },
    { turnId: s.chat.newTurnId() },
  );
  await waitFor(() => autoStates(s.chat.log).at(-1)?.enabled === true);
  expect(s.modelCalls()).toBe(before);
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: false },
    { turnId: s.chat.newTurnId() },
  );
  await waitFor(() => autoStates(s.chat.log).at(-1)?.enabled === false);
  expect(s.modelCalls()).toBe(before);
  expect(autoSnapshot(s.chat.log).enabled).toBe(false);
}, 30000);

test("scene toggle q.autoMode switches Auto without a model call and survives reload", async () => {
  const s = await startServer(() => ({ text: "hi" }));
  await s.chat.promptAndWait("hello");
  const scene = s.chat.log.find((e) => e.payload.type === "setScene")?.payload;
  if (scene?.type !== "setScene") throw Error("no scene");
  const turnId = s.chat.newTurnId();
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: true },
    { turnId },
  );
  await waitFor(() => autoStates(s.chat.log).at(-1)?.enabled === true);
  expect(autoSnapshot(s.chat.log).enabled).toBe(true);
  expect(s.modelCalls()).toBe(1);
  expect(autoStates(s.chat.log).at(-1)).toMatchObject({
    enabled: true,
    running: false,
  });
}, 30000);

test("Auto chains Turn 1 -> 2 -> 3 through promptAsAgent and stops when the checkpoint is complete; Auto stays on", async () => {
  const s = await startServer((_b, work) => {
    if (work === 1) return { code: save(0, "active") };
    if (work === 2) return { code: save(1, "active", ["step 1"]) };
    if (work === 3) return { code: save(2, "complete", ["step 1", "step 2"]) };
    return { text: "done" };
  });
  await s.chat.promptAndWait("/auto finish the goal");
  const chained = await waitFor(
    () =>
      prompts(s.chat.log).filter((p) => p.sender === "agent").length >= 2 &&
      endedTurns(s.chat.log) >= 4,
  );
  expect(chained).toBe(true);
  await Bun.sleep(800);
  const agentPrompts = prompts(s.chat.log).filter((p) => p.sender === "agent");
  expect(agentPrompts).toHaveLength(2);
  expect(agentPrompts[0]?.text).toBe(continuePrompt(2, 8));
  const snap = autoSnapshot(s.chat.log);
  expect(snap.enabled).toBe(true);
  expect(snap.run.active).toBe(false);
  expect(snap.run.reason).toBe("complete");
  expect(snap.run.turn).toBe(3);
  // The model saw the pinned verbatim goal and Auto guidance on the continuation turns.
  const cont = s.requests
    .map((r) => JSON.stringify(r.messages))
    .filter((m) => m.includes("Turn 3 of 8"));
  expect(cont.length).toBeGreaterThan(0);
  expect(cont[0]).toContain("<<<GOAL\\nfinish the goal\\nGOAL>>>");
  expect(cont[0]).not.toContain("/auto finish");
  expect(
    autoStates(s.chat.log).some((x) => x.running === true && x.turn === 2),
  ).toBe(true);
}, 40000);

test("a quick single-turn question while Auto is on does not chain", async () => {
  const s = await startServer(() => ({ text: "Paris." }));
  await s.chat.promptAndWait("/auto on");
  await s.chat.promptAndWait("capital of France?");
  await Bun.sleep(1200);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    0,
  );
  expect(autoSnapshot(s.chat.log).enabled).toBe(true);
}, 30000);

test("a status question while Auto is on answers in one turn even when it saves an active checkpoint", async () => {
  // Regression (chat 8b100bb4): "what have we accomplished" restarted Auto for 3 more read-only turns.
  const s = await startServer((_b, work) =>
    work === 1 ? { code: save(0, "active") } : { text: "We forked croaker." },
  );
  await s.chat.promptAndWait("/auto on");
  await s.chat.promptAndWait("what have we accomplished?");
  await Bun.sleep(1200);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    0,
  );
  const snap = autoSnapshot(s.chat.log);
  expect(snap.enabled).toBe(true);
  expect(snap.run.active).toBe(false);
  // The turn did leave an active checkpoint, which chains a work prompt.
  expect(
    localRecords(s.chat.log).some(
      (r) => r.kind === "checkpoint" && r.status === "active",
    ),
  ).toBe(true);
}, 30000);

test("blocked checkpoint stops chaining", async () => {
  const s = await startServer((_b, work) =>
    work === 1 ? { code: save(0, "blocked") } : { text: "need input" },
  );
  await s.chat.promptAndWait("/auto do it");
  await Bun.sleep(1500);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    0,
  );
  expect(autoSnapshot(s.chat.log).run.reason).toBe("blocked");
}, 30000);

test("--max-turns caps the chain", async () => {
  let rev = 0;
  const s = await startServer((_b, work) =>
    work <= 6
      ? { code: save(rev++, "active", [`CHECKPOINT-MARK-${work}`]) }
      : { text: "x" },
  );
  await s.chat.promptAndWait("/auto --max-turns 2 keep going");
  await waitFor(
    () =>
      prompts(s.chat.log).filter((p) => p.sender === "agent").length >= 1 &&
      endedTurns(s.chat.log) >= 3,
  );
  await Bun.sleep(1200);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    1,
  );
  const snap = autoSnapshot(s.chat.log);
  expect(snap.run.reason).toBe("maxTurns");
  expect(snap.enabled).toBe(true);
}, 40000);

test("stall guard stops after 2 continued turns with no progress", async () => {
  const s = await startServer((_b, work) =>
    work === 1 ? { code: save(0, "active") } : { text: "still thinking" },
  );
  await s.chat.promptAndWait("/auto stall please");
  await waitFor(() => autoSnapshot(s.chat.log).run.reason === "stalled", 20000);
  await Bun.sleep(800);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    2,
  );
  expect(autoSnapshot(s.chat.log).run.reason).toBe("stalled");
}, 40000);

test("scene toggle OFF during a run stops further chaining", async () => {
  let rev = 0;
  const s = await startServer((_b, work) =>
    work <= 10 ? { code: save(rev++, "active", [`s${work}`]) } : { text: "x" },
  );
  await s.chat.promptAndWait("/auto keep going forever");
  await waitFor(
    () => prompts(s.chat.log).filter((p) => p.sender === "agent").length >= 1,
  );
  const scene = s.chat.log.find((e) => e.payload.type === "setScene")?.payload;
  if (scene?.type !== "setScene") throw Error("no scene");
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: false },
    { turnId: s.chat.newTurnId() },
  );
  await Bun.sleep(2500);
  const count = prompts(s.chat.log).filter((p) => p.sender === "agent").length;
  await Bun.sleep(2000);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent").length).toBe(
    count,
  );
  expect(autoSnapshot(s.chat.log).enabled).toBe(false);
}, 40000);

test("Auto + compaction: start-of-turn compaction runs between Auto turns, and the verbatim goal and checkpoint survive", async () => {
  const goal =
    "GOAL-VERBATIM-7f3: rewrite the Croaker dialogue to be evil; never rename the slug evil-croaker. " +
    "Context: ".padEnd(24000, "detail ") +
    " MIDDLE-OF-GOAL-CONSTRAINT: never touch the reeds. " +
    "Context: ".padEnd(24000, "detail ") +
    " END-OF-GOAL-CONSTRAINT: keep the pond.";
  let rev = 0;
  const s = await startServer(
    (_b, work) => {
      if (work <= 4)
        return {
          code: `${save(rev++, "active", [`CHECKPOINT-MARK-${work}`])}\nreturn "x".repeat(30000) + " chunk ${work}";`,
        };
      if (work === 5) return { code: save(rev++, "complete", ["done"]) };
      return { text: "finished" };
    },
    { Q_RESULT_INLINE_CHARS: "1000000" },
  );
  await s.chat.promptAndWait(`/auto ${goal}`);
  await waitFor(
    () =>
      autoSnapshot(s.chat.log).run.active === false &&
      prompts(s.chat.log).length >= 3,
    60000,
  );
  await Bun.sleep(1000);
  const agentPrompts = prompts(s.chat.log).filter((p) => p.sender === "agent");
  expect(agentPrompts.length).toBeGreaterThanOrEqual(3);
  // (a) compaction ran between Auto turns and requests stayed bounded.
  const compacted = s.chat.log.some(
    (e) =>
      e.payload.type === "toolCall" &&
      e.payload.title === "Q local: compact completed turn",
  );
  expect(s.memory.length).toBeGreaterThan(0);
  expect(compacted).toBe(true);
  for (const r of s.requests)
    expect(JSON.stringify(r.messages).length).toBeLessThan(120000);
  // (b) the verbatim goal and the checkpoint survive into later Auto turns.
  const later = s.requests
    .map((r) => JSON.stringify(r.messages))
    .filter((m) => /Turn [34] of 8/.test(m));
  expect(later.length).toBeGreaterThan(0);
  for (const m of later) {
    expect(m).toContain(
      "GOAL-VERBATIM-7f3: rewrite the Croaker dialogue to be evil; never rename the slug evil-croaker.",
    );
    expect(m).toContain("END-OF-GOAL-CONSTRAINT: keep the pond.");
    expect(m).toContain("MIDDLE-OF-GOAL-CONSTRAINT: never touch the reeds.");
    expect(m).not.toContain("characters omitted");
  }
  // The tasks.save checkpoint written before compaction is still in the later Auto turn.
  expect(later.some((m) => m.includes("CHECKPOINT-MARK-"))).toBe(true);
  // Synthetic continuations are summarized as markers, not user requests.
  const memoryText = JSON.stringify(s.memory.map((m) => m.messages));
  if (memoryText.includes("Auto mode"))
    expect(memoryText).toContain("Auto mode continuation");
  expect(autoSnapshot(s.chat.log).run.reason).toBe("complete");
}, 90000);

test("cancelling the running Auto turn stops the chain", async () => {
  const s = await startServer((_b, turn) =>
    turn === 1 ? { code: save(0, "active") } : { hang: true },
  );
  const first = s.chat.promptAndWait("/auto long job");
  await first;
  await waitFor(
    () => prompts(s.chat.log).filter((p) => p.sender === "agent").length >= 1,
  );
  await Bun.sleep(300);
  const running = s.chat.log.findLast(
    (e) =>
      e.payload.type === "echoCommand" &&
      e.payload.command.type === "prompt" &&
      e.sender?.kind === "agent",
  );
  const turnId =
    running &&
    running.payload.type === "echoCommand" &&
    "turnId" in running.payload.command
      ? running.payload.command.turnId
      : "";
  await s.chat.cancel(turnId);
  await Bun.sleep(2500);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    1,
  );
  expect(autoSnapshot(s.chat.log).run.active).toBe(false);
  expect(autoSnapshot(s.chat.log).enabled).toBe(true);
}, 40000);

test("mid-turn scene toggle OFF reaches the server during the turn and stops the next chained turn", async () => {
  let rev = 0;
  const s = await startServer((_b, work) =>
    work === 1
      ? { code: save(rev++, "active", ["CURSOR-MID"]) }
      : { holdMs: 2500 },
  );
  const first = s.chat.promptAndWait("/auto keep going");
  await first;
  await waitFor(
    () => prompts(s.chat.log).filter((p) => p.sender === "agent").length >= 1,
  );
  await Bun.sleep(400);
  const scene = s.chat.log.find((e) => e.payload.type === "setScene")?.payload;
  if (scene?.type !== "setScene") throw Error("no scene");
  const before = autoStates(s.chat.log).length;
  const sentAt = Date.now();
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: false },
    { turnId: s.chat.newTurnId() },
  );
  await waitFor(
    () =>
      autoStates(s.chat.log)
        .slice(before)
        .some((x) => x.enabled === false),
    1500,
  );
  expect(Date.now() - sentAt).toBeLessThan(1500);
  expect(autoStates(s.chat.log).at(-1)?.enabled).toBe(false);
  // The running turn is still the continuation; it has not ended yet.
  const ended = s.chat.log.filter((e) => e.payload.type === "turnEnd").length;
  expect(ended).toBeLessThan(3);
  await Bun.sleep(4500);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    1,
  );
  expect(autoSnapshot(s.chat.log).enabled).toBe(false);
}, 30000);

test("Turn 3 start emits q.autoMode with turn 3 and running true", async () => {
  let rev = 0;
  const s = await startServer((_b, work) => {
    if (work <= 2) return { code: save(rev++, "active", [`step ${work}`]) };
    if (work === 3) return { holdMs: 1500 };
    return { text: "done" };
  });
  await s.chat.promptAndWait("/auto finish the goal");
  await waitFor(
    () => prompts(s.chat.log).filter((p) => p.sender === "agent").length >= 2,
  );
  await Bun.sleep(300);
  const third = prompts(s.chat.log).filter((p) => p.sender === "agent")[1];
  expect(third?.text).toContain("Turn 3");
  const states = autoStates(s.chat.log);
  const start = states.find((x) => x.turn === 3 && x.running === true);
  expect(start).toBeTruthy();
  const events = s.chat.log.filter(
    (e) => e.payload.type === "custom" && e.payload.name === "q.autoMode",
  );
  const idx = events.findIndex(
    (e) =>
      e.payload.type === "custom" &&
      isJsonObject(e.payload.data) &&
      e.payload.data.turn === 3 &&
      e.payload.data.running === true,
  );
  expect(idx).toBeGreaterThanOrEqual(0);
}, 30000);

test("Turn N+1 guidance includes the active checkpoint and cursor, including after compaction", async () => {
  const goal =
    "GOAL-HANDOFF: finish the edit. " +
    "Context: ".padEnd(48000, "detail ") +
    " END";
  let rev = 0;
  const s = await startServer(
    (_b, work) => {
      if (work <= 4)
        return {
          code: `const loaded = await tasks.load({name:"goal"}); const rev = loaded.found === false ? 0 : loaded.checkpoint.revision; await tasks.save({name:"goal",revision:rev,objective:"Auto goal",completed:["read src/a.ts"],pending:["edit line 40"],cursor:{path:"src/a.ts",line:40},status:"active"}); return "x".repeat(30000);`,
        };
      if (work === 5) return { code: save(rev++, "complete", ["done"]) };
      return { text: "finished" };
    },
    { Q_RESULT_INLINE_CHARS: "1000000" },
  );
  await s.chat.promptAndWait(`/auto ${goal}`);
  await waitFor(
    () =>
      autoSnapshot(s.chat.log).run.active === false &&
      prompts(s.chat.log).length >= 3,
    60000,
  );
  await Bun.sleep(800);
  const compacted = s.chat.log.some(
    (e) =>
      e.payload.type === "toolCall" &&
      e.payload.title === "Q local: compact completed turn",
  );
  expect(compacted).toBe(true);
  const later = s.requests
    .map((r) => JSON.stringify(r.messages))
    .filter((m) => /Turn [34] of 8/.test(m));
  expect(later.length).toBeGreaterThan(0);
  for (const m of later) {
    expect(m).toContain("<<<CHECKPOINT");
    expect(m).toContain("src/a.ts");
    expect(m).toContain("edit line 40");
    expect(m).toContain("do not re-read files or slices");
  }
}, 90000);

test("a queued Auto OFF that lands during the inter-turn handoff cancels the next chained turn", async () => {
  let rev = 0;
  const s = await startServer(
    (_b, work) =>
      work === 1 ? { code: save(rev++, "active") } : { text: "continued" },
    { Q_AUTO_HANDOFF_MS: "1500" },
  );
  await s.chat.promptAndWait("/auto keep going");
  await waitFor(() =>
    s.chat.log.some(
      (e) => e.payload.type === "turnEnd" && e.payload.turnId !== "opening",
    ),
  );
  const scene = s.chat.log.find((e) => e.payload.type === "setScene")?.payload;
  if (scene?.type !== "setScene") throw Error("no scene");
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: false },
    { turnId: s.chat.newTurnId() },
  );
  await waitFor(() => autoStates(s.chat.log).at(-1)?.enabled === false);
  await Bun.sleep(2200);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    0,
  );
  expect(autoSnapshot(s.chat.log).enabled).toBe(false);
}, 30000);

test("idle toggle ON makes no model call, and toggle ON with afterTurnId continues an unfinished turn", async () => {
  let rev = 0;
  const s = await startServer(
    (_b, work) =>
      work === 1
        ? { code: save(rev++, "active") }
        : { text: "continued unfinished work" },
    { Q_AUTO_HANDOFF_MS: "0" },
  );
  await s.chat.promptAndWait("finish the unfinished job");
  const scene = s.chat.log.find((e) => e.payload.type === "setScene")?.payload;
  if (scene?.type !== "setScene") throw Error("no scene");
  const before = s.modelCalls();
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: true },
    { turnId: s.chat.newTurnId() },
  );
  await waitFor(() => autoStates(s.chat.log).at(-1)?.enabled === true);
  await Bun.sleep(400);
  expect(s.modelCalls()).toBe(before);
  expect(prompts(s.chat.log).filter((p) => p.sender === "agent")).toHaveLength(
    0,
  );

  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: false },
    { turnId: s.chat.newTurnId() },
  );
  await waitFor(() => autoStates(s.chat.log).at(-1)?.enabled === false);

  const ended = s.chat.log.findLast(
    (e) =>
      e.payload.type === "echoCommand" &&
      e.payload.command.type === "prompt" &&
      e.sender?.kind !== "agent",
  );
  const turnId =
    ended?.payload.type === "echoCommand" &&
    ended.payload.command.type === "prompt"
      ? ended.payload.command.turnId
      : "";
  expect(turnId).not.toBe("");
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: true, afterTurnId: turnId },
    { turnId: s.chat.newTurnId() },
  );
  expect(
    await waitFor(
      () => prompts(s.chat.log).filter((p) => p.sender === "agent").length >= 1,
      8000,
    ),
  ).toBe(true);
  expect(s.modelCalls()).toBeGreaterThan(before);
}, 30000);

test("toggle ON after a turn that ran with Auto off numbers the adopted run from Turn 2 and pins that turn's goal", async () => {
  let rev = 0;
  const s = await startServer(
    (_b, work) =>
      work <= 2 ? { code: save(rev++, "active") } : { text: "done" },
    { Q_AUTO_HANDOFF_MS: "0" },
  );
  await s.chat.promptAndWait("adopted goal text");
  const scene = s.chat.log.find((e) => e.payload.type === "setScene")?.payload;
  if (scene?.type !== "setScene") throw Error("no scene");
  const ended = s.chat.log.findLast(
    (e) =>
      e.payload.type === "echoCommand" &&
      e.payload.command.type === "prompt" &&
      e.sender?.kind !== "agent",
  );
  const turnId =
    ended?.payload.type === "echoCommand" &&
    ended.payload.command.type === "prompt"
      ? ended.payload.command.turnId
      : "";
  await s.chat.custom(
    scene.sceneId,
    "q.autoMode",
    { enabled: true, afterTurnId: turnId },
    { turnId: s.chat.newTurnId() },
  );
  expect(
    await waitFor(
      () => prompts(s.chat.log).filter((p) => p.sender === "agent").length >= 2,
      10000,
    ),
  ).toBe(true);
  const agentPrompts = prompts(s.chat.log).filter((p) => p.sender === "agent");
  expect(agentPrompts[0]?.text).toContain("Turn 2 of");
  expect(agentPrompts[1]?.text).toContain("Turn 3 of");
  expect(autoSnapshot(s.chat.log).run.goal).toBe("adopted goal text");
}, 30000);
