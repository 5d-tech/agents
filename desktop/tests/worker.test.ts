// Exercises multi-step coding, browser evidence, recovery, and durable worker checkpoints.
import { expect, test } from "bun:test";
import { type JsonObject, parseJsonText } from "@portal-protocol/core/v1";
import type { Completion, Plan } from "../src/builder.ts";
import {
  assembleWorkspace,
  readWorkerCheckpoint,
  runWorker,
  type WorkerCheckpoint,
} from "../src/worker.ts";

const plan: Plan = {
  id: "counter",
  title: "Counter",
  icon: "+",
  plan: "Click Add to increment a counter; preserve count after reopening.",
};
const html =
  '<html><head></head><body><button id="add">Add</button><output id="count">0</output></body></html>';

/** Supplies deterministic tool calls while recording each worker prompt. */
function scripted(commands: JsonObject[], prompts: string[] = []): Completion {
  return async (_role, _system, input) => {
    prompts.push(input);
    const command = commands.shift();
    if (!command) throw new Error("Test exhausted tool calls");
    return JSON.stringify(command);
  };
}

/** Supplies a minimal interactive app observation with isolated state. */
function browser() {
  let count = 0;
  const actions: string[] = [];
  return {
    actions,
    automate: async (action: JsonObject) => {
      actions.push(String(action.type));
      if (action.type === "reset") count = 0;
      if (action.type === "click") count++;
      return { text: `Count ${count}`, state: { count }, errors: [] };
    },
  };
}

/** Tests changes, persistence, and actual observed values before requesting installation. */
function verification(): JsonObject[] {
  return [
    { tool: "browser", action: { type: "reset" } },
    { tool: "browser", action: { type: "click", selector: "#add" } },
    { tool: "assert", path: "state.count", equals: 1 },
    { tool: "browser", action: { type: "inspect" } },
    { tool: "browser", action: { type: "reload" } },
    { tool: "browser", action: { type: "inspect" } },
    { tool: "assert", path: "state.count", equals: 1 },
    {
      tool: "finish",
      summary: "Click increments and reopening preserves count.",
    },
  ];
}

test("worker repairs a syntax error and installs only after observed interaction and restoration", async () => {
  const prompts: string[] = [];
  const checkpoints: WorkerCheckpoint[] = [];
  const b = browser();
  const app = await runWorker({
    complete: scripted(
      [
        { tool: "write_file", path: "index.html", content: html },
        { tool: "write_file", path: "app.js", content: "const broken = ;" },
        { tool: "browser", action: { type: "reset" } },
        {
          tool: "edit_file",
          path: "app.js",
          find: "const broken = ;",
          replace: "let count = 0;",
        },
        ...verification(),
      ],
      prompts,
    ),
    plan,
    signal: new AbortController().signal,
    onCheckpoint: (cp) => checkpoints.push(cp),
    onProgress: () => {},
    automate: b.automate,
  });
  expect(app.html).toContain("let count = 0;");
  expect(app.html).toContain("desktop-app-sdk");
  expect(prompts.some((prompt) => prompt.includes("invalid syntax"))).toBe(
    true,
  );
  expect(b.actions).toEqual(["reset", "click", "inspect", "reload", "inspect"]);
  expect(checkpoints.at(-1)?.assertions).toBe(2);
  expect(checkpoints[0]?.files).toEqual({});
});

test("worker rejects finish before testing, failed assertions, and stale tests after edits", async () => {
  const prompts: string[] = [];
  const b = browser();
  await runWorker({
    complete: scripted(
      [
        { tool: "write_file", path: "index.html", content: html },
        { tool: "finish" },
        { tool: "browser", action: { type: "reset" } },
        { tool: "browser", action: { type: "click", selector: "#add" } },
        { tool: "assert", path: "state.count", equals: 99 },
        {
          tool: "edit_file",
          path: "index.html",
          find: "Add",
          replace: "Add one",
        },
        { tool: "browser", action: { type: "inspect" } },
        ...verification(),
      ],
      prompts,
    ),
    plan,
    signal: new AbortController().signal,
    onCheckpoint: () => {},
    onProgress: () => {},
    automate: b.automate,
  });
  expect(prompts.some((prompt) => prompt.includes("Not ready"))).toBe(true);
  expect(prompts.some((prompt) => prompt.includes("Assertion failed"))).toBe(
    true,
  );
  expect(prompts.some((prompt) => prompt.includes("Reset the browser"))).toBe(
    true,
  );
});

test("worker resumes saved files after cancellation and requires a fresh browser test", async () => {
  let checkpoint: WorkerCheckpoint | undefined;
  const controller = new AbortController();
  const b = browser();
  await expect(
    runWorker({
      complete: scripted([
        { tool: "write_file", path: "index.html", content: html },
      ]),
      plan,
      signal: controller.signal,
      onCheckpoint: (cp) => {
        checkpoint = cp;
        if (cp.files["index.html"]) controller.abort();
      },
      onProgress: () => {},
      automate: b.automate,
    }),
  ).rejects.toThrow();
  expect(checkpoint?.files["index.html"]).toBe(html);
  const prompts: string[] = [];
  const app = await runWorker({
    complete: scripted(verification(), prompts),
    plan,
    checkpoint,
    signal: new AbortController().signal,
    onCheckpoint: () => {},
    onProgress: () => {},
    automate: b.automate,
  });
  expect(app.title).toBe("Counter");
  expect(prompts[0]).toContain("index.html");
  expect(b.actions[0]).toBe("reset");
});

