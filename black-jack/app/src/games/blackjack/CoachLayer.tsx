// The counting overlay, woven into the table rather than beside it:
//
//   - the count chip on the felt by the discard tray (running / true / decks),
//     shown or hidden by the coach's scaffolding, with a Peek button
//   - the between-hands check, on the felt above the player's spot, answered
//     with a dial; the dealer asks it aloud and reacts to the answer
//   - the stage pill and progress, and the help dial (Auto / More / Less / Off)
//
// Nothing here is rendered when the overlay is off (view.coach is null).

import { type CSSProperties, useState } from "react";
import {
  CMD,
  type CoachAssist,
  type CoachView,
  type TableView,
} from "../../../../src/games/blackjack/contract/view.ts";
import { signed } from "../../components/cardFace";
import type { Anchors } from "./anchors";
import { canAct, type Snapshot, send } from "./store";

function CountChip(props: {
  coach: CoachView;
  view: TableView;
  at: { x: number; y: number };
  live: boolean;
  pulse: boolean;
}) {
  const { coach, view, at, live, pulse } = props;
  const c = coach.counts;
  const reveal = coach.revealed || !!coach.lastCheck;
  const rows: [string, string][] = [];
  if (c) {
    if (coach.show.roundNet || reveal)
      rows.push(["This round", signed(c.roundNet)]);
    if (coach.show.running || reveal) rows.push(["Running", signed(c.running)]);
    if (coach.show.trueCount || reveal)
      rows.push([
        "True",
        `${signed(c.trueIndex)} (${c.trueCount > 0 ? "+" : ""}${c.trueCount})`,
      ]);
  }
  if (coach.show.decks || coach.stage >= 3)
    rows.push(["Decks left", `≈ ${view.shoe.decksLeftApprox}`]);
  const canPeek = !c && !coach.check && view.round > 0 && !coach.revealed;
  return (
    <div
      className={`count-chip ${pulse ? "pulse" : ""}`}
      style={{ left: Math.max(78, at.x), top: at.y }}
      data-testid="count-chip"
    >
      <div className="count-title">Count</div>
      {rows.map(([k, v]) => (
        <div className="count-row" key={k}>
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
      {coach.check && <div className="count-hidden">In your head now…</div>}
      {canPeek && (
        <button
          type="button"
          className="btn-mini"
          disabled={!live}
          onClick={() => void send(CMD.reveal)}
        >
          Peek
        </button>
      )}
      {!c && !coach.check && !canPeek && rows.length === 0 && (
        <div className="count-hidden">Keep it in your head</div>
      )}
    </div>
  );
}

function CheckCard(props: {
  coach: CoachView;
  live: boolean;
  style: CSSProperties;
}) {
  const check = props.coach.check;
  // Keyed by the check's id, so each new check starts from its own default.
  const [answer, setAnswer] = useState(check?.kind === "betUnits" ? 1 : 0);
  if (!check) return null;
  const submit = () => void send(CMD.check, { id: check.id, answer });
  return (
    <fieldset
      className="check-card"
      style={props.style}
      data-testid="check-card"
      aria-label={check.prompt}
    >
      <div className="check-prompt">{check.prompt}</div>
      <div className="check-help">{check.help}</div>
      <div className="check-dial">
        <button
          type="button"
          className="dial-btn"
          onClick={() => setAnswer((a) => a - 1)}
          aria-label="Minus one"
        >
          −
        </button>
        <output className="dial-value" aria-live="polite">
          {check.kind === "betUnits" ? answer : signed(answer)}
        </output>
        <button
          type="button"
          className="dial-btn"
          onClick={() => setAnswer((a) => a + 1)}
          aria-label="Plus one"
        >
          +
        </button>
      </div>
      <button
        type="button"
        className="btn btn-primary btn-small"
        disabled={!props.live}
        onClick={submit}
        data-testid="check-submit"
      >
        Lock it in
      </button>
      <div className="check-skip">or just deal to skip</div>
    </fieldset>
  );
}

function LastCheck(props: { coach: CoachView; style: CSSProperties }) {
  const last = props.coach.lastCheck;
  if (!last) return null;
  return (
    <div
      className={`check-result ${last.correct ? "right" : "wrong"}`}
      style={props.style}
      data-testid="check-result"
    >
      <strong>
        {last.correct
          ? "Right!"
          : `It was ${last.kind === "betUnits" ? last.expected : signed(last.expected)}`}
      </strong>
      <span>{last.explain}</span>
    </div>
  );
}

const ASSISTS: { value: CoachAssist; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "more", label: "More help" },
  { value: "less", label: "Less" },
  { value: "off", label: "Off" },
];

export function CoachBar(props: { coach: CoachView; live: boolean }) {
  const { coach, live } = props;
  const p = coach.progress;
  return (
    <div className="coach-bar" data-testid="coach-bar">
      <fieldset className="stage-pips" aria-label={`Stage ${coach.stage} of 5`}>
        {[1, 2, 3, 4, 5].map((s) => (
          <button
            key={s}
            type="button"
            className={`pip ${s === coach.stage ? "pip-on" : s < coach.stage ? "pip-done" : ""}`}
            disabled={!live}
            title={`Jump to stage ${s}`}
            onClick={() => void send(CMD.coach, { stage: s })}
          >
            {s}
          </button>
        ))}
      </fieldset>
      <div className="stage-text">
        <strong>{coach.stageName}</strong>
        <span>{coach.stageGoal}</span>
      </div>
      <div className="stage-progress">
        {p.toNext ? (
          <span>
            {p.toNext.have} of {p.toNext.need} right (last {p.toNext.of}) to
            level up
          </span>
        ) : (
          <span>Top stage</span>
        )}
        <span>
          {p.correct}/{p.checks} checks · streak {p.streak}
        </span>
      </div>
      <fieldset className="assist" aria-label="How much help">
        {ASSISTS.map((a) => (
          <button
            key={a.value}
            type="button"
            aria-pressed={coach.assist === a.value}
            className={coach.assist === a.value ? "on" : ""}
            disabled={!live}
            onClick={() => void send(CMD.coach, { assist: a.value })}
          >
            {a.label}
          </button>
        ))}
      </fieldset>
    </div>
  );
}

export default function CoachLayer(props: {
  snapshot: Snapshot;
  view: TableView;
  anchors: Anchors;
}) {
  const { snapshot, view, anchors } = props;
  const coach = view.coach;
  if (!coach) return null;
  const live = canAct(snapshot);
  const spot = anchors.spots[0]?.[0];
  const pulse = snapshot.effects.some(
    (e) =>
      e.kind === "coach" &&
      (e.detail === "countPulse" || e.detail === "checkRight"),
  );
  // Checks sit on the felt by the discard tray, where the count lives.
  const checkStyle: CSSProperties = {
    left: Math.max(124, anchors.discard.x),
    top: Math.max(210, anchors.discard.y - 10),
  };
  const showCheck = !snapshot.playing;
  return (
    <>
      {!(coach.check && showCheck) && (
        <CountChip
          coach={coach}
          view={view}
          at={{ x: anchors.discard.x, y: anchors.discard.y + 18 }}
          live={live}
          pulse={pulse}
        />
      )}
      {showCheck && (
        <CheckCard
          key={coach.check?.id}
          coach={coach}
          live={live}
          style={checkStyle}
        />
      )}
      {!coach.check && (
        <LastCheck
          coach={coach}
          style={{
            left: Math.max(150, anchors.discard.x),
            top: anchors.discard.y + 120,
          }}
        />
      )}
      {coach.lastDecision &&
        !coach.lastDecision.agreed &&
        coach.show.strategy !== "off" && (
          <div
            className="decision-note"
            style={spot ? { left: spot.x, top: spot.y + spot.unit * 1.15 } : {}}
          >
            Book: {coach.lastDecision.recommended} (
            {coach.lastDecision.situation})
          </div>
        )}
      {snapshot.effects.some(
        (e) => e.kind === "coach" && e.detail === "stageUp",
      ) && (
        <div className="stage-up">
          Stage {coach.stage}: {coach.stageName}
        </div>
      )}
    </>
  );
}
