import {
  Alignment,
  Fit,
  Layout,
  useRive,
  useViewModel,
  useViewModelInstance,
  useViewModelInstanceBoolean,
  useViewModelInstanceEnum,
  useViewModelInstanceTrigger,
} from "@rive-app/react-webgl2";
import { memo, type Ref, useEffect, useImperativeHandle, useRef } from "react";
// Inlined as base64 so the avatar also runs inside an agent scene, whose
// sandbox only serves a fixed list of file types (.riv is not one of them).
import chefDataUrl from "./chef.riv?inline";
import type { ChefAvatarHandle, ChefAvatarProps } from "./types";
import "./ChefAvatar.css";
import { useRiveRuntime } from "./riveRuntime";

function decodeDataUrl(dataUrl: string): ArrayBuffer {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}
const CHEF_RIV = decodeDataUrl(chefDataUrl);

// Her feet are at the artboard's bottom-centre, so this keeps them pinned to
// the bottom-centre of whatever box she is given.
const LAYOUT = new Layout({
  fit: Fit.Contain,
  alignment: Alignment.BottomCenter,
});

/**
 * Big Mama, the animated chef. A controlled, "dumb" component: it maps props
 * onto the ChefVM view model and nothing else. All movement lives in the
 * kitchen's director.
 *
 * useRive and its <RiveComponent/> stay together in this one component on
 * purpose: remounting the canvas restarts the state machine.
 */
function ChefAvatar({
  isWalking,
  isTalking,
  isRushing = false,
  activity,
  facing,
  onReady,
  onOneShotDone,
  className,
  style,
  ref,
}: ChefAvatarProps & { ref?: Ref<ChefAvatarHandle> }) {
  const { rive, RiveComponent } = useRive({
    buffer: CHEF_RIV,
    artboard: "Chef",
    stateMachine: "ChefStateMachine",
    layout: LAYOUT,
    autoplay: true,
    autoBind: false,
  });
  const viewModel = useViewModel(rive, { name: "ChefVM" });
  const vmi = useViewModelInstance(viewModel, { rive });

  const walking = useViewModelInstanceBoolean("isWalking", vmi);
  const talking = useViewModelInstanceBoolean("isTalking", vmi);
  const rushing = useViewModelInstanceBoolean("isRushing", vmi);
  const act = useViewModelInstanceEnum("activity", vmi);
  const doneRef = useRef(onOneShotDone);
  useEffect(() => {
    doneRef.current = onOneShotDone;
  }, [onOneShotDone]);
  const { trigger: fireWave } = useViewModelInstanceTrigger("wave", vmi);
  useViewModelInstanceTrigger("oneShotDone", vmi, {
    onTrigger: () => doneRef.current?.(),
  });

  const { setValue: setWalking } = walking;
  const { setValue: setTalking } = talking;
  const { setValue: setRushing } = rushing;
  const { setValue: setActivity } = act;
  useEffect(() => {
    if (vmi) setWalking(isWalking);
  }, [vmi, isWalking, setWalking]);
  useEffect(() => {
    if (vmi) setTalking(isTalking);
  }, [vmi, isTalking, setTalking]);
  useEffect(() => {
    if (vmi) setRushing(isRushing);
  }, [vmi, isRushing, setRushing]);
  useEffect(() => {
    if (vmi) setActivity(activity);
  }, [vmi, activity, setActivity]);

  const readyRef = useRef(onReady);
  useEffect(() => {
    readyRef.current = onReady;
  }, [onReady]);
  useEffect(() => {
    if (!vmi) return;
    // How long the scene took to show her: read it in the Performance panel.
    if (!performance.getEntriesByName("chef-ready").length)
      performance.mark("chef-ready");
    readyRef.current?.();
  }, [vmi]);

  useImperativeHandle(ref, () => ({ wave: () => fireWave() }), [fireWave]);

  return (
    <div className={`chef-avatar ${className ?? ""}`} style={style}>
      <div className={`chef-avatar__flip chef-avatar__flip--${facing}`}>
        <RiveComponent
          className="chef-avatar__canvas"
          aria-label="Big Mama, the Fridge-Forge chef"
          role="img"
        />
      </div>
    </div>
  );
}

/** Her box stays empty until Rive's runtime is ready (riveRuntime.ts). */
function ChefAvatarWhenReady(
  props: ChefAvatarProps & { ref?: Ref<ChefAvatarHandle> },
) {
  const ready = useRiveRuntime();
  if (ready) return <ChefAvatar {...props} />;
  return (
    <div
      className={`chef-avatar ${props.className ?? ""}`}
      style={props.style}
    />
  );
}

export default memo(ChefAvatarWhenReady);
