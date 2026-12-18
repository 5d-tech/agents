// The animated dealer: the draft's procedural DealerModel (unchanged), driven
// by bone offsets on top of its "ready" pose. There are no animation clips or
// facial blend shapes in the model, so motion is procedural:
//
//   idle      breathing, a slow weight shift, a head that drifts toward the
//             player and glances at the cards being dealt
//   deal      the right arm reaches toward the target spot and back
//   flip      a quick turn of the left wrist
//   gestures  nod, shake, shrug, flourish, lean, wink, tap, point
//   talking   the lower lip and jaw flap while a line is being said, driven
//             by the speech queue (onstart/onend), so the mouth stops when
//             the voice stops
//
// Gestures come from the cue timeline through `actor`; talking comes from
// the voice queue. Neither touches React state, so motion never re-renders.

import { useFrame } from "@react-three/fiber";
import { useCallback, useEffect, useRef } from "react";
import { Euler, type Object3D, Quaternion } from "three";
import type { Gesture } from "../../../src/shared/delphine.ts";
import DealerModel, {
  type DealerModelHandle,
} from "../threejs_components/DealerModel/DealerModel";
import {
  DEALER_BONES,
  DEALER_POSES,
  type DealerBoneName,
  type DealerPose,
} from "../threejs_components/DealerModel/rig";
import { voice } from "../voice/speech";
import { actor } from "./actor";

type Offsets = Partial<Record<DealerBoneName, [number, number, number]>>;

interface Motion {
  start: number;
  duration: number;
  /** Bone offsets at progress t in [0, 1]. */
  at: (t: number, out: Offsets) => void;
}

const bell = (t: number) => Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
const add = (
  out: Offsets,
  bone: DealerBoneName,
  x: number,
  y: number,
  z: number,
) => {
  const v = out[bone] ?? [0, 0, 0];
  out[bone] = [v[0] + x, v[1] + y, v[2] + z];
};

/** How long a gesture takes, and the bone offsets over its course. */
interface GestureMotion {
  duration: number;
  at: Motion["at"];
}

const GESTURES = {
  nod: {
    duration: 0.9,
    at: (t, o) =>
      add(o, "head", 0.16 * Math.sin(t * Math.PI * 4) * bell(t), 0, 0),
  },
  shake: {
    duration: 1.0,
    at: (t, o) =>
      add(o, "head", 0, 0.22 * Math.sin(t * Math.PI * 4) * bell(t), 0),
  },
  shrug: {
    duration: 1.1,
    at: (t, o) => {
      const b = bell(t);
      add(o, "leftClavicle", 0, 0, 0.16 * b);
      add(o, "rightClavicle", 0, 0, -0.16 * b);
      add(o, "leftForearm", 0, -0.25 * b, 0);
      add(o, "rightForearm", 0, 0.25 * b, 0);
      add(o, "head", 0, 0, 0.12 * b);
    },
  },
  flourish: {
    duration: 1.4,
    at: (t, o) => {
      const b = bell(t);
      add(o, "rightUpperArm", -0.25 * b, 0.1 * b, -0.75 * b);
      add(o, "rightForearm", 0.55 * b, 0, 0);
      add(o, "rightHand", 0, 0, 0.5 * Math.sin(t * Math.PI * 3) * b);
      add(o, "chest", 0, 0.06 * b, 0);
      add(o, "head", -0.06 * b, -0.08 * b, 0);
    },
  },
  lean: {
    duration: 1.6,
    at: (t, o) => {
      const b = bell(t);
      add(o, "spine", 0.1 * b, 0, 0);
      add(o, "chest", 0.08 * b, 0, 0);
      add(o, "head", -0.12 * b, 0, 0.05 * b);
    },
  },
  wink: {
    duration: 0.9,
    at: (t, o) => add(o, "head", 0.06 * bell(t), 0.1 * bell(t), 0.16 * bell(t)),
  },
  tap: {
    duration: 0.8,
    at: (t, o) => {
      add(o, "rightForearm", 0.22 * Math.abs(Math.sin(t * Math.PI * 2)), 0, 0);
      add(o, "rightHand", 0.3 * Math.abs(Math.sin(t * Math.PI * 2)), 0, 0);
    },
  },
  point: {
    duration: 1.1,
    at: (t, o) => {
      const b = bell(t);
      add(o, "rightUpperArm", -0.45 * b, 0, -0.1 * b);
      add(o, "rightForearm", 0.6 * b, 0, 0);
      add(o, "right_index_1", -0.15 * b, 0, 0);
    },
  },
} satisfies Record<Exclude<Gesture, "none">, GestureMotion>;

