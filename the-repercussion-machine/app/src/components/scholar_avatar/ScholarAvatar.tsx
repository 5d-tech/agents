import {
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArmDriver } from "./arms";
import { PoseDirector, type RigPose } from "./director";
import { FaceDriver, type FaceFrame } from "./face";
import {
  drawFace,
  loadSheets,
  type Sheets,
  useAnimationFrame,
  usePixelScale,
} from "./pixels";
import { RIG } from "./rig.generated";
import type { Facing, ScholarAvatarHandle, ScholarAvatarProps } from "./types";
import "./ScholarAvatar.css";

/** The stage, in sprite pixels. He stands on FLOOR_Y, centred. */
export const STAGE_W = 192;
export const STAGE_H = 272;
export const STAGE_FLOOR_Y = 266;
const FLOOR_Y = STAGE_FLOOR_Y;
const CENTER_X = STAGE_W / 2;

const DISSOLVE_MS = 320;
const NOD_MS = 760;
const STARTLE_MS = 420;

type Pose = (typeof RIG.poses)[RigPose];

interface Shown {
  pose: RigPose;
  facing: Facing;
}

/** Offscreen canvases for the pose dissolve, made on the first frame. */
interface Layers {
  a: ReturnType<typeof canvas>;
  b: ReturnType<typeof canvas>;
  masks: HTMLCanvasElement[];
}

/** What the render loop keeps between frames. */
interface AvatarState {
  face: FaceDriver;
  arms: ArmDriver;
  director: PoseDirector;
  shown: Shown;
  started: boolean;
  from: Shown | null;
  dissolveStart: number;
  nodStart: number;
  startleStart: number;
  motes: Mote[];
  lastMote: number;
  layers: Layers | null;
}

interface Mote {
  x: number;
  y0: number;
  vy: number;
  phase: number;
  born: number;
  life: number;
  color: string;
  spark: boolean;
}

const MOTE_COLORS = ["#ffe9a8", "#ffc560", "#ff9a3c", "#fff6dc"];

// 4x4 ordered-dither thresholds: the SNES-era "pixel dissolve" between poses.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx] as const;
}

function ditherMasks(): HTMLCanvasElement[] {
  return Array.from({ length: 17 }, (_, level) => {
    const [c, ctx] = canvas(STAGE_W, STAGE_H);
    ctx.fillStyle = "#000";
    for (let y = 0; y < STAGE_H; y++)
      for (let x = 0; x < STAGE_W; x++)
        if (BAYER[(y % 4) * 4 + (x % 4)] < level) ctx.fillRect(x, y, 1, 1);
    return c;
  });
}

/** Keyed offsets for one-shot head and body moves, sampled by progress 0..1. */
const NOD_KEYS = [0, 1, 2, 2, 2, 1, 1, 0];
const STARTLE_KEYS = [0, -3, -3, -2, -1, -1, 0];
const key = (keys: number[], p: number) =>
  keys[Math.min(keys.length - 1, Math.floor(p * keys.length))];

/**
 * The Scholar: a 16-bit sprite rendered at true resolution on a canvas and
 * scaled up with nearest-neighbour, so every motion lands on the pixel grid.
 *
 * Controlled: props say what he is doing; the component owns the timing
 * (blinks, breath, lip flap, dissolves between poses).
 */
