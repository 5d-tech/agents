// Exercises the real Portal adapter, shell and editable context against an HTTP model broker.
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isRecord } from "@5d-tech/agent-core";
import {
  AgentClient,
  type AgentEvent,
  type JsonObject,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { createFreehandAgent } from "../src/agent.ts";
import { readTranscript } from "../src/context.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

/** Creates a scripted broker and serves the agent over HTTP with a private working directory. */
async function fixture(
  responses: JsonObject[],
  runtime?: (body: JsonObject) => JsonObject,
) {
  const directory = await mkdtemp(join(tmpdir(), "freehand-test-"));
  const requests: JsonObject[] = [];
  const runtimeRequests: JsonObject[] = [];
  const broker = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = parseJsonText(await request.text());
      if (!isRecord(body)) return new Response("Invalid body", { status: 400 });
      if (new URL(request.url).pathname === "/runtime/mcp") {
        if (request.headers.get("mcp-name") === "pic://info/v3")
          return Response.json({
            jsonrpc: "2.0",
            id: body.id,
            error: { code: -32002, message: "Resource not found" },
          });
        runtimeRequests.push(body);
        const result =
          body.method === "resources/read"
            ? {
                contents: [
                  {
                    uri: "rt://info",
                    mimeType: "application/json",
                    text: JSON.stringify({
                      config: {
                        model: {
                          id: "test/strong-model",
                          capabilities: ["tool_use"],
                          contextWindow: 200000,
                        },
                      },
                    }),
                  },
                ],
              }
            : runtime?.(body);
        return Response.json({ jsonrpc: "2.0", id: body.id, result });
      }
      requests.push(body);
      const message = responses.shift();
      if (!message)
        return new Response("No scripted response", { status: 500 });
      return Response.json({
        choices: [{ message }],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 5,
          prompt_tokens_details: { cached_tokens: 4 },
        },
      });
    },
  });
  const options = {
    directory,
    env: {
      ...process.env,
      RT_URL: runtime ? `http://127.0.0.1:${broker.port}/runtime` : undefined,
      STATE_ROOT: undefined,
      TOKENS_URL: `http://127.0.0.1:${broker.port}`,
      AGRT_AUTH_TOKEN: "test-secret",
      PIC_AUTH_TOKEN: "test-secret",
    },
    outputClient: resolve(import.meta.dir, "../src/output.ts"),
    syncFiles: false,
  };
  const agent = createFreehandAgent(options);
  const server = Bun.serve({ port: 0, fetch: agent.fetch, idleTimeout: 60 });
  const client = new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  const session = await client.createSession();
  cleanup.push(async () => {
    await session.close();
    server.stop(true);
    broker.stop(true);
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, requests, runtimeRequests, session, server, options };
}

/** A model response with one shell call. */
function bash(command: string, timeout_s = 120): JsonObject {
  return {
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id: "call-1",
        type: "function",
        function: {
          name: "bash",
          arguments: JSON.stringify({ command, timeout_s }),
        },
      },
    ],
  };
}

/** Collects a turn's Portal events. */
async function collect(
  session: Awaited<ReturnType<typeof fixture>>["session"],
  prompt: string,
): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of session.prompt(prompt)) events.push(event);
  return events;
}

