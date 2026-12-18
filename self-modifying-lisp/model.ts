// Broker and scene effects for the replaceable Lisp turn function.

import { join } from "node:path";
import {
  type ChatMessage,
  echoOf,
  firstChoice,
  isRecord,
  modelAccessFrom,
  pendingToolCalls,
  postChatCompletion,
  readNumber,
  readPicInfo,
  readString,
  runtimeAccessFrom,
} from "@5d-tech/agent-core";
import {
  eventsBeforeTurn,
  parseJsonText,
  type TurnOutputContext,
  transcriptFromEvents,
} from "@portal-protocol/core/v1";
import { bootLisp } from "./image.ts";

type Lisp = ReturnType<typeof bootLisp>;

/** Deliver arbitrary Unicode as Common Lisp characters followed by a line break. */
export function writeFrame(lisp: Lisp, text: string) {
  lisp.write(String(Array.from(text).length));
  lisp.write(text);
}

/** Read the lines of one Lisp string without losing embedded newlines. */
export async function readFrame(lisp: Lisp) {
  const n = Number(await lisp.read());
  if (!Number.isSafeInteger(n) || n < 1 || n > 65536)
    throw new Error("Invalid Lisp frame");
  const lines: string[] = [];
  for (let i = 0; i < n; i++) lines.push(await lisp.read());
  return lines.join("\n");
}

interface SavedTool {
  name: string;
  description: string;
  source: string;
}

/** Read the live registry before every completion so a newly added tool is immediately callable. */
async function readCatalog(lisp: Lisp) {
  const count = Number(await lisp.read());
  if (!Number.isSafeInteger(count) || count < 0)
    throw new Error("Invalid Lisp tool count");
  const catalog = new Map<string, SavedTool>();
  for (let i = 0; i < count; i++) {
    const name = await readFrame(lisp);
    catalog.set(name, {
      name,
      description: await readFrame(lisp),
      source: await readFrame(lisp),
    });
  }
  return catalog;
}

/** Invoke a Lisp operation and forward the scene effects it emits to this turn. */
async function toolRequest(
  ctx: TurnOutputContext,
  lisp: Lisp,
  operation: "ADD" | "CALL",
  fields: string[],
) {
  lisp.write(operation);
  for (const field of fields) writeFrame(lisp, field);
  for (;;) {
    const status = await lisp.read();
    if (status === "SCENE") {
      ctx.setScene({ sceneId: ctx.newSceneId(), html: await readFrame(lisp) });
      continue;
    }
    if (status === "ERROR") throw new Error(await readFrame(lisp));
    if (status !== "OK") throw new Error("Unexpected Lisp tool response");
    return readFrame(lisp);
  }
}

/** Run the prospective function on a copy of this session's last saved image. */
async function checkRevision(
  core: string | undefined,
  catalog: ReadonlyMap<string, SavedTool>,
  source: string,
  input: string,
  expected: string,
  outer: AbortSignal,
) {
  const signal = AbortSignal.any([outer, AbortSignal.timeout(5000)]);
  signal.throwIfAborted();
  const trial = bootLisp(core, undefined, "(try-revision)", true);
  const kill = () => trial.stop();
  signal.addEventListener("abort", kill, { once: true });
  try {
    trial.write(String(catalog.size));
    for (const t of catalog.values())
      for (const field of [t.name, t.description, t.source])
        writeFrame(trial, field);
    for (const field of [source, input, expected]) writeFrame(trial, field);
    const status = await trial.read();
    if (status === "FAIL")
      throw new Error((await readFrame(trial)).slice(0, 2000));
    if (status !== "PASS") throw new Error("Unexpected test output");
    await trial.exited;
  } finally {
    signal.removeEventListener("abort", kill);
    trial.stop();
  }
}

const SYSTEM = `You are a working conversational agent running inside a saved Common Lisp image. Answer normal questions directly. Use add_tool whenever you gain a reusable capability so you can invoke it yourself by name in ordinary chat. You can create tools proactively while solving a task. Each tool is a Common Lisp (lambda (input) ...) returning a string, with one string argument named input. After adding a tool, call it yourself to do the work and use its result. Use existing registered tools when relevant. For a user shortcut, register the capability first, then use revise_handler to route the shortcut through (call-local-tool "name" input). Use run_handler to invoke deterministic features of an older handler that have no registered name. Use revise_handler for changes to turn routing. A revision is a single Common Lisp (lambda (input) ...) returning a string. Preserve earlier behaviors unless asked to replace them. Use (model-reply input) as the fallback for open-ended inputs. (model-reply input instruction) customizes model behavior. *memory* is a persistent EQUAL hash table. (offer-scene html) offers an interactive Portal scene. For each revision provide one deterministic example input and its exact output. When the user requests a model-based behavior, add a deterministic way to inspect it so it can be tested. Use real tool results before claiming a change. The user can always enter !source to inspect the active handler, registered tools and their call signatures, !source runtime to read the tool dispatch code, or !model followed by a prompt to reach you. For an immediate scene use show_scene with self-contained HTML, durable state from the agent, and window.scene.send(name, data) for input. Keep working when a user declines a scene.`;

