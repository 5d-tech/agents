// Standalone prototype entry point, run
// directly via `bun llm-agent.ts` and spawned as a subprocess by
// demo.test.ts; not a library module reachable from an index.
// Token-consuming portal.v1 prototype agent: same protocol surface as
// agent.ts, but the brain is a real model behind OpenRouter's
// OpenAI-compatible chat-completions API instead of the deterministic
// fixture.
//
//   OPENROUTER_API_KEY=sk-or-… OPENROUTER_MODEL=openai/gpt-4o-mini \
//     bun prototype/llm-agent.ts [--port 4748] [--token <bearer>]
//
// Pick a tool-capable model (e.g. openai/gpt-4o-mini,
// anthropic/claude-3.5-haiku); a reasoning model that streams `reasoning`
// deltas through OpenRouter additionally exercises thinkingDelta.
//
// This example intentionally exercises EVERY event type a brain can drive:
//
//   textDelta / messageStart / messageEnd   streamed model output
//   thinkingDelta                           model `reasoning` deltas, when the
//                                           model provides them
//   toolCall pending→inProgress→completed   local tools the model may call
//   toolCall failed (isError)               calculate() on a bad expression
//   request / respond (elicitation)         the ask_user tool blocks the turn
//                                           on a client answer
//   notice                                  model banner on a session's first
//                                           turn; tool-loop-limit warning
//   turnEnd.artifacts                       the attach_artifact tool
//   turnEnd.usage                           accumulated across the tool loop
//   stopReason "declined"                   the literal prompt "/decline"
//                                           (no model call — a cheap trigger)
//
// (sessionState, input echoes, turnStart/turnEnd, catchUp come from the
// engine; errorEvent has no brain-side emitter — a thrown turn maps to
// turnEnd.error.)
//
// The interesting part is what it does NOT keep: no chat history object, no
// per-session state. Every turn rebuilds the model's messages array purely
// from ctx.history — the durable event log (prompt echoes = user turns,
// messageEnd content = assistant turns, terminal toolCall events = compact
// "[called tool(...) → result]" assistant notes). That makes this agent a
// live proof of the spec's losslessness rule and of events-mode hydration
// with a real model: kill the process, PUT the log back via the client's
// --session file, and the model continues with full context. Tool-call
// context is carried as summaries rather than provider-native tool messages
// so the rebuild stays independent of any provider's tool schema.
//
// Cancellation aborts the upstream fetch via ctx.signal. Steering IS
// incorporated: queued steer content is injected as user guidance at the
// next tool-loop boundary, and a completion that finished while steering
// arrived triggers one extra pass so the guidance lands in this turn.

import {
  type AgentEvent,
  type AgentServerOptions,
  type Artifact,
  commandFromEventPayload,
  contentText,
  createAgentServer,
  type JsonObject,
  type JsonValue,
  parseJsonObjectText,
  parseSseStream,
  type TurnContext,
  type TurnResult,
  type Usage,
} from "@portal-protocol/core/v1";
import {
  type CompletionChunk,
  parseCompletionChunk,
} from "./openrouter-wire.ts";

const OPENROUTER_COMPLETIONS_URL =
  "https://openrouter.ai/api/v1/chat/completions";

const SYSTEM_PROMPT =
  "You are a concise, helpful assistant served over the portal.v1 protocol. " +
  "Answer briefly unless asked for detail. Use the provided tools when they " +
  "help: calculate for arithmetic, get_current_time for the time, ask_user " +
  "when you need the user's decision, attach_artifact when asked to produce " +
  "a structured or standalone result.";

/** Upper bound on completion rounds within one turn (tool loop + steering). */
const MAX_TOOL_ITERATIONS = 6;

// ---------------------------------------------------------------------------
// OpenRouter wire shapes (only the fields this example reads)
// ---------------------------------------------------------------------------

/** Reads one JSON value as a string when its wire type is correct. */
function jsonString(value: JsonValue | undefined): string | undefined {
  return String(value) === value ? value : undefined;
}

