import type { ReactNode } from "react";
import { Guide } from "../components/guide/Guide";
import { AppShell } from "../components/layout/AppShell";
import { BigButton } from "../components/layout/BigButton";
import { ArrowLeft, ArrowRight, Help } from "../components/layout/icons";
import { StepBar } from "../components/layout/StepBar";
import { UrgentBanner } from "../components/panels/UrgentBanner";
import { HELP, STEPS } from "../contract";
import { useFlow } from "./FlowContext";

interface Props {
  children: ReactNode;
  /** Primary action. Omit to hide the button. */
  onNext?: () => void;
  nextLabel?: string;
  nextIcon?: ReactNode;
  /** Local-only actions (no model turn) may run while June is busy. */
  nextLocal?: boolean;
  /** Override Back (e.g. a sub-page inside a step). Defaults to the previous step. */
  onBack?: () => void;
  backLabel?: string;
  hideBack?: boolean;
  /** A scripted line for local sub-pages; otherwise June's latest line. */
  localSay?: { id: string; text: string };
}

/** Every screen: urgent banner, step bar, June, the content, and the same footer (Back · Help me · Next). */
export function StepFrame({
  children,
  onNext,
  nextLabel = "Next",
  nextIcon = <ArrowRight />,
  nextLocal,
  onBack,
  backLabel = "Back",
  hideBack,
  localSay,
}: Props) {
  const f = useFlow();
  const i = STEPS.indexOf(f.view);
  const back = onBack ?? (i > 0 ? () => f.setView(STEPS[i - 1]) : undefined);
  const readOnly = f.status.mode === "readOnly";

  const statusLine = readOnly
    ? "This is a saved conversation. You can look, but not change anything."
    : f.error
      ? f.error
      : f.thinking
        ? "June is getting the next part ready…"
        : !f.status.visible
          ? ""
          : "";

  return (
    <AppShell
      top={
        <>
          {f.prep.urgent && <UrgentBanner urgent={f.prep.urgent} />}
          <StepBar step={f.view} />
          <Guide
            voice={f.voice}
            line={localSay ?? f.line}
            thinking={f.thinking && !localSay}
            compact={f.view !== "welcome"}
          />
        </>
      }
      footer={
        <>
          {back && !hideBack ? (
            <BigButton
              id="back"
              variant="secondary"
              icon={<ArrowLeft />}
              onClick={back}
            >
              {backLabel}
            </BigButton>
          ) : (
            <span />
          )}
          <BigButton
            id="help"
            variant="secondary"
            icon={<Help />}
            disabled={!f.canAct}
            onClick={() => f.send(HELP, { step: f.view })}
          >
            Help me
          </BigButton>
          {onNext && (
            <BigButton
              id="next"
              icon={nextIcon}
              onClick={onNext}
              disabled={nextLocal ? readOnly : !f.canAct}
            >
              {nextLabel}
            </BigButton>
          )}
          <p className="footer-status" role="status">
            {statusLine}
          </p>
        </>
      }
    >
      {children}
    </AppShell>
  );
}
