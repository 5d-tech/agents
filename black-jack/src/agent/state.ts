// Rebuilds the session from the durable log. The agent keeps no state that
// the log cannot reproduce: a resumed, forked, or restarted session folds
// the same events into the same table.
//
//   notice blackjack.game   a new game: id, seed and rules (written by the
//                           brain; the seed is how the shoe is reproduced)
//   echoCommand custom bj.* a scene command, re-applied through reduce()
//   notice <table>.game     a new game at another table (baccarat.game, ...)
//   echoCommand <prefix>.*  that table's command, re-applied by its module
//   echoCommand casino.switch  which table the player sits at
//   setScene / removeScene / setSceneView   which scene is open, and how
//   custom bj.teach         a teach op the LLM teacher made (agent output),
//                           applied to the teaching layer in log order
//
// A small per-session cache avoids refolding the whole log on every turn: it
// is keyed by the last sequence it saw, and a log that does not extend it
// (a fork, a hydration) simply refolds from the start.

import type { AgentEvent } from "@portal-protocol/core/v1";
import { readGame, SWITCH_COMMAND } from "../casino/contract.ts";
import type { GameId } from "../casino/module.ts";
import {
  type CasinoTables,
  createTables,
  tableForCommand,
  tableForNotice,
} from "../casino/tables.ts";
import { EVENT_TEACH } from "../games/blackjack/contract/teach.ts";
import { CMD } from "../games/blackjack/contract/view.ts";
import {
  createTable,
  parseRules,
  reduce,
  startGame,
  type TableState,
} from "../games/blackjack/table.ts";
import { readTeachEventOp } from "../games/blackjack/teacher/ops.ts";
import { applyTeachOp } from "../games/blackjack/teacher/state.ts";
import { parseJson, readRecord, readString } from "../shared/json.ts";

export const GAME_NOTICE = "blackjack.game";

export interface SessionState {
  /** The blackjack table. */
  table: TableState;
  /** Every other table (src/casino/tables.ts); each keeps its game while
   * the player is elsewhere. */
  tables: CasinoTables;
  /** The table the player sits at, or null on the casino floor. */
  current: GameId | null;
  /** Switches so far; the scene orders casino states by it. */
  switches: number;
  sceneId: string | undefined;
  view: "scene" | "chat";
}

export function createSession(): SessionState {
  return {
    table: createTable(),
    tables: createTables(),
    current: null,
    switches: 0,
    sceneId: undefined,
    view: "scene",
  };
}

/** Applies one durable event to the session (no cues). */
export function foldEvent(session: SessionState, event: AgentEvent): void {
  const payload = event.payload;
  switch (payload.type) {
    case "setScene":
      session.sceneId = payload.sceneId;
      session.view = payload.view ?? "scene";
      break;
    case "removeScene":
      if (payload.sceneId === session.sceneId) session.sceneId = undefined;
      break;
    case "setSceneView":
      if (payload.sceneId === session.sceneId) session.view = payload.view;
      break;
    case "notice": {
      const other = tableForNotice(session.tables, payload.kind);
      if (other) {
        const details = readRecord(
          payload.details ?? parseJson(payload.message),
        );
        const gameId = readString(details.gameId);
        const seed = readString(details.seed);
        if (gameId && seed) other.start(gameId, seed, details.rules);
        break;
      }
      if (payload.kind !== GAME_NOTICE) break;
      // The SDK's ctx.notice() takes no details, so the brain writes the
      // game record as JSON in the message; details are read when present.
      const details = readRecord(payload.details ?? parseJson(payload.message));
      const gameId = readString(details.gameId);
      const seed = readString(details.seed);
      if (gameId && seed)
        startGame(session.table, gameId, seed, parseRules(details.rules));
      break;
    }
    case "custom": {
      // Agent output: only the teacher's ops change state (bj.state is a
      // projection of state, never a source of it).
      if (payload.name !== EVENT_TEACH || event.commandId) break;
      const op = readTeachEventOp(payload.data);
      if (op) applyTeachOp(session.table.teach, op, session.table.game);
      break;
    }
    case "echoCommand": {
      const command = payload.command;
      if (command.type !== "custom") break;
      if (command.name === SWITCH_COMMAND) {
        session.current = readGame(readRecord(command.data).game);
        session.switches += 1;
        break;
      }
      const other = tableForCommand(session.tables, command.name);
      if (other) {
        // A new game takes effect through its notice, which carries the seed.
        if (command.name !== other.newGameCommand)
          other.reduce(command.name, command.data);
        break;
      }
      if (!command.name.startsWith("bj.")) break;
      // bj.newGame takes effect through its notice, which carries the seed.
      if (command.name === CMD.newGame) break;
      reduce(session.table, command.name, command.data);
      break;
    }
    default:
      break;
  }
}

interface CacheEntry {
  lastSequence: number;
  session: SessionState;
}

export class SessionCache {
  readonly #entries = new Map<string, CacheEntry>();

  /**
   * The session as of the end of `history`. Uses the cached fold when the
   * history extends what was cached; otherwise folds from the start.
   * Returns a working copy the caller may mutate.
   */
  sessionFor(sessionId: string, history: readonly AgentEvent[]): SessionState {
    const cached = this.#entries.get(sessionId);
    let session: SessionState;
    let start = 0;
    const index = cached
      ? history.findIndex((e) => e.sequence === cached.lastSequence)
      : -1;
    if (cached && index >= 0) {
      session = structuredClone(cached.session);
      start = index + 1;
    } else {
      session = createSession();
    }
    for (const event of history.slice(start))
      if (event.sequence !== undefined) foldEvent(session, event);
    return session;
  }

  /** Records the session after a turn, as of `lastSequence` (the turn's input
   * echo). Events the turn itself wrote come back in the next history and
   * fold idempotently (a game notice for the current game is a no-op). */
  remember(
    sessionId: string,
    lastSequence: number | undefined,
    session: SessionState,
  ): void {
    if (lastSequence === undefined) return;
    this.#entries.set(sessionId, {
      lastSequence,
      session: structuredClone(session),
    });
  }

  forget(sessionId: string): void {
    this.#entries.delete(sessionId);
  }
}
