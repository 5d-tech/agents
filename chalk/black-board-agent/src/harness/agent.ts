// The blackboard brain. It holds no state of its own; every turn reads what it
// needs from `ctx.history` (the durable log).
//
//   session opens   -> no model: install the board, greet
//   instant command -> no model: "faster", "stop", "clear"… go straight to the
//                      board as a "board.control" event (@agency/chalk/commands)
//   prompt          -> draw: the model writes SVG elements (@agency/chalk/svg);
//                      each is applied to the board the moment it completes and
//                      goes out as board.draw / board.erase (live controls as
//                      "board.control", also at once). Its <say> goes to chat.
//                      look: the board is rendered to a picture (raster.ts) and a
//                      vision model checks it against the request: <done/>, or
//                      fixes for the problems it names (which stream onto the
//                      board the same way).
//                      check: after fixes, it compares pictures from before and
//                      after; <undo/> puts the board back. So a turn is bounded
//                      (at most `looks` look-and-check rounds) and a fix can't
//                      leave the drawing worse. The chalk is still drawing while
//                      it looks, so a simple drawing rarely waits on it.
//                      When the drawing model itself can see (rt://info), it is
//                      the one that looks, and it is shown the board each pass.
//   scene declined  -> remove it; the chat goes on in text

import { describeControls, matchCommand } from "@agency/chalk/commands";
import type { TexRenderer } from "@agency/chalk/ink";
import type { Control } from "@agency/chalk/ops";
import {
  boardStrokes,
  inkMs,
  inkProblems,
  renderBoard,
} from "@agency/chalk/raster";
import { ElementStream, parseElement } from "@agency/chalk/svg";
import {
  type AgentEvent,
  type AgentServerOptions,
  type JsonValue,
  OPENING_TURN_ID,
  type SceneRejectedContext,
  type TurnContext,
  type TurnResult,
} from "@portal-protocol/core/v1";
import { BoardState } from "../board/state.ts";
import {
  CONTROL,
  DRAW,
  ERASE,
  LEGACY_OPS,
  LOOK,
  type LookData,
} from "../board/wire.ts";
import type { ChatMessage, ModelRole, StreamChat } from "./model.ts";
import {
  boardEvents,
  buildCheckMessages,
  buildLookMessages,
  buildMessages,
  currentRequest,
  promptText,
  requestChanges,
} from "./prompt.ts";
import type { Sees } from "./runtime.ts";

/** Old sessions' object-less ink (still replayed); new turns send board.draw etc. */
export const OPS_EVENT = LEGACY_OPS;
export const CONTROL_EVENT = CONTROL;
const GREETING = "The board is ready. Ask me to draw or write something.";

export interface BlackboardDeps {
  boardHtml: string;
  /** Show the latency readout in the scene. */
  debug: boolean;
  /** Default drawing pace for this agent (1 = normal). `pace` ops override it. */
  pace?: number;
  /** The model; undefined when no model access is configured. */
  streamChat?: StreamChat;
  /** Typesets LaTeX for `tex` objects (src/board/tex.ts); without it, tex shows as text. */
  tex?: TexRenderer;
  /** Rounds of looking at the board after drawing (default 1; 0 = never). Each
   * round's fixes are checked, and kept or undone. */
  looks?: number;
  /** Whether the drawing model can see images this turn (src/harness/runtime.ts).
   * Then it also does the looking. Default: no. */
  drawerSees?: (signal: AbortSignal) => Sees;
  /** Timing lines for each turn; default console.log. */
  log?: (line: string) => void;
}

/** The current board installation in the log, if any. */
export function currentSceneId(
  history: readonly AgentEvent[],
): string | undefined {
  let id: string | undefined;
  for (const event of history) {
    const p = event.payload;
    if (p.type === "setScene") id = p.sceneId;
    else if (p.type === "removeScene" && p.sceneId === id) id = undefined;
  }
  return id;
}

function say(ctx: TurnContext, text: string): void {
  const message = ctx.message();
  message.text(text);
  message.end();
}

function ensureBoard(ctx: TurnContext, deps: BlackboardDeps): string {
  const existing = currentSceneId(ctx.history);
  if (existing) return existing;
  const sceneId = ctx.newSceneId();
  ctx.setScene({
    sceneId,
    title: "Blackboard",
    html: deps.boardHtml,
    initialState: { debug: deps.debug, pace: deps.pace ?? 1 },
  });
  return sceneId;
}

const NO_MODEL =
  "I can't draw yet: no model is configured (set OPENROUTER_API_KEY locally; on Agency the platform provides one).";