export default function Dealer3D(props: {
  position: [number, number, number];
  scale: number;
}) {
  const handle = useRef<DealerModelHandle | null>(null);
  const lips = useRef<{ lower: Object3D | null; baseY: number }>({
    lower: null,
    baseY: 0,
  });
  const motions = useRef<Motion[]>([]);
  const glance = useRef(0);
  const clock = useRef(0);
  const base = useRef(new Map<DealerBoneName, Quaternion>());

  const onReady = useCallback((dealer: DealerModelHandle) => {
    handle.current = dealer;
    const pose: DealerPose = DEALER_POSES.ready;
    base.current = new Map();
    for (const name of DEALER_BONES) {
      const r = pose[name] ?? [0, 0, 0];
      base.current.set(
        name,
        new Quaternion().setFromEuler(new Euler(r[0], r[1], r[2], "XYZ")),
      );
    }
    dealer.model.traverse((node) => {
      if (node.name === "LowerLip")
        lips.current = { lower: node, baseY: node.position.y };
    });
  }, []);

  useEffect(() => {
    const push = (duration: number, at: Motion["at"]) =>
      motions.current.push({ start: clock.current, duration, at });
    return actor.on((event) => {
      if (event.kind === "gesture" && event.gesture !== "none") {
        const g = GESTURES[event.gesture];
        push(g.duration, g.at);
      } else if (event.kind === "deal") {
        // Reach toward the target: the player's spots are to the dealer's
        // front (and left or right for split hands), her own cards close in.
        const side =
          event.to === "dealer" ? 0 : (event.to - (event.hands - 1) / 2) * 0.22;
        const far = event.to === "dealer" ? 0.35 : 0.85;
        glance.current = event.to === "dealer" ? 0 : -side;
        push(0.45, (t, o) => {
          const b = bell(t);
          add(o, "rightUpperArm", -0.5 * far * b, -side * b, 0.1 * b);
          add(o, "rightForearm", 0.55 * far * b, 0, 0);
          add(o, "chest", 0.05 * far * b, 0, 0);
          add(o, "head", 0.1 * b, side * 0.6 * b, 0);
        });
      } else if (event.kind === "flip") {
        push(0.5, (t, o) => {
          const b = bell(t);
          add(o, "leftForearm", 0.3 * b, 0, 0);
          add(o, "leftHand", 0, 0, 1.2 * b);
          add(o, "head", 0.12 * b, -0.05 * b, 0);
        });
      } else if (event.kind === "shuffle") {
        push(1.2, (t, o) => {
          const w = Math.sin(t * Math.PI * 8) * bell(t);
          add(o, "leftForearm", 0.25 * w, 0, 0);
          add(o, "rightForearm", -0.25 * w, 0, 0);
          add(o, "head", 0.15 * bell(t), 0, 0);
        });
      } else if (event.kind === "chips") {
        push(0.6, (t, o) => {
          const b = bell(t);
          add(o, "rightUpperArm", -0.3 * b, 0.2 * b, 0);
          add(o, "rightForearm", 0.35 * b, 0, 0);
        });
      }
      if (motions.current.length > 6)
        motions.current.splice(0, motions.current.length - 6);
    });
  }, []);

  useEffect(() => {
    voice.onLine((line) => {
      if (line && line.gesture !== "none") {
        const g = GESTURES[line.gesture];
        motions.current.push({
          start: clock.current,
          duration: g.duration,
          at: g.at,
        });
      }
    });
    return () => voice.onLine(() => {});
  }, []);

  const euler = useRef(new Euler());
  const delta = useRef(new Quaternion());
  useFrame((state, dt) => {
    const dealer = handle.current;
    if (!dealer) return;
    clock.current += Math.min(dt, 0.05);
    const now = clock.current;
    const out: Offsets = {};
    // Idle: breathing, a slow sway, the head finding the player.
    add(
      out,
      "chest",
      0.012 * Math.sin(now * 1.6),
      0.02 * Math.sin(now * 0.37),
      0,
    );
    add(out, "spine", 0, 0, 0.012 * Math.sin(now * 0.29));
    glance.current *= 0.97;
    add(
      out,
      "head",
      0.03 * Math.sin(now * 0.5) - 0.04,
      0.05 * Math.sin(now * 0.23) + glance.current,
      0,
    );
    motions.current = motions.current.filter((m) => now - m.start < m.duration);
    for (const m of motions.current) m.at((now - m.start) / m.duration, out);
    for (const [name, q] of base.current) {
      const bone = dealer.bones[name];
      const o = out[name];
      if (!o) {
        bone.quaternion.copy(q);
        continue;
      }
      euler.current.set(o[0], o[1], o[2], "XYZ");
      delta.current.setFromEuler(euler.current);
      bone.quaternion.copy(q).multiply(delta.current);
    }
    // Talking: the lower lip drops and lifts at a syllable-ish rhythm.
    const lower = lips.current.lower;
    const talking = voice.state.talking;
    if (lower) {
      const open = talking
        ? 0.0022 + 0.0022 * Math.abs(Math.sin(now * 17) * Math.sin(now * 6.3))
        : 0;
      lower.position.y += (lips.current.baseY - open - lower.position.y) * 0.5;
    }
    // Keep frames coming while she moves or talks (the canvas renders on demand).
    if (talking || motions.current.length > 0) state.invalidate();
  });

  return (
    <DealerModel
      onReady={onReady}
      position={props.position}
      scale={props.scale}
      pose="ready"
    />
  );
}
