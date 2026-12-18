import type { ReactNode } from "react";
import { Wordmark } from "./Logo";
import { TextSizeControl } from "./TextSizeControl";

interface Props {
  /** Right side of the header, e.g. the voice toggle. */
  headerExtra?: ReactNode;
  /** Above the content: step bar, urgent banner, guide. */
  top?: ReactNode;
  children: ReactNode;
  /** Sticky bottom bar: Back / Help / Next. */
  footer?: ReactNode;
  /** Always-visible safety line. */
  safety?: boolean;
}

export function AppShell({
  headerExtra,
  top,
  children,
  footer,
  safety = true,
}: Props) {
  return (
    <div className="shell">
      <header className="shell__header">
        <Wordmark />
        <div className="shell__tools">
          {headerExtra}
          <TextSizeControl />
        </div>
      </header>
      <main className="shell__main">
        <div className="shell__content">
          {top}
          {children}
          {safety && (
            <p className="shell__safety" id="emergency">
              If this is an emergency, call <strong>911</strong> now. This app
              helps you prepare — it does not give medical advice.
            </p>
          )}
        </div>
      </main>
      {footer && (
        <footer className="shell__footer">
          <div className="shell__footer-inner">{footer}</div>
        </footer>
      )}
    </div>
  );
}
