import { useState } from "react";
import { BigTextField } from "../../components/forms/BigTextField";
import { RepeatableRows } from "../../components/forms/RepeatableRows";
import { Panel } from "../../components/panels/Panel";
import { Illustration } from "../../components/visuals/Illustration";
import { type Med, SUBMIT_STEP } from "../../contract";
import { useFlow } from "../FlowContext";
import { StepFrame } from "../StepFrame";

const newMed = (): Med => ({
  id: `m-${Math.random().toString(36).slice(2, 8)}`,
  name: "",
});

export function MedsStep() {
  const f = useFlow();
  const [meds, setMeds] = useState<Med[]>(
    f.prep.meds.length ? f.prep.meds : [newMed()],
  );
  // One box, entries separated by commas (as its hint says). An entry the
  // agent wrote may hold a comma itself ("Penicillin (rash, swelling)"), so
  // the list goes back as it came unless the person changed the box.
  const shown = f.prep.allergies.join(", ");
  const [allergies, setAllergies] = useState(shown);
  const submit = () =>
    f.send(SUBMIT_STEP, {
      step: "meds",
      data: {
        meds: meds.filter((m) => m.name.trim()).map((m) => ({ ...m })),
        allergies:
          allergies === shown
            ? [...f.prep.allergies]
            : allergies
                .split(",")
                .map((a) => a.trim())
                .filter(Boolean),
      },
    });
  return (
    <StepFrame onNext={submit}>
      <Panel
        art={<Illustration name="pill-bottle" />}
        title="Tip"
        lead="It's easiest with your pill bottles in front of you. Leave anything you don't know blank."
        tone="info"
      />
      <Panel>
        <RepeatableRows
          id="meds"
          label="Medicines you take"
          hint="Include vitamins, inhalers, creams, and anything from the pharmacy shelf."
          rows={meds}
          onChange={setMeds}
          itemName="Medicine"
          addLabel="Add another medicine"
          makeRow={newMed}
          columns={[
            { key: "name", label: "Name", placeholder: "e.g. Metformin" },
            { key: "dose", label: "How much", placeholder: "e.g. 500 mg" },
            {
              key: "howOften",
              label: "How often",
              placeholder: "e.g. Twice a day",
            },
          ]}
        />
      </Panel>
      <Panel>
        <BigTextField
          id="allergies"
          label="Any allergies?"
          hint="To medicines, foods, or anything else. Separate with commas. Leave blank if none."
          value={allergies}
          onChange={setAllergies}
        />
      </Panel>
    </StepFrame>
  );
}
