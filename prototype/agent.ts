// fallow-ignore-file unused-file — entry-point program (agent server), run
// directly via `bun agent.ts` and spawned as a subprocess by
// demo.test.ts; not a library module reachable from an index.
// Standalone portal.v1 prototype agent — the Phase 2 gate of the redesign
// plan. Runs the deterministic fixture brain behind a real HTTP server so the
// whole protocol can be exercised end-to-end from a separate process.
//
//   bun prototype/agent.ts [--port 4747] [--token <bearer>]
//
// With --token, every route except the card requires `Authorization: Bearer
// <token>` and failures produce the spec's 401 challenges — the auth path of
// the prototype checklist.

import {
  type AgentServerOptions,
  createFixtureAgent,
} from "@portal-protocol/core/v1";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  const value = index === -1 ? undefined : process.argv[index + 1];
  return value;
}

const port = Number.parseInt(argValue("--port") ?? "4747", 10);
const token = argValue("--token");

const agentOptions: Partial<AgentServerOptions> = {
  name: "prototype",
  description:
    "portal.v1 prototype agent (fixture brain). Try: echo, slow, tool, ask, decline, artifact, count, error.",
};
if (token !== undefined) agentOptions.bearerToken = token;
const agent = createFixtureAgent(agentOptions);

const server = Bun.serve({ port, fetch: agent.fetch });

console.log(`prototype agent listening on http://localhost:${server.port}`);
console.log(`card: http://localhost:${server.port}/portal.v1/`);
if (token !== undefined) console.log("auth: bearer token required");
