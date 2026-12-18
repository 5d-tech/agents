import type { ReactNode } from "react";

type Variant = "primary" | "secondary" | "quiet" | "urgent";

interface Props {
  children: ReactNode;
  onClick?: () => void;
  variant?: Variant;
  icon?: ReactNode;
  disabled?: boolean;
  full?: boolean;
  /** Short reason shown under a disabled button, so nothing is ever a mystery. */
  disabledHint?: string;
  ariaLabel?: string;
  /** A stable id, so June can point at the button (see SYSTEM.md). */
  id?: string;
}

/** The one button. Always type="button" (scenes cannot submit forms), always a text label. */
export function BigButton({
  children,
  onClick,
  variant = "primary",
  icon,
  disabled,
  full,
  disabledHint,
  ariaLabel,
  id,
}: Props) {
  return (
    <span className={`bigbtn-wrap${full ? " is-full" : ""}`}>
      <button
        type="button"
        id={id}
        className={`bigbtn bigbtn--${variant}`}
        onClick={onClick}
        disabled={disabled}
        aria-label={ariaLabel}
      >
        {icon && (
          <span className="bigbtn__icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <span>{children}</span>
      </button>
      {disabled && disabledHint && (
        <span className="bigbtn__hint">{disabledHint}</span>
      )}
    </span>
  );
}
