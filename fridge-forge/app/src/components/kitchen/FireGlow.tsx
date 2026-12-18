import { type CSSProperties, memo } from "react";
import "./FireGlow.css";

// Animated light layered over the hearth fire in Kitchen.webp. Everything is
// placed in source-image px (like stations.ts) and scaled with the scene, and
// blended with `screen` so it brightens the painting instead of covering it.
const FIRE = { x: 745, y: 412 }; // centre of the flames, image px
const OPENING = { x: 682, y: 314, w: 202, h: 130 }; // the fireplace arch

const TONGUES = [
  { dx: -26, w: 34, h: 70, delay: 0, dur: 0.9 },
  { dx: -4, w: 44, h: 96, delay: 0.25, dur: 1.1 },
  { dx: 18, w: 36, h: 78, delay: 0.5, dur: 0.8 },
  { dx: 38, w: 26, h: 52, delay: 0.15, dur: 1.3 },
  { dx: -44, w: 24, h: 46, delay: 0.4, dur: 1.0 },
];
/** Where steam rises while she's cooking: the hearth pots and the island. */
const STEAM = [
  { x: 880, y: 392, delay: 0 },
  { x: 806, y: 404, delay: 0.9 },
  { x: 1120, y: 452, delay: 1.7 },
];

const EMBERS = [
  { dx: -12, delay: 0, dur: 2.6 },
  { dx: 10, delay: 0.9, dur: 3.1 },
  { dx: 26, delay: 1.7, dur: 2.4 },
  { dx: -30, delay: 2.3, dur: 2.9 },
  { dx: 2, delay: 3.0, dur: 3.4 },
];

/** `roaring`: she's cooking. The fire flares and steam rises from the pots.
 * Memoized: the kitchen re-renders every frame while she walks, and none of
 * this moves with her. */
export default memo(function FireGlow({
  scale,
  roaring = false,
}: {
  scale: number;
  roaring?: boolean;
}) {
  const S = (v: number) => v * scale;
  const box = (x: number, y: number, w: number, h: number): CSSProperties => ({
    left: S(x),
    top: S(y),
    width: S(w),
    height: S(h),
  });
  return (
    <div className={`fire ${roaring ? "fire--roaring" : ""}`} aria-hidden>
      {/* warm light thrown into the room */}
      <div
        className="fire__room"
        style={box(FIRE.x - 420, FIRE.y - 260, 840, 520)}
      />
      {/* the glowing inside of the arch */}
      <div
        className="fire__opening"
        style={box(OPENING.x, OPENING.y, OPENING.w, OPENING.h)}
      />
      {TONGUES.map((t, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
          key={i}
          className="fire__tongue"
          style={{
            ...box(FIRE.x + t.dx - t.w / 2, FIRE.y + 22 - t.h, t.w, t.h),
            animationDelay: `${t.delay}s`,
            animationDuration: `${t.dur}s`,
          }}
        />
      ))}
      <div
        className="fire__core"
        style={box(FIRE.x - 50, FIRE.y - 6, 100, 34)}
      />
      {roaring &&
        STEAM.map((p, i) =>
          [0, 1, 2].map((k) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
              key={`steam-${i}-${k}`}
              className="fire__steam"
              style={{
                ...box(p.x - 22, p.y - 40, 44, 44),
                animationDelay: `${p.delay + k * 0.8}s`,
                "--rise": `${S(-120)}px`,
              }}
            />
          )),
        )}
      {(roaring
        ? [
            ...EMBERS,
            ...EMBERS.map((e) => ({
              ...e,
              dx: -e.dx + 8,
              delay: e.delay + 0.4,
            })),
          ]
        : EMBERS
      ).map((e, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
          key={i}
          className="fire__ember"
          style={{
            ...box(FIRE.x + e.dx, FIRE.y - 10, 4, 4),
            animationDelay: `${e.delay}s`,
            animationDuration: `${e.dur}s`,
            "--rise": `${S(-110)}px`,
          }}
        />
      ))}
    </div>
  );
});
