// The cue timeline every new table shares. A command's state arrives with
// its cues in order; the scene plays them (deal, flip, chips, Delphine's
// lines) to catch up to the state, and on replay it shows the state at once.
// A game adds its own cue kinds to this union (see each game's contract).

import type { BeatCue, GestureCue, SayCue } from "./delphine.ts";

/** Where a chip move goes: a bet spot name ("player", "tie", "seat3", "pot"). */
export type ChipDirection = "collect" | "pay" | "push" | "bet";

export type TableCue =
  | { k: "shuffle"; shoe: number }
  | { k: "burn"; count: number }
  /** A card leaves the shoe or deck for a spot ("player", "seat2", "board"). */
  | { k: "deal"; to: string; cardId: string; faceDown?: boolean }
  | { k: "flip"; cardId: string }
  | { k: "chips"; dir: ChipDirection; spot: string; amount: number }
  /** Someone else at the table acts (a poker seat checks, bets, folds). */
  | { k: "act"; seat: number; action: string; amount?: number }
  | SayCue
  | GestureCue
  | BeatCue;

/** A command the table refused; the state is unchanged. */
export interface Refusal {
  command: string;
  reason: string;
}
