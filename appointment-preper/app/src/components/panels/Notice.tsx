import type { ReactNode } from "react";
import type { Tone } from "./Panel";

/** A one-line inline note: saved confirmations, gentle tips, gaps to fill. */
export function Notice({
  tone = "info",
  children,
  icon,
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <p className={`notice notice--${tone}`}>
      {icon && (
        <span className="notice__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span>{children}</span>
    </p>
  );
}
