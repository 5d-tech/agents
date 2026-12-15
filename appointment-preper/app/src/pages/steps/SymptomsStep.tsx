// "How you feel": an overview of symptoms, and a 4-page guided editor for one
// symptom at a time. All local until "That's everything", which is one turn.
import { useState } from "react";
import { BigTextField } from "../../components/forms/BigTextField";
import { AREA_LABELS, BodyMap } from "../../components/forms/BodyMap";
import { PainScale } from "../../components/forms/PainScale";
import { BigButton } from "../../components/layout/BigButton";
import { Check, Pencil, Plus, Trash } from "../../components/layout/icons";
import { Notice } from "../../components/panels/Notice";
import { Panel } from "../../components/panels/Panel";
import { SUBMIT_STEP, type Symptom } from "../../contract";
import { useFlow } from "../FlowContext";
import { StepFrame } from "../StepFrame";

const PAGES = [
  {
    title: "What's bothering you?",
    say: "What's bothering you? Describe it in your own words — exactly how you'd tell a friend.",
  },
  {
    title: "Where do you feel it?",
    say: "Where do you feel it? Tap the places on the picture.",
  },
  {
    title: "When did it start?",
    say: "When did it start, and how often does it happen? Your best guess is fine.",
  },
  {
    title: "How bad is it?",
    say: "How bad does it get, and does anything make it better or worse?",
  },
] as const;

function blank(): Symptom {
  return {
    id: `s-${Math.random().toString(36).slice(2, 8)}`,
    name: "",
    areas: [],
  };
}

export function SymptomsStep() {
  const f = useFlow();
  const [list, setList] = useState<Symptom[]>(f.prep.symptoms);
  const [edit, setEdit] = useState<{
    s: Symptom;
    page: number;
    isNew: boolean;
  } | null>(
    f.prep.symptoms.length === 0 ? { s: blank(), page: 0, isNew: true } : null,
  );
  const [saved, setSaved] = useState<string>();

  if (edit) {
    const { s, page } = edit;
    const set = (patch: Partial<Symptom>) =>
      setEdit({ ...edit, s: { ...s, ...patch } });
    const last = page === PAGES.length - 1;
    const save = () => {
      const named = { ...s, name: s.name.trim() || "Something I've noticed" };
      setList((l) =>
        edit.isNew ? [...l, named] : l.map((x) => (x.id === s.id ? named : x)),
      );
      setSaved(named.name);
      setEdit(null);
    };
    return (
      <StepFrame
        localSay={{ id: `sym-${s.id}-${page}`, text: PAGES[page].say }}
        nextLocal
        nextLabel={last ? "Save this" : "Next"}
        nextIcon={last ? <Check /> : undefined}
        onNext={last ? save : () => setEdit({ ...edit, page: page + 1 })}
        onBack={() =>
          page > 0
            ? setEdit({ ...edit, page: page - 1 })
            : list.length
              ? setEdit(null)
              : f.setView("visit")
        }
        backLabel={page > 0 ? "Back" : list.length ? "Cancel" : "Back"}
      >
        <p className="subpage" aria-live="polite">
          Part {page + 1} of {PAGES.length}
          {s.name ? (
            <>
              {" "}
              · <strong>{s.name}</strong>
            </>
          ) : null}
        </p>
        <Panel title={page === 1 ? undefined : PAGES[page].title}>
          {page === 0 && (
            <>
              <BigTextField
                id="symptom-name"
                label="Give it a short name"
                hint="For example: “headache”, “sore knee”, “trouble sleeping”."
                value={s.name}
                onChange={(name) => set({ name })}
              />
              <BigTextField
                id="symptom-words"
                label="How does it feel?"
                hint="Your own words help the doctor most. For example: “throbbing behind my left eye”."
                multiline
                value={s.words ?? ""}
                onChange={(words) => set({ words })}
                optional
              />
            </>
          )}
          {page === 1 && (
            <BodyMap
              value={s.areas ?? []}
              onChange={(areas) => set({ areas })}
            />
          )}
          {page === 2 && (
            <>
              <BigTextField
                id="symptom-onset"
                label="When did it start?"
                hint="For example: “about 3 weeks ago”, “since my fall in June”."
                value={s.onset ?? ""}
                onChange={(onset) => set({ onset })}
                optional
              />
              <BigTextField
                id="symptom-frequency"
                label="How often does it happen, and for how long?"
                hint="For example: “most mornings, for an hour”, “all the time”."
                value={s.frequency ?? ""}
                onChange={(frequency) => set({ frequency })}
                optional
              />
            </>
          )}
          {page === 3 && (
            <>
              <PainScale
                value={s.severity}
                onChange={(severity) => set({ severity })}
              />
              <BigTextField
                id="symptom-triggers"
                label="What makes it better or worse?"
                multiline
                value={s.triggers ?? ""}
                onChange={(triggers) => set({ triggers })}
                optional
              />
              <BigTextField
                id="symptom-impact"
                label="How does it affect your day?"
                hint="Sleep, work, walking, chores, mood…"
                multiline
                value={s.impact ?? ""}
                onChange={(impact) => set({ impact })}
                optional
              />
            </>
          )}
        </Panel>
      </StepFrame>
    );
  }

  return (
    <StepFrame
      nextLabel="That's everything"
      onNext={() =>
        f.send(SUBMIT_STEP, { step: "symptoms", data: { symptoms: list } })
      }
    >
      {saved && (
        <Notice tone="accent" icon={<Check />}>
          Saved “{saved}”.
        </Notice>
      )}
      <Panel
        title="What you've told me"
        lead={
          list.length
            ? "Add anything else that's bothering you, or press “That's everything”."
            : "Nothing yet. If nothing is bothering you, press “That's everything”."
        }
      >
        <ul className="symlist" id="symptom-list">
          {list.map((s) => (
            <li key={s.id} id={`symptom-${s.id}`} className="symcard">
              <div className="symcard__text">
                <strong className="symcard__name">{s.name}</strong>
                <span className="muted">
                  {[
                    s.words && `“${s.words}”`,
                    s.areas?.length &&
                      s.areas.map((a) => AREA_LABELS[a]).join(", "),
                    s.onset,
                    s.severity !== undefined && `pain ${s.severity}/10`,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "No details yet"}
                </span>
              </div>
              <div className="row">
                <BigButton
                  id={`symptom-${s.id}-change`}
                  variant="secondary"
                  icon={<Pencil />}
                  onClick={() => setEdit({ s, page: 0, isNew: false })}
                >
                  Change
                </BigButton>
                <BigButton
                  id={`symptom-${s.id}-remove`}
                  variant="quiet"
                  icon={<Trash />}
                  onClick={() => setList((l) => l.filter((x) => x.id !== s.id))}
                >
                  Remove
                </BigButton>
              </div>
            </li>
          ))}
        </ul>
        <BigButton
          id="add-symptom"
          variant="secondary"
          icon={<Plus />}
          onClick={() => {
            setSaved(undefined);
            setEdit({ s: blank(), page: 0, isNew: true });
          }}
        >
          {list.length ? "Add something else" : "Add a symptom"}
        </BigButton>
      </Panel>
    </StepFrame>
  );
}