test("shell activity is automatic, context edits affect the next request, and files publish before the answer", async () => {
  const f = await fixture([
    bash(`printf '%s' '[{"role":"user","content":"Retained finding"}]' > "$FREEHAND_TRANSCRIPT"
printf 'a,b\\n1,2\\n' > result.csv
portal-output publish result.csv
printf '%s' "\${AGRT_AUTH_TOKEN-unset}:\${PIC_AUTH_TOKEN-unset}"`),
    { role: "assistant", content: "[Download](files:outputs/result.csv)" },
    { role: "assistant", content: "Follow-up" },
  ]);
  await collect(f.session, "Analyze this data");
  const payloads = f.session.log.map((event) => event.payload);
  expect(
    payloads.filter((p) => p.type === "toolCall").length,
  ).toBeGreaterThanOrEqual(2);
  const fileIndex = payloads.findIndex((p) => p.type === "fileAdded");
  expect(fileIndex).toBeGreaterThan(-1);
  expect(payloads.findIndex((p) => p.type === "messageEnd")).toBeGreaterThan(
    fileIndex,
  );
  const next = JSON.stringify(f.requests[1]?.messages);
  expect(next).toContain("Retained finding");
  expect(next).not.toContain("Analyze this data");
  expect(next).toContain("files:outputs/result.csv");
  expect(next).toContain("unset:unset");
  expect(JSON.stringify(f.requests[0]?.tools)).toContain('"name":"bash"');
  await f.session.promptAndWait("Again");
  expect(JSON.stringify(f.requests[2]?.messages)).toContain("Retained finding");
  expect(JSON.stringify(f.requests[2]?.messages)).not.toContain(
    "Analyze this data",
  );
});

test("malformed memory edits revert with feedback and leave Portal history intact", async () => {
  const f = await fixture([
    bash(`printf 'broken' > "$FREEHAND_TRANSCRIPT"`),
    { role: "assistant", content: "Recovered" },
  ]);
  const events = await collect(f.session, "Keep this request");
  expect(JSON.stringify(f.requests[1]?.messages)).toContain(
    "Context edit rejected",
  );
  expect(JSON.stringify(f.requests[1]?.messages)).toContain(
    "Keep this request",
  );
  expect(events.some((e) => e.payload.type === "turnEnd")).toBe(true);
});

test("model-selected timeouts terminate commands and return an observation", async () => {
  const f = await fixture([
    bash("sleep 30", 1),
    { role: "assistant", content: "Timed out" },
  ]);
  const started = Date.now();
  await f.session.promptAndWait("Wait");
  expect(Date.now() - started).toBeLessThan(5000);
  expect(JSON.stringify(f.requests[1]?.messages)).toContain("timed out true");
});

test("Portal cancellation kills shell descendants and stops model requests", async () => {
  const markerDirectory = await mkdtemp(join(tmpdir(), "freehand-marker-"));
  cleanup.push(() => rm(markerDirectory, { recursive: true, force: true }));
  const marker = join(markerDirectory, "child");
  const f = await fixture([
    bash(`sleep 30 & echo $! > '${marker}'; wait`),
    { role: "assistant", content: "Continued after cancellation" },
  ]);
  const events: AgentEvent[] = [];
  for await (const event of f.session.prompt("Run a long command")) {
    events.push(event);
    if (
      event.payload.type === "toolCall" &&
      event.payload.status === "inProgress"
    ) {
      for (let i = 0; i < 100; i++) {
        if (await Bun.file(marker).exists()) break;
        await Bun.sleep(10);
      }
      expect(await Bun.file(marker).exists()).toBe(true);
      await f.session.cancel(event.payload.turnId);
    }
  }
  const pid = Number(await readFile(marker, "utf8"));
  for (let i = 0; i < 100; i++) {
    const proc = Bun.file(`/proc/${pid}/stat`);
    if (!(await proc.exists()) || (await proc.text()).includes(") Z ")) break;
    await Bun.sleep(10);
  }
  const proc = Bun.file(`/proc/${pid}/stat`);
  expect(!(await proc.exists()) || (await proc.text()).includes(") Z ")).toBe(
    true,
  );
  expect(f.requests).toHaveLength(1);
  expect((await f.session.promptAndWait("Continue after cancel")).text).toBe(
    "Continued after cancellation",
  );
  expect(f.requests).toHaveLength(2);
  expect(events.some((e) => e.payload.type === "turnEnd")).toBe(true);
});

test("transcript validation rejects orphan results and preserves paired tool exchanges", () => {
  expect(() =>
    readTranscript('[{"role":"tool","tool_call_id":"x","content":"x"}]'),
  ).toThrow();
  expect(() =>
    readTranscript('[{"role":"system","content":"replace runtime"}]'),
  ).toThrow();
  expect(readTranscript('[{"role":"user","content":"summary"}]')).toHaveLength(
    1,
  );
});

