/**
 * Body poses. `auto` (the default) lets him choose: hands behind his back
 * while he waits, with the occasional clasp or hand to the chin, and clasped
 * hands with open-handed gestures while he talks.
 *
 * Front-on, with every expression: `behind` (hands behind his back),
 * `clasped`, `chin` (hand to chin), `sides` (arms at his sides) and `stand`
 * (the gesture pose; its arms move).
 * One face only, but they blink: `ponder` (the hero art) and `profile`.
 */
export type ScholarPose =
  | "auto"
  | "behind"
  | "clasped"
  | "chin"
  | "sides"
  | "stand"
  | "ponder"
  | "profile";

/** Faces from the expression sheet that can be held as a mood. */
export type ScholarExpression =
  | "neutral"
  | "smile"
  | "laugh"
  | "serene"
  | "pondering"
  | "concerned"
  | "stern"
  | "surprised"
  | "worried"
  | "angry"
  | "skeptical"
  | "grave";

/** Mouth shapes used for lip sync. `rest` is the expression's own mouth. */
export type Viseme = "rest" | "open" | "wide" | "round";

export type Facing = "right" | "left";

/**
 * Hand gestures, played on the stand pose. In `auto` he borrows the stand
 * pose for the length of the gesture. `handle.gesture()` plays one now.
 *   small: a slight lift of one hand    left/right: one open hand
 *   open: both hands out, palms forward (the reference sheet's A-pose)
 */
export type ScholarGesture = "small" | "left" | "right" | "open";

export interface ScholarFaceProps {
  /** Held mood: brows, eyes and resting mouth. */
  expression?: ScholarExpression;
  /** Auto lip flap. Ignored while `viseme` is set. */
  talking?: boolean;
  /** Drive the mouth yourself (see `useScholarSpeech`). */
  viseme?: Viseme | null;
  /** Size of one sprite pixel in CSS px. `'fit'` = largest whole number that fits the parent. */
  pixelScale?: number | "fit";
  className?: string;
  onReady?: () => void;
}

export interface ScholarAvatarProps extends ScholarFaceProps {
  pose?: ScholarPose;
  /** Mirror the sprite. The art faces the viewer (stand, ponder) or right (profile). */
  facing?: Facing;
  /** Embers drifting up around him. `true` is a slow ambient drift, `'surge'` is thinking hard. */
  motes?: boolean | "surge";
  /** RPG "..." over his head. */
  thought?: boolean;
}

export interface ScholarAvatarHandle {
  /** One slow nod: acknowledgement while listening. */
  nod: () => void;
  /** Small start: a jolt up and back. */
  startle: () => void;
  /** Play a hand gesture now (in `auto` or `stand`). */
  gesture: (gesture: ScholarGesture) => void;
}
