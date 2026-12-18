// Delphine, the dealer at every table: how she speaks and moves. Each game's
// cue timeline carries these say and gesture steps; the scene's voice queue
// and the 3D dealer read them the same way at every table.

export type Emotion =
  | "neutral"
  | "confident"
  | "playful"
  | "excited"
  | "smug"
  | "sympathetic"
  | "impressed"
  | "teasing";

export type Gesture =
  | "none"
  | "nod"
  | "shrug"
  | "flourish"
  | "lean"
  | "wink"
  | "tap"
  | "shake"
  | "point";

export const EMOTIONS: readonly Emotion[] = [
  "neutral",
  "confident",
  "playful",
  "excited",
  "smug",
  "sympathetic",
  "impressed",
  "teasing",
];
export const GESTURES: readonly Gesture[] = [
  "none",
  "nod",
  "shrug",
  "flourish",
  "lean",
  "wink",
  "tap",
  "shake",
  "point",
];

/** Who is talking: a game callout (facts), the coach, or LLM banter. The
 * scene's speech queue ranks them callout > coach > banter. */
export type Channel = "callout" | "coach" | "banter";

/** A spoken line in a cue timeline. */
export interface SayCue {
  k: "say";
  id: string;
  text: string;
  emotion: Emotion;
  gesture: Gesture;
  channel: Channel;
  /** Cut off whatever is being said (a fact the player must hear). */
  interrupt?: boolean;
}

/** A gesture with no words (a nod at a good call, a flourish on a win). */
export interface GestureCue {
  k: "gesture";
  gesture: Gesture;
}

/** A pause in the timeline, in milliseconds. */
export interface BeatCue {
  k: "beat";
  ms: number;
}
