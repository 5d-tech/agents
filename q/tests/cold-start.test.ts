// Cold start of the real entrypoint (src/server.ts) over a large saved chat: the hosted `PUT .../sessions/<id>` must answer fast and
// the process must call neither the runtime nor a model before the first turn (Dec 3: two big hosted chats hung at connect).
import { expect, test } from "bun:test";
import type { AgentEvent } from "@portal-protocol/core/v1";

const COLD_START_MS = 2000;
/** ~2,400 durable events: 150 ended turns of 14 tool calls with 1 KB outputs (no private content). */
function bigLog(sessionId: string, turns = 150, calls = 14): AgentEvent[] {
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const message = {
          sessionId,
          sequence: events.length + 1,
          createdAt: new Date(1e12 + events.length * 1000).toISOString(),
        };
        if (user) Object.assign(message, { commandId: `c${events.length}` });
        const messageWithDetails = Object.assign(message, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return messageWithDetails;
      })(),
    );
  for (let i = 0; i < turns; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `t${i}`,
          content: [{ type: "text", text: `prompt ${i}` }],
        },
      },
      true,
    );
    add({ type: "turnStart", turnId: `t${i}` });
    for (let c = 0; c < calls; c++)
      add({
        type: "toolCall",
        turnId: `t${i}`,
        toolCallId: `r${i}-${c}`,
        toolName: "execute_code",
        status: "completed",
        output: { runtimeOutcome: { text: "x".repeat(1000) } },
      });
    add({ type: "messageStart", turnId: `t${i}`, messageId: `m${i}` });
    add({
      type: "messageEnd",
      turnId: `t${i}`,
      messageId: `m${i}`,
      content: [{ type: "text", text: `answer ${i}` }],
    });
    add({ type: "turnEnd", turnId: `t${i}`, stopReason: "endTurn" });
  }
  return events;
}

/** Starts src/server.ts with a counting stub for the runtime and model URLs; returns timings and the stub's request count. */
async function coldStart(events: AgentEvent[]) {
  let stubCalls = 0;
  const stub = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      stubCalls++;
      return new Response("no", { status: 503 });
    },
  });
  const port = 19000 + Math.floor(Math.random() * 800);
  const child = Bun.spawn([process.execPath, "src/server.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdout: "ignore",
    stderr: "ignore",
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      RT_URL: `http://127.0.0.1:${stub.port}`,
      TOKENS_URL: `http://127.0.0.1:${stub.port}`,
      AGRT_AUTH_TOKEN: "synthetic",
      FILES_ROOT: "",
    },
  });
  try {
    const base = `http://127.0.0.1:${port}/portal.v1`,
      t0 = performance.now();
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try {
        await fetch(`${base}/sessions/none`, {
          signal: AbortSignal.timeout(300),
        });
        up = true;
      } catch {
        await Bun.sleep(50);
      }
    } // bounded: 3 s for the process to listen
    expect(up, "server.ts listening within 3 s").toBe(true);
    const bootMs = performance.now() - t0,
      id = events[0]!.sessionId,
      p0 = performance.now();
    const put = await fetch(`${base}/sessions/${id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ events, lastSequence: events.at(-1)!.sequence }),
      signal: AbortSignal.timeout(10_000),
    });
    const putMs = performance.now() - p0;
    await put.text();
    // Quiet period: a startup model or runtime call would arrive within it.
    await Bun.sleep(300);
    return { bootMs, putMs, status: put.status, stubCalls };
  } finally {
    child.kill();
    stub.stop(true);
  }
}

test("a 2,400-event chat cold-starts fast through the real entrypoint, with no runtime or model call", async () => {
  const events = bigLog("cold-start-synthetic");
  expect(events.length).toBeGreaterThanOrEqual(2400);
  const r = await coldStart(events);
  expect(r.status).toBe(200);
  expect(r.stubCalls).toBe(0);
  expect(r.bootMs + r.putMs).toBeLessThan(COLD_START_MS);
}, 30_000);
