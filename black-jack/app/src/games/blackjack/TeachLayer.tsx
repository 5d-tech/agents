// The LLM teacher's layer on the table. Everything here is drawn from the
// teaching view (TeachView) the agent sends; the scene decides nothing about
// what to teach. Pieces:
//
//   - marks on table areas (dealer, a hand, discard, shoe, count chip);
//     marks on cards are drawn by CardsLayer
//   - the counting aids panel (shown in the aids column, AidsDock.tsx)
//   (the lesson itself is LessonPanel.tsx; talking with her is AskBar.tsx;
//   side aids are AidsDock.tsx)
//
// Nothing is rendered when the teacher isn't running (teach is null).

import {
  type Aids,
  type MarkView,
  TEACH_CMD,
  type TeachView,
} from "../../../../src/games/blackjack/contract/teach.ts";
import { signed } from "../../components/cardFace";
import type { Anchors, Point } from "./anchors";
import { type Snapshot, send } from "./store";

function areaPoint(
  target: string,
  anchors: Anchors,
  hands: number,
): Point | undefined {
  if (target === "dealer") return anchors.dealer;
  if (target === "discard") return anchors.discard;
  if (target === "shoe") return anchors.shoe;
  if (target === "count")
    return { ...anchors.discard, y: anchors.discard.y + 60 };
  const hand = /^hand:(\d)$/.exec(target);
  if (hand) {
    const n = Math.max(1, Math.min(4, hands));
    return anchors.spots[n - 1]?.[Number(hand[1])];
  }
  return undefined;
}

function AreaMarks(props: {
  marks: readonly MarkView[];
  anchors: Anchors;
  hands: number;
}) {
  return (
    <>
      {props.marks.flatMap((m) =>
        m.targets
          .filter((t) => !t.startsWith("card:"))
          .map((t, i) => {
            const at = areaPoint(t, props.anchors, props.hands);
            if (!at) return null;
            const size = at.unit * 1.25;
            return (
              <div
                key={`${m.id}-${t}`}
                className={`area-mark mark-${m.style} mark-${m.tone}`}
                style={{
                  left: at.x,
                  top: at.y - size * 0.25,
                  width: size,
                  height: size * 0.62,
                }}
                data-testid="area-mark"
              >
                {m.label && i === 0 && (
                  <span className={`mark-label mark-${m.tone}`}>{m.label}</span>
                )}
              </div>
            );
          }),
      )}
    </>
  );
}

const COUNT_ROWS: { key: keyof Aids; label: string; short: string }[] = [
  { key: "tags", label: "Card tags", short: "Tags" },
  { key: "round", label: "This round", short: "Round" },
  { key: "running", label: "Running count", short: "Running" },
  { key: "true", label: "True count", short: "True" },
];

/** The counting aids, with the learner's own switches: show a count, or keep
 * it in your head. Whatever the learner sets here is theirs; the teacher
 * can't flip it back. */
export function CountPanel(props: { teach: TeachView; live: boolean }) {
  const { teach, live } = props;
  const c = teach.counts;
  const value = (key: keyof Aids): string => {
    if (key === "tags") return teach.aids.tags ? "on cards" : "off";
    if (!teach.aids[key]) return "in your head";
    if (teach.ask) return "answer first";
    if (key === "round")
      return c?.roundNet !== undefined ? signed(c.roundNet) : "—";
    if (key === "running")
      return c?.running !== undefined ? signed(c.running) : "—";
    return c?.trueIndex !== undefined
      ? `${signed(c.trueIndex)} · ${c.decksLeft} decks`
      : "—";
  };
  return (
    <div className="count-panel" data-testid="count-panel">
      <div className="count-title">Counting aids</div>
      {COUNT_ROWS.map(({ key, label, short }) => (
        <label
          key={key}
          className={`count-toggle ${teach.aids[key] ? "on" : "off"} ${key !== "tags" && teach.track.includes(key) && !teach.aids[key] ? "tracking" : ""}`}
          data-testid={`aid-${key}`}
        >
          <input
            type="checkbox"
            checked={teach.aids[key]}
            disabled={!live}
            onChange={(e) =>
              void send(TEACH_CMD.aids, { [key]: e.target.checked })
            }
          />
          <span className="mini-switch" aria-hidden="true" />
          <span className="count-label">
            <span className="long">{label}</span>
            <span className="short">{short}</span>
          </span>
          <strong className="count-value">{value(key)}</strong>
        </label>
      ))}
    </div>
  );
}

export default function TeachLayer(props: {
  snapshot: Snapshot;
  anchors: Anchors;
  hands: number;
}) {
  const { snapshot, anchors } = props;
  const teach = snapshot.teach;
  if (!teach) return null;
  return (
    <AreaMarks marks={teach.marks} anchors={anchors} hands={props.hands} />
  );
}
