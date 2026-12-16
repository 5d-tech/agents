// Exercises the Codex CLI bridge over real HTTP with a fixture executable.
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  type AgentEvent,
  type RequestEvent,
} from "@portal-protocol/core/v1";

const threadId = "4570bca6-6c2d-4d18-9ce0-d90de6bd9525";
const agentPath = fileURLToPath(new URL("./agent.ts", import.meta.url));

/** Runs the example entrypoint on a free port until the callback finishes. */
async function withProxy<T>(
  binDir: string,
  run: (client: AgentClient) => Promise<T>,
): Promise<T> {
  const proc = Bun.spawn(
    [process.execPath, agentPath, "--port", "0", "--approvals"],
    {
      env: {
        ...process.env,
        PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
      },
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const output = proc.stdout.getReader();
  try {
    const decoder = new TextDecoder();
    let line = "";
    while (!line.includes("\n")) {
      const chunk = await output.read();
      if (chunk.done) throw new Error("The Codex proxy exited during startup");
      line += decoder.decode(chunk.value, { stream: true });
    }
    const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (url === undefined) throw new Error(line);
    return await run(new AgentClient({ baseUrl: `${url}/agentrpc.v1` }));
  } finally {
    output.releaseLock();
    proc.kill();
    await proc.exited;
  }
}

/** Identifies the event with the correlation ID needed for a Portal response. */
function isRequest(
  event: AgentEvent,
): event is AgentEvent & { payload: RequestEvent } {
  return event.payload.type === "request";
}

test("App Server streams, steers, approves, interrupts and resumes through Portal", async () => {
  const binDir = await mkdtemp(join(tmpdir(), "portal-codex-"));
  try {
    await writeFile(
      join(binDir, "codex"),
      `#!/usr/bin/env bun
import { createInterface } from "node:readline";
if (process.argv.slice(2).join(" ") !== "app-server --listen stdio://") process.exit(2);
const threadId = "${threadId}";
const send = (value) => console.log(JSON.stringify(value));
const result = (id, value = {}) => send({ id, result: value });
let next = 0;
let id;
let opened;
let ready = false;
const event = (method, params = {}) => send({ method, params: { threadId, turnId: id, ...params } });
const finish = (status) => event("turn/completed", { turn: { id, status } });
const tool = { id: "tool", type: "commandExecution", command: "pwd" };
const reply = { id: "reply", type: "agentMessage" };
const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  const frame = JSON.parse(line);
  const p = frame.params ?? {};
  switch (frame.method) {
    case "initialize":
      result(frame.id);
      break;
    case "initialized":
      ready = true;
      break;
    case "thread/start":
    case "thread/resume":
      if (!ready || p.sandbox !== "read-only" || p.approvalPolicy !== "on-request") process.exit(3);
      if (frame.method === "thread/resume" && p.threadId !== threadId) process.exit(4);
      opened = frame.method;
      result(frame.id, { thread: { id: threadId } });
      break;
    case "turn/start": {
      if (p.threadId !== threadId || !Array.isArray(p.input[0].text_elements)) process.exit(5);
      id = "turn-" + ++next;
      const text = p.input[0].text;
      const turn = { id, status: "inProgress" };
      event("turn/started", { turn });
      result(frame.id, { turn });
      if (text === "interrupt") {
        event("item/agentMessage/delta", { itemId: reply.id, delta: "interrupt me" });
      } else if (text === "--help") {
        if (opened !== "thread/resume") process.exit(6);
        event("item/completed", { item: { ...reply, text: "resumed: --help" } });
        finish("completed");
      } else {
        if (text !== "begin" || opened !== "thread/start") process.exit(7);
        event("item/agentMessage/delta", { itemId: "abandoned", delta: "draft" });
        event("thread/tokenUsage/updated", { tokenUsage: {
          total: { inputTokens: 20, outputTokens: 8 },
          last: { inputTokens: 5, outputTokens: 2 },
        } });
      }
      break;
    }
    case "turn/steer":
      if (p.threadId !== threadId || p.expectedTurnId !== id || p.input[0].text !== "use pwd") process.exit(8);
      result(frame.id);
      event("item/started", { item: { ...tool, status: "inProgress" } });
      send({
        id: "approval",
        method: "item/commandExecution/requestApproval",
        params: { threadId, turnId: id, itemId: tool.id, command: tool.command },
      });
      break;
    case "turn/interrupt":
      if (p.threadId !== threadId || p.turnId !== id) process.exit(9);
      result(frame.id);
      finish("interrupted");
      break;
    default:
      if (frame.id !== "approval" || frame.result?.decision !== "accept") process.exit(10);
      event("item/completed", { item: { ...tool, status: "completed", exitCode: 0, aggregatedOutput: "/workspace" } });
      event("item/agentMessage/delta", { itemId: reply.id, delta: "answer draft" });
      event("item/completed", { item: { ...reply, text: "canonical answer" } });
      event("thread/tokenUsage/updated", { tokenUsage: {
        total: { inputTokens: 23, outputTokens: 9 },
        last: { inputTokens: 3, outputTokens: 1 },
      } });
      finish("completed");
  }
});
`,
      { mode: 0o700 },
    );
    const saved = await withProxy(binDir, async (client) => {
      expect((await client.card()).protocol).toBe("agentrpc.v1");
      const session = await client.createSession();
      try {
        const stream = session.prompt("begin");
        let sawDelta = false;
        let sawApproval = false;
        for (;;) {
          const next = await stream.next();
          if (next.done) {
            expect(sawDelta).toBe(true);
            expect(sawApproval).toBe(true);
            expect(next.value.text).toBe("canonical answer");
            expect(next.value.turnEnd.usage).toEqual({
              inputTokens: 8,
              outputTokens: 3,
            });
            break;
          }
          const event = next.value;
          if (event.payload.type === "textDelta" && !sawDelta) {
            expect(event.payload.text).toBe("draft");
            sawDelta = true;
            await session.steer(event.payload.turnId, "use pwd");
          }
          if (isRequest(event)) {
            expect(event.payload.kind).toBe("codex.approval");
            sawApproval = true;
            await session.respond(event, { decision: "accept" });
          }
        }
        expect(session.log.map(({ payload }) => payload)).toContainEqual(
          expect.objectContaining({
            type: "toolCall",
            status: "completed",
            output: expect.objectContaining({
              text: "/workspace",
              exitCode: 0,
            }),
          }),
        );
        const interrupt = session.prompt("interrupt");
        for (;;) {
          const next = await interrupt.next();
          if (next.done) {
            expect(next.value.turnEnd.stopReason).toBe("cancelled");
            break;
          }
          if (next.value.payload.type === "textDelta")
            await session.cancel(next.value.payload.turnId);
        }
        return { id: session.id, log: [...session.log] };
      } finally {
        session.dispose();
      }
    });
    await withProxy(binDir, async (client) => {
      const session = await client.resumeSession(saved.id, saved.log);
      try {
        const result = await session.promptAndWait("--help");
        expect(result.text).toBe("resumed: --help");
        expect(result.turnEnd.stopReason).toBe("endTurn");
      } finally {
        session.dispose();
      }
    });
  } finally {
    await rm(binDir, { recursive: true, force: true });
  }
});
