import { Field } from "./Field";

interface Props {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  placeholder?: string;
  multiline?: boolean;
  optional?: boolean;
  /** A stable id for the input, so June can point at it. */
  id?: string;
}

export function BigTextField({
  label,
  value,
  onChange,
  hint,
  placeholder,
  multiline,
  optional,
  id,
}: Props) {
  return (
    <Field label={label} hint={hint} optional={optional} id={id}>
      {(fieldId, describedBy) =>
        multiline ? (
          <textarea
            id={fieldId}
            className="input input--multi"
            value={value}
            placeholder={placeholder}
            aria-describedby={describedBy}
            rows={3}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <input
            id={fieldId}
            className="input"
            value={value}
            placeholder={placeholder}
            aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          />
        )
      }
    </Field>
  );
}
