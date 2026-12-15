import type { RIG } from "./rig.generated";
import type { ScholarGesture, ScholarPose } from "./types";

/** A pose as drawn: one entry in the rig. */
export type RigPose = keyof typeof RIG.poses;

const BEHIND: RigPose[] = ["behind_a", "behind_b", "behind_c"];

const between = (a: number, b: number) => a + Math.random() * (b - a);

/** Weighted pick. */
function pick<T>(options: [T, number][]): T {
  let r = Math.random() * options.reduce((s, [, w]) => s + w, 0);
  for (const [v, w] of options) {
    r -= w;
    if (r <= 0) return v;
  }
  return options[0][0];
}

/**
 * Chooses what he does with his body when the pose is `'auto'`.
 *
 * Waiting: hands behind his back, shifting his weight between the three
 * takes on the idle sheet, and now and then clasping his hands in front or
 * resting a hand on his chin before going back.
 *
 * Talking: mostly hands clasped, sometimes behind his back, and every so
 * often an open-handed gesture for emphasis (the stand pose, arms out).
 *
 * A requested gesture borrows the stand pose for as long as the gesture holds.
 */
export class PoseDirector {
  private current: RigPose = "behind_a";
  private until = 0;
  private talking = false;
  private gestureUntil = 0;

  /** Borrow the stand pose for `ms` while a gesture plays. */
  gesture(now: number, ms: number) {
    this.current = "stand";
    this.gestureUntil = now + ms;
    this.until = this.gestureUntil;
  }

  update(
    now: number,
    requested: ScholarPose,
    talking: boolean,
    startGesture: (g: ScholarGesture) => number,
  ): RigPose {
    if (requested !== "auto") {
      // A fixed pose; only `behind` still shifts its weight.
      if (requested !== "behind") return requested;
      if (!BEHIND.includes(this.current)) {
        this.current = BEHIND[0];
        this.until = now + between(5000, 11000);
      } else if (now >= this.until) {
        this.current =
          BEHIND[
            (BEHIND.indexOf(this.current) + 1 + Math.floor(Math.random() * 2)) %
              3
          ];
        this.until = now + between(5000, 11000);
      }
      return this.current;
    }

    // Starting or stopping speech reconsiders the pose soon, not instantly.
    if (talking !== this.talking) {
      this.talking = talking;
      if (now >= this.gestureUntil)
        this.until = Math.min(this.until, now + (talking ? 500 : 1400));
    }
    if (now < this.until) return this.current;

    if (talking) {
      const next = pick<RigPose | "gesture">([
        ["clasped", this.current === "clasped" ? 3 : 6],
        ["behind_a", 2],
        ["gesture", this.current === "stand" ? 0 : 2],
      ]);
      if (next === "gesture") {
        this.gesture(now, startGesture("open"));
        return this.current;
      }
      this.current = next;
      this.until = now + between(4500, 9000);
      return this.current;
    }

    // Waiting.
    if (BEHIND.includes(this.current)) {
      this.current = pick<RigPose>([
        [BEHIND[(BEHIND.indexOf(this.current) + 1) % 3], 5],
        [BEHIND[(BEHIND.indexOf(this.current) + 2) % 3], 3],
        ["clasped", 2],
        ["chin", 1.5],
      ]);
      this.until =
        now +
        (BEHIND.includes(this.current)
          ? between(6000, 12000)
          : between(5000, 9000));
    } else {
      this.current = BEHIND[0];
      this.until = now + between(8000, 14000);
    }
    return this.current;
  }
}