/** One fully accumulated tool call from a streamed completion. */
interface PendingToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: {
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

// ---------------------------------------------------------------------------
// Local tools
// ---------------------------------------------------------------------------

/** Per-turn mutable state the tools may touch (artifacts to attach). */
interface TurnState {
  artifacts: Artifact[];
}

interface LocalTool {
  definition: {
    type: "function";
    function: {
      name: string;
      description: string;
      parameters: JsonObject;
    };
  };
  /** Executes the call; a throw becomes toolCall failed + an error result. */
  execute: (
    args: JsonObject,
    ctx: TurnContext,
    state: TurnState,
  ) => Promise<JsonObject>;
}

/** Evaluates a strictly arithmetic expression; rejects everything else. */
function evaluateArithmetic(expression: string): number {
  if (
    !/^[\d+\-*/(). %\s]+$/.test(expression) ||
    expression.trim().length === 0
  ) {
    throw new Error(`not a plain arithmetic expression: ${expression}`);
  }
  const value = Number(new Function(`"use strict"; return (${expression});`)());
  if (!Number.isFinite(value)) {
    throw new Error(`expression did not evaluate to a finite number`);
  }
  return value;
}

const LOCAL_TOOLS: LocalTool[] = [
  {
    definition: {
      type: "function",
      function: {
        name: "get_current_time",
        description: "Returns the current time as an ISO 8601 string.",
        parameters: { type: "object", properties: {} },
      },
    },
    execute: async () => ({ time: new Date().toISOString() }),
  },
  {
    definition: {
      type: "function",
      function: {
        name: "calculate",
        description:
          "Evaluates a plain arithmetic expression (digits and + - * / % ( ) only).",
        parameters: {
          type: "object",
          properties: {
            expression: { type: "string", description: "e.g. (2 + 3) * 4" },
          },
          required: ["expression"],
        },
      },
    },
    execute: async (args) => ({
      result: evaluateArithmetic(String(args.expression ?? "")),
    }),
  },
  {
    definition: {
      type: "function",
      function: {
        name: "ask_user",
        description:
          "Asks the user a question and waits for their answer. Use when you need a decision or missing information.",
        parameters: {
          type: "object",
          properties: {
            question: { type: "string" },
            options: { type: "array", items: { type: "string" } },
          },
          required: ["question"],
        },
      },
    },
    // Elicitation: blocks the turn on a request event until the client's
    // respond command arrives (the CLI auto-answers via --answer).
    execute: async (args, ctx) => {
      const request: JsonObject = {
        question: String(args.question ?? ""),
      };
      if (Array.isArray(args.options)) request.options = args.options;
      const answer = await ctx.request("question", request);
      const result: JsonObject = {};
      if (answer.decision !== undefined) result.decision = answer.decision;
      if (answer.content !== undefined) {
        result.answer = contentText(answer.content);
      }
      return result;
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "attach_artifact",
        description:
          "Attaches a named artifact (structured or standalone output) to the end of this turn.",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
            content: { type: "string" },
          },
          required: ["name", "content"],
        },
      },
    },
    execute: async (args, _ctx, state) => {
      const artifact: Artifact = {
        name: String(args.name ?? "artifact"),
        content: [{ type: "text", text: String(args.content ?? "") }],
      };
      const description = jsonString(args.description);
      if (description !== undefined) artifact.description = description;
      state.artifacts.push(artifact);
      return { attached: true, count: state.artifacts.length };
    },
  },
];

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

/** Reads a required environment variable or exits with a usable message. */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    console.error(
      `${name} is required. Example:\n  OPENROUTER_API_KEY=sk-or-… OPENROUTER_MODEL=openai/gpt-4o-mini bun prototype/llm-agent.ts`,
    );
    process.exit(2);
  }
  return value;
}

const apiKey = requireEnv("OPENROUTER_API_KEY");
const model = requireEnv("OPENROUTER_MODEL");

