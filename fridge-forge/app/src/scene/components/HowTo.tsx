const TRY = [
  "Eggs, spinach and feta. I’ve got 20 minutes.",
  "Chicken thighs, rice and a lemon. 30 minutes, please!",
  "Just bread, cheese and 10 minutes. Help!",
];

interface Props {
  onClose: () => void;
  /** Sends an example message (only when she can take one). */
  onTry?: (text: string) => void;
}

/** A short welcome: what Big Mama does and how to use her kitchen. */
export default function HowTo({ onClose, onTry }: Props) {
  return (
    <div
      className="howto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="howto-title"
    >
      <div className="howto__card">
        <h2 id="howto-title">Welcome to Big Mama’s kitchen 👩‍🍳</h2>
        <p className="howto__lead">
          Tell her what’s in your fridge and how much time you’ve got. She’ll
          turn it into dinner.
        </p>
        <ol className="howto__steps">
          <li>
            <span aria-hidden>💬</span>
            <span>
              <b>Type in the box at the bottom.</b> List your ingredients and
              your time, like “eggs, spinach, 20 minutes”.
            </span>
          </li>
          <li>
            <span aria-hidden>🍳</span>
            <span>
              <b>Watch her cook.</b> Your order is pinned on the ticket, and the
              pill at the top shows how she’s getting on.
            </span>
          </li>
          <li>
            <span aria-hidden>📖</span>
            <span>
              <b>Open the Cookbook</b> (bottom right) for the full recipe:
              steps, timings and tips. Every recipe stays in it.
            </span>
          </li>
          <li>
            <span aria-hidden>🤫</span>
            <span>
              <b>She gossips.</b> Purple bubbles are just Big Mama chatting. Tap{" "}
              <b>☕ Gossip?</b> for more.
            </span>
          </li>
        </ol>
        {onTry && (
          <div className="howto__try">
            <span>Try one:</span>
            {TRY.map((t) => (
              <button type="button" key={t} onClick={() => onTry(t)}>
                {t}
              </button>
            ))}
          </div>
        )}
        {/* biome-ignore lint/a11y/noAutofocus: the how-to is a dialog, and this is its one way out */}
        <button type="button" className="howto__go" onClick={onClose} autoFocus>
          Let’s cook!
        </button>
      </div>
    </div>
  );
}
