// The whole journey in one scene. It renders only what the agent sent
// (prep.state); local state is limited to drafts in progress and which step
// is on screen ("Back" never costs a model turn).
import { useEffect, useMemo, useRef, useState } from "react";
import { useVoice } from "../components/guide/useVoice";
import { type PrepState, type Step, toJson } from "../contract";
import { canSend, scene } from "../scene/bridge";
import { usePrep } from "../store";
import { type FlowCtx, Flow as FlowProvider } from "./FlowContext";
import { MedsStep } from "./steps/MedsStep";
import { PrepStep } from "./steps/PrepStep";
import { QuestionsStep } from "./steps/QuestionsStep";
import { SummaryStep } from "./steps/SummaryStep";
import { SymptomsStep } from "./steps/SymptomsStep";
import { VisitStep } from "./steps/VisitStep";
import { WelcomeStep } from "./steps/WelcomeStep";

// What the host's refusal codes mean, in plain words.
const REFUSALS = new Map([
  [
    "not-ready-or-busy",
    "June is still working. Please wait a moment, then try again.",
  ],
  ["not-visible", "Please open the app again, then try again."],
  [
    "scene-not-connected",
    "Still connecting. Please wait a moment, then try again.",
  ],
]);

export function Flow() {
  const { prep, status, say } = usePrep();
  const voice = useVoice();
  const [view, setView] = useState<Step>(prep.step);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [lastPrep, setLastPrep] = useState(prep);

  // A new agent snapshot: follow the agent's step when it moved, or when it
  // answered our submit. Adjusted while rendering, so it reads `pending` as it
  // is when the snapshot arrives.
  if (prep !== lastPrep) {
    if (prep.step !== lastPrep.step || pending) setView(prep.step);
    setLastPrep(prep);
    setPending(false);
  }

  // Each new step starts at the top of the page.
  const scrolledFor = useRef<Step | null>(null);
  useEffect(() => {
    if (scrolledFor.current === view) return;
    scrolledFor.current = view;
    window.scrollTo({ top: 0 });
  }, [view]);

  const ctx: FlowCtx = useMemo(
    () => ({
      prep,
      status,
      voice,
      view,
      setView: (s) => {
        setError(undefined);
        setView(s);
      },
      canAct: canSend(status) && !pending,
      thinking: pending || (status.busy && status.mode === "live"),
      error,
      line: say,
      send: (name, data) => {
        setError(undefined);
        setPending(true);
        scene.send(name, toJson(data)).catch((e: Error) => {
          setPending(false);
          setError(
            REFUSALS.get(e.message) ??
              "That didn't go through. Please try again.",
          );
        });
      },
    }),
    [prep, status, voice, view, pending, error, say],
  );

  const Screen = {
    welcome: WelcomeStep,
    visit: VisitStep,
    symptoms: SymptomsStep,
    meds: MedsStep,
    questions: QuestionsStep,
    prep: PrepStep,
    summary: SummaryStep,
  }[view];
  // Remount the step when the agent changes its data (e.g. facts typed in chat), not on every line June says.
  // The visit step is keyed by name only: it merges the agent's changes into its draft (VisitStep).
  const dataKey = stepDataKey(prep, view);
  return (
    <FlowProvider.Provider value={ctx}>
      <Screen key={`${view}:${dataKey}`} />
    </FlowProvider.Provider>
  );
}

/** The agent's data for one step, as a string that changes when it does. */
function stepDataKey(p: PrepState, step: Step): string {
  switch (step) {
    case "symptoms":
      return JSON.stringify(p.symptoms);
    case "meds":
      return JSON.stringify([p.meds, p.allergies]);
    case "questions":
      return JSON.stringify(p.questions);
    case "prep":
      return JSON.stringify(p.checklist);
    default:
      return "null";
  }
}
