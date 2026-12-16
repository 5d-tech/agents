// The Scholar over real HTTP, on a fake model broker: it speaks first with
// OPENING.md, its system prompt is SOUL.md and the always-on skills (the
// internal ones left for the model to read), and it has the tools the
// skills call: `bash` for the library script and the scene tools.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import {
  type BrokerRequest,
  fakeModelBroker,
  serveFetch,
} from "@5d-tech/agent-core/testing";
import {
  AgentClient,
  MemoryFileStore,
  OPENING_TURN_ID,
} from "@portal-protocol/core/v1";
import { createRepercussionMachine } from "../src/agent.ts";
import { scholarPrompt } from "../src/prompt.ts";

const BUNDLE = join(import.meta.dir, "..");

const broker = await fakeModelBroker({ reply: () => "Welcome to the study." });
const env = { TOKENS_URL: broker.url, AGRT_AUTH_TOKEN: "test-token" };
const agent = createRepercussionMachine({
  runtime: await connectPiRuntime(env),
  systemPrompt: scholarPrompt(BUNDLE),
  openingPrompt: (await readFile(join(BUNDLE, "OPENING.md"), "utf8")).trim(),
  cwd: BUNDLE,
  agentDir: mkdtempSync(join(tmpdir(), "repercussion-pi-")),
  files: { store: new MemoryFileStore() },
  env,
});
const server = await serveFetch(agent.fetch);
afterAll(async () => {
  await server.close();
  await broker.close();
});

/** The text of every message with one of these roles, joined. */
function textOf(request: BrokerRequest | undefined, roles: string[]): string {
  const messages = Array.isArray(request?.messages) ? request.messages : [];
  return messages
    .filter((m) => isRecord(m) && roles.includes(readString(m.role) ?? ""))
    .map((m) => (isRecord(m) ? JSON.stringify(m.content) : ""))
    .join("\n");
}

/** The names of the tools a request offers the model. */
function toolNames(request: BrokerRequest | undefined): string[] {
  const tools = Array.isArray(request?.tools) ? request.tools : [];
  return tools.flatMap((tool) =>
    isRecord(tool) && isRecord(tool.function)
      ? [readString(tool.function.name) ?? ""]
      : [],
  );
}

test("the Scholar speaks first, with SOUL.md, the always-on skills and the tools they call", async () => {
  const session = await new AgentClient({
    baseUrl: server.url,
  }).createSession();
  await session.connect();
  while (
    !session.log.some(
      (event) =>
        event.payload.type === "turnEnd" &&
        event.payload.turnId === OPENING_TURN_ID,
    )
  )
    await Bun.sleep(10);
  await session.close();

  const first = broker.requests[0];
  const system = textOf(first, ["system", "developer"]);
  const soul = (await readFile(join(BUNDLE, "SOUL.md"), "utf8")).trim();
  expect(system).toContain(JSON.stringify(soul).slice(1, 200));
  for (const skill of [
    "repercussion-machine",
    "study-opening",
    "study-scene",
    "the-library",
  ]) {
    expect(system).toContain(`## ${skill}`);
    expect(system).toContain(`Directory: .agents/skills/${skill}/`);
  }
  // Internal skills are read from their files when the routing table says.
  for (const skill of ["chalk", "study-guide", "repercussion-trace"])
    expect(system).not.toContain(`## ${skill}\\n`);

  expect(textOf(first, ["user"])).toContain("Follow the study-opening skill.");
  expect(toolNames(first)).toEqual(
    expect.arrayContaining([
      "bash",
      "read",
      "show_scene",
      "update_scene",
      "scene_view",
    ]),
  );
});
