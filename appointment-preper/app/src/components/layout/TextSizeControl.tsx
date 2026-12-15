import { useEffect, useState } from "react";

const SIZES = [
  { id: "normal", label: "A", name: "Normal text" },
  { id: "large", label: "A", name: "Large text" },
  { id: "xlarge", label: "A", name: "Extra large text" },
] as const;
type Size = (typeof SIZES)[number]["id"];

/** Three clearly labelled text sizes. Not persisted (scenes have no storage). */
export function TextSizeControl() {
  const [size, setSize] = useState<Size>("normal");
  useEffect(() => {
    document.documentElement.dataset.size = size;
  }, [size]);
  return (
    <fieldset className="textsize" id="text-size">
      <legend className="visually-hidden">Text size</legend>
      <span className="textsize__label" aria-hidden="true">
        Text size
      </span>
      {SIZES.map((s, i) => (
        <button
          key={s.id}
          type="button"
          className={`textsize__btn textsize__btn--${i}`}
          aria-pressed={size === s.id}
          aria-label={s.name}
          onClick={() => setSize(s.id)}
        >
          {s.label}
        </button>
      ))}
    </fieldset>
  );
}