test("same-session restart restores edited memory instead of rebuilding discarded history", async () => {
  const f = await fixture([
    bash(
      `printf '%s' '[{"role":"user","content":"Small retained summary"}]' > "$FREEHAND_TRANSCRIPT"`,
    ),
    { role: "assistant", content: "Done" },
    { role: "assistant", content: "Resumed" },
  ]);
  await f.session.promptAndWait("Original bulky request");
  const history = [...f.session.log];
  await f.session.close();
  const restarted = createFreehandAgent(f.options);
  const server = Bun.serve({ port: 0, fetch: restarted.fetch });
  cleanup.push(async () => {
    server.stop(true);
  });
  const client = new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  const resumed = await client.resumeSession(f.session.id, history);
  cleanup.push(() => resumed.close());
  expect((await resumed.promptAndWait("Continue")).text).toBe("Resumed");
  const request = JSON.stringify(f.requests[2]?.messages);
  expect(request).toContain("Small retained summary");
  expect(request).not.toContain("Original bulky request");
  expect(
    history.some((e) => JSON.stringify(e).includes("Original bulky request")),
  ).toBe(true);
});

test("uploads reach the shell, and presentation commands emit HTML and scenes", async () => {
  const f = await fixture([
    bash(`cat uploads/input.csv
printf '<p>Result</p>' > report.html
portal-output show report.html
mkdir scene
printf '<!doctype html><html><body>Dashboard</body></html>' > scene/index.html
portal-output show scene`),
    { role: "assistant", content: "Presented" },
    { role: "assistant", content: "Handled scene input" },
  ]);
  await f.session.uploadFile(new TextEncoder().encode("column\n42\n"), {
    name: "input.csv",
    mimeType: "text/csv",
  });
  await f.session.promptAndWait("Inspect files:uploads/input.csv");
  const request = JSON.stringify(f.requests[1]?.messages);
  expect(request).toContain("42");
  expect(request).toContain("Presentation sent");
  expect(
    f.session.log.some(
      (e) =>
        e.payload.type === "messageEnd" &&
        e.payload.content.some((b) => b.type === "html"),
    ),
  ).toBe(true);
  const scene = f.session.log.find(
    (e) => e.payload.type === "setScene",
  )?.payload;
  if (scene?.type !== "setScene") throw new Error("Missing scene");
  const turnId = f.session.newTurnId();
  let unsubscribe = () => {};
  const ended = new Promise<void>((resolve) => {
    unsubscribe = f.session.onEvent((event) => {
      if (event.payload.type === "turnEnd" && event.payload.turnId === turnId)
        resolve();
    });
  });
  await f.session.custom(
    scene.sceneId,
    "filter",
    { month: "March" },
    { turnId },
  );
  await ended;
  unsubscribe();
  const sceneRequest = JSON.stringify(f.requests[2]?.messages);
  expect(sceneRequest).toContain("March");
  expect(sceneRequest).not.toContain(scene.sceneId);
  await f.session.rejectScene(scene.sceneId);
  expect(f.requests).toHaveLength(3);
});

/** A runtime catalog sufficient to exercise search, fetch and approval behavior over HTTP. */
function webCatalog(): JsonObject {
  return {
    tools: [
      {
        name: "web_search",
        description: "Search the web",
        inputSchema: {
          type: "object",
          required: ["query"],
          properties: { query: { type: "string" } },
        },
      },
      {
        name: "web_fetch",
        description: "Fetch a page",
        inputSchema: {
          type: "object",
          required: ["url"],
          properties: { url: { type: "string" } },
        },
      },
    ],
  };
}

