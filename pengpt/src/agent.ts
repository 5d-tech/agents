// The agent: a model that can think but not speak, and a pen.
//
//   session opens -> no model: the page is installed and the pen writes a
//                    greeting.
//   prompt        -> the model reads the conversation and calls its two
//                    tools: `pengpt` (PenGPT writes or draws, here in this
//                    process) and `clear`. Each word and each stroke goes to
//                    the page the moment the pen finishes it. The model's
//                    own text is never shown; if it used no tool, the pen
//                    writes its text.
//   no scene      -> (declined, or a client that shows none) what the pen
//                    makes goes into the chat as pictures.
//
// It keeps no state: every turn reads what it needs from `ctx.history`.

import {
  type ChatMessage,
  completeWithToolRounds,
  type PendingToolCall,
  readNumber,
  readString,
} from "@5d-tech/agent-core";
import {
  type AgentEvent,
  type AgentServerOptions,
  contentText,
  htmlBlock,
  type JsonObject,
  OPENING_TURN_ID,
  type SceneRejectedContext,
  type TurnContext,
  type TurnResult,
} from "@portal-protocol/core/v1";
import SYSTEM from "../SYSTEM.md" with { type: "text" };
import { CLEAR_TOOL, type Complete, PEN_TOOL } from "./model.ts";
import {
  CLEAR,
  inkOf,
  LINE,
  type Made,
  STROKE,
  type StrokeData,
  svgOf,
  WORD,
  type WordData,
} from "./page.ts";
import type { PenGPT } from "./pen/engine.ts";
import { plainText } from "./pen/engine.ts";

/** What the pen writes when a chat opens. */
export const GREETING =
  "Hello! I can only talk with this pen. Ask me anything.";
const NO_MODEL = "I have a pen but no model to think with.";
/** Words in one `write` call; more are cut off. */
const MAX_WORDS = 60;
/** Characters of a `draw` caption. */
const MAX_CAPTION = 160;
/** Rounds of tool calls in one turn. */
const MAX_ROUNDS = 8;
/** Earlier prompts the model is shown. */
const MAX_HISTORY = 24;

export interface PenAgentDeps {
  /** The scene document (dist/page.html). */
  pageHtml: string;
  pen: PenGPT;
  /** The model; undefined when no model access is configured. */
  complete?: Complete;
  /** Seeds for the pen; default random. Tests pass a counter. */
  seed?: () => number;
  log?: (line: string) => void;
}

/** Where a session's page stands. */
export interface PageState {
  /** The installation in the log, if any. */
  sceneId: string | undefined;
  /** Whether the person, or their client, ever refused one. */
  refused: boolean;
}

/** The page's state, read from the log. */
export function sceneState(history: readonly AgentEvent[]): PageState {
  let sceneId: string | undefined;
  let refused = false;
  for (const event of history) {
    const p = event.payload;
    if (p.type === "setScene") sceneId = p.sceneId;
    else if (p.type === "removeScene" && p.sceneId === sceneId)
      sceneId = undefined;
    else if (p.type === "echoCommand" && p.command.type === "sceneRejected")
      refused = true;
  }
  return { sceneId, refused };
}

/** The system prompt, with the facts of this pen filled in. */
export function systemPrompt(pen: PenGPT): string {
  return SYSTEM.replace("{{HANDS}}", String(pen.hands.length - 1)).replace(
    "{{GREETING}}",
    GREETING,
  );
}

/**
 * The conversation so far as the model sees it: each prompt, then the tool
 * calls the model answered it with and what the pen reported. Read from
 * the log's `toolCall` events, so it survives a restart.
 */
export function conversation(
  history: readonly AgentEvent[],
  turnId: string,
): ChatMessage[] {
  interface Call {
    id: string;
    name: string;
    input: JsonObject;
    result: string | undefined;
  }
  const turns: { prompt: string; calls: Map<string, Call> }[] = [];
  const byTurn = new Map<
    string,
    { prompt: string; calls: Map<string, Call> }
  >();
  for (const event of history) {
    const p = event.payload;
    if (p.type === "echoCommand" && p.command.type === "prompt") {
      const id = p.command.turnId;
      if (id === OPENING_TURN_ID || id === turnId) continue;
      const turn = { prompt: contentText(p.command.content), calls: new Map() };
      turns.push(turn);
      byTurn.set(id, turn);
    } else if (p.type === "toolCall") {
      const turn = byTurn.get(p.turnId);
      if (!turn) continue;
      const call: Call = turn.calls.get(p.toolCallId) ?? {
        id: p.toolCallId,
        name: p.toolName,
        input: {},
        result: undefined,
      };
      if (p.input) call.input = p.input;
      const result = readString(p.output?.result);
      if (result !== undefined) call.result = result;
      turn.calls.set(p.toolCallId, call);
    }
  }
  const messages: ChatMessage[] = [];
  for (const turn of turns.slice(-MAX_HISTORY)) {
    messages.push({ role: "user", content: turn.prompt });
    const calls = [...turn.calls.values()];
    if (calls.length === 0) continue;
    messages.push({
      role: "assistant",
      content: null,
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.input) },
      })),
    });
    for (const call of calls)
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: call.result ?? "The pen was interrupted.",
      });
  }
  return messages;
}

