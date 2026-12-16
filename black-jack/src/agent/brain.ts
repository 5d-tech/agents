// The Portal brain: what each turn does. It is built only on the protocols
// SDK (`@portal-protocol/core/v1`): createAgentServer options, turn contexts, scene
// output, notices, and idle output for banter.
//
// The agent is a small casino: blackjack (this file's own path, with the
// coach and the LLM teacher) and the tables in src/casino/tables.ts, each a
// GameModule. One scene shows the floor or the table the player sits at.
//
//   casino.switch -> sit at a table (or go back to the floor). A table's
//                    first visit starts its game with a seed notice; every
//                    table keeps its game while the player is away.
//   <prefix>.*    -> another table's command, through its module (bc.*).
//   chat prompt   -> away from blackjack: the model sees only the current
//                    table's rules sheet and facts (src/casino/chat.ts).
//
//   opening turn  -> new blackjack game (seed recorded in a notice), install
//                    the scene on the floor, greet. No model call.
//   scene command -> reduce() through the engine, emit one bj.state with the
//                    cues, end the turn. No model call. Banter, if any, is
//                    requested after the turn and arrives as idle bj.say.
//   bj.newGame    -> fresh seed + notice, back to the intro page.
//   chat prompt   -> model (or canned) answer from engine facts; reopens the
//                    table if it was declined or set aside.
//   scene decline -> remove the scene; the game is kept in the log.
//
// The LLM teacher (when a tool-capable model is configured) runs in its own
// lane between turns (src/games/blackjack/teacher/lane.ts). Turns stay instant: they apply
// the learner's input, then hand the lane a trigger.

import { createHash } from "node:crypto";
import {
  type AgentServer,
  type AgentServerOptions,
  type CustomTurnContext,
  contentText,
  OPENING_TURN_ID,
  type SceneRejectedContext,
  type TurnContext,
} from "@portal-protocol/core/v1";
import { cannedTableReply, tableChatMessages } from "../casino/chat.ts";
import { CASINO_STATE, readGame, SWITCH_COMMAND } from "../casino/contract.ts";
import type { BoundTable, GameId } from "../casino/module.ts";
import { boundTable, tableForCommand } from "../casino/tables.ts";
import { casinoInit, casinoState } from "../casino/view.ts";
import { cleanLine } from "../dealer/guard.ts";
import type { TeachEvent } from "../games/blackjack/contract/teach.ts";
import {
  CMD,
  EVENT_SAY,
  EVENT_STATE,
  type SayEvent,
  type TableView,
} from "../games/blackjack/contract/view.ts";
import { type Banter, banterFacts } from "../games/blackjack/dealer/banter.ts";
import { decksRemaining, trueCount } from "../games/blackjack/engine/game.ts";
import { indexCount } from "../games/blackjack/engine/strategy.ts";
import { parseRules, reduce, startGame } from "../games/blackjack/table.ts";
import {
  createTeacherLane,
  type TeacherLane,
} from "../games/blackjack/teacher/lane.ts";
import { tableView } from "../games/blackjack/view.ts";
import {
  type Json,
  type JsonRecord,
  readRecord,
  toJson,
} from "../shared/json.ts";
import type { ChatMessage, Complete, CompleteTools } from "./model.ts";
import type { Prompts } from "./prompts.ts";
import { type SceneFolder, sceneFilesFor } from "./scene-files.ts";
import { GAME_NOTICE, SessionCache, type SessionState } from "./state.ts";

export const GREETING =
  "I'm Delphine, your dealer tonight. Three tables are open: blackjack, Texas Hold'em and baccarat. Pick one on the floor. At blackjack I can also teach you to count cards.";

export interface BrainDeps {
  prompts: Prompts;
  /** The built scene app (dist/scene), read once at start. Each session
   * publishes its large text files the first time it installs the scene
   * (src/agent/scene-files.ts). */
  scene: SceneFolder;
  /** The model, or undefined when no model access is configured. */
  complete?: Complete;
  banter?: Banter;
  /** The teacher's tool-calling model; without it the scripted coach teaches. */
  completeTools?: CompleteTools;
  /** Teacher lane limits (tests shorten them). */
  teacherOptions?: {
    maxRounds?: number;
    timeoutMs?: number;
    log?: (line: string) => void;
  };
  /** Receives the teacher lane once it exists (tests wait on it). */
  onTeacher?: (lane: TeacherLane) => void;
  /** A fresh random seed per game. Tests pin it. */
  newSeed?: () => string;
  /** Sends idle output; set once the server exists (see main.ts). */
  server?: () => AgentServer | undefined;
}