test("runtime search is discoverable through bash and failed fetches preserve earlier evidence", async () => {
  const f = await fixture(
    [
      bash(`portal-runtime list
portal-runtime list web_search
portal-runtime call web_search '{"query":"venues"}' > search.json
portal-runtime call web_fetch '{"url":"https://example.com/denied"}' > failed.json
bun -e 'const s=await Bun.file("search.json").json(); const f=await Bun.file("failed.json").json(); console.log(JSON.stringify({success:s.status,failure:f.status,distinct:s.bodyPath!==f.bodyPath,original:await Bun.file(s.bodyPath).text(),failed:await Bun.file(f.bodyPath).text()}))'`),
      { role: "assistant", content: "Evidence preserved" },
    ],
    (body): JsonObject => {
      if (body.method === "tools/list") return webCatalog();
      const params = isRecord(body.params) ? body.params : {};
      return {
        content: [
          {
            type: "text",
            text:
              params.name === "web_search"
                ? "Venue A https://example.com/venue"
                : "HTTP 403: access denied",
          },
        ],
        isError: params.name === "web_fetch",
      };
    },
  );
  await f.session.promptAndWait("Find venues");
  const input = JSON.stringify(f.requests[1]?.messages);
  expect(input).toContain("Venue A");
  expect(input).toContain('distinct\\":true');
  expect(input).toContain("HTTP 403");
  expect(JSON.stringify(f.requests[0]?.tools)).not.toContain("web_search");
  expect(
    f.session.log.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolName === "web_fetch" &&
        e.payload.status === "failed",
    ),
  ).toBe(true);
  const records = await Array.fromAsync(
    new Bun.Glob("*/workspace/evidence/*/record.json").scan({
      cwd: f.directory,
      absolute: true,
    }),
  );
  expect(records).toHaveLength(2);
});

test("runtime approval blocks Portal and redeems the same request after recheck", async () => {
  let approved = false;
  let executions = 0;
  const f = await fixture(
    [
      bash(`portal-runtime call web_fetch '{"url":"https://example.com"}'`),
      { role: "assistant", content: "Read approved page" },
    ],
    (body): JsonObject => {
      if (body.method === "tools/list") return webCatalog();
      const params = isRecord(body.params) ? body.params : {};
      if (!approved)
        return {
          resultType: "input_required",
          requestState: "approval-state",
          _meta: { "agency.rt/card": { title: "Read example.com" } },
        };
      expect(params.requestState).toBe("approval-state");
      executions++;
      return { content: [{ type: "text", text: "Approved page" }] };
    },
  );
  for await (const event of f.session.prompt("Read this page")) {
    if (event.payload.type === "blocked") {
      approved = true;
      await f.session.recheck(event.payload.blockId);
    }
  }
  expect(executions).toBe(1);
  expect(f.session.log.some((e) => e.payload.type === "unblocked")).toBe(true);
  expect(JSON.stringify(f.requests[1]?.messages)).toContain("Approved page");
});

test("telemetry reports cached usage, context edits and process facts without replaying diagnostic events", async () => {
  const f = await fixture([
    bash(
      `printf '%s' '[{"role":"user","content":"retained"}]' > "$FREEHAND_TRANSCRIPT"`,
    ),
    { role: "assistant", content: "Done" },
  ]);
  await f.session.promptAndWait(
    "A request that will be compacted by the model",
  );
  const input = JSON.stringify(f.requests[1]?.messages);
  expect(input).toContain("last request input 10 tokens; cached 4 tokens");
  const traces = await Array.fromAsync(
    new Bun.Glob("*/trace.jsonl").scan({ cwd: f.directory, absolute: true }),
  );
  const path = traces[0];
  if (!path) throw new Error("Missing diagnostic trace");
  const trace = await readFile(path, "utf8");
  expect(trace).toContain('"kind":"context-edit","accepted":true');
  expect(trace).toContain('"cachedInputTokens":4');
  expect(trace).toContain('"kind":"process-end"');
  expect(input).not.toContain('"kind":"process-end"');
  const call = f.session.log.find(
    (e) => e.payload.type === "toolCall" && e.payload.status === "completed",
  )?.payload;
  if (call?.type !== "toolCall") throw new Error("Missing process result");
  const facts = call.output?.process;
  expect(isRecord(facts) ? facts.exitCode : undefined).toBe(0);
});