// ---------------------------------------------------------------------------
// History → messages
// ---------------------------------------------------------------------------

/**
 * Rebuilds the model's messages array purely from the durable event log:
 * prompt echoes become user messages, messageEnd content becomes assistant
 * messages, and terminal toolCall events become compact assistant-side
 * summaries. ctx.history already ends with the current turn's prompt echo,
 * so no extra append is needed — the log IS the conversation.
 */
function messagesFromHistory(ctx: TurnContext): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "system", content: SYSTEM_PROMPT }];
  for (const event of ctx.history) {
    const message = historyMessage(event);
    if (message !== undefined) messages.push(message);
  }
  return messages;
}

/** Converts one context-bearing event to a provider chat message. */
function historyMessage(event: AgentEvent): ChatMessage | undefined {
  const payload = commandFromEventPayload(event.payload) ?? event.payload;
  if (payload.type === "prompt" || payload.type === "messageEnd") {
    const text = contentText(payload.content);
    if (text.length > 0)
      return {
        role: payload.type === "prompt" ? "user" : "assistant",
        content: text,
      };
  } else if (
    payload.type === "toolCall" &&
    (payload.status === "completed" || payload.status === "failed")
  ) {
    return {
      role: "assistant",
      content: `[called ${payload.toolName}(${JSON.stringify(payload.input ?? {})}) → ${JSON.stringify(payload.output ?? {})}]`,
    };
  }
  return undefined;
}

/** Drains queued steering into user guidance; true when anything landed. */
function drainSteering(ctx: TurnContext, messages: ChatMessage[]): boolean {
  let steered = false;
  for (const blocks of ctx.takeSteering()) {
    const text = contentText(blocks);
    if (text.length > 0) {
      messages.push({
        role: "user",
        content: `[steering — mid-turn guidance from the user] ${text}`,
      });
      steered = true;
    }
  }
  return steered;
}

// ---------------------------------------------------------------------------
// One streamed completion round
// ---------------------------------------------------------------------------

interface CompletionRound {
  assistantText: string;
  toolCalls: PendingToolCall[];
  usage?: Usage;
}

/**
 * Streams one chat completion: content deltas go out as textDelta, reasoning
 * deltas as thinkingDelta, and any tool calls are accumulated and returned
 * for the caller to execute. The assistant message (if any content arrived)
 * is opened lazily and closed before returning.
 */
async function streamCompletion(
  ctx: TurnContext,
  messages: ChatMessage[],
): Promise<CompletionRound> {
  const response = await fetch(OPENROUTER_COMPLETIONS_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages,
      tools: LOCAL_TOOLS.map((tool) => tool.definition),
      stream: true,
      usage: { include: true },
    }),
    signal: ctx.signal,
  });
  if (!response.ok || response.body === null) {
    const detail = await response.text().catch(() => "");
    throw new Error(`openrouter ${response.status}: ${detail.slice(0, 300)}`);
  }

  const acc: StreamAccumulator = {
    partials: new Map(),
    assistantText: "",
  };
  let message: ReturnType<TurnContext["message"]> | undefined;
  const open = (): ReturnType<TurnContext["message"]> => {
    message ??= ctx.message();
    return message;
  };

  for await (const frame of parseSseStream(response.body)) {
    if (frame.data === "[DONE]") break;
    if (frame.data.length === 0) continue;
    const chunk = parseCompletionChunk(frame.data);
    if (chunk !== undefined) applyChunk(chunk, open, acc);
  }
  message?.end();

  const round: CompletionRound = {
    assistantText: acc.assistantText,
    toolCalls: finishToolCalls(acc.partials),
  };
  if (acc.usage !== undefined) round.usage = acc.usage;
  return round;
}

/** Mutable state one streamed completion accumulates across chunks. */
interface StreamAccumulator {
  partials: Map<number, { id: string; name: string; args: string }>;
  assistantText: string;
  usage?: Usage;
}

