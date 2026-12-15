import { BigButton } from "../../components/layout/BigButton";
import { ArrowRight, Chat } from "../../components/layout/icons";
import { Panel } from "../../components/panels/Panel";
import { Illustration } from "../../components/visuals/Illustration";
import { type IllustrationName, SUBMIT_STEP } from "../../contract";
import { scene } from "../../scene/bridge";
import { useFlow } from "../FlowContext";
import { StepFrame } from "../StepFrame";

const PLAN: { art: IllustrationName; text: string }[] = [
  { art: "calendar", text: "Your visit" },
  { art: "thermometer", text: "How you feel" },
  { art: "pill-bottle", text: "Your medicines" },
  { art: "notebook", text: "Your questions" },
  { art: "med-list", text: "Your summary to bring" },
];

export function WelcomeStep() {
  const f = useFlow();
  return (
    <StepFrame hideBack>
      <Panel
        title="Here's what we'll do together"
        lead="It takes about 10 minutes. You can skip anything you're not sure about."
      >
        <ol className="welcome__plan">
          {PLAN.map((p, i) => (
            <li key={p.text}>
              <Illustration name={p.art} size={72} />
              <span>
                <span className="welcome__num">{i + 1}</span> {p.text}
              </span>
            </li>
          ))}
        </ol>
      </Panel>
      <div className="welcome__actions">
        <BigButton
          id="start"
          full
          icon={<ArrowRight />}
          disabled={!f.canAct}
          onClick={() => f.send(SUBMIT_STEP, { step: "welcome", data: {} })}
        >
          Let's start
        </BigButton>
        <BigButton
          id="use-chat"
          variant="quiet"
          icon={<Chat />}
          onClick={() => scene.minimize().catch(() => {})}
        >
          I'd rather type in the chat
        </BigButton>
      </div>
    </StepFrame>
  );
}
