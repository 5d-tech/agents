import { useRef, useState } from "react";
import { sendMessage } from "../bridge";

interface Props {
  /** The host can take a message right now (live, visible, not mid-turn). */
  ready: boolean;
  /** A turn is running: she's cooking or talking. */
  busy: boolean;
}

const BUSY_HINT = "Big Mama’s cooking… one sec, honey";
const REFUSED = new Map([
  ["not-visible", "Open the kitchen to talk to Big Mama."],
  ["not-ready-or-busy", "She’s mid-sentence. Try again in a moment!"],
]);

/**
 * Talk to Big Mama right in the kitchen. What you type reaches her as your
 * own words (the same as typing in the chat), so the scene never has to be
 * left. Enter sends; Shift+Enter makes a new line.
 */
export default function ChatBar({ ready, busy }: Props) {
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const canSend = ready && !busy && !sending && text.trim().length > 0;

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    const error = await sendMessage(text);
    setSending(false);
    if (error) {
      setNote(REFUSED.get(error) ?? "That didn’t go through. Try again?");
      return;
    }
    setNote(null);
    setText("");
    inputRef.current?.focus();
  };

  return (
    <form
      className="chatbar"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <textarea
        ref={inputRef}
        className="chatbar__input"
        rows={1}
        value={text}
        maxLength={2000}
        placeholder={
          busy
            ? BUSY_HINT
            : "Tell Big Mama what’s in your fridge and how much time you have…"
        }
        aria-label="Message Big Mama"
        onChange={(e) => {
          setText(e.target.value);
          if (note) setNote(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <button
        className="chatbar__send"
        type="submit"
        disabled={!canSend}
        aria-label="Send to Big Mama"
      >
        {busy ? <span>🍳</span> : "Send"}
      </button>
      {note && <p className="chatbar__note">{note}</p>}
    </form>
  );
}
