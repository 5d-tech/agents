import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "./markdown";
import "./SpeechBubble.css";

export interface SpeechBubbleProps {
  /** Markdown text she is saying. Empty: no bubble at all. */
  text: string;
  /** `say`: her normal voice. `gossip`: a whispered aside, styled apart so
   * it never reads as news about the recipe. */
  variant?: "say" | "gossip";
  /** Changes for each new thing she says, so the bubble pops in fresh
   * instead of swapping words in place. */
  utteranceId?: string | number;
  /** True while the reply is streaming in. */
  streaming: boolean;
  /** Point the tail aims at (her head), in px inside the positioned parent. */
  anchorX: number;
  anchorY: number;
  /** The visible part of the parent, so the bubble stays on screen: its
   * width, and (when the parent is panned by a camera) its left and top. */
  boundsWidth: number;
  boundsLeft?: number;
  boundsTop?: number;
  /** Hide this long after she finishes talking (ms). 0 = never. */
  lingerMs?: number;
}

const GAP = 6; // between the tail tip and her toque
const TAIL = 14;
const EDGE = 8; // keep this far from the parent's edges
const HEADROOM = 40; // card padding plus the name tag that pokes above it

/**
 * Big Mama's speech bubble. It floats just above her head and follows her
 * as she walks, tail pointing at her. A blinking caret while streaming, and
 * it tucks itself away a while after she stops talking (hover to keep it).
 * There are no thinking dots: what she is working on lives in the kitchen's
 * status pill, and gossip just blurts out.
 */
export default function SpeechBubble({
  text,
  streaming,
  variant = "say",
  utteranceId,
  anchorX,
  anchorY,
  boundsWidth,
  boundsLeft = 0,
  boundsTop = 0,
  lingerMs = 20000,
}: SpeechBubbleProps) {
  // The text she finished saying that we've since tucked away. Any new
  // words (or a new turn) no longer match it, so the bubble comes back.
  const [tuckedText, setTuckedText] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const hidden = !streaming && tuckedText === text;

  // Tuck away a while after she finishes talking, unless hovered.
  useEffect(() => {
    if (streaming || hover || !lingerMs || !text) return;
    const t = setTimeout(() => setTuckedText(text), lingerMs);
    return () => clearTimeout(t);
  }, [streaming, hover, lingerMs, text]);

  // Keep the newest words in view while streaming.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new text is what scrolls it
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el && streaming) el.scrollTop = el.scrollHeight;
  }, [text, streaming]);

  // The bubble hugs its text, so its width is only known after layout. It
  // is measured when it changes (new words, a new size), never while she
  // walks: this runs every frame then, and reading a size there would make
  // the browser lay the page out every frame.
  const maxWidth = Math.min(480, Math.max(220, boundsWidth * 0.62));
  const widthRef = useRef(0);
  const [, remeasured] = useState(0);
  const shown = !hidden && text.trim() !== "";
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!shown || !el) return;
    widthRef.current = el.offsetWidth;
    const watch = new ResizeObserver(() => {
      if (el.offsetWidth === widthRef.current) return;
      widthRef.current = el.offsetWidth;
      remeasured((n) => n + 1);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [shown]);
  // Centre it over her head, keep it on screen, and aim the tail at her,
  // writing straight to the DOM so following her costs no extra renders.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const w = widthRef.current;
    const left = Math.min(
      Math.max(anchorX - w / 2, boundsLeft + EDGE),
      boundsLeft + boundsWidth - w - EDGE,
    );
    const top = anchorY - GAP - TAIL;
    // A transform, not left and top: moving it then needs no layout.
    el.style.transform = `translate(${left}px, ${top}px) translateY(-100%)`;
    el.style.setProperty(
      "--tail-x",
      `${Math.min(Math.max(anchorX - left, 24), w - 24)}px`,
    );
  });

  // Her words, rebuilt only when they change, not every frame she walks.
  const words = useMemo(() => <Markdown text={text} />, [text]);

  if (!shown) return null;

  // In steps, so walking toward the back does not resize it every frame.
  const maxHeight = Math.max(
    72,
    Math.floor((anchorY - boundsTop - GAP - TAIL - EDGE - HEADROOM) / 48) * 48,
  );

  return (
    <div
      ref={rootRef}
      className="speech"
      style={{ maxWidth }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      role="status"
      aria-live="polite"
    >
      <div
        key={`${variant}-${utteranceId ?? ""}`}
        className={`speech__wobble speech--${variant}`}
      >
        <div className="speech__card">
          <span className="speech__name">
            {variant === "gossip" ? "🤫 Psst… gossip" : "Big Mama"}
          </span>
          <div ref={bodyRef} className="speech__body" style={{ maxHeight }}>
            {words}
            {streaming && <span className="speech__caret" />}
          </div>
        </div>
        <svg
          className="speech__tail"
          width={TAIL * 2 + 8}
          height={TAIL + 6}
          viewBox={`0 0 ${TAIL * 2 + 8} ${TAIL + 6}`}
          aria-hidden="true"
        >
          <path
            d={`M2 0 Q ${TAIL + 6} 2 ${TAIL + 2} ${TAIL + 3} Q ${TAIL + 10} 4 ${TAIL * 2 + 6} 0`}
          />
        </svg>
      </div>
    </div>
  );
}
