import { Check } from "../layout/icons";

interface Props<T extends string> {
  label: string;
  options: readonly T[];
  value: T | undefined;
  onChange: (v: T) => void;
  hint?: string;
  /** A stable id for the group; each chip gets `<id>-<option>` (e.g. visit-kind-new-problem). */
  id?: string;
}

/** Big, clearly-selected choices. Selected chips show a tick AND a color change (never color alone). */
export function ChoiceChips<T extends string>({
  label,
  options,
  value,
  onChange,
  hint,
  id,
}: Props<T>) {
  const selected = (o: T) => value === o;
  return (
    <fieldset className="field chips" id={id}>
      <legend className="field__label">{label}</legend>
      {hint && <p className="field__hint">{hint}</p>}
      <div className="chips__list">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            id={id && `${id}-${slug(o)}`}
            className={`chip${selected(o) ? " is-on" : ""}`}
            aria-pressed={selected(o)}
            onClick={() => onChange(o)}
          >
            <span className="chip__tick" aria-hidden="true">
              {selected(o) && <Check />}
            </span>
            {o}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** "Test or procedure" → "test-or-procedure". */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
