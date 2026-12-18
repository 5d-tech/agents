// Phase-2 gate tests: drive the ACTUAL prototype binaries (agent.ts +
// client.ts) as separate OS processes, proving the protocol end-to-end where
// it matters most — across a process boundary with a real kill-and-rehydrate
// cycle in the middle. The in-process feature matrix is already covered by
// src/v1/v1.test.ts; this file is about the standalone story.

import { afterAll, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { parseAgentCard, parseJsonObjectText } from "@portal-protocol/core/v1";

const dir = import.meta.dir;
const bunBin = process.execPath;

interface RunningAgent {
  proc: ReturnType<typeof Bun.spawn>;
  url: string;
}

/** Spawns agent.ts on a random port and waits for its listening line. */
async function startAgent(extraArgs: string[] = []): Promise<RunningAgent> {
  const proc = Bun.spawn(
    [bunBin, join(dir, "agent.ts"), "--port", "0", ...extraArgs],
    { stdout: "pipe", stderr: "inherit" },
  );
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error("agent exited before listening");
    buffer += decoder.decode(value);
    const match = /listening on (http:\/\/localhost:\d+)/.exec(buffer);
    if (match?.[1] !== undefined) {
      reader.releaseLock();
      return { proc, url: match[1] };
    }
  }
}

/** Runs client.ts to completion. `out` concatenates stdout + stderr for
 * contains-assertions; `stdout` stays separate so output that must be PARSED
 * (the card JSON) can't be corrupted by stderr noise. */
async function runClient(
  args: string[],
  stdin?: Blob,
): Promise<{ out: string; stdout: string; code: number }> {
  const proc = Bun.spawn([bunBin, join(dir, "client.ts"), ...args], {
    stdin,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { out: stdout + err, stdout, code };
}

// Cleanup is afterAll's job alone — tests don't kill agents themselves
// (except the rehydrate test, where killing IS the scenario), so there's
// exactly one owner of each process's lifecycle.
const spawned: RunningAgent[] = [];
afterAll(() => {
  for (const agent of spawned) agent.proc.kill();
});

describe("prototype (cross-process)", () => {
  test("card command fetches the agent card", async () => {
    const agent = await startAgent();
    spawned.push(agent);
    const { stdout, code } = await runClient([agent.url, "card"]);
    expect(code).toBe(0);
    const card = parseAgentCard(parseJsonObjectText(stdout) ?? null);
    expect(card?.protocol).toBe("portal.v1");
    expect(card?.endpoint.sessions.hydration).toBe("events");
  }, 20000);

  test("kill-and-rehydrate: conversation survives an agent restart", async () => {
    const sessionFile = join(dir, `.session-${crypto.randomUUID()}.json`);
    try {
      const first = await startAgent();
      spawned.push(first);

      const one = await runClient([
        first.url,
        "chat",
        "echo hello",
        "--session",
        sessionFile,
      ]);
      expect(one.code).toBe(0);
      expect(one.out).toContain("hello");
      expect(one.out).toContain("created session");

      const two = await runClient([
        first.url,
        "chat",
        "count",
        "--session",
        sessionFile,
      ]);
      expect(two.code).toBe(0);
      expect(two.out).toContain("resumed session");
      expect(two.out).toContain("seen 2 prompts");

      // Kill the agent. A fresh process has NO memory of the session — the
      // only copy of the conversation is the client's session file.
      first.proc.kill();
      await first.proc.exited;
      const second = await startAgent();
      spawned.push(second);

      const three = await runClient([
        second.url,
        "chat",
        "count",
        "--session",
        sessionFile,
      ]);
      expect(three.code).toBe(0);
      expect(three.out).toContain("resumed session");
      expect(three.out).toContain("seen 3 prompts");
    } finally {
      await rm(sessionFile, { force: true });
    }
  }, 30000);

  test("chat rejects a malformed persisted session", async () => {
    const sessionFile = join(dir, `.session-${crypto.randomUUID()}.json`);
    try {
      await Bun.write(
        sessionFile,
        JSON.stringify({ sessionId: 42, events: [] }),
      );
      const { out, code } = await runClient([
        "http://localhost:1",
        "chat",
        "echo unreachable",
        "--session",
        sessionFile,
      ]);
      expect(code).not.toBe(0);
      expect(out).toContain("Invalid Portal session file");
    } finally {
      await rm(sessionFile, { force: true });
    }
  });

  test("elicitation round-trips through the CLI auto-answer", async () => {
    const agent = await startAgent();
    spawned.push(agent);
    const { out, code } = await runClient([
      agent.url,
      "chat",
      "ask",
      "--answer",
      "yes",
    ]);
    expect(code).toBe(0);
    expect(out).toContain("agent asks (question)");
    expect(out).toContain("You decided: yes");
  }, 20000);

  test("the CLI can read a decision when a request arrives", async () => {
    const agent = await startAgent();
    spawned.push(agent);
    const { out, code } = await runClient(
      [agent.url, "chat", "ask", "--confirm"],
      new Blob(["accept\n"]),
    );
    expect(code).toBe(0);
    expect(out).toContain("Decision (accept/decline)");
    expect(out).toContain("You decided: accept");
  });

  test("artifacts surface in the CLI outcome", async () => {
    const agent = await startAgent();
    spawned.push(agent);
    const { out, code } = await runClient([agent.url, "chat", "artifact"]);
    expect(code).toBe(0);
    expect(out).toContain("turn ended: endTurn");
    expect(out).toContain("answer");
  }, 20000);

  test("bearer auth: unauthenticated CLI fails, authenticated succeeds", async () => {
    const agent = await startAgent(["--token", "hunter2"]);
    spawned.push(agent);

    const denied = await runClient([agent.url, "chat", "echo hi"]);
    expect(denied.code).not.toBe(0);

    const allowed = await runClient([
      agent.url,
      "chat",
      "echo hi",
      "--token",
      "hunter2",
    ]);
    expect(allowed.code).toBe(0);
    expect(allowed.out).toContain("hi");
  }, 20000);

  test("conformance command passes against the prototype agent", async () => {
    const agent = await startAgent();
    spawned.push(agent);
    const { out, code } = await runClient([agent.url, "conformance"]);
    expect(code).toBe(0);
    expect(out).toContain("0 failed");
  }, 60000);
});
