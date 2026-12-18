// Runs two Portal engines and SBCL processes in sequence to check an image restart.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentClient,
  type AgentServer,
  type AgentServerOptions,
  contentText,
  createAgentServer,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { bootLisp, journal } from "./image.ts";

const baseUrl = "http://probe/portal.v1";

/** Connects the reference engine's turn handler to this Lisp process. */
function driver(lisp: ReturnType<typeof bootLisp>) {
  const options: AgentServerOptions = {
    name: "lisp-image-probe",
    hydration: "none",
    cutSeeds: false,
    async runTurn(ctx) {
      lisp.write(contentText(ctx.prompt));
      ctx.message().end([{ type: "text", text: await lisp.read() }]);
      return undefined;
    },
  };
  return { options, server: createAgentServer(options) };
}

/** Opens the public listener only after the private session restore is complete. */
function listen(server: AgentServer, port = 0) {
  const http = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch: server.fetch,
    idleTimeout: 60,
  });
  assert(http.port);
  return {
    port: http.port,
    client: new AgentClient({ baseUrl: http.url.origin }),
    async [Symbol.asyncDispose]() {
      await http.stop(true);
    },
  };
}

/** Executes a turn, captures the resulting journal in Lisp and waits for the image save. */
async function firstTurn(core: string) {
  const lisp = bootLisp(undefined, core, "(capture-revision)");
  try {
    const { server } = driver(lisp);
    await using endpoint = listen(server);
    const session = await endpoint.client.createSession();
    try {
      assert.equal(
        (await session.promptAndWait("green tea")).text,
        "queued green tea",
      );
      const events = await journal(server, session.id);
      const echo = events.find((e) => e.payload.type === "echoCommand");
      assert(
        echo?.payload.type === "echoCommand" && echo.commandId && echo.sequence,
      );
      lisp.write(session.id);
      lisp.write(JSON.stringify(events));
      await lisp.exited;
      // The returning client keeps only its ID, cursor and the command it might retry.
      return {
        id: session.id,
        port: endpoint.port,
        cursor: session.lastSequence,
        command: echo.payload.command,
        commandId: echo.commandId,
        receipt: echo.sequence,
      };
    } finally {
      session.dispose();
    }
  } finally {
    lisp.stop();
  }
}

/** Rebuilds the fixture engine from agent-owned bytes before its client can attach. */
async function secondTurn(
  core: string,
  prior: Awaited<ReturnType<typeof firstTurn>>,
) {
  const lisp = bootLisp(core, undefined, "(resume-revision)");
  try {
    const { options, server } = driver(lisp);
    const id = await lisp.read();
    const saved = parseJsonText(await lisp.read());
    assert.equal(id, prior.id);
    assert(Array.isArray(saved));
    // The SDK keeps sessions in memory. Use its log importer privately during boot.
    options.hydration = "events";
    const loaded = await server.fetch(
      new Request(`${baseUrl}/sessions/${id}`, {
        method: "PUT",
        body: JSON.stringify({ events: saved }),
      }),
    );
    assert.equal(loaded.status, 200);
    options.hydration = "none";
    await using endpoint = listen(server, prior.port);
    const { client } = endpoint;
    assert.equal((await client.card()).endpoint.sessions.hydration, "none");
    const session = await client.resumeSession(prior.id);
    try {
      const restored = await journal(server, id);
      assert.deepEqual(restored, saved);
      const reply = restored.find(
        (event) => event.payload.type === "messageEnd",
      );
      assert(reply?.payload.type === "messageEnd");
      assert.equal(contentText(reply.payload.content), "queued green tea");
      assert.equal(session.state.lastSequence, prior.cursor);
      assert.equal(
        (await session.sendCommand(prior.command, prior.commandId)).sequence,
        prior.receipt,
      );
      assert.equal(
        (await client.resumeSession(id)).state.lastSequence,
        prior.cursor,
      );
      const answer = (await session.promptAndWait("next")).text;
      assert.equal(answer, "revision 2 / 1: next / first item green tea");
      await lisp.exited;
      console.log(
        "Resumed session",
        id,
        "at sequence",
        prior.cursor,
        "and recovered command receipt",
        prior.receipt,
      );
      console.log(answer);
    } finally {
      session.dispose();
    }
  } finally {
    lisp.stop();
  }
}

if (import.meta.main) {
  const directory = await mkdtemp(join(tmpdir(), "portal-lisp-"));
  try {
    const core = join(directory, "revision.core");
    await secondTurn(core, await firstTurn(core));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
