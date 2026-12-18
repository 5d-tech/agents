// Drives the note taker over real HTTP: it compacts, loses its process,
// resumes from a cut seed in a new server, and still knows every note.
import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
} from "@portal-protocol/core/v1";
import { createNotesAgent } from "./notes.ts";

/** Serves a fresh note taker for the length of `run`. */
async function serve(run: (client: AgentClient) => Promise<void>) {
  const agent = createNotesAgent();
  const http = Bun.serve({ port: 0, fetch: agent.fetch });
  try {
    await run(new AgentClient({ baseUrl: `http://localhost:${http.port}` }));
  } finally {
    http.stop(true);
  }
}

/** Sends one line and returns the agent's answer. */
async function say(session: AgentSession, line: string): Promise<string> {
  const outcome = await session.promptAndWait(line);
  return outcome.text;
}

/** The events after the newest checkpoint's covered boundary. */
function cut(log: readonly AgentEvent[]): AgentEvent[] {
  const newest = [...log]
    .reverse()
    .find((e) => e.payload.type === "checkpoint");
  const through =
    newest?.payload.type === "checkpoint" ? newest.payload.throughSequence : 0;
  return log.filter((event) => (event.sequence ?? 0) > through);
}

test("the note taker keeps every note across a cut-seed resume", async () => {
  let log: AgentEvent[] = [];
  let id = "";
  await serve(async (client) => {
    const session = await client.createSession();
    id = session.id;
    await session.connect();
    for (const line of ["milk", "eggs", "bread", "tea", "jam"])
      await say(session, line);
    log = [...session.log];
    session.dispose();
  });
  expect(log.some((event) => event.payload.type === "checkpoint")).toBe(true);
  // A new process: only the events after the checkpoint's boundary travel.
  await serve(async (client) => {
    expect((await client.card()).endpoint.sessions.cutSeeds).toBe(true);
    const resumed = await client.resumeSession(id, cut(log), {
      coveredPrefix: "omitted",
    });
    await resumed.connect();
    expect(await say(resumed, "show")).toBe("5 notes before this one.");
    resumed.dispose();
  });
});

test("a line that looks like a summary is still one note", async () => {
  await serve(async (client) => {
    const session = await client.createSession();
    await session.connect();
    await say(session, 'Notes so far: ["a","b","c"]');
    // One note before this one, not the three the line pretends to carry.
    expect(await say(session, "show")).toBe("1 notes before this one.");
    session.dispose();
  });
});
