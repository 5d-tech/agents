import { useState } from "react";
import { BigTextField } from "../../components/forms/BigTextField";
import { BigButton } from "../../components/layout/BigButton";
import { Check, Plus } from "../../components/layout/icons";
import { Panel } from "../../components/panels/Panel";
import { type Question, SUBMIT_STEP } from "../../contract";
import { useFlow } from "../FlowContext";
import { StepFrame } from "../StepFrame";

export function QuestionsStep() {
  const f = useFlow();
  const [qs, setQs] = useState<Question[]>(f.prep.questions);
  const [mine, setMine] = useState("");
  const add = () => {
    if (!mine.trim()) return;
    setQs((l) => [
      ...l,
      {
        id: `q-${Math.random().toString(36).slice(2, 8)}`,
        text: mine.trim(),
        selected: true,
        mine: true,
      },
    ]);
    setMine("");
  };
  const count = qs.filter((q) => q.selected).length;
  return (
    <StepFrame
      onNext={() =>
        f.send(SUBMIT_STEP, { step: "questions", data: { questions: qs } })
      }
    >
      <Panel
        title="Questions to ask"
        lead={`Tap a question to keep it or leave it out. You're keeping ${count}.`}
      >
        <ul className="qlist" id="question-list">
          {qs.map((q) => (
            <li key={q.id}>
              <button
                type="button"
                id={`question-${q.id}`}
                className={`qrow${q.selected ? " is-on" : ""}`}
                aria-pressed={q.selected}
                onClick={() =>
                  setQs((l) =>
                    l.map((x) =>
                      x.id === q.id ? { ...x, selected: !x.selected } : x,
                    ),
                  )
                }
              >
                <span className="qrow__box" aria-hidden="true">
                  {q.selected && <Check />}
                </span>
                <span className="qrow__text">
                  {q.text}
                  {q.mine && <span className="qrow__tag">Yours</span>}
                </span>
                <span className="qrow__state">
                  {q.selected ? "Keeping" : "Left out"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Add your own question">
        <BigTextField
          id="my-question"
          label="Your question"
          hint="Anything at all. No question is silly."
          value={mine}
          onChange={setMine}
        />
        <div>
          <BigButton
            id="add-question"
            variant="secondary"
            icon={<Plus />}
            onClick={add}
            disabled={!mine.trim()}
          >
            Add my question
          </BigButton>
        </div>
      </Panel>
    </StepFrame>
  );
}