export function ScholarAvatar({
  pose = "auto",
  facing = "right",
  expression = "neutral",
  talking = false,
  viseme = null,
  motes = false,
  thought = false,
  pixelScale = "fit",
  className,
  onReady,
  ref,
}: ScholarAvatarProps & { ref?: Ref<ScholarAvatarHandle> }) {
  const host = useRef<HTMLCanvasElement>(null);
  const [sheets, setSheets] = useState<Sheets | null>(null);
  const scale = usePixelScale(pixelScale, host, STAGE_W, STAGE_H);

  const live = useRef({
    pose,
    facing,
    expression,
    talking,
    viseme,
    motes,
    thought,
  });
  useLayoutEffect(() => {
    live.current = {
      pose,
      facing,
      expression,
      talking,
      viseme,
      motes,
      thought,
    };
  });

  const state = useRef<AvatarState>({
    face: new FaceDriver(),
    arms: new ArmDriver(),
    director: new PoseDirector(),
    shown: { pose: "behind_a", facing },
    started: false,
    from: null,
    dissolveStart: 0,
    nodStart: -Infinity,
    startleStart: -Infinity,
    motes: [],
    lastMote: 0,
    layers: null,
  });

  useImperativeHandle(ref, () => ({
    nod: () => {
      state.current.nodStart = performance.now();
    },
    startle: () => {
      state.current.startleStart = performance.now();
    },
    gesture: (g) => {
      const s = state.current;
      const now = performance.now();
      const ms = s.arms.trigger(g, now);
      if (live.current.pose === "auto") s.director.gesture(now, ms);
    },
  }));

  const ready = useRef(onReady);
  useLayoutEffect(() => {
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

  const drawPose = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      shown: Shown,
      now: number,
      face: FaceFrame,
      arms: Record<"left" | "right", number>,
    ) => {
      if (!sheets) return;
      const s = state.current;
      const rig: Pose = RIG.poses[shown.pose];
      const sprite = sheets[rig.image];
      const [w] = rig.size;
      const ox = CENTER_X - rig.anchor[0];
      const oy = FLOOR_Y - rig.anchor[1];

      const breath = Math.sin((now / 3900) * Math.PI * 2) > 0.25 ? -1 : 0;
      const startle = key(STARTLE_KEYS, (now - s.startleStart) / STARTLE_MS);
      const nodP = (now - s.nodStart) / NOD_MS;
      let hx = 0;
      let hy = nodP < 1 ? key(NOD_KEYS, nodP) : 0;
      if (live.current.talking || live.current.viseme) {
        // Emphasis: dip on every third syllable, lean as the sentence turns.
        if (face.viseme !== "rest" && face.syllable % 3 === 1)
          hy = Math.max(hy, 1);
        const lean = Math.sin(now / 1100);
        hx = lean > 0.7 ? 1 : lean < -0.7 ? -1 : 0;
      }
      const by = oy + startle;

      ctx.save();
      if (shown.facing === "left") {
        ctx.translate(STAGE_W, 0);
        ctx.scale(-1, 1);
      }

      // Ground shadow, drawn row by row so it stays on the pixel grid.
      ctx.fillStyle = "rgba(12, 6, 4, 0.38)";
      const rx = Math.round(w * 0.36);
      for (let dy = -3; dy <= 3; dy++) {
        const half = Math.round(rx * Math.sqrt(1 - (dy / 3.6) ** 2));
        ctx.fillRect(CENTER_X - half, FLOOR_Y - 1 + dy, half * 2, 1);
      }

      // Full body, then the chest rising on the breath, then the arms and the
      // head on top. Each layer repeats the rows under it, so moving a layer
      // never opens a gap.
      const { head, breath: chest } = rig.slices;
      ctx.drawImage(sprite, ox, by);
      ctx.drawImage(sprite, 0, 0, w, chest, ox, by + breath, w, chest);
      if ("arms" in rig) {
        for (const side of ["left", "right"] as const) {
          const [sx, sy, aw, ah, dx, dy] = rig.arms[side][arms[side]];
          ctx.drawImage(
            sheets[rig.arms.image],
            sx,
            sy,
            aw,
            ah,
            ox + dx,
            by + breath + dy,
            aw,
            ah,
          );
        }
      }
      const hx0 = ox + hx;
      const hy0 = by + breath + hy;
      ctx.drawImage(sprite, 0, 0, w, head, hx0, hy0, w, head);

      if ("face" in rig) {
        drawFace(ctx, sheets[rig.face.image], rig.face, face, hx0, hy0);
      } else if (face.blinking) {
        const [bx, bY, bw, bh] = rig.blink.rect;
        ctx.drawImage(
          sheets[rig.blink.image],
          0,
          0,
          bw,
          bh,
          hx0 + bx,
          hy0 + bY,
          bw,
          bh,
        );
      }
      ctx.restore();

      if (live.current.thought) {
        // RPG "...": three dots fill in over the head, then reset.
        const n = Math.floor((now / 380) % 4);
        const dir = shown.facing === "left" ? -1 : 1;
        const tx = CENTER_X + dir * 22;
        const ty = Math.max(3, hy0 - 4);
        for (let i = 0; i < n; i++) {
          const dx = tx + dir * i * 6 - 1;
          ctx.fillStyle = "#2a1710";
          ctx.fillRect(dx - 1, ty - 1, 5, 5);
          ctx.fillStyle = "#f6e7c6";
          ctx.fillRect(dx, ty, 3, 3);
        }
      }
    },
    [sheets],
  );

  const drawMotes = useCallback(
    (ctx: CanvasRenderingContext2D, now: number) => {
      const s = state.current;
      const every =
        live.current.motes === "surge"
          ? 70
          : live.current.motes
            ? 300
            : Infinity;
      if (now - s.lastMote > every) {
        s.lastMote = now;
        s.motes.push({
          x: CENTER_X + (Math.random() - 0.5) * 120,
          y0: FLOOR_Y - 8 - Math.random() * 190,
          vy: 7 + Math.random() * 10,
          phase: Math.random() * Math.PI * 2,
          born: now,
          life: 1800 + Math.random() * 1800,
          color: MOTE_COLORS[Math.floor(Math.random() * MOTE_COLORS.length)],
          spark: Math.random() < 0.18,
        });
      }
      s.motes = s.motes.filter((m) => now - m.born < m.life);
      for (const m of s.motes) {
        const age = (now - m.born) / m.life;
        // Twinkle: dark for a frame now and then, gone in the last tenth.
        if (age > 0.9 || Math.sin(now / 90 + m.phase * 7) > 0.92) continue;
        const x = Math.round(m.x + Math.sin(now / 600 + m.phase) * 3);
        const y = Math.round(m.y0 - (m.vy * (now - m.born)) / 1000);
        ctx.fillStyle = m.color;
        ctx.fillRect(x, y, 1, 1);
        if (m.spark && age > 0.3 && age < 0.6) {
          ctx.fillRect(x - 1, y, 3, 1);
          ctx.fillRect(x, y - 1, 1, 3);
        }
      }
    },
    [],
  );

  const frame = useCallback(
    (now: number) => {
      const el = host.current;
      if (!el || !sheets) return;
      const ctx = el.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      const s = state.current;
      s.layers ??= {
        a: canvas(STAGE_W, STAGE_H),
        b: canvas(STAGE_W, STAGE_H),
        masks: ditherMasks(),
      };

      const want = live.current;
      const speaking = want.talking || !!want.viseme;
      const pose = s.director.update(now, want.pose, speaking, (g) =>
        s.arms.trigger(g, now),
      );
      if (!s.started) {
        // The first pose appears as is; later changes dissolve.
        s.started = true;
        s.shown = { pose, facing: want.facing };
      } else if (pose !== s.shown.pose || want.facing !== s.shown.facing) {
        s.from = s.shown;
        s.shown = { pose, facing: want.facing };
        s.dissolveStart = now;
      }

      const face = s.face.update(now, want);
      // Arms only lift on their own when he is held in the stand pose.
      const arms = s.arms.update(now, speaking && want.pose === "stand");
      ctx.clearRect(0, 0, STAGE_W, STAGE_H);

      const p = (now - s.dissolveStart) / DISSOLVE_MS;
      if (s.from && p < 1) {
        const { a, b, masks } = s.layers;
        const level = Math.round(p * 16);
        for (const [[c, lctx], shown, op] of [
          [a, s.shown, "destination-in"],
          [b, s.from, "destination-out"],
        ] as const) {
          lctx.globalCompositeOperation = "source-over";
          lctx.clearRect(0, 0, STAGE_W, STAGE_H);
          drawPose(lctx, shown, now, face, arms);
          lctx.globalCompositeOperation = op;
          lctx.drawImage(masks[level], 0, 0);
          ctx.drawImage(c, 0, 0);
        }
      } else {
        s.from = null;
        drawPose(ctx, s.shown, now, face, arms);
      }
      drawMotes(ctx, now);
    },
    [sheets, drawPose, drawMotes],
  );

  useAnimationFrame(frame, sheets !== null);

  return (
    <canvas
      ref={host}
      className={["scholar-avatar", className].filter(Boolean).join(" ")}
      width={STAGE_W}
      height={STAGE_H}
      style={{ width: STAGE_W * scale, height: STAGE_H * scale }}
      role="img"
      aria-label={`The Scholar, ${expression}${talking || viseme ? ", speaking" : ""}`}
    />
  );
}
