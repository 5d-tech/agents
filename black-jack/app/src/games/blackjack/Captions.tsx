// Dealer announcements: what Delphine says as the dealer ("Dealer has
// nineteen", "Blackjack!", a quip after a big loss). They are short and
// pass quickly, so they sit as a small pill on the felt under the dealer's
// cards, visibly different from her teaching (DelphineSpeech.tsx), which is
// what you read to learn.
//
// The scripted coach (no LLM teacher) still speaks its lessons beside her
// head, as before. The same voice queue drives all of it, so captions and
// voice always match.

import type { TableView } from "../../../../src/games/blackjack/contract/view.ts";
import { useVoice } from "../../voice/useVoice";
import type { Anchors } from "./anchors";

export default function Captions(props: { view: TableView; anchors: Anchors }) {
  const speech = useVoice();
  const line = speech.current;
  if (!line || !props.view.prefs.captions) return null;
  const a = props.anchors;
  if (line.channel === "coach") {
    // While the LLM teacher runs, her words are in the speech column.
    if (props.view.teach) return null;
    const style = a.ready
      ? {
          left: Math.min(
            a.width - 380,
            a.dealerHead.x + a.dealerHead.unit * 0.9,
          ),
          top: Math.max(12, a.dealerHead.y - 10),
        }
      : { left: "50%", top: 40 };
    return (
      <div
        className={`caption caption-coach emotion-${line.emotion}`}
        style={style}
        data-testid="caption"
        aria-live="polite"
      >
        <span className="caption-name">Delphine · coach</span>
        {line.text}
      </div>
    );
  }
  const style = a.ready
    ? { left: a.dealer.x, top: a.dealer.y + a.dealer.unit * 0.42 }
    : { left: "50%", top: "45%" };
  return (
    <div
      className={`announce announce-${line.channel}`}
      style={style}
      data-testid="caption"
      aria-live="polite"
    >
      <span className="announce-name">Dealer</span>
      {line.text}
    </div>
  );
}