/** One turn's use of the pen. */
class Desk {
  /** Things the pen put down this turn. */
  made = 0;
  readonly #ctx: TurnContext;
  readonly #deps: PenAgentDeps;
  readonly #sceneId: string | undefined;
  #runs = 0;

  constructor(
    ctx: TurnContext,
    deps: PenAgentDeps,
    sceneId: string | undefined,
  ) {
    this.#ctx = ctx;
    this.#deps = deps;
    this.#sceneId = sceneId;
  }

  /** A picture of one thing in the chat, for a session with no page. */
  #card(made: Made): void {
    const height =
      made.kind === "draw"
        ? 480
        : Math.min(
            500,
            Math.round(
              (480 * (LINE.top + 300 + lines(made) * LINE.height)) /
                (LINE.width + 500),
            ),
          );
    const message = this.#ctx.message();
    message.end([htmlBlock(svgOf(made), { height })]);
  }

  /** Wipes the page. */
  clear(): string {
    if (this.#sceneId) this.#ctx.custom(this.#sceneId, CLEAR, {});
    return "The page is empty.";
  }

  /** Writes text by hand; returns what to tell the model. */
  async write(text: string, hand: number, loose: number): Promise<string> {
    const { pen } = this.#deps;
    const name = pen.hands[hand] ?? pen.hands[0] ?? "";
    const all = plainText(text).split(" ").filter(Boolean);
    const words = all.slice(0, MAX_WORDS);
    if (words.length === 0)
      return "There was nothing to write: give ASCII text.";
    const run = `${this.#ctx.turnId}.${++this.#runs}`;
    const ink = inkOf(name);
    const made: Made & { kind: "write" } = { kind: "write", ink, words: [] };
    const missed: string[] = [];
    for await (const word of pen.write(words.join(" "), {
      hand: name,
      loose,
      seed: this.#seed(),
      signal: this.#ctx.signal,
    })) {
      if (word.strokes.length === 0) {
        missed.push(word.word);
        continue;
      }
      made.words.push({ width: word.width, strokes: word.strokes });
      if (this.#sceneId)
        this.#ctx.custom(this.#sceneId, WORD, {
          run,
          ink,
          width: word.width,
          strokes: word.strokes,
        } satisfies WordData);
    }
    if (made.words.length) {
      this.made++;
      if (!this.#sceneId) this.#card(made);
    }
    const notes = [`Wrote ${made.words.length} of ${words.length} words.`];
    if (missed.length)
      notes.push(
        `The pen could not write: ${missed.join(", ")}. Shorter, plainer words work better.`,
      );
    if (all.length > words.length)
      notes.push(
        `The last ${all.length - words.length} words were cut: write less at a time.`,
      );
    return notes.join(" ");
  }

  /** Draws a caption; returns what to tell the model. */
  async draw(
    caption: string,
    guidance: number | undefined,
    ink: number | undefined,
  ): Promise<string> {
    const { pen } = this.#deps;
    const run = `${this.#ctx.turnId}.${++this.#runs}`;
    const made: Made & { kind: "draw" } = { kind: "draw", strokes: [] };
    for await (const points of pen.draw(caption, {
      guidance,
      ink,
      seed: this.#seed(),
      signal: this.#ctx.signal,
    })) {
      made.strokes.push(points);
      if (this.#sceneId)
        this.#ctx.custom(this.#sceneId, STROKE, {
          run,
          points,
        } satisfies StrokeData);
    }
    if (made.strokes.length === 0)
      return "The pen drew nothing for that caption. Try a simpler one.";
    this.made++;
    if (!this.#sceneId) this.#card(made);
    return `Drew it in ${made.strokes.length} strokes. You cannot see it; it may or may not look right.`;
  }

  #seed(): number {
    return this.#deps.seed?.() ?? Math.floor(Math.random() * 2 ** 31);
  }
}

/** How many line breaks a paragraph has when set LINE.width wide. */
function lines(made: Made & { kind: "write" }): number {
  let x = 0;
  let line = 0;
  for (const word of made.words) {
    if (x > 0 && x + word.width > LINE.width) {
      x = 0;
      line++;
    }
    x += word.width + LINE.space;
  }
  return line;
}

