// Types for arrange.js (a plain script, shared with the scene), as the agent uses it.
export type Recipe = { level: number; moves: string[] };
export type Cell = {
  vel: number;
  src: "you" | "agent";
  roll?: number;
  note?: number;
  nudge?: number;
  oct?: number;
} | null;
export type Arrangement = {
  level: number;
  good: boolean;
  score: number;
  moves: string[];
  swing: number;
  rows: { id: string; added: boolean }[];
  bars: { id: string; cells: Cell[] }[][];
  harmony: { from: number; name: string; root: number; notes: number[] }[][];
  fx: { bar: number; step: number; kind: string }[];
  mix: { space: number; width: number; drive: number; pump: number };
};
export type Rows = { id: string; steps: boolean[] }[];
declare global {
  var BeatArrange: {
    STEPS: number;
    LEVELS: number;
    PRESSES: number[];
    nextLevel(level: number): number;
    AMP_ROWS: number;
    MAX_ROWS: number;
    INSTR: Record<
      string,
      { name: string; group: string; role: string; color: string }
    >;
    MOVES: Record<number, string[]>;
    judge(rows: Rows): { score: number; good: boolean; why: string[] };
    movesFor(level: number): string[];
    build(rows: Rows, recipe: Recipe): Arrangement;
    key(rows: Rows): string;
  };
}
