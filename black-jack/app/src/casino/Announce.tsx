// What Delphine is saying, as a pill on the felt under her (the same voice
// queue drives speech and this caption, so they always match; a muted or
// voiceless browser still sees her talk).

import type { Point } from "../stage/spots";
import { useVoice } from "../voice/useVoice";

export default function Announce(props: { at: Point; ready: boolean }) {
  const speech = useVoice();
  const line = speech.current;
  if (!line) return null;
  const style = props.ready
    ? { left: props.at.x, top: props.at.y }
    : { left: "50%", top: "30%" };
  return (
    <div
      className="ct-announce"
      style={style}
      data-testid="caption"
      aria-live="polite"
    >
      <b>Delphine</b>
      {line.text}
    </div>
  );
}