/** A number argument inside [lo, hi], or undefined when it is not given. */
function between(
  value: JsonObject[string] | undefined,
  lo: number,
  hi: number,
): number | undefined {
  const n = readNumber(value);
  return n === undefined ? undefined : Math.min(hi, Math.max(lo, n));
}

/** Runs one tool call of the model, with its card in the log. */
async function answer(
  ctx: TurnContext,
  desk: Desk,
  deps: PenAgentDeps,
  call: PendingToolCall,
): Promise<string> {
  const args = call.args ?? {};
  const card = ctx.toolCall(call.name, args);
  card.inProgress();
  const finish = (result: string, ok = true) => {
    ok ? card.complete({ result }) : card.fail({ result });
    return result;
  };
  if (call.name === CLEAR_TOOL) return finish(desk.clear());
  if (call.name !== PEN_TOOL)
    return finish(
      `There is no tool ${call.name}: only pengpt and clear.`,
      false,
    );
  const mode = readString(args.mode);
  const text = readString(args.text)?.trim() ?? "";
  if (!text)
    return finish("Give the text to write or the caption to draw.", false);
  try {
    if (mode === "write") {
      const hand = Math.round(
        between(args.hand, 0, deps.pen.hands.length - 1) ?? 0,
      );
      return finish(
        await desk.write(text, hand, between(args.loose, 0, 0.7) ?? 0),
      );
    }
    if (mode === "draw") {
      const ink = between(args.ink, 1, 14);
      return finish(
        await desk.draw(
          text.slice(0, MAX_CAPTION),
          between(args.guidance, 1, 4),
          ink === undefined ? undefined : Math.round(ink),
        ),
      );
    }
  } catch (error) {
    if (ctx.signal.aborted) {
      card.fail({ result: "The pen was interrupted." });
      throw error;
    }
    const reason = error instanceof Error ? error.message : String(error);
    (deps.log ?? console.error)(`[pen] ${reason}`);
    return finish(`The pen failed: ${reason}`, false);
  }
  return finish('mode must be "write" or "draw".', false);
}

/** The page for this session: installed once, never again after a refusal. */
function ensurePage(ctx: TurnContext, deps: PenAgentDeps): string | undefined {
  const { sceneId, refused } = sceneState(ctx.history);
  if (sceneId || refused) return sceneId;
  const fresh = ctx.newSceneId();
  ctx.setScene({ sceneId: fresh, title: "PenGPT", html: deps.pageHtml });
  return fresh;
}

async function runTurn(
  ctx: TurnContext,
  deps: PenAgentDeps,
): Promise<TurnResult | undefined> {
  const desk = new Desk(ctx, deps, ensurePage(ctx, deps));
  if (ctx.turnId === OPENING_TURN_ID) {
    await desk.write(GREETING, 0, 0);
    return undefined;
  }
  const complete = deps.complete;
  if (!complete) {
    ctx.notice(
      "model",
      "No model is configured: set OPENROUTER_API_KEY locally; on a host the model broker provides one.",
      "error",
    );
    await desk.write(NO_MODEL, 0, 0);
    return undefined;
  }
  const usage = { inputTokens: 0, outputTokens: 0 };
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(deps.pen) },
    ...conversation(ctx.history, ctx.turnId),
    { role: "user", content: contentText(ctx.prompt) },
  ];
  const reply = await completeWithToolRounds({
    signal: ctx.signal,
    messages,
    maxRounds: MAX_ROUNDS,
    // There is no output tool: the turn ends when the model stops calling.
    outputTool: "",
    isFinal: () => false,
    complete: async (all, signal) => {
      const next = await complete(all, signal);
      usage.inputTokens += next.inputTokens;
      usage.outputTokens += next.outputTokens;
      return next;
    },
    answer: (call) => answer(ctx, desk, deps, call),
  });
  // A model that only talked said nothing: its words go through the pen.
  if (desk.made === 0 && reply.text.trim()) await desk.write(reply.text, 0, 0);
  return { usage };
}

/** A refused page is removed; the session goes on in the chat. */
function onSceneRejected(ctx: SceneRejectedContext): void {
  if (ctx.currentSceneId === ctx.input.sceneId)
    ctx.removeScene(ctx.input.sceneId);
}

/** The agent, as options for `createAgentServer`. */
export function penAgent(
  deps: PenAgentDeps,
): Pick<
  AgentServerOptions,
  | "name"
  | "description"
  | "capabilities"
  | "hydration"
  | "runTurn"
  | "onSceneRejected"
  | "openingPrompt"
> {
  return {
    name: "PenGPT",
    description: "Answers only in handwriting and small drawings.",
    capabilities: ["scene.v1"],
    hydration: "events",
    // Never sent to a model; it only starts the opening turn.
    openingPrompt: "Open the page.",
    runTurn: (ctx) => runTurn(ctx, deps),
    onSceneRejected,
  };
}