test("worker retries a stalled completion and escalates without discarding files", async () => {
  const roles: string[] = [];
  const commands = [
    { tool: "write_file", path: "index.html", content: html },
    ...verification(),
  ];
  const complete: Completion = async (role) => {
    roles.push(role);
    if (roles.length <= 2) throw new Error("Model request stalled");
    return JSON.stringify(commands.shift());
  };
  await runWorker({
    complete,
    plan,
    signal: new AbortController().signal,
    onCheckpoint: () => {},
    onProgress: () => {},
    automate: browser().automate,
  });
  expect(roles.slice(0, 3)).toEqual(["fast", "fast", "default"]);
});

test("workspace only bundles local files and checkpoint readers reject malformed data", () => {
  const source = assembleWorkspace({
    "index.html":
      '<html><head><link rel="stylesheet" href="style.css"></head><body><script src="app.js"></script></body></html>',
    "style.css": "button{color:red}",
    "app.js": "console.log('ready')",
  });
  expect(source).not.toContain('src="app.js"');
  expect(source).toContain("<style>button{color:red}</style>");
  expect(source).toContain("<script>console.log('ready')</script>");
  expect(readWorkerCheckpoint(parseJsonText('{"files":null}'))).toBeUndefined();
  expect(
    readWorkerCheckpoint(
      parseJsonText(
        '{"files":{"index.html":4,"../../secret":"bad"},"round":-1}',
      ),
    )?.files,
  ).toEqual({});
});

test("repeated premature finish escalates with the exact missing conditions", async () => {
  const roles: string[] = [];
  const prompts: string[] = [];
  const commands: JsonObject[] = [
    { tool: "finish" },
    { tool: "finish" },
    { tool: "write_file", path: "index.html", content: html },
    ...verification(),
  ];
  const delegate = scripted(commands, prompts);
  await runWorker({
    complete: async (role, system, input, signal) => {
      roles.push(role);
      return delegate(role, system, input, signal);
    },
    plan,
    signal: new AbortController().signal,
    onCheckpoint: () => {},
    onProgress: () => {},
    automate: browser().automate,
  });
  expect(roles.slice(0, 3)).toEqual(["fast", "fast", "default"]);
  expect(prompts[2]).toContain('"restoredAssertion":false');
  expect(prompts[2]).toContain("Run browser reset");
  expect(prompts[2]).toContain("Run an assert tool call after reopening");
  expect(prompts.at(-1)).toContain('"missingChecks":[]');
});

test("repeating tools without progress asks the designer for a concrete next step", async () => {
  const roles: string[] = [];
  const commands: JsonObject[] = [
    { tool: "list_files" },
    { tool: "list_files" },
    { tool: "list_files" },
    { tool: "list_files" },
    { tool: "write_file", path: "index.html", content: html },
    ...verification(),
  ];
  const delegate = scripted(commands);
  await runWorker({
    complete: async (role, system, input, signal) => {
      roles.push(role);
      return delegate(role, system, input, signal);
    },
    plan,
    signal: new AbortController().signal,
    onCheckpoint: () => {},
    onProgress: () => {},
    automate: browser().automate,
  });
  expect(roles[4]).toBe("default");
  expect(roles.at(-1)).toBe("default");
});

test("desktop shell close and open count as restoration but not app interaction", async () => {
  let closed = false;
  const b = browser();
  const commands: JsonObject[] = [
    { tool: "write_file", path: "index.html", content: html },
    { tool: "browser", action: { type: "reset" } },
    { tool: "browser", action: { type: "click", selector: "#add" } },
    { tool: "assert", path: "state.count", equals: 1 },
    {
      tool: "browser",
      action: { type: "click", scope: "desktop", selector: "close-app" },
    },
    {
      tool: "browser",
      action: { type: "click", scope: "desktop", selector: "open-app" },
    },
    { tool: "browser", action: { type: "inspect" } },
    { tool: "assert", path: "state.count", equals: 1 },
    { tool: "finish" },
  ];
  const app = await runWorker({
    complete: scripted(commands),
    plan,
    signal: new AbortController().signal,
    onCheckpoint: () => {},
    onProgress: () => {},
    automate: async (action) => {
      if (action.scope === "desktop") closed = action.selector === "close-app";
      return {
        ...(await b.automate(
          action.scope === "desktop" ? { type: "inspect" } : action,
        )),
        closed,
      };
    },
  });
  expect(app.id).toBe("counter");
});

test("the iterative worker retains the designer's API permissions in its finished app", async () => {
  const b = browser();
  const app = await runWorker({
    complete: scripted([
      { tool: "write_file", path: "index.html", content: html },
      ...verification(),
    ]),
    plan: { ...plan, connectDomains: ["https://api.open-meteo.com"] },
    signal: new AbortController().signal,
    onCheckpoint: () => {},
    onProgress: () => {},
    automate: b.automate,
  });
  expect(app.connectDomains).toEqual(["https://api.open-meteo.com"]);
});
