import { createContext, useContext } from "react";
import type { Voice } from "../components/guide/useVoice";
import type { InputData, InputName, PrepState, Step } from "../contract";
import type { SceneStatus } from "../scene/types";

export interface FlowCtx {
  prep: PrepState;
  status: SceneStatus;
  voice: Voice;
  /** The step on screen (may be behind the agent's step after "Back"). */
  view: Step;
  setView: (s: Step) => void;
  /** Live, idle, visible and not waiting on a reply. */
  canAct: boolean;
  /** Waiting for June (a send is in flight or the agent is working). */
  thinking: boolean;
  /** Last send failure, in plain words. */
  error?: string;
  /** Send one scene input with the data the contract gives its name. */
  send: <N extends InputName>(name: N, data: InputData[N]) => void;
  line?: { id: string; text: string; replay?: boolean };
}

export const Flow = createContext<FlowCtx | null>(null);

export function useFlow(): FlowCtx {
  const ctx = useContext(Flow);
  if (!ctx) throw new Error("useFlow outside <Flow.Provider>");
  return ctx;
}