/** Applies one streamed chunk: content/reasoning deltas go out through the
 * lazily-opened message; tool-call fragments and usage accumulate. */
function applyChunk(
  chunk: CompletionChunk,
  open: () => ReturnType<TurnContext["message"]>,
  acc: StreamAccumulator,
): void {
  const choice = chunk.choices?.[0];
  const content = choice?.delta?.content;
  if (content !== undefined && content.length > 0) {
    acc.assistantText += content;
    open().text(content);
  }
  const reasoning = choice?.delta?.reasoning;
  if (reasoning !== undefined && reasoning.length > 0) {
    open().thinking(reasoning);
  }
  for (const delta of choice?.delta?.tool_calls ?? []) {
    accumulateToolDelta(acc.partials, delta);
  }
  if (chunk.usage) acc.usage = usageFromChunk(chunk.usage);
}

/** Folds one tool-call fragment into the per-index partial. */
function accumulateToolDelta(
  partials: StreamAccumulator["partials"],
  delta: NonNullable<
    NonNullable<
      NonNullable<CompletionChunk["choices"]>[number]["delta"]
    >["tool_calls"]
  >[number],
): void {
  const index = delta.index ?? 0;
  const partial = partials.get(index) ?? { id: "", name: "", args: "" };
  if (delta.id !== undefined) partial.id = delta.id;
  if (delta.function?.name !== undefined) partial.name += delta.function.name;
  if (delta.function?.arguments !== undefined) {
    partial.args += delta.function.arguments;
  }
  partials.set(index, partial);
}

/** Maps OpenRouter usage counters onto the protocol's Usage shape. */
function usageFromChunk(u: NonNullable<CompletionChunk["usage"]>): Usage {
  const usage: Usage = {};
  if (u.prompt_tokens !== undefined) usage.inputTokens = u.prompt_tokens;
  if (u.completion_tokens !== undefined) {
    usage.outputTokens = u.completion_tokens;
  }
  return usage;
}

/** Orders accumulated partials into complete tool calls with defaults. */
function finishToolCalls(
  partials: StreamAccumulator["partials"],
): PendingToolCall[] {
  return [...partials.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, partial]) => ({
      id: partial.id.length > 0 ? partial.id : `call_${index}`,
      name: partial.name,
      argumentsJson: partial.args.length > 0 ? partial.args : "{}",
    }));
}

// ---------------------------------------------------------------------------
// The turn
// ---------------------------------------------------------------------------

/** Executes one accumulated tool call through the protocol's toolCall
 * lifecycle and returns the JSON the model should see as the result. */
async function executeToolCall(
  ctx: TurnContext,
  state: TurnState,
  pending: PendingToolCall,
): Promise<string> {
  const input = parseJsonObjectText(pending.argumentsJson) ?? {
    raw: pending.argumentsJson,
  };
  const handle = ctx.toolCall(pending.name, input, pending.name);
  const tool = LOCAL_TOOLS.find(
    (t) => t.definition.function.name === pending.name,
  );
  if (!tool) {
    const output = { error: `unknown tool ${pending.name}` };
    handle.fail(output);
    return JSON.stringify(output);
  }
  handle.inProgress();
  try {
    const output = await tool.execute(input, ctx, state);
    handle.complete(output);
    return JSON.stringify(output);
  } catch (error) {
    const output = {
      error: error instanceof Error ? error.message : String(error),
    };
    handle.fail(output);
    return JSON.stringify(output);
  }
}

/** A notice on the session's first turn (history holds just this prompt). */
function announceModelOnFirstTurn(ctx: TurnContext): void {
  if (
    ctx.history.filter(
      (e) => commandFromEventPayload(e.payload)?.type === "prompt",
    ).length === 1
  ) {
    ctx.notice("model", `backed by ${model} via OpenRouter`);
  }
}

/** Accumulates a round's token usage into the turn totals. */
function addUsage(
  totals: { input: number; output: number; seen: boolean },
  usage: Usage | undefined,
): void {
  if (!usage) return;
  totals.input += usage.inputTokens ?? 0;
  totals.output += usage.outputTokens ?? 0;
  totals.seen = true;
}

