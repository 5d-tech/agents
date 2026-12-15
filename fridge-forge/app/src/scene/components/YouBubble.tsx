import { useEffect, useState } from "react";
import { renderInline } from "../../components/speech_bubble";

const SHOWS_MS = 9000;

/** What you just said, shown in the kitchen for a few seconds. */
export default function YouBubble({
  you,
}: {
  you: { text: string; at: number } | null;
}) {
  const [hiddenAt, setHiddenAt] = useState<number | null>(null);
  useEffect(() => {
    if (!you) return;
    const at = you.at;
    const t = setTimeout(() => setHiddenAt(at), SHOWS_MS);
    return () => clearTimeout(t);
  }, [you]);
  if (!you || hiddenAt === you.at) return null;
  const text = you.text.length > 220 ? `${you.text.slice(0, 220)}…` : you.text;
  return (
    <div key={you.at} className="you" role="note" aria-label="You said">
      <span className="you__name">You</span>
      {renderInline(text)}
    </div>
  );
}
