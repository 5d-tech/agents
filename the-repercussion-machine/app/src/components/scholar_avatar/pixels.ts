import { type RefObject, useEffect, useState } from "react";

// Every sprite sheet the build script wrote, keyed by file name (as the rig names them).
const URLS: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("./sprites/*.png", {
      eager: true,
      import: "default",
    }),
  ).map(([path, url]) => [path.slice("./sprites/".length), url]),
);

export type Sheets = Record<string, HTMLImageElement>;

let loading: Promise<Sheets> | null = null;

/** Every sprite sheet, decoded once and shared by all instances. */
export function loadSheets(): Promise<Sheets> {
  loading ??= Promise.all(
    Object.entries(URLS).map(async ([name, url]) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      return [name, img] as const;
    }),
  ).then(Object.fromEntries);
  return loading;
}

type Band = "brow" | "eyes" | "mouth";

export interface FaceLayout {
  readonly rects: Readonly<Record<Band, readonly number[]>>;
  readonly rows: Readonly<Record<Band, number>>;
  readonly cellWidth: number;
}

/** Draw brow, eyes and mouth bands from a face atlas at sprite origin (x, y). */
export function drawFace(
  ctx: CanvasRenderingContext2D,
  atlas: HTMLImageElement,
  face: FaceLayout,
  cols: Record<Band, number>,
  x: number,
  y: number,
) {
  for (const band of ["brow", "eyes", "mouth"] as const) {
    const [rx, ry, w, h] = face.rects[band];
    ctx.drawImage(
      atlas,
      cols[band] * face.cellWidth,
      face.rows[band],
      w,
      h,
      x + rx,
      y + ry,
      w,
      h,
    );
  }
}

/**
 * CSS size of one sprite pixel. `'fit'` picks the largest whole number that
 * fits the parent box, so every sprite pixel is the same size on screen.
 */
export function usePixelScale(
  scale: number | "fit",
  host: RefObject<HTMLElement | null>,
  width: number,
  height: number,
): number {
  const [fit, setFit] = useState(1);
  useEffect(() => {
    if (scale !== "fit" || !host.current?.parentElement) return;
    const parent = host.current.parentElement;
    const measure = () => {
      const r = parent.getBoundingClientRect();
      const s = Math.min(r.width / width, r.height / height);
      setFit(s >= 1 ? Math.floor(s) : Math.max(s, 0.25));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [scale, host, width, height]);
  return scale === "fit" ? fit : scale;
}

/** Run `frame(now)` every animation frame while mounted. */
export function useAnimationFrame(
  frame: (now: number) => void,
  active: boolean,
) {
  useEffect(() => {
    if (!active) return;
    let id = requestAnimationFrame(function tick(now) {
      frame(now);
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [frame, active]);
}
