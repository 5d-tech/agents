import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FaceDriver } from "./face";
import {
  drawFace,
  loadSheets,
  type Sheets,
  useAnimationFrame,
  usePixelScale,
} from "./pixels";
import { RIG } from "./rig.generated";
import type { ScholarFaceProps } from "./types";
import "./ScholarAvatar.css";

export const PORTRAIT_W = RIG.portrait.size[0];
export const PORTRAIT_H = RIG.portrait.size[1];

/**
 * Head-and-shoulders bust for a dialogue box: the same expression rig as the
 * full body at a larger face size. Talks and blinks; the head stays still,
 * as RPG portraits do.
 */
export function ScholarPortrait({
  expression = "neutral",
  talking = false,
  viseme = null,
  pixelScale = "fit",
  className,
  onReady,
}: ScholarFaceProps) {
  const host = useRef<HTMLCanvasElement>(null);
  const [sheets, setSheets] = useState<Sheets | null>(null);
  const scale = usePixelScale(pixelScale, host, PORTRAIT_W, PORTRAIT_H);
  const driver = useRef(new FaceDriver());

  const live = useRef({ expression, talking, viseme });
  const ready = useRef(onReady);
  useLayoutEffect(() => {
    live.current = { expression, talking, viseme };
    ready.current = onReady;
  });

  useEffect(() => {
    let alive = true;
    loadSheets().then((s) => {
      if (!alive) return;
      setSheets(s);
      ready.current?.();
    });
    return () => {
      alive = false;
    };
  }, []);

  const frame = useCallback(
    (now: number) => {
      const ctx = host.current?.getContext("2d");
      if (!ctx || !sheets) return;
      ctx.imageSmoothingEnabled = false;
      const face = driver.current.update(now, live.current);
      ctx.clearRect(0, 0, PORTRAIT_W, PORTRAIT_H);
      ctx.drawImage(sheets[RIG.portrait.image], 0, 0);
      drawFace(
        ctx,
        sheets[RIG.portrait.face.image],
        RIG.portrait.face,
        face,
        0,
        0,
      );
    },
    [sheets],
  );

  useAnimationFrame(frame, sheets !== null);

  return (
    <canvas
      ref={host}
      className={["scholar-avatar", className].filter(Boolean).join(" ")}
      width={PORTRAIT_W}
      height={PORTRAIT_H}
      style={{ width: PORTRAIT_W * scale, height: PORTRAIT_H * scale }}
      role="img"
      aria-label={`The Scholar's portrait, ${expression}`}
    />
  );
}
