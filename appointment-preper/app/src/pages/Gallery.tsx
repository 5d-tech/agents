// Component gallery (#/gallery): every reusable piece with sample data, for
// review and iteration before it goes into the flow.
import { type ReactNode, useState } from "react";
import { BigTextField } from "../components/forms/BigTextField";
import { BodyMap } from "../components/forms/BodyMap";
import { ChoiceChips } from "../components/forms/ChoiceChips";
import { PainScale } from "../components/forms/PainScale";
import { RepeatableRows } from "../components/forms/RepeatableRows";
import { YesNo, type YesNoValue } from "../components/forms/YesNo";
import { Guide } from "../components/guide/Guide";
import { useVoice } from "../components/guide/useVoice";
import { AppShell } from "../components/layout/AppShell";
import { BigButton } from "../components/layout/BigButton";
import { ArrowLeft, ArrowRight, Check, Help } from "../components/layout/icons";
import { StepBar } from "../components/layout/StepBar";
import { ChecklistPanel } from "../components/panels/ChecklistPanel";
import { Notice } from "../components/panels/Notice";
import { Panel } from "../components/panels/Panel";
import { UrgentBanner } from "../components/panels/UrgentBanner";
import { ReportView } from "../components/report/ReportView";
import {
  ILLUSTRATION_NAMES,
  Illustration,
} from "../components/visuals/Illustration";
import {
  type BodyArea,
  type ChecklistItem,
  type Med,
  VISIT_KINDS,
  type VisitKind,
} from "../contract";
import { SAMPLE_STATE } from "./sample";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="gallery__section">
      <h2 className="gallery__h">{title}</h2>
      {children}
    </section>
  );
}

export function Gallery() {
  const voice = useVoice();
  const [kind, setKind] = useState<VisitKind | undefined>("New problem");
  const [who, setWho] = useState("Dr. Patel, my family doctor");
  const [words, setWords] = useState("");
  const [pain, setPain] = useState<number | undefined>(6);
  const [areas, setAreas] = useState<BodyArea[]>(["head"]);
  const [meds, setMeds] = useState<Med[]>([
    { id: "m1", name: "Lisinopril", dose: "10 mg", howOften: "Once a day" },
  ]);
  const [yn, setYn] = useState<YesNoValue | undefined>();
  const [list, setList] = useState<ChecklistItem[]>(
    SAMPLE_STATE.checklist.slice(0, 3),
  );
  const [thinking, setThinking] = useState(false);

  return (
    <AppShell>
      <div className="gallery__intro">
        <h1>Component gallery</h1>
        <p className="muted">
          Every building block, with sample data.{" "}
          <a href="#/">Go to the flow →</a>
        </p>
      </div>

      <Section title="Guide (avatar + caption + voice)">
        <Guide
          voice={voice}
          thinking={thinking}
          line={{
            id: "g1",
            text: "Hello. I'm June. I'll help you get ready for your appointment, one small step at a time.",
          }}
        />
        <Guide
          compact
          voice={voice}
          line={{ id: "g2", text: "Compact version, used on busy screens." }}
        />
        <div className="row">
          <BigButton variant="secondary" onClick={() => setThinking((t) => !t)}>
            Toggle “thinking”
          </BigButton>
        </div>
      </Section>

      <Section title="Step bar">
        <StepBar step="visit" />
        <StepBar step="questions" />
      </Section>

      <Section title="Buttons">
        <div className="row">
          <BigButton icon={<ArrowRight />}>Next</BigButton>
          <BigButton variant="secondary" icon={<ArrowLeft />}>
            Back
          </BigButton>
          <BigButton variant="secondary" icon={<Help />}>
            Help me
          </BigButton>
          <BigButton variant="quiet">Skip this for now</BigButton>
          <BigButton variant="urgent">Call 911</BigButton>
        </div>
        <div className="row">
          <BigButton disabled disabledHint="Waiting for June…">
            Next
          </BigButton>
        </div>
      </Section>

      <Section title="Panels & notices">
        <Panel
          title="A plain panel"
          lead="The base for every card of information."
        >
          <p>Body text sits here. Short sentences. Plain words.</p>
        </Panel>
        <Panel
          tone="accent"
          art={<Illustration name="calendar" />}
          eyebrow="Your visit"
          title="Tuesday, October 14 at 10:30 AM"
          lead="Dr. Patel, family doctor"
        />
        <Panel
          tone="attention"
          eyebrow="Things to think about"
          title="A few details would help"
        >
          <ul className="plainlist">
            <li>When did the headaches first start?</li>
            <li>Which side of your head?</li>
          </ul>
        </Panel>
        <Panel
          tone="info"
          title="Good to know"
          lead="Info panels hold neutral facts."
        />
        <Notice tone="accent" icon={<Check />}>
          Saved. You can change this any time.
        </Notice>
        <Notice tone="attention">You skipped this — that's okay.</Notice>
        <UrgentBanner
          urgent={{
            title: "Please get help now",
            message: "Chest pain with trouble breathing needs care right away.",
          }}
        />
      </Section>

      <Section title="Form controls">
        <Panel>
          <ChoiceChips
            label="What kind of visit is it?"
            options={VISIT_KINDS}
            value={kind}
            onChange={setKind}
          />
          <BigTextField
            label="Who are you seeing?"
            hint="A name, or the kind of doctor."
            value={who}
            onChange={setWho}
          />
          <BigTextField
            label="How does it feel?"
            hint="Use your own words. For example: “throbbing behind my left eye”."
            multiline
            value={words}
            onChange={setWords}
          />
          <YesNo
            label="Does anything make it better?"
            value={yn}
            onChange={setYn}
          />
        </Panel>
        <Panel>
          <PainScale value={pain} onChange={setPain} />
        </Panel>
        <Panel>
          <BodyMap value={areas} onChange={setAreas} />
        </Panel>
        <Panel>
          <RepeatableRows
            label="Your medicines"
            hint="Include vitamins and anything you buy without a prescription."
            rows={meds}
            onChange={setMeds}
            itemName="Medicine"
            addLabel="Add a medicine"
            makeRow={() => ({ id: crypto.randomUUID(), name: "" })}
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
      </Section>

      <Section title="Illustrations">
        <div className="gallery__art">
          {ILLUSTRATION_NAMES.map((n) => (
            <figure key={n}>
              <Illustration name={n} size={96} />
              <figcaption>{n}</figcaption>
            </figure>
          ))}
        </div>
      </Section>

      <Section title="Checklist panel">
        <ChecklistPanel
          items={list}
          onToggle={(id) =>
            setList((l) =>
              l.map((i) => (i.id === id ? { ...i, done: !i.done } : i)),
            )
          }
        />
      </Section>

      <Section title="Report">
        <ReportView state={SAMPLE_STATE} />
      </Section>
    </AppShell>
  );
}
