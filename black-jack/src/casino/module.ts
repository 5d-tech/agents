// The contract every casino game implements beside blackjack. A game is a
// folder (src/games/<id>) with its own engine, contract and prompts; the
// casino routes commands to it by prefix, folds its log, and builds the
// model's context from it, and knows nothing else about the game.
//
// Blackjack predates this contract and keeps its own path through the
// brain (its coach and LLM teacher); it shares only the casino session.

import type { LineLibrary } from "../dealer/lines.ts";
import type { Json, JsonRecord } from "../shared/json.ts";
import type { Refusal, TableCue } from "../shared/table-cues.ts";

/** Every table on the casino floor. */
export const GAME_IDS = ["blackjack", "holdem", "baccarat"] as const;
export type GameId = (typeof GAME_IDS)[number];
/** The tables that implement GameModule. */
export type ModuleId = Exclude<GameId, "blackjack">;

/** What one command did. */
export interface Applied<C = TableCue> {
  cues: C[];
  refused?: Refusal;
  /** Worth one extra line of model banter (a big pot, a bad beat). */
  notable?: boolean;
}

export interface GameModule<S, C = TableCue> {
  id: ModuleId;
  /** "Baccarat", "Texas Hold'em": how the floor and the model name it. */
  label: string;
  /** Command prefix ("bc."); every command of this game starts with it. */
  prefix: string;
  /** The command that starts a new game (the brain gives it a seed). */
  newGameCommand: string;
  /** The scene event that carries this game's view. */
  stateEvent: string;
  /** The notice that records a new game's id, seed and rules. */
  notice: string;
  create(): S;
  hasGame(state: S): boolean;
  /** Starts a game. `lines` is given live (cues are built), not on replay. */
  start(
    state: S,
    gameId: string,
    seed: string,
    rules: Json | undefined,
    lines?: LineLibrary,
  ): Applied<C>;
  /** The rules as they were resolved, to record in the game notice. */
  resolveRules(rules: Json | undefined): Json;
  /** Applies one scene command. Mutates `state`. */
  reduce(
    state: S,
    name: string,
    data: Json | undefined,
    lines?: LineLibrary,
  ): Applied<C>;
  /** The public view the scene renders (no hidden cards, no seed). */
  view(state: S, applied?: Applied<C>): Json;
  /** The engine's facts about the table now, for a chat answer. */
  facts(state: S): JsonRecord;
  /** This table's house rules, printed from the rules in play. It is always
   * in the model's context while the player sits at this table. */
  sheet(state: S): string;
  /** One line for the model about this table while the player is elsewhere. */
  summary(state: S): string;
  /** The player's chips at this table, or null before a game starts. */
  bankroll(state: S): number | null;
}

/** What a command did, with its view ready to send (cues included). */
export interface Outcome {
  refused?: Refusal;
  notable: boolean;
  view(): Json;
}

/** A module bound to one session's state: what the casino calls, without
 * knowing the game's state or cue types. */
export interface BoundTable {
  id: ModuleId;
  label: string;
  prefix: string;
  newGameCommand: string;
  stateEvent: string;
  notice: string;
  hasGame(): boolean;
  start(
    gameId: string,
    seed: string,
    rules: Json | undefined,
    lines?: LineLibrary,
  ): Outcome;
  resolveRules(rules: Json | undefined): Json;
  reduce(name: string, data: Json | undefined, lines?: LineLibrary): Outcome;
  /** The view with no cues (a scene install, a reload). */
  view(): Json;
  facts(): JsonRecord;
  sheet(): string;
  summary(): string;
  bankroll(): number | null;
}

/** Binds `module` to `state`. */
export function bind<S, C>(module: GameModule<S, C>, state: S): BoundTable {
  const outcome = (applied: Applied<C>): Outcome => ({
    refused: applied.refused,
    notable: applied.notable ?? false,
    view: () => module.view(state, applied),
  });
  return {
    id: module.id,
    label: module.label,
    prefix: module.prefix,
    newGameCommand: module.newGameCommand,
    stateEvent: module.stateEvent,
    notice: module.notice,
    hasGame: () => module.hasGame(state),
    start: (gameId, seed, rules, lines) =>
      outcome(module.start(state, gameId, seed, rules, lines)),
    resolveRules: (rules) => module.resolveRules(rules),
    reduce: (name, data, lines) =>
      outcome(module.reduce(state, name, data, lines)),
    view: () => module.view(state),
    facts: () => module.facts(state),
    sheet: () => module.sheet(state),
    summary: () => module.summary(state),
    bankroll: () => module.bankroll(state),
  };
}
