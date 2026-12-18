import type { ReactNode } from "react";

export type Tone = "plain" | "accent" | "info" | "attention" | "urgent";

interface Props {
  title?: ReactNode;
  /** A short line under the title. */
  lead?: ReactNode;
  /** An illustration or icon shown at the left (stacks on narrow screens). */
  art?: ReactNode;
  tone?: Tone;
  /** A small tag above the title, e.g. "Night before". */
  eyebrow?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  as?: "section" | "div" | "article";
  className?: string;
}

/** The base building block for every card of information or form in the app. */
export function Panel({
  title,
  lead,
  art,
  tone = "plain",
  eyebrow,
  children,
  actions,
  as: Tag = "section",
  className,
}: Props) {
  return (
    <Tag
      className={`panel panel--${tone}${art ? " panel--with-art" : ""}${className ? ` ${className}` : ""}`}
    >
      {art && (
        <div className="panel__art" aria-hidden="true">
          {art}
        </div>
      )}
      <div className="panel__body">
        {(eyebrow || title || lead) && (
          <header className="panel__head">
            {eyebrow && <span className="panel__eyebrow">{eyebrow}</span>}
            {title && <h2 className="panel__title">{title}</h2>}
            {lead && <p className="panel__lead">{lead}</p>}
          </header>
        )}
        {children && <div className="panel__content">{children}</div>}
        {actions && <div className="panel__actions">{actions}</div>}
      </div>
    </Tag>
  );
}