async function runTurn(
  ctx: TurnContext,
  deps: BlackboardDeps,
): Promise<TurnResult | undefined> {
  const sceneId = ensureBoard(ctx, deps);
  if (ctx.turnId === OPENING_TURN_ID) {
    say(ctx, GREETING);
    return undefined;
  }
  const commands = matchCommand(promptText(ctx.prompt));
  if (commands) {
    ctx.custom(sceneId, CONTROL_EVENT, { controls: commands });
    say(ctx, describeControls(commands));
    return undefined;
  }
  if (!deps.streamChat) {
    say(ctx, NO_MODEL);
    return undefined;
  }
  return drawTurn(ctx, deps, deps.streamChat, sceneId);
}

/** One model call's effect on the board. */
interface Pass {
  /** draw: the drawing. look: its board events are marked as fixes. check:
   * only judges a look's fixes; it can't touch the board. */
  kind: "draw" | "look" | "check";
  /** Board changes it made, as short phrases ("drew #house.door"). */
  changes: string[];
  done: boolean;
  /** A look's critique (its first comment). */
  critique?: string;
  /** A check said the fixes made it worse. */
  undo?: boolean;
  /** The model wrote no text at all (it only thought, or the stream ended). */
  silent?: boolean;
}

/** One request: draw, then look at the board and fix what's wrong. */
async function drawTurn(
  ctx: TurnContext,
  deps: BlackboardDeps,
  streamChat: StreamChat,
  sceneId: string,
): Promise<TurnResult> {
  const log = deps.log ?? console.log;
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const spans: string[] = [];
  const send = (name: string, data: JsonValue) =>
    ctx.custom(sceneId, name, data);

  const board = BoardState.fold(boardEvents(ctx.history), deps.tex);
  // The board as the request found it, for the look to compare against.
  const atStart = board.snapshot();
  const request = currentRequest(ctx.history);
  const counters = new Map<string, number>();
  const nextId = (tag: string) => {
    let n = counters.get(tag) ?? 0;
    let id: string;
    do {
      n++;
      id = `${tag}${n}`;
    } while (board.has(id));
    counters.set(tag, n);
    return id;
  };
  const said: string[] = [];
  const skipped: string[] = [];
  const drawn = new Set<string>();
  let plan: string | undefined;
  let actions = 0;
  const usage = { inputTokens: 0, outputTokens: 0 };

  const take = (raw: string[], pass: Pass) => {
    for (const el of raw) {
      const stmt = parseElement(el, nextId);
      if (stmt.t === "skip") {
        if (stmt.reason)
          skipped.push(`${stmt.reason}: ${el.trim().slice(0, 80)}`);
        continue;
      }
      if (stmt.t === "say") {
        said.push(stmt.text);
        continue;
      }
      if (stmt.t === "plan") {
        if (pass.kind !== "draw")
          pass.critique ??= stmt.text.replace(/^(look|check)\s*:\s*/i, "");
        else plan ??= stmt.text;
        continue;
      }
      if (stmt.t === "done") {
        pass.done = true;
        continue;
      }
      if (stmt.t === "undo") {
        pass.undo = true;
        continue;
      }
      if (pass.kind === "check") {
        skipped.push(
          `a check can't change the board: ${el.trim().slice(0, 80)}`,
        );
        continue;
      }
      if (actions++ === 0) spans.push(`firstOp=${ms()}`);
      if (stmt.t === "control") {
        send(CONTROL_EVENT, { controls: [stmt.control] satisfies Control[] });
        continue;
      }
      const applied = board.apply(stmt);
      if (applied.cleared) {
        // A reply that opens with clear wipes at once, like the instant command;
        // a later clear waits its turn behind what's being drawn.
        actions === 1
          ? send(CONTROL_EVENT, {
              controls: [{ action: "clear" }] satisfies Control[],
            })
          : send(LEGACY_OPS, { ops: [{ op: "clear" }] });
        pass.changes.push("cleared");
      }
      for (const event of applied.events) {
        send(
          event.name,
          pass.kind === "draw" ? event.data : { ...event.data, fix: true },
        );
        if (event.name === DRAW) {
          if (event.data.id) drawn.add(event.data.id);
          pass.changes.push(`drew #${event.data.id}`);
        } else {
          const ids = event.name === ERASE ? event.data.ids : [];
          pass.changes.push(`erased ${ids.map((i) => `#${i}`).join(" ")}`);
        }
      }
      if (applied.note) skipped.push(applied.note);
    }
  };

  /** One model call streamed onto the board. */
  const run = async (
    messages: ChatMessage[],
    role: ModelRole,
    label: string,
    kind: Pass["kind"],
  ): Promise<Pass> => {
    const pass: Pass = { kind, changes: [], done: false };
    const elements = new ElementStream();
    let first = true;
    for await (const part of streamChat(messages, ctx.signal, role)) {
      if (part.kind === "reasoning") continue;
      if (part.kind === "usage") {
        usage.inputTokens += part.inputTokens ?? 0;
        usage.outputTokens += part.outputTokens ?? 0;
        continue;
      }
      if (first) {
        spans.push(`${label}Token=${ms()}`);
        first = false;
      }
      take(elements.push(part.text), pass);
    }
    take(elements.end(), pass);
    spans.push(`${label}Done=${ms()}`);
    pass.silent = first;
    return pass;
  };

  // A drawing model that can see looks too, and is shown the board each pass.
  // The drawing starts on the last answer; the look waits for this turn's.
  const asked = deps.drawerSees?.(ctx.signal);
  const sees = asked?.now ?? false;
  const picture = (grid = true) => renderBoard(board.items(), { grid });
  let failure: string | undefined;
  let drawPass: Pass | undefined;
  try {
    spans.push(`request=${ms()}${sees ? " sees" : ""}`);
    drawPass = await run(
      buildMessages(
        ctx.history,
        board,
        sees && board.size ? picture() : undefined,
      ),
      "draw",
      "draw",
      "draw",
    );
    if (drawPass.silent)
      failure = "the model thought it over but wrote nothing";
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    failure = error instanceof Error ? error.message : String(error);
  }
  // The chat reply goes out now; the look below only touches the board.
  const text = failure
    ? `Sorry, I couldn't draw that: ${failure}.`
    : said.join(" ");
  if (text) say(ctx, text);
  said.length = 0;

  const looks = deps.looks ?? 1;
  const fixed: string[] = [];
  let lookNote = "";
  if (!failure && drawPass?.changes.length && board.size && looks > 0) {
    const chalkMs = inkMs(
      boardStrokes(board.items().filter((i) => drawn.has(i.id))),
    );
    spans.push(`chalk≈${chalkMs}`);
    const lookRole: ModelRole =
      ((await asked?.fresh) ?? sees) ? "draw" : "look";
    for (let round = 1; round <= looks; round++) {
      const measured = inkProblems(board.items());
      const record = (data: Omit<LookData, "round" | "measured">) =>
        send(LOOK, { round, measured, ...data } satisfies LookData);
      let kind: Pass["kind"] = "look";
      try {
        const before = board.snapshot();
        const beforePng = picture();
        const start = atStart.size
          ? renderBoard([...atStart.values()], { grid: true })
          : undefined;
        const changes = start
          ? requestChanges(atStart.values(), board)
          : undefined;
        const look = await run(
          buildLookMessages({
            request,
            board,
            png: beforePng,
            plan,
            fixed,
            measured,
            start,
            changes,
          }),
          lookRole,
          `look${round}`,
          "look",
        );
        record({
          kind,
          critique: look.critique ?? (look.changes.length ? "" : "fine"),
          fixes: look.changes.length,
        });
        lookNote += ` look${round}: ${look.critique ?? "-"}`;
        if (!look.changes.length) break;
        // Check the fix against the board before it: keep it, or put it back.
        kind = "check";
        const check = await run(
          buildCheckMessages({
            request,
            critique: look.critique,
            fixed: look.changes,
            before: beforePng,
            after: picture(),
          }),
          lookRole,
          `check${round}`,
          "check",
        );
        if (check.undo) {
          const events = board.restore(before);
          for (const event of events)
            send(event.name, { ...event.data, fix: true });
          record({
            kind,
            critique: check.critique ?? "worse",
            fixes: events.length,
            undone: true,
          });
          lookNote += ` check${round}: undone (${check.critique ?? "-"})`;
          // Looking again would likely find the same thing and try the same fix.
          break;
        }
        fixed.push(...look.changes);
        record({ kind, critique: check.critique ?? "kept", fixes: 0 });
        lookNote += ` check${round}: kept`;
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        // A look that fails leaves the drawing as it is; a check that fails keeps the fix.
        const message = error instanceof Error ? error.message : String(error);
        record({ kind, critique: "", fixes: 0, error: message });
        lookNote += ` ${kind}Failed: ${message}`;
        break;
      }
    }
  }
  spans.push(`done=${ms()}`);
  log(
    `[turn ${ctx.turnId}] actions=${actions} ${spans.join(" ")}${fixed.length ? ` fixes: ${fixed.join(", ")}` : ""}${lookNote}${skipped.length ? ` skipped: ${skipped.join(" | ")}` : ""}`,
  );
  // A look rarely talks, but if it did, pass it on.
  if (said.length) say(ctx, said.join(" "));
  return { usage };
}

function onSceneRejected(ctx: SceneRejectedContext): void {
  if (ctx.currentSceneId === ctx.input.sceneId)
    ctx.removeScene(ctx.input.sceneId);
}

export function blackboardAgent(
  deps: BlackboardDeps,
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
    name: "Blackboard",
    description: "Draws and writes on a live blackboard as you ask.",
    capabilities: ["scene.v1"],
    hydration: "events",
    // Never sent to a model; it only starts the opening turn.
    openingPrompt: "Open the board.",
    runTurn: (ctx) => runTurn(ctx, deps),
    onSceneRejected,
  };
}
