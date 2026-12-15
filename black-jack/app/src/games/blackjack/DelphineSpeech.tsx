// Delphine's speech, as a teacher: one column beside her that shows what she
// said to you on her latest turn (spoken remarks and typed replies, together,
// in order), and a big "…" bubble whenever she is thinking. It stays until
// she speaks again or you close it, so nothing she taught slips by.
//
// Dealer announcements ("Dealer has nineteen") are a different, smaller
// thing: see Captions.tsx.
//
// It is placed beside her head, kept inside the stage region, and never
// lower than just above the dealer's cards, so it can't cover the play.
// When there isn't room for that (small screens), it is docked under the
// lesson instead (`docked`): her words stay with the lesson, not on the felt.

import { useState } from "react";
import type {
  ChatLine,
  TeachView,
} from "../../../../src/games/blackjack/contract/teach.ts";
import { focusAsk, openHistory } from "./AskBar";
import type { Anchors } from "./anchors";
import type { Snapshot } from "./store";
import WithTerms from "./Terms";

/** Her messages from her latest turn, unless you've spoken since. */
function currentMessages(teach: TeachView): ChatLine[] {
  const chat = teach.chat;
  let lastLearner = -1;
  for (let i = chat.length - 1; i >= 0; i--)
    if (chat[i]?.from === "learner") {
      lastLearner = i;
      break;
    }
  const after = chat.slice(lastLearner + 1).filter((c) => c.from === "teacher");
  if (after.length) {
    const run = after[after.length - 1]?.run;
    return after.filter((c) => c.run === run);
  }
  return [];
}

/** Where the column goes: beside her head, inside the stage, above the cards. */
function place(anchors: Anchors) {
  const width = Math.min(
    400,
    Math.max(260, anchors.width * 0.42),
    anchors.width - 16,
  );
  const head = anchors.dealerHead;
  const left = Math.max(
    8,
    Math.min(anchors.width - width - 8, head.x + head.unit * 0.7),
  );
  const top = Math.max(8, head.y - head.unit * 0.55);
  // Stop above the dealer's cards (and the total beside them).
  const floor = anchors.dealer.y - anchors.dealer.unit * 0.75;
  return { left, top, width, maxHeight: floor - top };
}

/** Is there room for her speech beside her, above the cards? */
export function speechFits(anchors: Anchors): boolean {
  if (!anchors.ready) return false;
  const box = place(anchors);
  return box.width >= 260 && box.maxHeight >= 150;
}

export default function DelphineSpeech(props: {
  snapshot: Snapshot;
  anchors: Anchors;
  docked?: boolean;
}) {
  const teach = props.snapshot.teach;
  const [closed, setClosed] = useState<string | null>(null);
  if (!teach) return null;
  const messages = currentMessages(teach);
  const key = messages.map((m) => m.id).join("|");
  const showMessages = messages.length > 0 && key !== closed;
  if (!showMessages && !teach.thinking) return null;
  const box = props.docked ? null : place(props.anchors);
  return (
    <div
      className={`speech ${props.docked ? "speech-docked" : ""}`}
      style={
        box
          ? {
              left: box.left,
              top: box.top,
              width: box.width,
              maxHeight: box.maxHeight,
            }
          : undefined
      }
      data-testid="speech"
      aria-live="polite"
    >
      {showMessages && (
        <div className="speech-bubble" key={key} data-testid="reply-bubble">
          <div className="speech-head">
            <span className="speech-name">Delphine</span>
            <button
              type="button"
              className="reply-close"
              onClick={() => setClosed(key)}
              aria-label="Close"
            >
              ×
            </button>
          </div>
          <div className="speech-text">
            {messages.map((m) => (
              <p key={m.id} className={`speech-line via-${m.via}`}>
                <WithTerms text={m.text} />
              </p>
            ))}
          </div>
          <div className="reply-links">
            <button
              type="button"
              className="reply-follow"
              onClick={() => focusAsk()}
            >
              Ask a follow-up
            </button>
            <button
              type="button"
              className="reply-follow"
              onClick={() => openHistory()}
            >
              Chat history
            </button>
          </div>
        </div>
      )}
      {teach.thinking && (
        <div
          className="thinking-bubble"
          data-testid="thinking-bubble"
          role="status"
          aria-label="Delphine is thinking"
        >
          <span className="dots dots-big" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="thinking-text">Delphine is thinking</span>
        </div>
      )}
    </div>
  );
}
