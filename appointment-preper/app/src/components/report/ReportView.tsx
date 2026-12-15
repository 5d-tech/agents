import type { PrepState } from "../../contract";
import { AREA_LABELS } from "../forms/BodyMap";
import { Illustration } from "../visuals/Illustration";
import { visitLine } from "./reportModel";

interface Props {
  state: PrepState;
  /** "simple" mixes in pictures; "formal" is clean text for the clinic. */
  variant?: "simple" | "formal";
}

function Row({ k, v }: { k: string; v?: string | number }) {
  if (v === undefined || v === "") return null;
  return (
    <div className="report__kv">
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

/** The printable one-pager. Same structure as SYSTEM.md's output requirements. */
export function ReportView({ state: s, variant = "simple" }: Props) {
  const pics = variant === "simple";
  const qs = s.questions.filter((q) => q.selected);
  return (
    <article
      id="summary"
      className={`report report--${variant}`}
      aria-label="Your appointment summary"
    >
      <header className="report__head">
        <h2 className="report__title">My appointment summary</h2>
        <p className="report__visit">{visitLine(s)}</p>
      </header>

      {(s.focus || s.visit.reason) && (
        <section className="report__sec">
          <h3>Why I'm going</h3>
          <p>{s.focus || s.visit.reason}</p>
        </section>
      )}

      {s.symptoms.length > 0 && (
        <section className="report__sec">
          <h3>What I've noticed</h3>
          {s.symptoms.map((sy) => (
            <div key={sy.id} className="report__symptom">
              <h4>{sy.name}</h4>
              <dl>
                <Row k="In my words" v={sy.words && `“${sy.words}”`} />
                <Row
                  k="Where"
                  v={sy.areas?.map((a) => AREA_LABELS[a]).join(", ")}
                />
                <Row k="Started" v={sy.onset} />
                <Row k="How often" v={sy.frequency} />
                <Row k="Worst pain (0–10)" v={sy.severity} />
                <Row k="Better / worse" v={sy.triggers} />
                <Row k="Daily life" v={sy.impact} />
              </dl>
            </div>
          ))}
        </section>
      )}

      {(s.meds.length > 0 || s.allergies.length > 0) && (
        <section className="report__sec">
          <h3>Medicines &amp; allergies</h3>
          {s.meds.length > 0 && (
            <table className="report__table">
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>How much</th>
                  <th>How often</th>
                </tr>
              </thead>
              <tbody>
                {s.meds.map((m) => (
                  <tr key={m.id}>
                    <td>{m.name}</td>
                    <td>{m.dose}</td>
                    <td>{m.howOften}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {s.allergies.length > 0 && (
            <p>
              <strong>Allergies:</strong> {s.allergies.join(", ")}
            </p>
          )}
        </section>
      )}

      {qs.length > 0 && (
        <section className="report__sec">
          <h3>Questions to ask</h3>
          <ul className="report__checks">
            {qs.map((q) => (
              <li key={q.id}>{q.text}</li>
            ))}
          </ul>
        </section>
      )}

      {s.gaps.length > 0 && (
        <section className="report__sec report__sec--attention">
          <h3>Things to think about before the visit</h3>
          <ul>
            {s.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </section>
      )}

      {s.checklist.length > 0 && (
        <section className="report__sec">
          <h3>Get-ready list</h3>
          <ul className={pics ? "report__prep" : "report__checks"}>
            {s.checklist.map((c) => (
              <li key={c.id}>
                {pics && c.art && <Illustration name={c.art} size={56} />}
                <span>
                  {c.when && <span className="report__when">{c.when}: </span>}
                  {c.title}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="report__foot">
        Prepared with Appointment Prep. For discussion with your clinician — not
        medical advice.
      </footer>
    </article>
  );
}
