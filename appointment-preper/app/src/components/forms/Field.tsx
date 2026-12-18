import { type ReactNode, useId } from "react";

interface Props {
  label: ReactNode;
  hint?: ReactNode;
  optional?: boolean;
  /** The control's id. Defaults to a generated one. */
  id?: string;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}

/** Label above, plain hint below the label, then the control. Every field looks the same. */
export function Field({ label, hint, optional, id: given, children }: Props) {
  const generated = useId();
  const id = given ?? generated;
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
        {optional && <span className="field__optional"> (optional)</span>}
      </label>
      {hint && (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      )}
      {children(id, hintId)}
    </div>
  );
}
