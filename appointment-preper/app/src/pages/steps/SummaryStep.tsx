import { useState } from "react";
import { BigButton } from "../../components/layout/BigButton";
import {
  Chat,
  Doc,
  Download,
  Pencil,
  Speaker,
} from "../../components/layout/icons";
import { Notice } from "../../components/panels/Notice";
import { Panel } from "../../components/panels/Panel";
import { buildPdf } from "../../components/report/pdf";
import { ReportView } from "../../components/report/ReportView";
import {
  REPORT_FOOTER,
  toBlocks,
  toSpeech,
} from "../../components/report/reportModel";
import { REQUEST_REPORT } from "../../contract";
import { scene } from "../../scene/bridge";
import { useFlow } from "../FlowContext";
import { StepFrame } from "../StepFrame";

export function SummaryStep() {
  const f = useFlow();
  const [saveMsg, setSaveMsg] = useState<{
    tone: "accent" | "attention";
    text: string;
  }>();
  const savePdf = async () => {
    try {
      await scene.saveFile(
        "appointment-summary.pdf",
        buildPdf(toBlocks(f.prep), REPORT_FOOTER),
      );
      setSaveMsg({
        tone: "accent",
        text: "Saved. Look for “appointment-summary.pdf” in your Downloads.",
      });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      setSaveMsg({
        tone: "attention",
        text:
          why === "declined"
            ? "Not saved. You can try again any time."
            : "Saving didn't work here. Try “Get a formal report” instead.",
      });
    }
  };
  return (
    <StepFrame>
      <Panel
        tone="accent"
        title="You're ready"
        lead="Here's everything in one place. Save it, print it, or keep it open on your phone at the visit."
      >
        <div className="summary__actions">
          <BigButton
            id="save-pdf"
            icon={<Download />}
            onClick={savePdf}
            disabled={f.status.mode !== "live"}
          >
            Save as PDF
          </BigButton>
          <BigButton
            id="read-aloud"
            variant="secondary"
            icon={<Speaker />}
            onClick={() => f.voice.speak(toSpeech(f.prep))}
          >
            Read it to me
          </BigButton>
          <BigButton
            id="formal-report"
            variant="secondary"
            icon={<Doc />}
            disabled={!f.canAct}
            onClick={() => f.send(REQUEST_REPORT, { format: "formal" })}
          >
            Get a formal report
          </BigButton>
        </div>
        {saveMsg && <Notice tone={saveMsg.tone}>{saveMsg.text}</Notice>}
        {f.prep.reportReady && (
          <Notice tone="accent">
            Your formal report is in the chat, ready to download.
          </Notice>
        )}
        <div className="row">
          <BigButton
            id="change-something"
            variant="quiet"
            icon={<Pencil />}
            onClick={() => f.setView("visit")}
          >
            Change something
          </BigButton>
          <BigButton
            id="talk-in-chat"
            variant="quiet"
            icon={<Chat />}
            onClick={() => scene.minimize().catch(() => {})}
          >
            Talk to June in the chat
          </BigButton>
        </div>
      </Panel>
      <ReportView state={f.prep} />
    </StepFrame>
  );
}
