// The lesson panel: the one place to look while learning. Top to bottom:
//
//   the goal          what this lesson is working on (teacher's `focus`)
//   the summary       the current point, short (teacher's `board`)
//   Now               the one thing to do next: the teacher's question (with
//                     its dial or buttons), a hold with Continue, the
//                     teacher's next step, or else the game's own next move
//   Questions?        a nudge to just ask, which puts the cursor in the ask bar
//
// Everything that is part of the lesson lives here. Side aids (cheat sheets,
// hand history, the counting aids) are elsewhere and look secondary.

import { useState } from "react";
import {
  TEACH_CMD,
  type TeachView,
  type TrackItem,
} from "../../../../src/games/blackjack/contract/teach.ts";
import type { TableView } from "../../../../src/games/blackjack/contract/view.ts";
import { signed } from "../../components/cardFace";
import { positioned } from "../../components/lookup";
import { focusAsk } from "./AskBar";
import { useCompact } from "./screenModes";
import { canAct, type Snapshot, send } from "./store";
import WithTerms from "./Terms";

/** A shoe with no finished round yet, after the first: the count restarted. */
function freshShoe(view: TableView): boolean {
  const last = view.history[view.history.length - 1];
  return view.shoe.index > 1 && (!last || last.shoe !== view.shoe.index);
}

/** The game's own reminder to keep counting, added to its next move. */
function countingNudge(teach: TeachView, view: TableView): string {
  if (!teach.track.includes("running")) return "";
  if (view.phase === "playerTurn" || view.phase === "insurance")
    return " Add each new card to your count.";
  if (freshShoe(view)) return " New shoe: your count starts again at 0.";
  return " Keep your count going.";
}

/** What "Now" says: the teacher's word first, then the game's next move. */
function nowText(teach: TeachView, view: TableView): string {
  if (teach.ask) return "Answer the question below.";
  if (teach.pace === "hold")
    return teach.holdReason
      ? `${teach.holdReason}. Press Continue when you're ready.`
      : "Read this, then press Continue when you're ready.";
  const last = teach.chat[teach.chat.length - 1];
  if (teach.thinking && last?.from === "learner")
    return "Delphine is answering you…";
  if (teach.next) return teach.next;
  const nudge = countingNudge(teach, view);
  switch (view.phase) {
    case "betting":
    case "settled":
      return `Place a bet and deal when you’re ready.${nudge}`;
    case "playerTurn":
      return `Your move: hit, stand, double, split or surrender.${nudge}`;
    case "insurance":
      return `The dealer shows an ace: insurance or no insurance?${nudge}`;
    case "gameOver":
      return "Out of chips: start a new game to keep going.";
    default:
      return "Ask Delphine anything below.";
  }
}

/** How each count is shown in the lesson panel. */
interface CountHelp {
  label: string;
  how: string;
}

const HOW = {
  round: {
    label: "This round’s count",
    how: "Add up the tags of this round’s cards, yours and the dealer’s.",
  },
  running: {
    label: "The running count",
    how: "Add each card’s tag as it appears, across every hand. A new shoe starts again at 0.",
  },
  true: {
    label: "The true count",
    how: "Divide your running count by the decks left in the shoe.",
  },
} satisfies Record<TrackItem, CountHelp>;

/** What the learner has been asked to remember, always in view while it
 * applies. It pulses when new cards come out, as a reminder to update. */
function KeepInHead(props: { teach: TeachView; view: TableView }) {
  const { teach, view } = props;
  if (!teach.track.length) return null;
  const cards =
    view.hands.reduce((n, h) => n + h.cards.length, 0) +
    view.dealer.cards.filter((c) => c.code).length;
  return (
    <div
      key={`${view.round}-${cards}`}
      className="lesson-keep"
      data-testid="keep-in-head"
    >
      <span className="lesson-now-label">Keep in your head</span>
      {teach.track.map((item) => (
        <div key={item} className="keep-item">
          <strong>{HOW[item].label}</strong>
          {/* While a question is up, one line is enough. */}
          {!teach.ask && (
            <span>
              {HOW[item].how}
              {teach.aids[item]
                ? " (It’s also showing on your counting panel.)"
                : ""}
            </span>
          )}
        </div>
      ))}
      {teach.track.includes("running") && freshShoe(view) && (
        <div className="keep-reset" data-testid="keep-reset">
          New shoe: start again at 0.
        </div>
      )}
    </div>
  );
}

