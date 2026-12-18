import { useEffect, useState } from "react";
import type { RecipePhase } from "../bridge";

const DONE_SHOWS_MS = 6000;

const STEPS: {
  phase: Exclude<RecipePhase, "idle">;
  icon: string;
  label: string;
  short?: string;
}[] = [
  {
    phase: "thinking",
    icon: "📝",
    label: "Reading your order",
    short: "Reading",
  },
  {
    phase: "cooking",
    icon: "🍳",
    label: "Big Mama’s cooking",
    short: "Cooking!",
  },
  { phase: "plating", icon: "🍽️", label: "Plating it up" },
  { phase: "done", icon: "📖", label: "In the cookbook" },
];

/**
 * Where the recipe is, in its own pill at the top of the kitchen. Progress
 * lives here so it never competes with what she says in her speech bubble
 * (her reply, or a bit of gossip). Fades out a few seconds after the recipe
 * lands in the cookbook.
 */
export default function KitchenStatus({
  phase,
  phaseAt,
  dishName,
}: {
  phase: RecipePhase;
  phaseAt: number;
  dishName?: string;
}) {
  const [fadedAt, setFadedAt] = useState<number | null>(null);
  const working = phase === "thinking" || phase === "cooking";
  // A kitchen timer, counting from when the order came in.
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!working) return;
    const start = performance.now();
    const id = setInterval(
      () => setSecs(Math.floor((performance.now() - start) / 1000)),
      1000,
    );
    return () => {
      clearInterval(id);
      setSecs(0);
    };
  }, [working]);
  useEffect(() => {
    if (phase !== "done") return;
    const t = setTimeout(() => setFadedAt(phaseAt), DONE_SHOWS_MS);
    return () => clearTimeout(t);
  }, [phase, phaseAt]);

  if (phase === "idle" || (phase === "done" && fadedAt === phaseAt))
    return null;
  const at = STEPS.findIndex((s) => s.phase === phase);
  const step = STEPS[at];
  return (
    <div
      className={`kstatus kstatus--${phase} ${working ? "kstatus--working" : ""}`}
      role="status"
      aria-live="polite"
    >
      <span className="kstatus__icon" aria-hidden>
        {step.icon}
      </span>
      <span className="kstatus__label">
        <span className={step.short ? "kstatus__long" : undefined}>
          {step.label}
        </span>
        {step.short && <span className="kstatus__short">{step.short}</span>}
        {phase === "done" && dishName ? `: ${dishName}` : ""}
        {working ? (
          <span className="kstatus__dots" aria-hidden />
        ) : phase === "plating" ? (
          ""
        ) : (
          " ✓"
        )}
      </span>
      {working && (
        <span className="kstatus__timer" aria-hidden>
          {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
        </span>
      )}
      <span className="kstatus__steps" aria-hidden>
        {STEPS.map((s, i) => (
          <i
            key={s.phase}
            className={i < at ? "is-past" : i === at ? "is-now" : ""}
          />
        ))}
      </span>
      {working && <span className="kstatus__bar" aria-hidden />}
    </div>
  );
}
