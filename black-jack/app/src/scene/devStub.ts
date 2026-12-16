// `vite dev` only: a stand-in for the scene host and the agent. It runs the
// casino's tables in the page (blackjack, and every GameModule table), with
// the SAME table reducer the agent runs (src/games/blackjack/table.ts), so the UI can be
// developed against real game behavior without a server. It is never part of
// the production bundle (bridge.ts imports it only when import.meta.env.DEV).

import type {
  AgentEvent,
  JsonValue,
  SceneStatus,
  SceneWindowApi,
} from "@portal-protocol/core/v1";
import baccaratLines from "../../../prompts/baccarat/dealer-lines.md?raw";
import coachLines from "../../../prompts/blackjack/coach-lines.md?raw";
import dealerLines from "../../../prompts/blackjack/dealer-lines.md?raw";
import holdemLines from "../../../prompts/holdem/dealer-lines.md?raw";
import {
  CASINO_STATE,
  readGame,
  SWITCH_COMMAND,
} from "../../../src/casino/contract.ts";
import {
  boundTable,
  createTables,
  tableForCommand,
} from "../../../src/casino/tables.ts";
import {
  type CasinoSession,
  casinoInit,
  casinoState,
} from "../../../src/casino/view.ts";
import { mergeLibraries, parseLines } from "../../../src/dealer/lines.ts";
import {
  CMD,
  EVENT_STATE,
} from "../../../src/games/blackjack/contract/view.ts";
import { DEFAULT_RULES } from "../../../src/games/blackjack/engine/rules.ts";
import {
  createTable,
  parseRules,
  reduce,
  startGame,
} from "../../../src/games/blackjack/table.ts";
import { tableView } from "../../../src/games/blackjack/view.ts";
import { readRecord, toJson } from "../../../src/shared/json.ts";

export function createDevStub(): SceneWindowApi {
  const lines = mergeLibraries(parseLines(dealerLines), parseLines(coachLines));
  const tableLines = {
    holdem: parseLines(holdemLines),
    baccarat: parseLines(baccaratLines),
  };
  const session: CasinoSession = {
    table: createTable(),
    tables: createTables(),
    current: null,
    switches: 0,
  };
  let seq = 0;
  const seed = () => Math.random().toString(16).slice(2, 14);
  const opening = startGame(
    session.table,
    `g-${seed()}`,
    seed(),
    DEFAULT_RULES,
    lines,
  );
  const handlers: StubHandlers = { init: [], event: [], status: [] };
  const emit = (name: string, data: JsonValue) => {
    const event: AgentEvent = {
      sessionId: "dev",
      sequence: ++seq,
      createdAt: new Date().toISOString(),
      payload: { type: "custom", sceneId: "dev", name, data },
    };
    for (const h of handlers.event) h(event, false);
  };
  setTimeout(() => {
    for (const h of handlers.init) h(casinoInit(session, opening.cues));
    for (const h of handlers.status)
      h({ mode: "live", busy: false, visible: true });
  }, 0);
  /** The same moves as the brain, without the log. */
  function apply(name: string, data: JsonValue): void {
    if (name === SWITCH_COMMAND) {
      session.current = readGame(readRecord(data).game);
      session.switches += 1;
      const game = session.current;
      const table =
        game && game !== "blackjack"
          ? boundTable(session.tables, game)
          : undefined;
      if (table && !table.hasGame())
        emit(
          table.stateEvent,
          table
            .start(
              `${table.id}-${seed()}`,
              seed(),
              undefined,
              tableLines[table.id],
            )
            .view(),
        );
      emit(CASINO_STATE, toJson(casinoState(session)));
      return;
    }
    const other = tableForCommand(session.tables, name);
    if (other) {
      const outcome =
        name === other.newGameCommand
          ? other.start(
              `${other.id}-${seed()}`,
              seed(),
              readRecord(data).rules,
              tableLines[other.id],
            )
          : other.reduce(name, data, tableLines[other.id]);
      emit(other.stateEvent, outcome.view());
      return;
    }
    if (name === CMD.newGame) {
      const applied = startGame(
        session.table,
        `g-${seed()}`,
        seed(),
        parseRules(readRecord(data).rules),
        lines,
      );
      emit(EVENT_STATE, toJson(tableView(session.table, applied.cues)));
      return;
    }
    const applied = reduce(session.table, name, data, lines);
    emit(
      EVENT_STATE,
      toJson(tableView(session.table, applied.cues, applied.refused)),
    );
  }
  return {
    onInit: (fn) => {
      handlers.init.push(fn);
    },
    onEvent: (fn) => {
      handlers.event.push(fn);
    },
    onStatus: (fn) => {
      handlers.status.push(fn);
    },
    // The table reads no session files: it declares no `fileAccess`.
    onFileAdded: () => {},
    onFileRemoved: () => {},
    // The dev page draws nothing over the table: zero insets, and no change.
    hostContext: {
      ui: { safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 } },
    },
    onHostContextChanged: () => {},
    async send(name, data) {
      await new Promise((r) => setTimeout(r, 30));
      apply(name, data);
      return { sequence: seq };
    },
    saveFile: () => Promise.reject(new Error("unsupported-host")),
    minimize: () => Promise.reject(new Error("not-live")),
    // No host to ask: open the link in a new tab, as a host would after the
    // user agreed.
    openLink: async (url) => {
      if (!window.open(url, "_blank", "noopener")) throw new Error("declined");
    },
  };
}

/** The stub's subscribers, by kind. */
interface StubHandlers {
  init: ((initialState: JsonValue) => void)[];
  event: ((event: AgentEvent, replay: boolean) => void)[];
  status: ((status: SceneStatus) => void)[];
}
