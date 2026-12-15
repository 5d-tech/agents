import { useState } from "react";
import { ChecklistPanel } from "../../components/panels/ChecklistPanel";
import { SUBMIT_STEP } from "../../contract";
import { useFlow } from "../FlowContext";
import { StepFrame } from "../StepFrame";

export function PrepStep() {
  const f = useFlow();
  const [items, setItems] = useState(f.prep.checklist);
  return (
    <StepFrame
      nextLabel="Show my summary"
      onNext={() =>
        f.send(SUBMIT_STEP, { step: "prep", data: { checklist: items } })
      }
    >
      <ChecklistPanel
        items={items}
        onToggle={(id) =>
          setItems((l) =>
            l.map((i) => (i.id === id ? { ...i, done: !i.done } : i)),
          )
        }
      />
    </StepFrame>
  );
}