/** Define a string-only tool with required arguments. */
function tool(
  name: string,
  description: string,
  fields: Record<string, string>,
) {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties: Object.fromEntries(
          Object.entries(fields).map(([key, detail]) => [
            key,
            { type: "string", description: detail },
          ]),
        ),
        required: Object.keys(fields),
        additionalProperties: false,
      },
    },
  };
}
const builtins = [
  tool(
    "add_tool",
    "Create or update a persistent model-callable Lisp tool. After a successful test you can call its name on the next model request in this turn.",
    {
      name: "Unique function name, 1–64 letters, digits, underscores or hyphens. Built-in names are reserved.",
      description: "What this tool does and what its string input means.",
      source:
        "Common Lisp (lambda (input) ...) returning a string. Use *memory* or call-local-tool for persistent capabilities.",
      test_input: "A deterministic sample input.",
      expected: "The exact expected string result.",
    },
  ),
  tool(
    "run_handler",
    "Invoke an existing deterministic chat shortcut yourself. The result comes back to you.",
    { input: "Input for the active turn handler." },
  ),
  tool(
    "revise_handler",
    "Compile and test the next Lisp handler. It takes effect on the next turn after this turn succeeds.",
    {
      source: "One complete Common Lisp lambda.",
      test_input:
        "An input exercising the revision without another model call.",
      expected: "Exact string expected for the test input.",
    },
  ),
  tool("show_scene", "Offer a new Portal scene for this session.", {
    html: "A complete self-contained HTML document.",
  }),
];

/** Render the saved definitions and the same built-in signatures advertised to the model. */
async function inspectSource(
  input: string,
  handler: string,
  catalog: ReadonlyMap<string, SavedTool>,
) {
  const selector = input.slice("!source".length).trim();
  const usage =
    "Use !source tool <name> for one tool or !source runtime for the Lisp and TypeScript dispatch code.";
  if (selector === "runtime") {
    const root = process.env.BUNDLE_ROOT ?? import.meta.dir;
    const files = await Promise.all(
      ["agent.lisp", "model.ts"].map(async (name) =>
        [name, await Bun.file(join(root, name)).text()].join("\n\n"),
      ),
    );
    return files.join("\n\n");
  }
  const definitions = new Map<string, string>();
  for (const t of catalog.values()) {
    definitions.set(
      t.name,
      [
        `${t.name}(input) — ${t.description}`,
        `(call-local-tool "${t.name}" input)`,
        t.source,
      ].join("\n"),
    );
  }
  const builtinDefinitions = new Map(
    builtins.map(({ function: f }) => [
      f.name,
      `${f.name}(${f.parameters.required.join(", ")}) — ${f.description}`,
    ]),
  );
  if (selector.startsWith("tool ")) {
    const name = selector.slice(5).trim();
    const builtin = builtinDefinitions.get(name);
    if (builtin)
      return `${builtin}\nUse !source runtime for its implementation.`;
    return (
      definitions.get(name) ??
      `Unknown tool ${JSON.stringify(name)}. Type !source to list the available tools.`
    );
  }
  if (selector) return usage;
  return [
    `Active chat handler\n${handler}`,
    "Registered Lisp tools\n" +
      (Array.from(definitions.values()).join("\n\n") || "(none)"),
    "Built-in model tools\n" +
      Array.from(builtinDefinitions.values()).join("\n"),
    'The model calls a registered tool by name with {"input":"..."}. The bridge sends CALL to service-tool, which invokes call-local-tool and returns its result to the model.',
    usage,
  ].join("\n\n");
}