type AnyTurn = TurnContext | CustomTurnContext;

function randomSeed(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Scene data must be plain JSON: optional fields left `undefined` would be
 * refused by the SDK's validator, so the view is normalized first. */
function wire(view: TableView): Json {
  return toJson(view);
}

function say(ctx: AnyTurn, text: string): void {
  const message = ctx.message();
  message.text(text);
  message.end();
}

export function blackjackAgent(
  deps: BrainDeps,
): Pick<
  AgentServerOptions,
  | "name"
  | "description"
  | "capabilities"
  | "hydration"
  | "openingPrompt"
  | "runTurn"
  | "runCustomTurn"
  | "onSceneRejected"
> {
  const cache = new SessionCache();
  const newSeed = deps.newSeed ?? randomSeed;
  /** The newest session state per session, shared by the turn lane and the
   * teacher lane. The log fold reproduces it (see state.ts). */
  const live = new Map<string, SessionState>();
  const teacher = deps.completeTools
    ? createTeacherLane({
        complete: deps.completeTools,
        prompts: {
          persona: deps.prompts.persona,
          teacher: deps.prompts.teacher,
        },
        live: (sessionId) => live.get(sessionId),
        publish: (sessionId, sceneId, name, data: TeachEvent) => {
          const server = deps.server?.();
          if (!server) throw new Error("no server");
          return server.custom(sessionId, sceneId, name, toJson(data));
        },
        ...deps.teacherOptions,
      })
    : undefined;
  if (teacher) deps.onTeacher?.(teacher);

  /** Installs the table scene with the current state as its baseline. The
   * session's first install publishes the scene's session files first. */
  async function installScene(
    ctx: AnyTurn,
    session: SessionState,
    cues: TableView["cues"] = [],
  ): Promise<string> {
    const sceneId = `table-${ctx.turnId}`;
    const files = await sceneFilesFor(deps.scene, ctx);
    ctx.setScene({
      sceneId,
      title: "Black Jack",
      entry: "index.html",
      files,
      initialState: casinoInit(session, cues),
    });
    session.sceneId = sceneId;
    session.view = "scene";
    return sceneId;
  }

  function emitState(
    ctx: AnyTurn,
    session: SessionState,
    view: TableView,
  ): void {
    if (session.sceneId) ctx.custom(session.sceneId, EVENT_STATE, wire(view));
  }

  function lastSequence(ctx: AnyTurn): number | undefined {
    return ctx.history[ctx.history.length - 1]?.sequence;
  }

  return {
    name: "black-jack",
    description:
      "Blackjack with Delphine, a theatrical dealer who can teach you to count cards (Hi-Lo) while you play. Play money only.",
    capabilities: ["scene.v1"],
    hydration: "events",
    openingPrompt: "Open the table.",

    async runTurn(ctx) {
      const session = cache.sessionFor(ctx.sessionId, ctx.history);
      if (ctx.turnId === OPENING_TURN_ID || !session.table.game) {
        const cues = newGameWithNotice(ctx, session);
        await installScene(ctx, session, cues);
        say(ctx, GREETING);
        cache.remember(ctx.sessionId, lastSequence(ctx), session);
        return undefined;
      }
      live.set(ctx.sessionId, session);
      const text = contentText(ctx.prompt).trim();
      if (!session.sceneId) await installScene(ctx, session);
      else if (
        session.view === "chat" &&
        /\b(table|play|deal|show|back)\b/i.test(text)
      ) {
        ctx.setSceneView(session.sceneId, "scene");
        session.view = "scene";
      }
      if (session.current !== "blackjack") {
        say(ctx, await tableChat(ctx, session, text));
        cache.remember(ctx.sessionId, lastSequence(ctx), session);
        return undefined;
      }
      if (teacher && session.table.teach.active && text) {
        // The teacher answers at the table, so this turn doesn't hold it.
        teacher.trigger(ctx.sessionId, [{ kind: "said", text }]);
        say(ctx, "Let me show you at the table.");
        cache.remember(ctx.sessionId, lastSequence(ctx), session);
        return undefined;
      }
      const reply = await chatReply(ctx, session, text);
      say(ctx, reply);
      cache.remember(ctx.sessionId, lastSequence(ctx), session);
      return undefined;
    },

    async runCustomTurn(ctx) {
      const session = cache.sessionFor(ctx.sessionId, ctx.history.slice(0, -1));
      const { name, data, sceneId } = ctx.input;
      // The command came from this scene; make sure the session agrees.
      session.sceneId = sceneId;
      live.set(ctx.sessionId, session);
      if (name === SWITCH_COMMAND) {
        switchTable(ctx, session, readGame(readRecord(data).game));
        cache.remember(ctx.sessionId, lastSequence(ctx), session);
        return undefined;
      }
      const other = tableForCommand(session.tables, name);
      if (other) {
        const outcome =
          name === other.newGameCommand
            ? newTableGame(ctx, other, readRecord(data).rules)
            : other.reduce(name, data, deps.prompts.tables[other.id].lines);
        if (session.sceneId)
          ctx.custom(session.sceneId, other.stateEvent, outcome.view());
        cache.remember(ctx.sessionId, lastSequence(ctx), session);
        return undefined;
      }
      let view: TableView;
      let moment: ReturnType<typeof reduce>["moment"];
      let triggers: NonNullable<ReturnType<typeof reduce>["teach"]> = [];
      // Teach ops this turn logs (activation) come after its input echo; the
      // cache must remember the session as of the last of them.
      let remembered = lastSequence(ctx);
      if (name === CMD.newGame) {
        const cues = newGameWithNotice(ctx, session, readRecord(data).rules);
        view = tableView(session.table, cues);
      } else {
        const applied = reduce(session.table, name, data, deps.prompts.lines, {
          teacher: !!teacher,
        });
        moment = applied.moment;
        triggers = applied.teach ?? [];
        if (teacher && triggers.some((t) => t.kind === "stopped"))
          teacher.stop(ctx.sessionId);
        const table = session.table;
        if (
          teacher &&
          table.coach.enabled &&
          !table.teach.active &&
          table.game &&
          table.game.phase !== "intro"
        ) {
          const event = teacher.activate(ctx.sessionId);
          if (event?.sequence !== undefined) remembered = event.sequence;
        }
        view = tableView(session.table, applied.cues, applied.refused);
      }
      emitState(ctx, session, view);
      cache.remember(ctx.sessionId, remembered, session);
      if (teacher && triggers.length) {
        const sessionId = ctx.sessionId;
        queueMicrotask(() => teacher.trigger(sessionId, triggers));
      }
      // After the turn: optional model banter, delivered as idle output.
      // While the teacher is teaching, banter keeps to the big moments only,
      // so it never talks over a lesson.
      const quiet = session.table.teach.active && !moment?.notable;
      if (moment && deps.banter && session.sceneId && !quiet) {
        const sessionId = ctx.sessionId;
        const target = session.sceneId;
        queueMicrotask(() => {
          void deps.banter?.request({
            sessionId,
            sceneId: target,
            view,
            moment,
          });
        });
      }
      return undefined;
    },

    onSceneRejected(ctx: SceneRejectedContext) {
      if (ctx.currentSceneId !== ctx.input.sceneId) return;
      ctx.removeScene(ctx.input.sceneId);
      cache.forget(ctx.sessionId);
    },
  };

  /** Seats the player at `game` (null: the floor). A table's first visit
   * starts its game; every table keeps its game while the player is away. */
  function switchTable(
    ctx: AnyTurn,
    session: SessionState,
    game: GameId | null,
  ): void {
    if (session.current === "blackjack" && game !== "blackjack")
      teacher?.stop(ctx.sessionId);
    session.current = game;
    session.switches += 1;
    const target = session.sceneId;
    if (!target) return;
    const table =
      game && game !== "blackjack"
        ? boundTable(session.tables, game)
        : undefined;
    if (table && !table.hasGame())
      ctx.custom(target, table.stateEvent, newTableGame(ctx, table).view());
    ctx.custom(target, CASINO_STATE, toJson(casinoState(session)));
  }

  /** A new game at another table, its seed recorded in a notice first. */
  function newTableGame(ctx: AnyTurn, table: BoundTable, rules?: Json) {
    const seed = newSeed();
    const gameId = `${table.id}-${createHash("sha256").update(seed).digest("hex").slice(0, 10)}`;
    const resolved = table.resolveRules(rules);
    ctx.notice(
      table.notice,
      JSON.stringify({ gameId, seed, rules: resolved }),
      "info",
    );
    return table.start(
      gameId,
      seed,
      resolved,
      deps.prompts.tables[table.id].lines,
    );
  }

  /** A chat answer on the floor or at a table other than blackjack. */
  async function tableChat(
    ctx: TurnContext,
    session: SessionState,
    text: string,
  ): Promise<string> {
    if (deps.complete) {
      const messages = tableChatMessages(
        deps.prompts,
        session,
        recentChat(ctx),
        text,
      );
      try {
        const answer = await deps.complete(messages, {
          signal: ctx.signal,
          timeoutMs: 30_000,
          maxTokens: 400,
          temperature: 0.8,
        });
        const cleaned = cleanLine(answer, 1200);
        if (cleaned) return cleaned;
      } catch (error) {
        if (ctx.signal.aborted) throw error;
      }
    }
    return cannedTableReply(session);
  }

  /** newGame + the notice carrying the seed in `details` (the SDK's
   * ctx.notice has no details argument, so the notice is written with the
   * seed in the message too and parsed back; see the sufficiency log). */
  function newGameWithNotice(
    ctx: AnyTurn,
    session: SessionState,
    rules?: Json,
  ): TableView["cues"] {
    const seed = newSeed();
    // The id is a one-way hash of the seed: it names the game in the public
    // state without revealing anything that could reproduce the shoe.
    const gameId = `g-${createHash("sha256").update(seed).digest("hex").slice(0, 10)}`;
    const resolved = parseRules(rules);
    ctx.notice(
      GAME_NOTICE,
      JSON.stringify({ gameId, seed, rules: resolved }),
      "info",
    );
    return startGame(session.table, gameId, seed, resolved, deps.prompts.lines)
      .cues;
  }

  async function chatReply(
    ctx: TurnContext,
    session: SessionState,
    text: string,
  ): Promise<string> {
    const view = tableView(session.table);
    const facts = chatFacts(session, view);
    if (deps.complete) {
      const history = recentChat(ctx);
      const messages: ChatMessage[] = [
        {
          role: "system",
          content: `${deps.prompts.persona}\n\n${deps.prompts.coachVoice}\n\n${deps.prompts.chat}`,
        },
        ...history,
        {
          role: "user",
          content: `Table facts (JSON, computed by the game engine):\n${JSON.stringify(facts)}\n\nPlayer: ${text}`,
        },
      ];
      try {
        const answer = await deps.complete(messages, {
          signal: ctx.signal,
          timeoutMs: 30_000,
          maxTokens: 400,
          temperature: 0.8,
        });
        const cleaned = cleanLine(answer, 1200);
        if (cleaned) return cleaned;
      } catch (error) {
        if (ctx.signal.aborted) throw error;
      }
    }
    return cannedReply(session, text);
  }
}

/** The engine's facts for a chat answer. Counts are included: the player
 * asked, and they are computed from the real shoe. */
function chatFacts(session: SessionState, view: TableView): JsonRecord {
  const game = session.table.game;
  const facts = banterFacts(view, {
    kind: "round",
    notable: false,
  });
  facts.rules = view.rules.summary;
  facts.coachOverlay = view.coach
    ? { stage: view.coach.stage, stageName: view.coach.stageName }
    : "off";
  if (game) {
    facts.count = {
      running: game.count.running,
      trueCount: Math.round(trueCount(game) * 10) / 10,
      trueIndex: indexCount(trueCount(game)),
      decksLeft: Math.round(decksRemaining(game) * 2) / 2,
    };
  }
  return facts;
}

function recentChat(ctx: TurnContext): ChatMessage[] {
  let messages: ChatMessage[] = [];
  for (const event of ctx.history.slice(0, -1)) {
    const p = event.payload;
    // A context holds one table: the conversation starts at the last switch.
    if (
      p.type === "echoCommand" &&
      p.command.type === "custom" &&
      p.command.name === SWITCH_COMMAND
    ) {
      messages = [];
      continue;
    }
    if (
      p.type === "echoCommand" &&
      p.command.type === "prompt" &&
      event.sender?.kind !== "system"
    )
      messages.push({ role: "user", content: contentText(p.command.content) });
    if (p.type === "messageEnd")
      messages.push({ role: "assistant", content: contentText(p.content) });
  }
  return messages.slice(-6);
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

function cannedReply(session: SessionState, text: string): string {
  const game = session.table.game;
  const q = text.toLowerCase();
  if (game && /count/.test(q)) {
    const tc = indexCount(trueCount(game));
    return `Running count ${signed(game.count.running)}, about ${Math.round(decksRemaining(game) * 2) / 2} decks left, so true ${signed(tc)}. Want to practice it yourself? Turn on "Teach me to count" on the table.`;
  }
  if (game && /rule/.test(q))
    return `House rules: ${tableView(session.table).rules.summary}. Insurance pays 2:1, and the minimum bet is ${game.rules.minBet}.`;
  if (/how|help|play/.test(q))
    return "Pick your chips, press Deal, then Hit, Stand, Double, Split or Surrender on the table. Closest to 21 without going over wins. Want lessons? Flip on the counting coach.";
  return "I'm all yours at the table, darling. The buttons are down there; I'll be right here dealing.";
}

export type { SayEvent };
export { EVENT_SAY };
