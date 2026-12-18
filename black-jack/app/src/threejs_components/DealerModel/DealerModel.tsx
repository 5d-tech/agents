import { createPortal, type ThreeElements, useThree } from "@react-three/fiber";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
} from "react";
import type { Group } from "three";
import type { DealerAppearance } from "./appearance";
import { buildDealer } from "./buildDealer";
import {
  DEALER_POSES,
  type DealerPose,
  type DealerPoseName,
  type DealerRig,
} from "./rig";

export type DealerModelHandle = DealerRig & { model: Group };
export type DealerModelProps = Omit<
  ThreeElements["group"],
  "children" | "ref" | "dispose"
> &
  DealerAppearance & {
    ref?: Ref<DealerModelHandle>;
    pose?: DealerPoseName | DealerPose;
    /** Called after binding. Use this to construct your AnimationMixer or timeline. */
    onReady?: (dealer: DealerModelHandle) => void;
    /** Contents inherit the relevant hand transform; local units are metres. */
    leftHandAttachment?: ReactNode;
    rightHandAttachment?: ReactNode;
    children?: ReactNode;
  };

/** Upper-body model only. +Y is up, +Z faces the player, origin is the waist cut. */
export default function DealerModel({
  ref,
  pose = "ready",
  skinColor,
  dressColor,
  hairColor,
  onReady,
  leftHandAttachment,
  rightHandAttachment,
  children,
  ...groupProps
}: DealerModelProps) {
  const dealer = useMemo(
    () => buildDealer({ skinColor, dressColor, hairColor }),
    [skinColor, dressColor, hairColor],
  );
  const invalidate = useThree((state) => state.invalidate);
  const handle = useMemo(
    () => ({ ...dealer.rig, model: dealer.model }),
    [dealer],
  );
  useImperativeHandle(ref, () => handle, [handle]);
  useLayoutEffect(() => {
    dealer.rig.setPose(poseFor(pose));
    invalidate();
  }, [dealer, pose, invalidate]);
  useLayoutEffect(() => {
    onReady?.(handle);
  }, [handle, onReady]);
  useEffect(() => () => dealer.dispose(), [dealer]);
  return (
    <group {...groupProps}>
      <primitive object={dealer.model} dispose={null} />
      {leftHandAttachment &&
        createPortal(leftHandAttachment, dealer.rig.sockets.left)}
      {rightHandAttachment &&
        createPortal(rightHandAttachment, dealer.rig.sockets.right)}
      {children}
    </group>
  );
}

/** A pose by name, or the pose itself. */
function poseFor(pose: DealerPoseName | DealerPose): DealerPose {
  switch (pose) {
    case "neutral":
    case "ready":
    case "bind":
      return DEALER_POSES[pose];
    default:
      return pose;
  }
}