/** Exchange bounded model and effect requests with one live Lisp turn. */
export async function runLisp(
  ctx: TurnOutputContext,
  input: string,
  lisp: Lisp,
  core: string | undefined,
  signal: AbortSignal,
  usage: { inputTokens: number; outputTokens: number },
) {
  let calls = 0;
  lisp.write(ctx.sessionId);
  writeFrame(lisp, input);
  for (;;) {
    signal.throwIfAborted();
    const event = await lisp.read();
    if (event === "REPLY") return readFrame(lisp);
    if (event === "SCENE") {
      ctx.setScene({ sceneId: ctx.newSceneId(), html: await readFrame(lisp) });
      continue;
    }
    if (event === "SOURCE") {
      const handler = await readFrame(lisp);
      const catalog = await readCatalog(lisp);
      writeFrame(lisp, await inspectSource(input, handler, catalog));
      continue;
    }
    if (event !== "MODEL")
      throw new Error("The Lisp handler returned an invalid effect");
    const current = await readFrame(lisp);
    const prompt = await readFrame(lisp);
    const instruction = await readFrame(lisp);
    const access = modelAccessFrom(process.env, "default");
    if (!access)
      throw new Error(
        "Start this agent with aex run to connect the model broker",
      );
    const rt = runtimeAccessFrom(process.env);
    const facts = rt
      ? (await readPicInfo(rt, signal)).models.default
      : undefined;
    if (rt) access.model = "default";
    const prior: ChatMessage[] = [];
    for (const m of transcriptFromEvents(
      eventsBeforeTurn(ctx.history, ctx.turnId),
      ctx.fileBase,
    )) {
      if (m.role !== "tool")
        prior.push({
          role: m.role,
          content: m.blocks
            .map((b) => (b.type === "text" ? b.text : ""))
            .join(""),
        });
    }
    const messages: ChatMessage[] = [
      {
        role: "system",
        content: [
          SYSTEM,
          facts?.id && `Current model: ${facts.id}`,
          "Active Lisp source:",
          current,
          instruction,
        ]
          .filter(Boolean)
          .join("\n"),
      },
      ...prior,
      { role: "user", content: prompt },
    ];
    let revision = "";
    for (;;) {
      if (++calls > 6)
        throw new Error("Model call limit reached for this turn");
      lisp.write("LIST");
      const catalog = await readCatalog(lisp);
      const tools = [
        ...builtins,
        ...Array.from(catalog.values(), (t) =>
          tool(t.name, t.description, { input: "Input for this Lisp tool." }),
        ),
      ];
      const body = parseJsonText(
        await postChatCompletion(
          access,
          { messages, tools },
          { signal, timeoutMs: 90000 },
        ),
      );
      const billed = isRecord(body) && isRecord(body.usage) ? body.usage : {};
      usage.inputTokens += readNumber(billed.prompt_tokens) ?? 0;
      usage.outputTokens += readNumber(billed.completion_tokens) ?? 0;
      const message = firstChoice(body)?.message;
      if (!message) throw new Error("The model broker returned no message");
      const echo = echoOf(message);
      if (!echo) {
        const text = readString(message.content);
        if (!text?.trim()) throw new Error("The model returned an empty reply");
        lisp.write("RETURN");
        writeFrame(lisp, revision);
        writeFrame(lisp, text);
        break;
      }
      messages.push(echo);
      for (const call of pendingToolCalls(message)) {
        const args = call.args ?? {};
        const handle = ctx.toolCall(call.name, args);
        let result: string;
        try {
          if (call.name === "revise_handler" || call.name === "add_tool") {
            const source = readString(args.source);
            const input = readString(args.test_input);
            const expected = readString(args.expected);
            if (!source || input === undefined || expected === undefined)
              throw new Error(
                "A revision needs source, test_input and expected",
              );
            if (call.name === "add_tool") {
              const name = readString(args.name);
              const description = readString(args.description);
              if (
                !name ||
                !/^[a-zA-Z0-9_-]{1,64}$/.test(name) ||
                builtins.some((t) => t.function.name === name.toLowerCase()) ||
                !description?.trim()
              )
                throw new Error(
                  "Supply a valid, non-reserved tool name and a description",
                );
              await checkRevision(
                core,
                catalog,
                source,
                input,
                expected,
                signal,
              );
              await toolRequest(ctx, lisp, "ADD", [name, description, source]);
              catalog.set(name, { name, description, source });
              result = `Registered ${name}. You can call it in your next model request.`;
            } else {
              await checkRevision(
                core,
                catalog,
                source,
                input,
                expected,
                signal,
              );
              revision = source;
              result = "Test passed. Staged for the next turn.";
            }
          } else if (call.name === "show_scene") {
            const html = readString(args.html);
            if (!html) throw new Error("A scene needs HTML");
            ctx.setScene({ sceneId: ctx.newSceneId(), html });
            result = "Scene offered to the client.";
          } else if (call.name === "run_handler" || catalog.has(call.name)) {
            const input = readString(args.input);
            if (input === undefined)
              throw new Error("Expected a string argument named input");
            result = await toolRequest(ctx, lisp, "CALL", [call.name, input]);
          } else throw new Error("Unknown tool");
          handle.complete({ result });
        } catch (error) {
          signal.throwIfAborted();
          result = error instanceof Error ? error.message : "Tool failed";
          handle.fail({ error: result });
        }
        messages.push({
          role: "tool",
          tool_call_id: call.callId,
          content: result,
        });
      }
    }
  }
}
