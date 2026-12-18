import { STEP_TITLES, STEPS, type Step } from "../../contract";
import { Check } from "./icons";

/** "Step 2 of 6 — About your visit" plus a calm segmented track. Welcome is not counted. */
export function StepBar({ step }: { step: Step }) {
  if (step === "welcome") return null;
  const counted = STEPS.filter((s) => s !== "welcome");
  const index = counted.indexOf(step);
  return (
    <nav className="stepbar" id="progress" aria-label="Progress">
      <p className="stepbar__label">
        <span className="stepbar__count">
          Step {index + 1} of {counted.length}
        </span>
        <span className="stepbar__title">{STEP_TITLES[step]}</span>
      </p>
      <ol className="stepbar__track">
        {counted.map((s, i) => (
          <li
            key={s}
            className={`stepbar__seg${i < index ? " is-done" : ""}${i === index ? " is-current" : ""}`}
            aria-current={i === index ? "step" : undefined}
          >
            <span className="visually-hidden">
              {STEP_TITLES[s]}
              {i < index ? " (done)" : i === index ? " (you are here)" : ""}
            </span>
            {i < index && (
              <span className="stepbar__tick" aria-hidden="true">
                <Check />
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