/** True when steering arrived during the stream AND another round is still
 * allowed — the guidance then lands in THIS turn. */
function wantsSteeringRound(
  ctx: TurnContext,
  messages: ChatMessage[],
  iteration: number,
): boolean {
  return drainSteering(ctx, messages) && iteration < MAX_TOOL_ITERATIONS - 1;
}

/** Runs one round's accumulated tool calls through the protocol lifecycle,
 * appending provider-native assistant + tool messages for the next round.
 * (The cross-turn rebuild in messagesFromHistory stays schema-independent;
 * this format is only for the live loop, which the model is trained on.) */
async function runToolRound(
  ctx: TurnContext,
  state: TurnState,
  messages: ChatMessage[],
  round: CompletionRound,
): Promise<void> {
  messages.push({
    role: "assistant",
    content: round.assistantText.length > 0 ? round.assistantText : null,
    tool_calls: round.toolCalls.map((pending) => ({
      id: pending.id,
      type: "function",
      function: { name: pending.name, arguments: pending.argumentsJson },
    })),
  });
  for (const pending of round.toolCalls) {
    const resultJson = await executeToolCall(ctx, state, pending);
    messages.push({
      role: "tool",
      tool_call_id: pending.id,
      content: resultJson,
    });
  }
}

/** One turn: tool-loop over streamed completions, steering incorporated at
 * round boundaries, artifacts and usage accumulated onto turnEnd. */
async function llmRunTurn(ctx: TurnContext): Promise<TurnResult | undefined> {
  // Cheap, model-free trigger for the one stop reason a real model can't
  // naturally produce on demand.
  if (contentText(ctx.prompt).trim() === "/decline") {
    return { stopReason: "declined" };
  }

  announceModelOnFirstTurn(ctx);

  const messages = messagesFromHistory(ctx);
  const state: TurnState = { artifacts: [] };
  const totals = { input: 0, output: 0, seen: false };

  for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
    drainSteering(ctx, messages);
    const round = await streamCompletion(ctx, messages);
    addUsage(totals, round.usage);

    if (round.toolCalls.length > 0) {
      await runToolRound(ctx, state, messages, round);
      continue;
    }
    if (round.assistantText.length > 0) {
      messages.push({ role: "assistant", content: round.assistantText });
    }

    // No tool calls: done — unless steering arrived during the stream, in
    // which case one more round lets the guidance land in THIS turn.
    if (!wantsSteeringRound(ctx, messages, iteration)) break;
  }

  if (state.artifacts.length > 0 || totals.seen) {
    const result: TurnResult = {};
    if (state.artifacts.length > 0) result.artifacts = state.artifacts;
    if (totals.seen) {
      result.usage = {
        inputTokens: totals.input,
        outputTokens: totals.output,
      };
    }
    return result;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Serve
// ---------------------------------------------------------------------------

const port = Number.parseInt(argValue("--port") ?? "4748", 10);
const token = argValue("--token");

const agentOptions: AgentServerOptions = {
  name: "llm-prototype",
  description: `portal.v1 prototype backed by ${model} via OpenRouter. Stateless: every turn is rebuilt from the session's event log. Tools: ${LOCAL_TOOLS.map((t) => t.definition.function.name).join(", ")}.`,
  capabilities: [
    "streaming",
    "toolEvents",
    "elicitation",
    "steering",
    "artifacts",
  ],
  hydration: "events",
  runTurn: llmRunTurn,
};
if (token !== undefined) agentOptions.bearerToken = token;
const agent = createAgentServer(agentOptions);

const server = Bun.serve({ port, fetch: agent.fetch });

console.log(
  `llm prototype (${model}) listening on http://localhost:${server.port}`,
);
console.log(`card: http://localhost:${server.port}/portal.v1/`);
if (token !== undefined) console.log("auth: bearer token required");
