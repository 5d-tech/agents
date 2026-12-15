import { Bone, Euler, Group, Skeleton, Vector3 } from "three";

export const FINGERS = ["thumb", "index", "middle", "ring", "pinky"] as const;
export type Finger = (typeof FINGERS)[number];
export type Side = "left" | "right";
export type Rotation = readonly [x: number, y: number, z: number];
export type BodyBone = "root" | "spine" | "chest" | "neck" | "head";
export type ArmBone = `${Side}${"Clavicle" | "UpperArm" | "Forearm" | "Hand"}`;
export type FingerBone = `${Side}_${Finger}_${1 | 2 | 3}`;
export type DealerBoneName = BodyBone | ArmBone | FingerBone;
export type DealerPose = Partial<Record<DealerBoneName, Rotation>>;
export type DealerRig = {
  bones: Record<DealerBoneName, Bone>;
  skeleton: Skeleton;
  sockets: { left: Group; right: Group };
  /** Resets every local rotation first; omitted channels return to the bind pose. */
  setPose: (pose: DealerPose) => void;
};

export const SIDES = ["left", "right"] as const;
export const JOINTS = [1, 2, 3] as const;

/** The bone of one finger joint ("left_index_2"). */
export function fingerBone(
  side: Side,
  finger: Finger,
  joint: 1 | 2 | 3,
): FingerBone {
  return `${side}_${finger}_${joint}`;
}

/** Every bone of the rig, parents before children. */
export const DEALER_BONES: readonly DealerBoneName[] = [
  "root",
  "spine",
  "chest",
  "neck",
  "head",
  ...SIDES.flatMap((side): DealerBoneName[] => [
    `${side}Clavicle`,
    `${side}UpperArm`,
    `${side}Forearm`,
    `${side}Hand`,
    ...FINGERS.flatMap((finger) =>
      JOINTS.map((joint) => fingerBone(side, finger, joint)),
    ),
  ]),
];

const relaxedHands: DealerPose = {};
for (const side of SIDES)
  for (const finger of FINGERS)
    for (const joint of JOINTS)
      relaxedHands[fingerBone(side, finger, joint)] = [
        finger === "thumb" ? 0.04 : [0.08, 0.16, 0.1][joint - 1],
        0,
        0,
      ];

/** Local Euler XYZ radians. Poses are starting points; there is no animation loop. */
export const DEALER_POSES = {
  neutral: {
    ...relaxedHands,
    leftUpperArm: [0.02, 0, 0.12],
    rightUpperArm: [0.02, 0, -0.12],
    leftForearm: [-0.95, 0, -0.08],
    rightForearm: [-0.95, 0, 0.08],
    leftHand: [0.12, -0.12, 0.03],
    rightHand: [0.12, 0.12, -0.03],
  },
  ready: {
    ...relaxedHands,
    chest: [0, -0.035, 0],
    head: [0.015, 0.045, -0.025],
    leftUpperArm: [-0.06, -0.1, -0.06],
    rightUpperArm: [-0.08, 0.1, 0.06],
    leftForearm: [-1.4, -0.16, -0.08],
    rightForearm: [-1.32, 0.12, 0.08],
    leftHand: [0.18, -0.12, -0.12],
    rightHand: [0.13, 0.08, 0.12],
  },
  bind: {},
} satisfies Record<string, DealerPose>;
export type DealerPoseName = keyof typeof DEALER_POSES;
export const DEALER_POSE_NAMES: readonly DealerPoseName[] = [
  "neutral",
  "ready",
  "bind",
];

/** True when `made` holds a bone for every name in `names`. */
function hasEvery(
  made: Partial<Record<DealerBoneName, Bone>>,
  names: readonly DealerBoneName[],
): made is Record<DealerBoneName, Bone> {
  return names.every((name) => made[name] !== undefined);
}

export function createDealerRig(): DealerRig {
  const made: Partial<Record<DealerBoneName, Bone>> = {};
  const ordered: Bone[] = [];
  function boneOf(name: DealerBoneName): Bone {
    const bone = made[name];
    if (!bone) throw new Error(`dealer rig: ${name} is not built yet`);
    return bone;
  }
  function add(
    name: DealerBoneName,
    parent: DealerBoneName | null,
    world: [number, number, number],
  ) {
    const bone = new Bone();
    bone.name = name;
    bone.position.set(...world);
    if (parent) {
      const parentBone = boneOf(parent);
      const parentPosition = new Vector3();
      parentBone.getWorldPosition(parentPosition);
      bone.position.sub(parentPosition);
      parentBone.add(bone);
    }
    bone.updateWorldMatrix(true, false);
    made[name] = bone;
    ordered.push(bone);
    return bone;
  }
  add("root", null, [0, 0, 0]);
  add("spine", "root", [0, 0.19, 0]);
  add("chest", "spine", [0, 0.4, 0]);
  add("neck", "chest", [0, 0.535, 0]);
  add("head", "neck", [0, 0.65, 0.005]);
  /** Adds one arm and hand; returns the hand's card socket. */
  function arm(side: Side): Group {
    const sign = side === "left" ? 1 : -1;
    add(`${side}Clavicle`, "chest", [sign * 0.155, 0.477, 0]);
    add(`${side}UpperArm`, `${side}Clavicle`, [sign * 0.221, 0.475, 0]);
    add(`${side}Forearm`, `${side}UpperArm`, [sign * 0.266, 0.225, 0]);
    add(`${side}Hand`, `${side}Forearm`, [sign * 0.276, -0.005, 0]);
    for (const [i, finger] of FINGERS.entries()) {
      const length = [0.053, 0.069, 0.077, 0.07, 0.054][i];
      const x = finger === "thumb" ? 0.251 : 0.247 + i * 0.0127;
      const y = finger === "thumb" ? -0.039 : -0.083 + (i === 4 ? 0.007 : 0);
      for (const joint of JOINTS) {
        const offset = [0, 0.44, 0.76][joint - 1] * length;
        add(
          fingerBone(side, finger, joint),
          joint === 1
            ? `${side}Hand`
            : fingerBone(side, finger, joint === 2 ? 1 : 2),
          [
            sign * (x - (finger === "thumb" ? offset * 0.65 : 0)),
            y - offset,
            0.002,
          ],
        );
      }
    }
    const socket = new Group();
    socket.name = `${side}CardSocket`;
    socket.position.set(0, -0.06, -0.019);
    boneOf(`${side}Hand`).add(socket);
    return socket;
  }
  const sockets = { left: arm("left"), right: arm("right") };
  if (!hasEvery(made, DEALER_BONES))
    throw new Error("dealer rig: a bone is missing");
  const bones = made;
  const skeleton = new Skeleton(ordered);
  return {
    bones,
    skeleton,
    sockets,
    setPose(pose) {
      for (const bone of ordered) bone.rotation.set(0, 0, 0);
      for (const name of DEALER_BONES) {
        const rotation = pose[name];
        if (rotation)
          bones[name].quaternion.setFromEuler(new Euler(...rotation, "XYZ"));
      }
      bones.root.updateMatrixWorld(true);
    },
  };
}

/** Three.js PropertyBinding path for QuaternionKeyframeTrack / AnimationMixer. */
export function dealerQuaternionTrack(bone: DealerBoneName) {
  return `${bone}.quaternion`;
}
