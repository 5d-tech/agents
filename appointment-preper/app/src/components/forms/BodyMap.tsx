import type { KeyboardEvent, ReactElement } from "react";
import type { BodyArea } from "../../contract";

// Front view. The person's right side is on the viewer's left — labelled on the
// figure so nobody has to work it out. "Back" is a separate toggle under the map.
export const AREA_LABELS = {
  head: "Head",
  neck: "Neck",
  chest: "Chest",
  stomach: "Stomach",
  pelvis: "Hips / lower belly",
  back: "Back",
  "right-arm": "Right arm",
  "left-arm": "Left arm",
  "right-hand": "Right hand",
  "left-hand": "Left hand",
  "right-leg": "Right leg",
  "left-leg": "Left leg",
  "right-foot": "Right foot",
  "left-foot": "Left foot",
} satisfies Record<BodyArea, string>;

// Each area's outline, drawn on its own layer over the figure.
const AREA_OUTLINES: [Exclude<BodyArea, "back">, ReactElement][] = [
  ["head", <ellipse key="head" cx="100" cy="44" rx="26" ry="30" />],
  ["neck", <rect key="neck" x="88" y="72" width="24" height="16" rx="6" />],
  ["chest", <path key="chest" d="M64 92q36-10 72 0l2 58H62z" />],
  [
    "stomach",
    <rect key="stomach" x="64" y="150" width="72" height="46" rx="6" />,
  ],
  ["pelvis", <path key="pelvis" d="M64 196h72l4 36H60z" />],
  [
    "right-arm",
    <rect
      key="right-arm"
      x="34"
      y="94"
      width="24"
      height="104"
      rx="12"
      transform="rotate(8 46 94)"
    />,
  ],
  [
    "left-arm",
    <rect
      key="left-arm"
      x="142"
      y="94"
      width="24"
      height="104"
      rx="12"
      transform="rotate(-8 154 94)"
    />,
  ],
  ["right-hand", <ellipse key="right-hand" cx="34" cy="214" rx="13" ry="16" />],
  ["left-hand", <ellipse key="left-hand" cx="166" cy="214" rx="13" ry="16" />],
  [
    "right-leg",
    <rect key="right-leg" x="62" y="234" width="34" height="122" rx="14" />,
  ],
  [
    "left-leg",
    <rect key="left-leg" x="104" y="234" width="34" height="122" rx="14" />,
  ],
  ["right-foot", <ellipse key="right-foot" cx="74" cy="368" rx="20" ry="11" />],
  ["left-foot", <ellipse key="left-foot" cx="126" cy="368" rx="20" ry="11" />],
];

interface Props {
  value: BodyArea[];
  onChange: (v: BodyArea[]) => void;
  label?: string;
}

export function BodyMap({
  value,
  onChange,
  label = "Where do you feel it?",
}: Props) {
  const toggle = (a: BodyArea) =>
    onChange(value.includes(a) ? value.filter((x) => x !== a) : [...value, a]);
  // A checkbox toggles on Space by itself; Enter toggles an area too.
  const onEnter = (a: BodyArea) => (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      toggle(a);
    }
  };
  return (
    <fieldset className="field bodymap" id="body-map">
      <legend className="field__label">{label}</legend>
      <p className="field__hint">
        Tap every place that bothers you. Tap again to undo.
      </p>
      <div className="bodymap__wrap">
        <div className="bodymap__figure">
          <svg
            viewBox="0 0 200 390"
            className="bodymap__layer"
            aria-hidden="true"
          >
            <text x="8" y="20" className="bodymap__side">
              Your right
            </text>
            <text x="192" y="20" className="bodymap__side" textAnchor="end">
              Your left
            </text>
          </svg>
          {AREA_OUTLINES.map(([area, outline]) => (
            <label
              key={area}
              className="bodymap__area"
              title={AREA_LABELS[area]}
            >
              <input
                type="checkbox"
                className="bodymap__input"
                checked={value.includes(area)}
                onChange={() => toggle(area)}
                onKeyDown={onEnter(area)}
              />
              <svg
                viewBox="0 0 200 390"
                className="bodymap__layer"
                aria-hidden="true"
              >
                {outline}
              </svg>
              <span className="visually-hidden">{AREA_LABELS[area]}</span>
            </label>
          ))}
        </div>
        <div className="bodymap__side-panel">
          <button
            type="button"
            id="body-map-back"
            className={`chip${value.includes("back") ? " is-on" : ""}`}
            aria-pressed={value.includes("back")}
            onClick={() => toggle("back")}
          >
            My back
          </button>
          <div className="bodymap__chosen" aria-live="polite">
            <strong>You picked:</strong>{" "}
            {value.length
              ? value.map((a) => AREA_LABELS[a]).join(", ")
              : "nothing yet"}
          </div>
          {value.length > 0 && (
            <button
              type="button"
              className="bigbtn bigbtn--quiet"
              onClick={() => onChange([])}
            >
              Clear all
            </button>
          )}
        </div>
      </div>
    </fieldset>
  );
}
