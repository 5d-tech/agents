import { RIG } from "./rig.generated";
import type { ScholarGesture } from "./types";

/** Frame 0 hangs the arm at his side; the last frame is the open A-pose. */
const TOP = RIG.poses.stand.arms.angles.length - 1;
/** One arm frame per this many ms: a stepped, 16-bit lift. */
const STEP_MS = 55;

type Side = "left" | "right";

interface Hold {
  left: number;
  right: number;
  until: number;
}

/** How far each gesture lifts each arm (frame index) and how long it holds. */
const GESTURES = {
  left: (r) => ({ left: 2 + Math.round(r()), right: 0, ms: 700 + r() * 600 }),
  right: (r) => ({ left: 0, right: 2 + Math.round(r()), ms: 700 + r() * 600 }),
  open: (r) => ({ left: TOP, right: TOP, ms: 900 + r() * 500 }),
  small: (r) => ({
    left: r() < 0.5 ? 1 : 0,
    right: r() < 0.5 ? 0 : 1,
    ms: 500 + r() * 400,
  }),
} satisfies Record<
  ScholarGesture,
  (r: () => number) => Omit<Hold, "until"> & { ms: number }
>;

/** While he talks, what he does with his hands, by weight. */
const WHILE_TALKING: [ScholarGesture, number][] = [
  ["small", 0.34],
  ["left", 0.24],
  ["right", 0.24],
  ["open", 0.18],
];

/**
 * Arm timing for the stand pose. At rest the arms hang at his sides; while he
 * talks he lifts one or both hands every few seconds, stepping one frame at a
 * time. `trigger` plays a gesture now.
 */
export class ArmDriver {
  private frame = { left: 0, right: 0 } satisfies Record<Side, number>;
  private lastStep = 0;
  private hold: Hold | null = null;
  private nextAuto = 0;

  /** Play a gesture. Returns how long it takes, lowering included. */
  trigger(gesture: ScholarGesture, now = performance.now()) {
    const g = GESTURES[gesture](Math.random);
    this.hold = { left: g.left, right: g.right, until: now + g.ms };
    return g.ms + (TOP + 1) * STEP_MS;
  }

  update(now: number, talking: boolean): Record<Side, number> {
    if (this.hold && now > this.hold.until) this.hold = null;

    if (talking && !this.hold && now >= this.nextAuto) {
      if (this.nextAuto !== 0) {
        let r = Math.random();
        for (const [g, w] of WHILE_TALKING) {
          r -= w;
          if (r <= 0) {
            this.trigger(g, now);
            break;
          }
        }
      }
      this.nextAuto = now + 1400 + Math.random() * 2600;
    }
    if (!talking) this.nextAuto = 0;

    if (now - this.lastStep >= STEP_MS) {
      this.lastStep = now;
      for (const side of ["left", "right"] as const) {
        const target = this.hold?.[side] ?? 0;
        this.frame[side] += Math.sign(target - this.frame[side]);
      }
    }
    return this.frame;
  }
}
