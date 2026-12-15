import { useState } from "react";
import { BigTextField } from "../../components/forms/BigTextField";
import { ChoiceChips } from "../../components/forms/ChoiceChips";
import { Panel } from "../../components/panels/Panel";
import { SUBMIT_STEP, VISIT_KINDS, type Visit } from "../../contract";
import { useFlow } from "../FlowContext";
import { StepFrame } from "../StepFrame";

const FIELDS = ["who", "kind", "date", "time", "reason"] as const;

/** The draft with each field the agent changed (from `before` to `after`)
 * taken from the agent, and every other field left as the person has it. */
function mergeAgent(draft: Visit, before: Visit, after: Visit): Visit {
  const next = { ...draft };
  for (const k of FIELDS)
    if (after[k] !== before[k]) Object.assign(next, { [k]: after[k] });
  return next;
}

/** The visit step. It stays mounted when the agent changes the visit (facts
 * typed in chat): those fields join the draft, and what the person typed
 * but has not sent stays (Flow keys this step by name only). */
export function VisitStep() {
  const f = useFlow();
  const [v, setV] = useState<Visit>(f.prep.visit);
  const [agentVisit, setAgentVisit] = useState<Visit>(f.prep.visit);
  // Adjusted while rendering, as Flow does for a new snapshot.
  if (FIELDS.some((k) => f.prep.visit[k] !== agentVisit[k])) {
    setV((draft) => mergeAgent(draft, agentVisit, f.prep.visit));
    setAgentVisit(f.prep.visit);
  }
  const set = (k: keyof Visit) => (val: string) =>
    setV((x) => ({ ...x, [k]: val }));
  return (
    <StepFrame
      onNext={() => f.send(SUBMIT_STEP, { step: "visit", data: { ...v } })}
    >
      <Panel>
        <ChoiceChips
          id="visit-kind"
          label="What kind of visit is it?"
          options={VISIT_KINDS}
          value={v.kind}
          onChange={(kind) => setV((x) => ({ ...x, kind }))}
        />
        <BigTextField
          id="visit-who"
          label="Who are you seeing?"
          hint="A name, or the kind of doctor. For example: “Dr. Patel, my family doctor”."
          value={v.who ?? ""}
          onChange={set("who")}
        />
        <div className="row-fields">
          <BigTextField
            id="visit-date"
            label="What day?"
            placeholder="e.g. Tuesday, Oct 14"
            value={v.date ?? ""}
            onChange={set("date")}
            optional
          />
          <BigTextField
            id="visit-time"
            label="What time?"
            placeholder="e.g. 10:30 AM"
            value={v.time ?? ""}
            onChange={set("time")}
            optional
          />
        </div>
        <BigTextField
          id="visit-reason"
          label="What's the main reason for the visit?"
          hint="In your own words. A few words is fine."
          multiline
          value={v.reason ?? ""}
          onChange={set("reason")}
        />
      </Panel>
    </StepFrame>
  );
}
