import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ChatMessage, ChatSide, LiveLine } from "./types";
import "./ChatPanel.css";

interface ChatPanelProps {
  side: ChatSide;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  messages: ChatMessage[];
  /** The Scholar line being typed out; its message renders `live.shown`. */
  live: LiveLine | null;
  /** He is considering a reply. */
  thinking: boolean;
  onSend: (text: string) => void;
  /** Reveal the line being typed now. */
  onSkip: () => void;
  /** Nothing can be sent now (e.g. the host is busy); the draft is kept. */
  disabled?: boolean;
  /** Starter questions, shown until you have said something. */
  suggestions?: string[];
  /**
   * The speaker's portrait, drawn by the caller: `'large'` in the compact
   * panel, `'small'` in the full conversation's header.
   */
  portrait: (size: "large" | "small") => ReactNode;
  /** A still image beside each of his messages. */
  thumbnail?: string;
  /**
   * The phone layout: the compact window leaves out the large portrait (the
   * scene shows him) and puts his status in its header, the controls are
   * finger-sized, and the full conversation covers the screen without
   * raising the keyboard.
   */
  mobile?: boolean;
}

/**
 * Conversation with the Scholar, styled as a 16-bit RPG dialogue window.
 *
 * Compact: his portrait, your last question and his latest reply. Click it
 * to open the full conversation.
 */
export function ChatPanel(props: ChatPanelProps) {
  const { side, expanded, onExpandedChange, mobile } = props;
  // The draft survives opening and shrinking the panel.
  const [draft, setDraft] = useState("");
  const inner = { ...props, draft, setDraft };
  return (
    <aside
      id="chat"
      className={`chat chat-${side} ${expanded ? "chat-open" : "chat-compact"}${mobile ? " chat-mobile" : ""}`}
      aria-label="Conversation with the Scholar"
    >
      {expanded ? (
        <FullChat {...inner} />
      ) : (
        <CompactChat {...inner} onOpen={() => onExpandedChange(true)} />
      )}
    </aside>
  );
}

interface Draft {
  draft: string;
  setDraft: (text: string) => void;
}

function textOf(m: ChatMessage, live: LiveLine | null) {
  return live && live.id === m.id ? live.shown : m.text;
}

/** Covers a reply window while it types: a click or a key press skips the line. */
function SkipButton({ onSkip }: { onSkip: () => void }) {
  return (
    <button
      type="button"
      className="chat-skip"
      aria-label="Skip to the end of the line"
      onClick={onSkip}
    />
  );
}

function status(live: LiveLine | null, thinking: boolean) {
  if (thinking) return "Considering…";
  if (live && !live.done) return "Speaking";
  return "Listening";
}

function CompactChat({
  messages,
  live,
  thinking,
  onSend,
  onSkip,
  onOpen,
  disabled,
  portrait,
  mobile,
  draft,
  setDraft,
}: ChatPanelProps & Draft & { onOpen: () => void }) {
  const lastScholar = [...messages].reverse().find((m) => m.role === "scholar");
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const typing =
    live && lastScholar && live.id === lastScholar.id && !live.done;

  return (
    <div className="chat-compact-body">
      {/* A click anywhere on the window opens the conversation. Keyboard and
          screen reader users have the two open buttons below instead. */}
      <button
        type="button"
        className="chat-open-area"
        aria-hidden="true"
        tabIndex={-1}
        onClick={onOpen}
      />
      <header className="chat-head">
        <span className="chat-name">The Scholar</span>
        {mobile && (
          <span className="chat-status">{status(live, thinking)}</span>
        )}
        <button
          type="button"
          className="chat-icon-btn"
          onClick={onOpen}
          aria-label="Open the full conversation"
          title="Open conversation"
        >
          ⤢
        </button>
      </header>

      {!mobile && (
        <div className="chat-portrait-frame">
          {portrait("large")}
          <span className="chat-status">{status(live, thinking)}</span>
        </div>
      )}

      {lastUser && (
        <p className="chat-asked">
          <span>You</span>
          {lastUser.text}
        </p>
      )}

      <div className={`chat-window chat-latest${typing ? " chat-typing" : ""}`}>
        {typing && <SkipButton onSkip={onSkip} />}
        <div className="chat-latest-text">
          {thinking ? (
            <p className="chat-dots" role="status" aria-label="Considering">
              <i />
              <i />
              <i />
            </p>
          ) : lastScholar ? (
            <p>
              {textOf(lastScholar, live)}
              {live?.id === lastScholar.id && live.done && (
                <span className="chat-next">▼</span>
              )}
            </p>
          ) : null}
        </div>
      </div>

      <button
        type="button"
        id="chat-open"
        className="chat-more"
        onClick={onOpen}
      >
        Open the conversation <span>({messages.length})</span> ▸
      </button>

      <Composer
        onSend={onSend}
        draft={draft}
        setDraft={setDraft}
        disabled={disabled}
        compact
      />
    </div>
  );
}