function Ask(props: { teach: TeachView; live: boolean }) {
  const ask = props.teach.ask;
  // Keyed by the ask's id, so each new question starts at 0.
  const [answer, setAnswer] = useState(0);
  if (!ask) return null;
  return (
    <fieldset
      className="lesson-ask"
      data-testid="ask-tray"
      aria-label={ask.prompt}
    >
      <div className="lesson-ask-prompt">{ask.prompt}</div>
      {ask.hint && <div className="lesson-ask-hint">{ask.hint}</div>}
      {ask.kind === "number" ? (
        <div className="lesson-ask-row">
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
              {signed(answer)}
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
            onClick={() => void send(TEACH_CMD.answer, { id: ask.id, answer })}
            data-testid="ask-submit"
          >
            Lock it in
          </button>
        </div>
      ) : (
        <div className="ask-choices">
          {positioned(ask.options ?? []).map(({ item: o, at: i }) => (
            <button
              key={i}
              type="button"
              className="btn btn-small"
              disabled={!props.live}
              onClick={() =>
                void send(TEACH_CMD.answer, { id: ask.id, answer: i })
              }
            >
              {o}
            </button>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export default function LessonPanel(props: {
  snapshot: Snapshot;
  view: TableView;
}) {
  const { snapshot, view } = props;
  const teach = snapshot.teach;
  // On smaller screens the summary folds away behind "Lesson notes"; the goal
  // and Now always show.
  const narrow = useCompact();
  const [notesOpen, setNotesOpen] = useState(false);
  // A new board (or a retitled one) folds the notes away again.
  const boardKey = `${teach?.board?.id ?? ""}\n${teach?.board?.title ?? ""}`;
  const [notesBoard, setNotesBoard] = useState(boardKey);
  if (notesBoard !== boardKey) {
    setNotesBoard(boardKey);
    setNotesOpen(false);
  }
  if (!teach) return null;
  const live = canAct(snapshot);
  const board = teach.board;
  const now = nowText(teach, view);
  // The notes fold away on smaller screens, and while a question is up (so
  // the question and what to keep in mind stay in view).
  const folded = narrow || !!teach.ask;
  const last = teach.lastAnswer;
  const fromTeacher = !!(teach.ask || teach.pace === "hold" || teach.next);
  return (
    <section
      className="lesson-panel"
      data-testid="lesson-panel"
      aria-label="Your lesson"
    >
      <header className="lesson-head">
        <span className="lesson-kicker">Lesson</span>
        {teach.focus ? (
          <h2 className="lesson-goal" data-testid="focus">
            {teach.focus}
          </h2>
        ) : (
          <h2 className="lesson-goal lesson-goal-empty">Getting started</h2>
        )}
      </header>

      {board && folded && !notesOpen && (
        <button
          type="button"
          className="lesson-notes-toggle"
          onClick={() => setNotesOpen(true)}
          data-testid="lesson-notes"
        >
          Lesson notes: {board.title} ▾
        </button>
      )}
      {board && (!folded || notesOpen) && (
        <section
          className="lesson-summary"
          data-testid="lesson-board"
          aria-label={board.title}
        >
          <h3>{board.title}</h3>
          {board.template === "concept" &&
            positioned(board.body?.split(/\n\s*\n/) ?? []).map(
              ({ item: p, at: i }) => (
                <p key={i}>
                  <WithTerms text={p} />
                </p>
              ),
            )}
          {board.template === "steps" && (
            <ol>
              {positioned(board.steps ?? []).map(({ item: s, at: i }) => (
                <li key={i}>
                  <WithTerms text={s} />
                </li>
              ))}
            </ol>
          )}
          <div className="summary-actions">
            {folded && (
              <button
                type="button"
                className="btn-mini"
                onClick={() => setNotesOpen(false)}
              >
                Hide notes
              </button>
            )}
            <button
              type="button"
              className="btn-mini"
              disabled={!live}
              onClick={() =>
                void send(TEACH_CMD.signal, { id: board.id, signal: "explain" })
              }
            >
              Explain more
            </button>
            <button
              type="button"
              className="btn-mini"
              disabled={!live}
              onClick={() =>
                void send(TEACH_CMD.signal, { id: board.id, signal: "gotit" })
              }
            >
              Got it
            </button>
          </div>
        </section>
      )}

      {last && last.correct !== null && !teach.ask && (
        <div
          className={`lesson-result ${last.correct ? "right" : "wrong"}`}
          data-testid="ask-result"
        >
          <strong>
            {last.correct
              ? "Right!"
              : last.working
                ? "Not quite. Here’s the working:"
                : "Not quite. Delphine will explain."}
          </strong>
          {!last.correct && last.working && (
            <span className="lesson-working" data-testid="ask-working">
              {last.working}
            </span>
          )}
        </div>
      )}

      <div
        key={`${now}|${teach.ask?.id ?? ""}`}
        className={`lesson-now ${fromTeacher ? "from-teacher" : ""}`}
        data-testid="lesson-now"
      >
        <span className="lesson-now-label">Now</span>
        <p>
          <WithTerms text={now} />
        </p>
        <Ask key={teach.ask?.id} teach={teach} live={live} />
        {teach.pace === "hold" && (
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={!live}
            onClick={() => void send(TEACH_CMD.continue)}
            data-testid="hold"
          >
            Continue
          </button>
        )}
      </div>

      <KeepInHead teach={teach} view={view} />

      <button
        type="button"
        className="lesson-ask-link"
        onClick={() => focusAsk()}
      >
        Confused, or want more? Just ask Delphine below.
      </button>
    </section>
  );
}
