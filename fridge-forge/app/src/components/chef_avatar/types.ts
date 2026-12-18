/** Looping or held body activities. `none` means idle. Matches the `activity` enum in ChefVM. */
export type ChefActivity = "none" | "chop" | "stir" | "present";

export type ChefFacing = "left" | "right";

export interface ChefAvatarProps {
  isWalking: boolean;
  isTalking: boolean;
  /** Bustling: walk, chop and stir play RUSH_SPEED× faster. Default false. */
  isRushing?: boolean;
  activity: ChefActivity;
  /** She is authored facing right; `left` mirrors her with CSS. */
  facing: ChefFacing;
  /** Called once the .riv has loaded and the view model is bound. */
  onReady?: () => void;
  /** Fired by the state machine when `wave` finishes or `present` reaches its hold. */
  onOneShotDone?: () => void;
  className?: string;
  style?: React.CSSProperties;
}

export interface ChefAvatarHandle {
  /** Plays the wave one-shot. From an activity she waves, then resumes it. */
  wave(): void;
}
