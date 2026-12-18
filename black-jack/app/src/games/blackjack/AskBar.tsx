// Talking with the teacher, built into the table rather than a side panel:
//
//   - the ask bar, always on the rail while teaching: type anything, any
//     time ("I already know blackjack", "why is a ten minus one?")
//   - the whole conversation one click away (History)
//   (her answers and her thinking appear beside her: DelphineSpeech.tsx)
//
// Sending is an instant command (bj.ask); the teacher answers between turns,
// so the table never locks while she thinks. No <form>: the scene's sandbox
// blocks form submission.

import { useEffect, useRef, useState } from "react";
import {
  type ChatLine,
  TEACH_CMD,
  type TeachView,
} from "../../../../src/games/blackjack/contract/teach.ts";
import { useStacked } from "./screenModes";
import { canAct, type Snapshot, send } from "./store";

/** Lets other parts of the table (the board's "Ask about this") put the
 * cursor in the ask bar. */
const focusListeners = new Set<(prefill?: string) => void>();
export function focusAsk(prefill?: string): void {
  for (const l of focusListeners) l(prefill);
}
const historyListeners = new Set<() => void>();
/** Opens the conversation history (from her reply bubble, say). */
export function openHistory(): void {
  for (const l of historyListeners) l();
}

const EXAMPLES = [
  "“I already know how to play”",
  "“Why is a ten minus one?”",
  "“I don’t get it”",
  "“Slow down”",
  "“What’s a soft hand?”",
];

function lastLine(
  teach: TeachView,
  from: ChatLine["from"],
  via?: ChatLine["via"],
): ChatLine | undefined {
  return teach.chat.findLast(
    (line) => line.from === from && (!via || line.via === via),
  );
}

function History(props: { teach: TeachView; onClose: () => void }) {
  const list = useRef<HTMLOListElement>(null);
  // Scroll to the newest line whenever one arrives.
  const lines = props.teach.chat.length;
  useEffect(() => {
    if (lines > 0) list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [lines]);
  return (
    <div
      className="ask-history"
      data-testid="ask-history"
      role="dialog"
      aria-label="Conversation with Delphine"
    >
      <header>
        <strong>Your conversation</strong>
        <button type="button" className="btn-mini" onClick={props.onClose}>
          Close
        </button>
      </header>
      <ol ref={list} className="chat-lines">
        {props.teach.chat.map((line) => (
          <li
            key={line.id}
            className={`chat-line from-${line.from} via-${line.via}`}
          >
            {line.from === "teacher" && line.via === "said" && (
              <span className="chat-via">said at the table</span>
            )}
            {line.text}
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function AskBar(props: { snapshot: Snapshot }) {
  const { snapshot } = props;
  const teach = snapshot.teach;
  const [text, setText] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [example, setExample] = useState(0);
  const stacked = useStacked();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const listener = (prefill?: string) => {
      if (prefill) setText(prefill);
      input.current?.focus();
    };
    const history = () => setHistoryOpen(true);
    focusListeners.add(listener);
    historyListeners.add(history);
    return () => {
      focusListeners.delete(listener);
      historyListeners.delete(history);
    };
  }, []);
  // Rotate the example in the placeholder, so it's clear anything goes.
  useEffect(() => {
    const timer = window.setInterval(
      () => setExample((e) => (e + 1) % EXAMPLES.length),
      4000,
    );
    return () => window.clearInterval(timer);
  }, []);
  if (!teach) return null;
  const live = canAct(snapshot);
  const learner = lastLine(teach, "learner");
  const answered = learner
    ? teach.chat.findIndex((c) => c.id === learner.id) < teach.chat.length - 1
    : true;
  const submit = () => {
    const message = text.trim();
    if (!message || !live) return;
    setText("");
    void send(TEACH_CMD.ask, { text: message });
  };
  const placeholder = stacked
    ? "Ask Delphine anything…"
    : teach.chat.some((c) => c.from === "learner")
      ? `Ask Delphine anything… e.g. ${EXAMPLES[example]}`
      : "Tell Delphine what you already know, or ask anything…";
  return (
    <div
      className={`ask-bar ${teach.thinking ? "is-thinking" : ""}`}
      data-testid="ask-bar"
    >
      {historyOpen && (
        <History teach={teach} onClose={() => setHistoryOpen(false)} />
      )}
      {teach.thinking && learner && !answered && (
        <div className="ask-sent" data-testid="ask-sent">
          <span>You asked</span> {learner.text}
        </div>
      )}
      <div className="ask-row">
        <span className="ask-avatar" aria-hidden="true">
          D
        </span>
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={placeholder}
          maxLength={600}
          aria-label="Ask Delphine"
          data-testid="ask-input"
        />
        {teach.thinking ? (
          <span className="ask-thinking" data-testid="thinking">
            <span className="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            Thinking
            <button
              type="button"
              className="btn-mini"
              disabled={!live}
              onClick={() => void send(TEACH_CMD.stop)}
            >
              Stop
            </button>
          </span>
        ) : null}
        <button
          type="button"
          className="btn btn-small btn-primary"
          disabled={!text.trim() || !live}
          onClick={submit}
          data-testid="ask-send"
        >
          Ask
        </button>
        <button
          type="button"
          className={`btn-mini ask-history-btn ${historyOpen ? "on" : ""}`}
          disabled={teach.chat.length === 0}
          onClick={() => setHistoryOpen((o) => !o)}
          aria-expanded={historyOpen}
          title={
            teach.chat.length
              ? "See everything you and Delphine have said"
              : "Nothing yet"
          }
          data-testid="ask-history-toggle"
        >
          Chat history{teach.chat.length > 0 ? ` (${teach.chat.length})` : ""}
        </button>
      </div>
    </div>
  );
}