function FullChat({
  messages,
  live,
  thinking,
  onSend,
  onSkip,
  onExpandedChange,
  suggestions,
  disabled,
  portrait,
  thumbnail,
  mobile,
  draft,
  setDraft,
}: ChatPanelProps & Draft) {
  const list = useRef<HTMLOListElement>(null);
  const shrink = useRef<HTMLButtonElement>(null);

  // On a phone the box is not focused, since that raises the keyboard. Focus
  // still moves into the conversation: the open button it came from is gone.
  useEffect(() => {
    if (mobile) shrink.current?.focus({ preventScroll: true });
  }, [mobile]);

  // Keep the newest words in view while he types, unless you scrolled up.
  const pinned = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  });

  return (
    <div className="chat-full-body">
      <header className="chat-full-head">
        <div className="chat-portrait-frame chat-portrait-small">
          {portrait("small")}
        </div>
        <div>
          <span className="chat-name">The Scholar</span>
          <span className="chat-status">{status(live, thinking)}</span>
        </div>
        <button
          ref={shrink}
          type="button"
          className="chat-icon-btn"
          onClick={() => onExpandedChange(false)}
          id="chat-shrink"
          aria-label="Shrink the conversation"
          title="Shrink"
        >
          ⤡
        </button>
      </header>

      <ol
        className="chat-log"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {messages.map((m) => {
          const typing = live?.id === m.id && !live.done;
          return m.role === "scholar" ? (
            <li key={m.id} className="chat-msg chat-msg-scholar">
              {thumbnail && (
                <img className="chat-thumb" src={thumbnail} alt="" />
              )}
              <div className="chat-window">
                {typing && <SkipButton onSkip={onSkip} />}
                <p>{textOf(m, live)}</p>
              </div>
            </li>
          ) : (
            <li key={m.id} className="chat-msg chat-msg-user">
              <div className="chat-parchment">
                <p>{m.text}</p>
              </div>
            </li>
          );
        })}
        {thinking && (
          <li className="chat-msg chat-msg-scholar">
            {thumbnail && <img className="chat-thumb" src={thumbnail} alt="" />}
            <div className="chat-window">
              <p className="chat-dots" role="status" aria-label="Considering">
                <i />
                <i />
                <i />
              </p>
            </div>
          </li>
        )}
      </ol>

      {!messages.some((m) => m.role === "user") && !!suggestions?.length && (
        <div id="chat-suggestions" className="chat-suggestions">
          {suggestions.map((q) => (
            <button
              type="button"
              key={q}
              onClick={() => onSend(q)}
              disabled={disabled}
            >
              {q}
            </button>
          ))}
        </div>
      )}
      <Composer
        onSend={onSend}
        draft={draft}
        setDraft={setDraft}
        disabled={disabled}
        autoFocus={!mobile}
      />
    </div>
  );
}

function Composer({
  onSend,
  draft,
  setDraft,
  compact,
  autoFocus,
  disabled,
}: Draft & {
  onSend: (text: string) => void;
  compact?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  // A click, not a form submit: a sandboxed frame without allow-forms never
  // fires submit.
  const submit = () => {
    const text = draft.trim();
    if (!text || disabled) return;
    onSend(text);
    setDraft("");
  };
  // Focus the box when the full conversation opens.
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) box.current?.focus();
  }, [autoFocus]);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div className="chat-composer">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        rows={compact ? 1 : 3}
        ref={box}
        placeholder={
          compact ? "Ask the Scholar…" : "Propose an addition to your world…"
        }
        id="chat-input"
        aria-label="Message the Scholar"
      />
      <button
        type="button"
        id="chat-send"
        onClick={submit}
        disabled={!draft.trim() || disabled}
      >
        Send ▸
      </button>
    </div>
  );
}
