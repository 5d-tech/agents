export function snapshotHistory(events: readonly unknown[]): string;

import type { AgentEvent, StopReason } from "@portal-protocol/core/v1";

export interface TerminalTurn {
  id: string;
  status: "running" | "complete" | Exclude<StopReason, "endTurn">;
}

export interface TerminalState {
  turns: TerminalTurn[];
  sequence: number;
}

export function createTerminalState(): TerminalState;
export function reduceEvent(state: TerminalState, event: AgentEvent): boolean;
export function turnPresentation(
  turn: TerminalTurn,
  revealing?: boolean,
): { label: string };
export function renderTerminal(root: HTMLElement, state: TerminalState): void;
