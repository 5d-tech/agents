// Starts SBCL with a minimal environment and collects settled Portal events for the saved image.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  type AgentEvent,
  type AgentServer,
  parseAgentEvent,
  parseJsonText,
  parseSseStream,
} from "@portal-protocol/core/v1";

const baseUrl = "http://local/portal.v1";
/** Authenticate private calls to the same Portal engine as the public listener. */
export function privateHeaders(): Record<string, string> {
  const token = process.env.PORTAL_BEARER_TOKEN;
  return token ? { authorization: `Bearer ${token}` } : {};
}
/** Boots the source or its saved image with only the probe's process environment. */
export function bootLisp(
  inputCore: string | undefined,
  outputCore: string | undefined,
  entry: string,
  agent = false,
) {
  const args = inputCore ? ["--core", inputCore] : [];
  args.push("--noinform", "--no-sysinit", "--no-userinit", "--non-interactive");
  const sources = process.env.BUNDLE_ROOT ?? import.meta.dir;
  if (!inputCore) args.push("--load", join(sources, "revision.lisp"));
  if (agent)
    args.push(
      "--eval",
      `(unless (fboundp 'inspect-agent-source) (load ${JSON.stringify(join(sources, "agent.lisp"))}))`,
    );
  args.push("--eval", entry);
  const proc = spawn(process.env.SBCL ?? "sbcl", args, {
    env: {
      PATH: process.env.PATH,
      SBCL_HOME: process.env.SBCL_HOME,
      PROBE_CORE: outputCore,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise<void>((resolve, reject) => {
    proc.once("error", reject);
    proc.once("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`SBCL exited with ${code}`)),
    );
  });
  // The pipe can close before the driver reaches its explicit exit check.
  void exited.catch(() => {});
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  return {
    write(text: string) {
      proc.stdin.write(`${text}\n`);
    },
    async read() {
      const line = await lines.next();
      if (line.done) {
        await exited;
        throw new Error("SBCL closed the probe pipe");
      }
      return line.value;
    },
    exited,
    stop() {
      proc.kill("SIGKILL");
    },
  };
}

/** Reads the server's own durable SSE log at a completed turn boundary. */
export async function journal(
  server: AgentServer,
  id: string,
  turnId?: string,
) {
  const response = await server.fetch(
    new Request(`${baseUrl}/sessions/${id}/events?after=0`, {
      headers: privateHeaders(),
    }),
  );
  assert(response.body && response.ok);
  const events: AgentEvent[] = [];
  try {
    for await (const frame of parseSseStream(response.body)) {
      if (frame.id === undefined) continue;
      const event = parseAgentEvent(parseJsonText(frame.data) ?? null);
      assert(event?.sequence !== undefined);
      events.push(event);
      if (
        event.payload.type === "turnEnd" &&
        (!turnId || event.payload.turnId === turnId)
      )
        return events;
    }
    throw new Error("Session log ended before turnEnd");
  } finally {
    await response.body.cancel();
  }
}
