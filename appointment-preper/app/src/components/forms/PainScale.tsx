// 0–10 with faces and words, because numbers alone are hard to judge.
const WORDS = new Map([
  [0, "No pain"],
  [2, "A little"],
  [4, "Some"],
  [6, "A lot"],
  [8, "Very bad"],
  [10, "Worst ever"],
]);
const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function Face({ level }: { level: number }) {
  // mouth curves from smile (0) to frown (10)
  const curve = 10 - level * 2; // +10 smile … -10 frown
  const tint = [
    "#dfe9e2",
    "#e6ebdc",
    "#efe7cf",
    "#f2dfc6",
    "#f2d4c4",
    "#efc9c0",
  ][Math.round(level / 2)];
  return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
      <circle
        cx="20"
        cy="20"
        r="18"
        fill={tint}
        stroke="#3b4650"
        strokeWidth="2"
      />
      <circle cx="14" cy="16" r="2.2" fill="#3b4650" />
      <circle cx="26" cy="16" r="2.2" fill="#3b4650" />
      {level >= 6 && (
        <path
          d="M10 11l6 2M30 11l-6 2"
          stroke="#3b4650"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
      <path
        d={`M12 27 Q20 ${27 + curve * 0.6} 28 27`}
        fill="none"
        stroke="#3b4650"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface Props {
  label?: string;
  value?: number;
  onChange: (v: number | undefined) => void;
}

export function PainScale({
  label = "How strong is it at its worst?",
  value,
  onChange,
}: Props) {
  return (
    <fieldset className="field pain" id="pain-scale">
      <legend className="field__label">{label}</legend>
      <p className="field__hint">
        0 means no pain. 10 means the worst you can imagine. Tap a number.
      </p>
      <div className="pain__faces" aria-hidden="true">
        {[0, 2, 4, 6, 8, 10].map((n) => (
          <span key={n} className="pain__face">
            <Face level={n} />
            <span>{WORDS.get(n)}</span>
          </span>
        ))}
      </div>
      <div className="pain__scale">
        {LEVELS.map((n) => (
          <button
            key={n}
            type="button"
            id={`pain-${n}`}
            className={`pain__num${value === n ? " is-on" : ""}`}
            aria-pressed={value === n}
            aria-label={`${n}${WORDS.has(n) ? `, ${WORDS.get(n)}` : ""}`}
            onClick={() => onChange(value === n ? undefined : n)}
          >
            {n}
          </button>
        ))}
      </div>
      <p className="pain__readout" aria-live="polite">
        {value === undefined ? (
          "Nothing chosen yet — that's okay."
        ) : (
          <>
            You chose <strong>{value}</strong>
            {nearestWord(value)}.
          </>
        )}
      </p>
    </fieldset>
  );
}

function nearestWord(v: number) {
  const k = Math.round(v / 2) * 2;
  return ` — ${(WORDS.get(k) ?? "").toLowerCase()}`;
}
